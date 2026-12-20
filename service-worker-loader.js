// Local-Agent Ollama — background service worker
// (loaded as module for Chrome compatibility with cached registration)
import { MCPClient } from './mcp-client.js';
import { fp16Cache } from './fp16-cache.js';
import { AgentOS } from './agent-os.js';

let OLLAMA = 'http://127.0.0.1:11434';
const pendingAgentDecisions = {};
const pendingRedirects = new Map(); // messageId -> string[]
const activeTasks = new Map(); // messageId -> AbortController

function sendTabOverlay(tabId, payload) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, { action: 'agentOverlay', ...payload }).catch(() => {});
}

async function getOllamaHost() {
  const { ollamaHost } = await chrome.storage.local.get('ollamaHost');
  if (ollamaHost) {
    OLLAMA = ollamaHost.replace(/\/+$/, '');
    return OLLAMA;
  }
  for (const base of ['http://localhost:11434', 'http://127.0.0.1:11434']) {
    try {
      const r = await fetch(`${base}/api/tags`);
      if (r.ok) { OLLAMA = base; return base; }
    } catch {}
  }
  return OLLAMA;
}

async function findOllama() {
  return getOllamaHost();
}

// ── Ollama helpers ────────────────────────────────────────────────────────

async function ollamaModels() {
  const base = await getOllamaHost();
  const r = await fetch(`${base}/api/tags`);
  if (!r.ok) throw new Error(`Ollama ${r.status}`);
  const d = await r.json();
  return d.models || [];
}

async function ollamaPing() {
  try {
    const base = await getOllamaHost();
    const r = await fetch(`${base}/api/tags`);
    return r.ok;
  } catch {
    return false;
  }
}

function ollamaError(status) {
  if (status === 403) return `Ollama blocked the request (403).\n\nFix: quit Ollama, then run it with:\n\n  OLLAMA_ORIGINS="*" ollama serve\n\nOr set it permanently in terminal and restart Ollama.`;
  return `Ollama returned ${status}`;
}

/** Streaming chat with Ollama (keeps model & FP16 KV cache warm via keep_alive) */
async function ollamaChat(model, messages, onChunk, signal) {
  const base = await getOllamaHost();
  const r = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true, keep_alive: '30m' }),
    signal
  });
  if (!r.ok) throw new Error(ollamaError(r.status));

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let full = '';
  let promptEvalCount = 0;

  while (true) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;
    for (const line of dec.decode(value).split('\n')) {
      if (!line.trim()) continue;
      try {
        const d = JSON.parse(line);
        const token = d.message?.content || '';
        if (token) { full += token; onChunk?.(token); }
        if (d.done) {
          promptEvalCount = d.prompt_eval_count || 0;
          return { text: full, promptEvalCount };
        }
      } catch {}
    }
  }
  return { text: full, promptEvalCount };
}

// ── OpenRouter helpers ────────────────────────────────────────────────────

/**
 * Attach OpenRouter prompt cache_control breakpoints for providers that support
 * explicit ephemeral KV caching (Anthropic, Google, Amazon), while preserving
 * plain string content for automatic prefix-caching providers.
 */
function applyOpenRouterCacheControl(model, messages) {
  const supportsExplicit = /^(anthropic|google|amazon)\//i.test(model || '');
  if (!supportsExplicit || !Array.isArray(messages) || messages.length === 0) {
    return messages;
  }

  const lastStableIdx = messages.length >= 3 ? messages.length - 2 : -1;
  return messages.map((m, idx) => {
    const shouldCache = idx === 0 || idx === lastStableIdx;
    if (!shouldCache || typeof m.content !== 'string' || !m.content) {
      return m;
    }
    return {
      ...m,
      content: [{
        type: 'text',
        text: m.content,
        cache_control: { type: 'ephemeral' }
      }]
    };
  });
}

async function openrouterChat(model, messages, onChunk, apiKey, signal) {
  const cachedMessages = applyOpenRouterCacheControl(model, messages);
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://localagent-ollama',
      'X-Title': 'LocalAgent Ollama'
    },
    body: JSON.stringify({
      model,
      messages: cachedMessages,
      stream: true,
      stream_options: { include_usage: true }
    }),
    signal
  });

  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    throw new Error(err.error?.message || `OpenRouter returned ${r.status}`);
  }

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let full = '';
  let cachedTokens = 0;

  while (true) {
    if (signal?.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('Aborted', 'AbortError');
    }
    const { done, value } = await reader.read();
    if (done) break;
    const lines = dec.decode(value).split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') return { text: full, cachedTokens };
      try {
        const d = JSON.parse(dataStr);
        if (d.usage?.prompt_tokens_details?.cached_tokens) {
          cachedTokens = d.usage.prompt_tokens_details.cached_tokens;
        }
        const token = d.choices?.[0]?.delta?.content || '';
        if (token) {
          full += token;
          onChunk?.(token);
        }
      } catch {}
    }
  }
  return { text: full, cachedTokens };
}

// ── Tab helpers ───────────────────────────────────────────────────────────

async function getAllTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.map(t => ({ id: t.id, title: t.title, url: t.url, active: t.active, favIconUrl: t.favIconUrl || '' }));
}

async function extractTab(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return '[Tab not found]'; }

  const url = tab.url || '';
  if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:') || url.startsWith('data:'))
    return '[Cannot access this page]';

  const cached = fp16Cache.getCachedTab(tabId, url);
  if (cached) return cached;

  // Try content script first
  try {
    const res = await chrome.tabs.sendMessage(tabId, { action: 'extractContent' });
    if (res?.success && res.data?.content?.length > 200) {
      const formatted = `Title: ${res.data.title}\nURL: ${res.data.url}\n\n${res.data.content}`;
      fp16Cache.setCachedTab(tabId, url, formatted);
      return formatted;
    }
  } catch {}

  // Fallback: inject extraction script
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const selectors = ['article','main','[role="main"]','.article-body','.article-content','.post-content','#article-body','#main-content','#content'];
        let el = null;
        for (const s of selectors) { el = document.querySelector(s); if (el) break; }
        if (!el) el = document.body;
        let content = (el.innerText || el.textContent || '')
          .replace(/\t/g,' ').replace(/ {2,}/g,' ').replace(/\n{3,}/g,'\n\n').trim();
        if (content.length > 10000) content = content.slice(0, 10000) + '\n[…truncated]';
        return { title: document.title, url: location.href, content };
      }
    });
    const data = results?.[0]?.result;
    if (data?.content?.length > 200) {
      const formatted = `Title: ${data.title}\nURL: ${data.url}\n\n${data.content}`;
      fp16Cache.setCachedTab(tabId, url, formatted);
      return formatted;
    }
  } catch {}

  return '[Could not extract page content]';
}

// ── Model Aggregator ──────────────────────────────────────────────────────

async function getOpenRouterModelMetadata(apiKey) {
  try {
    const cached = await chrome.storage.local.get(['openrouterModelMetadata', 'openrouterMetadataTimestamp']);
    if (cached.openrouterModelMetadata && cached.openrouterMetadataTimestamp && (Date.now() - cached.openrouterMetadataTimestamp < 1000 * 60 * 60)) {
      return cached.openrouterModelMetadata;
    }

    const headers = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const r = await fetch('https://openrouter.ai/api/v1/models', { headers });
    if (r.ok) {
      const json = await r.json();
      const meta = {};
      (json.data || []).forEach(m => {
        const arch = m.architecture || {};
        const supportsImage = Boolean(
          (Array.isArray(arch.input_modalities) && arch.input_modalities.includes('image')) ||
          (typeof arch.modality === 'string' && arch.modality.includes('image')) ||
          (Array.isArray(m.modalities) && m.modalities.includes('image')) ||
          (Array.isArray(m.input_modalities) && m.input_modalities.includes('image')) ||
          (m.id && (m.id.includes('vision') || m.id.includes('4o') || m.id.includes('claude-3') || m.id.includes('gemini') || m.id.includes('pixtral') || m.id.includes('vl')))
        );
        meta[m.id.toLowerCase()] = {
          id: m.id,
          name: m.name,
          supportsImage
        };
      });

      await chrome.storage.local.set({
        openrouterModelMetadata: meta,
        openrouterMetadataTimestamp: Date.now()
      });
      return meta;
    }
  } catch (err) {
    console.warn('Error fetching OpenRouter model metadata:', err);
  }
  const fallback = await chrome.storage.local.get('openrouterModelMetadata');
  return fallback.openrouterModelMetadata || {};
}

async function getAllAvailableModels() {
  const models = [];

  // 1. Ollama models
  try {
    const oModels = await ollamaModels();
    oModels.forEach(m => {
      const isVision = /vision|llava|bakllava|minicpm-v|qwen.*vl/i.test(m.name);
      models.push({
        name: m.name,
        provider: 'ollama',
        size: m.size ? `${(m.size / (1024 * 1024 * 1024)).toFixed(1)}GB` : '',
        supportsImage: isVision
      });
    });
  } catch {}

  // 2. OpenRouter models
  try {
    const { openrouterEnabled, openrouterApiKey, openrouterModel, openrouterModels } = await chrome.storage.local.get([
      'openrouterEnabled',
      'openrouterApiKey',
      'openrouterModel',
      'openrouterModels'
    ]);

    if (openrouterEnabled && openrouterApiKey) {
      const orList = Array.isArray(openrouterModels) && openrouterModels.length
        ? [...openrouterModels]
        : [];

      if (openrouterModel && !orList.includes(openrouterModel)) {
        orList.unshift(openrouterModel);
      }

      // Default presets if user has not added any custom models yet
      if (!orList.length) {
        orList.push(
          'anthropic/claude-3.5-sonnet',
          'openai/gpt-4o',
          'google/gemini-2.0-flash-exp:free'
        );
      }

      const orMeta = await getOpenRouterModelMetadata(openrouterApiKey);

      orList.forEach(name => {
        if (!models.some(m => m.name === name && m.provider === 'openrouter')) {
          const meta = orMeta[name.toLowerCase()] || {};
          const supportsImage = meta.supportsImage !== undefined
            ? meta.supportsImage
            : Boolean(name.includes('4o') || name.includes('claude-3') || name.includes('gemini') || name.includes('vision'));

          models.push({
            name,
            provider: 'openrouter',
            size: 'Cloud',
            supportsImage
          });
        }
      });
    }
  } catch {}

  return models;
}

// ── Message routing ───────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((req, _sender, respond) => {

  if (req.action === 'getModels') {
    getAllAvailableModels()
      .then(models => respond({ success: true, models }))
      .catch(e => respond({ success: false, error: e.message, models: [] }));
    return true;
  }

  if (req.action === 'checkConnection') {
    ollamaPing()
      .then(connected => respond({ connected }))
      .catch(() => respond({ connected: false }));
    return true;
  }

  if (req.action === 'getTabs') {
    getAllTabs()
      .then(tabs => respond({ success: true, tabs }))
      .catch(() => respond({ success: false, tabs: [] }));
    return true;
  }

  if (req.action === 'focusTab') {
    (async () => {
      if (req.tabId) {
        try {
          const tab = await chrome.tabs.update(Number(req.tabId), { active: true });
          if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true });
          return { success: true, tabId: tab?.id };
        } catch {}
      }
      if (req.url && /^https?:\/\//i.test(req.url)) {
        const tabs = await chrome.tabs.query({ url: req.url }).catch(() => []);
        if (tabs.length) {
          await chrome.tabs.update(tabs[0].id, { active: true });
          if (tabs[0].windowId) await chrome.windows.update(tabs[0].windowId, { focused: true });
          return { success: true, tabId: tabs[0].id };
        }
        const created = await chrome.tabs.create({ url: req.url, active: true });
        return { success: true, tabId: created?.id };
      }
      return { success: false };
    })()
      .then(res => respond(res))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'getCacheStats') {
    fp16Cache.ensureLoaded()
      .then(() => respond({ success: true, stats: fp16Cache.getStats() }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosGetAgents') {
    AgentOS.getAgents()
      .then(agents => respond({ success: true, agents }))
      .catch(e => respond({ success: false, error: e.message, agents: [] }));
    return true;
  }

  if (req.action === 'agentosCreateAgent') {
    AgentOS.createAgent(req.data || {})
      .then(agent => respond({ success: true, agent }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosUpdateAgent') {
    AgentOS.updateAgent(req.id, req.patch || {})
      .then(agent => respond({ success: true, agent }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosDeleteAgent') {
    AgentOS.deleteAgent(req.id)
      .then(() => respond({ success: true }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosPauseAgent') {
    AgentOS.pauseAgent(req.id)
      .then(agent => respond({ success: true, agent }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosResumeAgent') {
    AgentOS.resumeAgent(req.id)
      .then(agent => respond({ success: true, agent }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosExecuteAgent') {
    AgentOS.executeAgent(req.id, req.trigger || 'manual', { callAgentLLM, extractTextToolCalls, MCPClient, fp16Cache })
      .then(result => respond({ success: true, result }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'agentosSendMessage') {
    AgentOS.sendAgentMessage(req.id, req.text, { callAgentLLM, extractTextToolCalls, MCPClient, fp16Cache })
      .then(reply => respond({ success: true, reply }))
      .catch(e => respond({ success: false, error: e.message }));
    return true;
  }

  if (req.action === 'queryStream') {
    handleStreamQuery(req.data).catch(console.error);
    respond({ success: true });
    return true;
  }

  if (req.action === 'agentTask') {
    handleAgentTask(req.data).catch(console.error);
    respond({ success: true });
    return true;
  }

  if (req.action === 'agentDecision') {
    const resolver = pendingAgentDecisions[req.messageId];
    if (resolver) {
      resolver(req);
      delete pendingAgentDecisions[req.messageId];
    }
    respond({ success: true });
    return true;
  }

  if (req.action === 'agentRedirect') {
    const text = String(req.text || '').trim();
    const messageId = req.messageId;
    if (text && messageId) {
      const queue = pendingRedirects.get(messageId) || [];
      queue.push(text);
      pendingRedirects.set(messageId, queue);

      chrome.runtime.sendMessage({
        action: 'agentStep',
        messageId,
        type: 'action',
        content: `Redirect queued: "${text}"`
      }).catch(() => {});

      const resolver = pendingAgentDecisions[messageId];
      if (resolver) {
        resolver({ decision: 'continue', redirected: true });
        delete pendingAgentDecisions[messageId];
      }
    }
    respond({ success: true });
    return true;
  }

  if (req.action === 'stopTask') {
    if (req.messageId) {
      const controller = activeTasks.get(req.messageId);
      if (controller) controller.abort();
      const resolver = pendingAgentDecisions[req.messageId];
      if (resolver) {
        resolver({ decision: 'end', aborted: true });
        delete pendingAgentDecisions[req.messageId];
      }
    } else {
      for (const controller of activeTasks.values()) controller.abort();
      for (const [id, resolver] of Object.entries(pendingAgentDecisions)) {
        resolver({ decision: 'end', aborted: true });
        delete pendingAgentDecisions[id];
      }
    }
    respond({ success: true });
    return true;
  }
});

// ── Text tool call extractor for models that emit <tool_call> in text ───────

function extractTextToolCalls(content, mcpToolMap = {}) {
  const calls = [];
  if (!content) return calls;

  const xmlRegex = /<tool_call>([\s\S]*?)<\/tool_call>/gi;
  let match;
  while ((match = xmlRegex.exec(content)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;

    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const obj = JSON.parse(raw);
        const name = obj.name || obj.tool || obj.function;
        if (name) {
          calls.push({
            id: `call_${Date.now()}_${calls.length}_${Math.random().toString(36).slice(2, 7)}`,
            type: 'function',
            function: {
              name,
              arguments: typeof obj.arguments === 'object' ? JSON.stringify(obj.arguments) : String(obj.arguments || '{}')
            }
          });
          continue;
        }
      } catch {}
    }

    const funcMatch = raw.match(/^([a-zA-Z0-9_\-:]+)(?:\s*\(([\s\S]*)\))?$/);
    if (funcMatch) {
      const toolName = funcMatch[1].trim();
      let argsStr = (funcMatch[2] || '').trim();
      if (!argsStr || argsStr === '()') argsStr = '{}';
      else if (!argsStr.startsWith('{')) {
        try { argsStr = JSON.stringify({ input: argsStr }); } catch { argsStr = '{}'; }
      }

      let targetName = toolName;
      for (const k of Object.keys(mcpToolMap)) {
        if (k.toLowerCase() === toolName.toLowerCase() ||
            mcpToolMap[k].originalName.toLowerCase() === toolName.toLowerCase() ||
            k.toLowerCase().endsWith(toolName.toLowerCase().replace(/-/g, '_'))) {
          targetName = k;
          break;
        }
      }

      calls.push({
        id: `call_${Date.now()}_${calls.length}_${Math.random().toString(36).slice(2, 7)}`,
        type: 'function',
        function: {
          name: targetName,
          arguments: argsStr
        }
      });
    }
  }

  return calls;
}

// ── Streaming chat handler ────────────────────────────────────────────────

async function handleStreamQuery(data) {
  const { query, model, mentionedTabs = [], mentionedMCP = [], history = [], messageId } = data;
  const controller = new AbortController();
  const { signal } = controller;
  activeTasks.set(messageId, controller);

  const send = (action, extra) =>
    chrome.runtime.sendMessage({ action, messageId, ...extra }).catch(() => {});

  let full = '';
  try {
    const dateStamp = fp16Cache.getStableDateStamp();
    let system = `You are a helpful assistant. Current date: ${dateStamp}.\n${RICH_UI_PROMPT_GUIDE}`;
    let userContent = query;

    if (mentionedTabs.length) {
      mentionedTabs.forEach(t => sendTabOverlay(t.id, {
        type: 'show',
        mode: 'chat',
        messageId,
        status: 'Reading tab…'
      }));
      const pages = await Promise.all(mentionedTabs.map(t => extractTab(t.id)));
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const ctx = pages.map((p, i) => `=== ${mentionedTabs[i].title} ===\n${p}`).join('\n\n---\n\n');
      system += `\nUse the page content provided to answer. Do not invent information not found in the content.`;
      userContent = `${ctx}\n\n---\nQuestion: ${query}`;
    }

    const { openrouterEnabled, openrouterApiKey } = await chrome.storage.local.get([
      'openrouterEnabled',
      'openrouterApiKey'
    ]);

    const isOpenRouter = (model && model.includes('/')) || (openrouterEnabled && !model.includes(':'));
    const useOpenRouter = Boolean(isOpenRouter && openrouterApiKey);
    const provider = useOpenRouter ? 'openrouter' : 'ollama';

    // Check if MCP tools should be activated for this query
    const mcpTools = [];
    const mcpToolMap = {};
    if (mentionedMCP.length) {
      try {
        const servers = await MCPClient.getServers();
        for (const m of mentionedMCP) {
          const srv = servers.find(s => s.name.toLowerCase() === m.server.toLowerCase());
          if (srv && srv.tools && srv.tools.length) {
            for (const t of srv.tools) {
              const cleanName = `mcp_${srv.name}_${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_');
              mcpTools.push({
                type: 'function',
                function: {
                  name: cleanName,
                  description: `[MCP: ${srv.name}] ${t.description || t.name}`,
                  parameters: t.inputSchema || { type: 'object', properties: {} }
                }
              });
              mcpToolMap[cleanName] = { server: srv, originalName: t.name };
              mcpToolMap[t.name] = { server: srv, originalName: t.name };
              mcpToolMap[t.name.replace(/-/g, '_')] = { server: srv, originalName: t.name };
            }
          }
        }
      } catch (err) {
        console.warn('Could not prepare MCP tools for stream query:', err);
      }
    }

    const { messages } = await fp16Cache.prepareChatMessages({
      provider,
      model,
      system,
      history,
      userContent
    });

    // If MCP tools are invoked, execute tool call before final streaming answer
    if (mcpTools.length > 0) {
      let firstMsg;
      try {
        firstMsg = await callAgentLLM(model, messages, mcpTools, signal);
      } catch (e) {
        if (signal.aborted || e.name === 'AbortError') throw e;
        console.warn('Initial tool call check error:', e);
      }
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      let toolCalls = firstMsg?.tool_calls;
      if (!toolCalls?.length && firstMsg?.content) {
        const extracted = extractTextToolCalls(firstMsg.content, mcpToolMap);
        if (extracted.length) toolCalls = extracted;
      }

      if (toolCalls && toolCalls.length) {
        const sanitizedCalls = toolCalls.map((tc, idx) => ({
          id: tc.id && String(tc.id).trim() ? String(tc.id) : `call_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
          type: 'function',
          function: {
            name: tc.function?.name || '',
            arguments: typeof tc.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments || {})
          }
        }));

        messages.push({
          role: 'assistant',
          content: firstMsg?.content || '',
          tool_calls: sanitizedCalls
        });

        let prefix = '';
        for (const tc of sanitizedCalls) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const name = tc.function.name;
          let args = tc.function.arguments;
          if (typeof args === 'string') {
            try { args = JSON.parse(args); } catch {}
          }

          let toolResult = '';
          if (mcpToolMap[name]) {
            const { server, originalName } = mcpToolMap[name];
            prefix += `*Querying ${server.name} (${originalName})…*\n\n`;
            send('streamChunk', { chunk: prefix, fullText: prefix });
            try {
              const res = await MCPClient.callTool(server, originalName, args || {});
              toolResult = typeof res === 'object' ? JSON.stringify(res, null, 2) : String(res);
            } catch (err) {
              toolResult = `Error executing tool: ${err.message}`;
            }
          } else {
            toolResult = `Unknown tool ${name}`;
          }

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: name,
            content: toolResult
          });
        }
      }
    }

    if (useOpenRouter) {
      const result = await openrouterChat(model, messages, token => {
        full += token;
        send('streamChunk', { chunk: token, fullText: full });
      }, openrouterApiKey, signal);
      fp16Cache.recordCompletion({
        provider,
        model,
        messages,
        assistantText: full,
        cachedTokens: result?.cachedTokens || 0
      });
      send('streamComplete', { text: full });
    } else {
      await ollamaChat(model, messages, token => {
        full += token;
        send('streamChunk', { chunk: token, fullText: full });
      }, signal);
      fp16Cache.recordCompletion({
        provider,
        model,
        messages,
        assistantText: full
      });
      send('streamComplete', { text: full });
    }
  } catch (e) {
    if (signal.aborted || e.name === 'AbortError') {
      send('streamAborted', { text: full });
    } else {
      send('streamError', { error: e.message });
    }
  } finally {
    if (mentionedTabs.length) {
      mentionedTabs.forEach(t => sendTabOverlay(t.id, {
        type: 'hide',
        messageId,
        delayMs: 800
      }));
    }
    activeTasks.delete(messageId);
  }
}

// ── Agentic loop ──────────────────────────────────────────────────────────

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
  const onAbort = () => {
    clearTimeout(timer);
    reject(new DOMException('Aborted', 'AbortError'));
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort);
    resolve();
  }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

function parseAction(text) {
  const s = text.replace(/```[\s\S]*?```/g, '').trim();

  let m;
  m = s.match(/^(?:SCREENSHOT|CAPTURE(?:_SCREENSHOT)?|IMAGE)(?:\s+([\s\S]*))?/im);
  if (m) return { name: 'screenshot', args: { reason: (m[1] || '').trim() } };

  m = s.match(/^CLICK(?:\s+on)?\s+(ref_\d+)/im);
  if (m) return { name: 'click', args: { refId: m[1] } };

  m = s.match(/^TYPE\s+(ref_\d+)\s+([\s\S]+)/im);
  if (m) return { name: 'type', args: { refId: m[1], text: m[2].trim() } };

  m = s.match(/^SCROLL\s+(down|up)/im);
  if (m) return { name: 'scroll', args: { direction: m[1].toLowerCase() } };

  m = s.match(/^KEY\s+(\S+)/im);
  if (m) return { name: 'key', args: { key: m[1] } };

  m = s.match(/^NAVIGATE\s+(https?:\/\/\S+)/im);
  if (m) return { name: 'navigate', args: { url: m[1] } };

  m = s.match(/^DONE\s+([\s\S]+)/im);
  if (m) return { name: 'done', args: { result: m[1].trim() } };

  return null;
}

async function getTree(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { action: 'getTree' });
    if (res?.success) return res.tree;
  } catch {}
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab ? `Page: ${tab.title}\nURL: ${tab.url}\n(Could not read elements — try refreshing)` : '(no tab)';
}

async function captureTabScreenshot(windowId, format = 'jpeg') {
  return new Promise((resolve) => {
    try {
      const opts = format === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 75 };
      chrome.tabs.captureVisibleTab(windowId || null, opts, (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl) {
          console.warn('captureVisibleTab notice:', chrome.runtime.lastError?.message);
          return resolve(null);
        }
        resolve(dataUrl);
      });
    } catch (err) {
      console.warn('captureVisibleTab exception:', err);
      resolve(null);
    }
  });
}

async function waitLoad(tabId, ms = 8000, signal) {
  await sleep(400, signal);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'complete') { await sleep(500, signal); return; }
    await sleep(300, signal);
  }
}

const RICH_UI_PROMPT_GUIDE = `When presenting structured information, you can use these prebuilt UI blocks (only when genuinely helpful):
- Interactive Checklist: \`\`\`ui:checklist\\n{"title":"Steps","items":[{"text":"Item","done":false}]}\\n\`\`\` (or markdown - [ ] lines)
- Extraction Pills: \`\`\`ui:pills\\n{"title":"Extracted","items":[{"label":"Key","value":"Val","tone":"info|success|warning|error"}]}\\n\`\`\` or inline [[pill:Label|Value]]
- Source-Linked Citations: \`\`\`ui:citations\\n[{"id":1,"title":"Title","url":"https://...","snippet":"Quote"}]\\n\`\`\` or inline [[cite:1|Title|https://...]]
- Navigate to Tab: \`\`\`ui:tab\\n{"tabId":123,"title":"Page","url":"https://..."}\\n\`\`\` or inline [[tab:123|Label]] / [[tab:https://...|Label]]
- Comparison Matrix: \`\`\`ui:matrix\\n{"title":"Compare","columns":["Feature","A","B"],"rows":[["Speed","✓","✗"]]}\\n\`\`\` (standard Markdown pipe tables also render as matrices)
- Callout: \`\`\`ui:callout\\n{"type":"info|tip|warning|error|success","title":"Note","body":"..."}\\n\`\`\`
- Key-Value Summary: \`\`\`ui:kv\\n{"title":"Summary","Key":"Value"}\\n\`\`\`
- Quick Action Buttons: \`\`\`ui:actions\\n[{"label":"Follow up","prompt":"..."}]\\n\`\`\``;

const AGENT_TAB_GROUP_TITLE = 'Agent';
const AGENT_TAB_GROUP_COLOR = 'blue';
let cachedAgentGroupId = null;

async function getAgentGroupId(windowId) {
  if (!chrome.tabGroups) return null;

  if (cachedAgentGroupId !== null) {
    try {
      const grp = await chrome.tabGroups.get(cachedAgentGroupId);
      if (grp && (!windowId || grp.windowId === windowId)) {
        return grp.id;
      }
    } catch {
      cachedAgentGroupId = null;
    }
  }

  try {
    const query = windowId ? { title: AGENT_TAB_GROUP_TITLE, windowId } : { title: AGENT_TAB_GROUP_TITLE };
    const groups = await chrome.tabGroups.query(query);
    if (groups && groups.length > 0) {
      cachedAgentGroupId = groups[0].id;
      return cachedAgentGroupId;
    }
  } catch {}

  return null;
}

async function getAgentGroupTabs(groupId) {
  if (groupId === null || groupId === undefined) return [];
  try {
    return await chrome.tabs.query({ groupId });
  } catch {
    return [];
  }
}

async function createAgentTab(url = 'about:blank', windowId = null) {
  const createOpts = { url, active: false };
  if (windowId) createOpts.windowId = windowId;
  const tab = await chrome.tabs.create(createOpts);
  const targetWindowId = tab.windowId || windowId;

  let groupId = await getAgentGroupId(targetWindowId);

  if (chrome.tabs.group) {
    try {
      if (groupId !== null) {
        groupId = await chrome.tabs.group({ groupId, tabIds: [tab.id] });
      } else {
        const groupOpts = { tabIds: [tab.id] };
        if (targetWindowId) groupOpts.createProperties = { windowId: targetWindowId };
        groupId = await chrome.tabs.group(groupOpts);
      }
      if (chrome.tabGroups?.update) {
        await chrome.tabGroups.update(groupId, {
          title: AGENT_TAB_GROUP_TITLE,
          color: AGENT_TAB_GROUP_COLOR,
          collapsed: false
        });
      }
      cachedAgentGroupId = groupId;
    } catch (err) {
      console.warn('Could not group agent tab:', err);
    }
  }

  return { tab, groupId };
}

async function initAgentWorkspaceTab(windowId = null) {
  const existingGroupId = await getAgentGroupId(windowId);
  if (existingGroupId !== null) {
    const groupTabs = await getAgentGroupTabs(existingGroupId);
    const blankTab = groupTabs.find(t => !t.url || t.url === 'about:blank' || t.url === 'chrome://newtab/');
    if (blankTab) {
      return { tab: blankTab, groupId: existingGroupId, reused: true };
    }
  }
  const { tab, groupId } = await createAgentTab('about:blank', windowId);
  return { tab, groupId, reused: false };
}

async function ensureAgentTab(currentTabId, groupId, windowId = null) {
  const activeGroupId = (await getAgentGroupId(windowId)) ?? groupId;
  if (currentTabId) {
    try {
      const tab = await chrome.tabs.get(currentTabId);
      if (tab && (activeGroupId === null || tab.groupId === activeGroupId)) {
        return { tab, groupId: tab.groupId ?? activeGroupId, switched: false };
      }
    } catch {}
  }

  if (activeGroupId !== null) {
    const groupTabs = await getAgentGroupTabs(activeGroupId);
    if (groupTabs.length > 0) {
      return { tab: groupTabs[0], groupId: activeGroupId, switched: true };
    }
  }

  const created = await createAgentTab('about:blank', windowId);
  return { tab: created.tab, groupId: created.groupId, switched: true };
}

async function formatAgentTabsList(groupId, currentTabId) {
  const tabs = await getAgentGroupTabs(groupId);
  if (!tabs.length) return 'No tabs currently in the "Agent" tab group.';
  return tabs.map(t => {
    const marker = t.id === currentTabId ? ' [CURRENT]' : '';
    const title = (t.title || 'Untitled').slice(0, 80);
    const url = t.url || 'about:blank';
    return `- tabId ${t.id}${marker}: "${title}" (${url})`;
  }).join('\n');
}

const agentTools = [
  { type: 'function', function: { name: 'click',      description: 'Click an element on the current agent tab', parameters: { type: 'object', properties: { refId: { type: 'string', description: 'ref ID from page, e.g. ref_3' } }, required: ['refId'] } } },
  { type: 'function', function: { name: 'type',       description: 'Type text into an input or textarea on the current agent tab', parameters: { type: 'object', properties: { refId: { type: 'string' }, text: { type: 'string' } }, required: ['refId', 'text'] } } },
  { type: 'function', function: { name: 'key',        description: 'Press a keyboard key (Enter, Tab, Escape, etc.) on the current agent tab', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } } },
  { type: 'function', function: { name: 'scroll',     description: 'Scroll up or down on the current agent tab', parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } }, required: ['direction'] } } },
  { type: 'function', function: { name: 'navigate',   description: 'Navigate the current agent tab to a URL', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'open_tab',   description: 'Open a new background tab inside the "Agent" tab group at the given URL and switch the agent focus to it without interrupting the user.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'URL to open in the new Agent tab' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'switch_tab', description: 'Switch the agent focus to another tab already open in the "Agent" tab group.', parameters: { type: 'object', properties: { tabId: { type: 'number', description: 'ID of the tab inside the "Agent" tab group' } }, required: ['tabId'] } } },
  { type: 'function', function: { name: 'list_tabs',  description: 'List all tabs currently open inside the "Agent" tab group with their tabId, title, and URL.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'close_tab',  description: 'Close a tab inside the "Agent" tab group. Only tabs belonging to the "Agent" group can be closed.', parameters: { type: 'object', properties: { tabId: { type: 'number', description: 'Optional tabId to close; defaults to the current agent tab' } } } } },
  { type: 'function', function: { name: 'read',       description: 'Read the visible text content of the current agent tab', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'screenshot', description: 'Capture a screenshot of the visible webpage area (only works when the current agent tab is actively visible). Use this during your reasoning step when you need visual context, layout inspection, verifying styling/images/canvas/charts, or when the DOM tree is not enough to solve the problem. If visual context is not needed, do not call this tool and keep using standard DOM actions.', parameters: { type: 'object', properties: { reason: { type: 'string', description: 'Brief reason why visual context is needed' } } } } },
  { type: 'function', function: { name: 'done',       description: 'Task complete — return final answer', parameters: { type: 'object', properties: { result: { type: 'string' } }, required: ['result'] } } }
];

async function callAgentLLM(model, messages, tools = agentTools, signal) {
  const { openrouterEnabled, openrouterApiKey } = await chrome.storage.local.get([
    'openrouterEnabled',
    'openrouterApiKey'
  ]);

  const isOpenRouter = (model && model.includes('/')) || (openrouterEnabled && !model.includes(':'));

  if (isOpenRouter && openrouterApiKey) {
    const sanitizedMessages = messages.map(m => {
      const copy = { role: m.role, content: m.content };
      if (m.tool_calls) copy.tool_calls = m.tool_calls;
      if (m.tool_call_id) copy.tool_call_id = m.tool_call_id;
      if (m.name) copy.name = m.name;
      return copy;
    });

    const cachedMessages = applyOpenRouterCacheControl(model, sanitizedMessages);

    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${openrouterApiKey}`,
        'HTTP-Referer': 'https://localagent-ollama',
        'X-Title': 'LocalAgent Ollama'
      },
      body: JSON.stringify({ model, messages: cachedMessages, tools, stream: false }),
      signal
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.error?.message || `OpenRouter ${r.status}`);
    }
    const data = await r.json();
    const cachedTokens = data.usage?.prompt_tokens_details?.cached_tokens || 0;
    const msg = data.choices?.[0]?.message;
    if (cachedTokens > 0 || msg?.content) {
      fp16Cache.recordCompletion({
        provider: 'openrouter',
        model,
        messages: sanitizedMessages,
        assistantText: msg?.content || '',
        cachedTokens
      });
    }
    return msg;
  } else {
    const sanitizedMessages = messages.map(m => {
      let content = m.content;
      let images = undefined;

      if (Array.isArray(m.content)) {
        content = m.content
          .filter(part => part.type === 'text')
          .map(part => part.text)
          .join('\n');

        const imgParts = m.content
          .filter(part => part.type === 'image_url' && part.image_url?.url)
          .map(part => part.image_url.url.replace(/^data:image\/[a-z]+;base64,/, ''));

        if (imgParts.length) {
          images = imgParts;
        }
      }

      if (m._rawImage && !images) {
        images = [m._rawImage];
      }

      const copy = { role: m.role, content: String(content || '') };
      if (images && images.length) copy.images = images;
      if (m.tool_calls) copy.tool_calls = m.tool_calls;
      if (m.tool_call_id) copy.tool_call_id = m.tool_call_id;
      if (m.name) copy.name = m.name;
      return copy;
    });

    const base = await getOllamaHost();
    const r = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: sanitizedMessages, tools, stream: false, keep_alive: '30m' }),
      signal
    });
    if (!r.ok) throw new Error(ollamaError(r.status));
    const data = await r.json();
    if (data.message?.content) {
      fp16Cache.recordCompletion({
        provider: 'ollama',
        model,
        messages: sanitizedMessages,
        assistantText: data.message.content
      });
    }
    return data.message;
  }
}

async function handleAgentTask(data) {
  const { task, model, messageId, mentionedTabs = [], mentionedMCP = [], history = [] } = data;
  const controller = new AbortController();
  const { signal } = controller;
  activeTasks.set(messageId, controller);

  const isMentionedTabMode = Array.isArray(mentionedTabs) && mentionedTabs.length > 0;
  const isMcpOnlyMode = Array.isArray(mentionedMCP) && mentionedMCP.length > 0 && !isMentionedTabMode;

  const step = (type, content) =>
    chrome.runtime.sendMessage({ action: 'agentStep', messageId, type, content }).catch(() => {});
  const done = text =>
    chrome.runtime.sendMessage({ action: 'agentComplete', messageId, text }).catch(() => {});
  const aborted = () =>
    chrome.runtime.sendMessage({ action: 'agentAborted', messageId }).catch(() => {});

  let overlayTabId = null;

  try {
    const storageData = await chrome.storage.local.get(['maxSteps', 'stepIncrement']);
    let maxSteps = Number(storageData.maxSteps) || 20;
    const defaultIncrement = Number(storageData.stepIncrement) || 10;

    // Build tools including configured MCP servers
    const configuredServers = await MCPClient.getServers().catch(() => []);
    const mcpServersForTask = mentionedMCP.length
      ? configuredServers.filter(srv => mentionedMCP.some(m => m.server.toLowerCase() === (srv.name || '').toLowerCase()))
      : configuredServers;
    const activeMcpServers = mcpServersForTask.length ? mcpServersForTask : configuredServers;

    const dynamicTools = isMcpOnlyMode
      ? [agentTools.find(t => t.function.name === 'done')]
      : [...agentTools];
    const mcpToolMap = {};

    activeMcpServers.forEach(srv => {
      if (srv.tools && srv.tools.length) {
        srv.tools.forEach(t => {
          const cleanName = `mcp_${srv.name}_${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_');
          dynamicTools.push({
            type: 'function',
            function: {
              name: cleanName,
              description: `[MCP: ${srv.name}] ${t.description || t.name}`,
              parameters: t.inputSchema || { type: 'object', properties: {} }
            }
          });
          mcpToolMap[cleanName] = { server: srv, originalName: t.name };
          mcpToolMap[t.name] = { server: srv, originalName: t.name };
          mcpToolMap[t.name.replace(/-/g, '_')] = { server: srv, originalName: t.name };
        });
      }
    });

    const dateStamp = fp16Cache.getStableDateStamp();
    await fp16Cache.ensureLoaded();

    let agentTabId = null;
    let agentGroupId = null;
    let agentWindowId = null;
    let hasTabGroup = false;
    const allowedMentionedIds = new Set(isMentionedTabMode ? mentionedTabs.map(t => Number(t.id)).filter(Boolean) : []);

    const updateOverlay = (status, extra = {}) => {
      if (isMcpOnlyMode || !agentTabId) return;
      if (agentTabId !== overlayTabId) {
        if (overlayTabId) sendTabOverlay(overlayTabId, { type: 'hide', messageId, delayMs: 0 });
        overlayTabId = agentTabId;
      }
      sendTabOverlay(overlayTabId, {
        type: 'show',
        mode: 'agent',
        messageId,
        status,
        paused: false,
        suggestedIncrement: defaultIncrement,
        ...extra
      });
    };

    const ensureTargetTab = async () => {
      if (hasTabGroup || !isMentionedTabMode) {
        const ensured = await ensureAgentTab(agentTabId, agentGroupId, agentWindowId);
        agentTabId = ensured.tab.id;
        agentGroupId = ensured.groupId;
        hasTabGroup = agentGroupId !== null;
        return ensured.tab;
      }
      const tab = await chrome.tabs.get(agentTabId).catch(() => null);
      if (tab) return tab;
      throw new Error(`Mentioned tab #${agentTabId} is no longer open.`);
    };

    const requestTabGroupPermission = async (targetUrl) => {
      step('thinking', `Requesting permission to open a new tab in "${AGENT_TAB_GROUP_TITLE}" tab group…`);
      updateOverlay('Needs permission to open tab', { paused: true });
      chrome.runtime.sendMessage({
        action: 'agentTabGroupPermission',
        messageId,
        url: targetUrl
      }).catch(() => {});

      const decision = await new Promise(resolve => {
        pendingAgentDecisions[messageId] = resolve;
      });
      if (signal.aborted || decision?.aborted) {
        return { aborted: true, allowed: false };
      }
      return { aborted: false, allowed: decision?.decision === 'allow' };
    };

    let systemPrompt = '';
    let taskPrompt = '';

    if (isMcpOnlyMode) {
      const serverNames = activeMcpServers.map(s => s.name).join(', ') || 'MCP';
      step('action', `Running in MCP-only mode (${serverNames}) — no tab group created`);
      systemPrompt = `You are a helpful tool-using assistant. Current date: ${dateStamp}.
This request targets external MCP tool(s) (${serverNames}). Do NOT attempt browser automation or ask to open tabs.
Use the available MCP tool functions to complete the task, then present your final answer clearly or call done(result).
${RICH_UI_PROMPT_GUIDE}`;
      taskPrompt = `TASK: ${task}`;
    } else if (isMentionedTabMode) {
      const firstMention = mentionedTabs[0];
      const existingTab = await chrome.tabs.get(Number(firstMention.id)).catch(() => null);
      if (!existingTab?.id) {
        done(`Could not access mentioned tab "${firstMention.title || firstMention.id}".`);
        return;
      }
      agentTabId = existingTab.id;
      agentWindowId = existingTab.windowId || null;
      hasTabGroup = false;
      overlayTabId = agentTabId;
      updateOverlay('Agent working…');
      step('action', `Handling mentioned tab #${agentTabId} ("${String(existingTab.title || '').slice(0, 40)}") — no tab group created`);

      const tree = await getTree(agentTabId);
      if (signal.aborted) { aborted(); return; }
      const snippet = tree.length > 3500 ? tree.slice(0, 3500) + '\n…[truncated]' : tree;
      const mentionedList = mentionedTabs
        .map(t => `- tabId ${t.id}${Number(t.id) === agentTabId ? ' [CURRENT]' : ''}: "${String(t.title || 'Untitled').slice(0, 80)}" (${t.url || ''})`)
        .join('\n');

      systemPrompt = `You are a helpful browser automation and tool-using agent. Current date: ${dateStamp}.
The user directed you to an existing tab (@mention). Operate directly on that tab without creating a tab group.
If you genuinely need to open a NEW tab, call 'open_tab(url)' — the harness will ask the user for permission before creating an "${AGENT_TAB_GROUP_TITLE}" tab group.
All DOM actions (click, type, read, navigate, scroll, key, screenshot) apply to your currently targeted tab.
In your reasoning step, if you need visual context (e.g. to inspect charts, canvas, layout, visual elements, or when the DOM tree is insufficient), call 'screenshot' (only available if the tab is actively visible).
When finished, return the final answer clearly or call done(result).
${RICH_UI_PROMPT_GUIDE}`;
      taskPrompt = `TASK: ${task}\n\nMENTIONED TABS:\n${mentionedList}\n\nCURRENT TAB (tabId ${agentTabId}):\n${snippet}`;
    } else {
      const [currentWinTab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      const lastFocusedWin = !currentWinTab?.windowId ? await chrome.windows.getLastFocused().catch(() => null) : null;
      const targetWindowId = currentWinTab?.windowId || lastFocusedWin?.id || null;

      const workspace = await initAgentWorkspaceTab(targetWindowId);
      agentTabId = workspace.tab?.id;
      agentGroupId = workspace.groupId;
      agentWindowId = workspace.tab?.windowId || targetWindowId;
      hasTabGroup = agentGroupId !== null;
      if (!agentTabId) { done('Could not create a tab in the "Agent" tab group.'); return; }

      overlayTabId = agentTabId;
      updateOverlay('Agent working…');

      step(
        'action',
        workspace.reused
          ? `Using "${AGENT_TAB_GROUP_TITLE}" tab group (tab #${agentTabId}) — your active tab is untouched`
          : `Created tab #${agentTabId} in "${AGENT_TAB_GROUP_TITLE}" tab group — your active tab is untouched`
      );

      const tree = await getTree(agentTabId);
      if (signal.aborted) { aborted(); return; }
      const snippet = tree.length > 3500 ? tree.slice(0, 3500) + '\n…[truncated]' : tree;
      const initialTabsList = await formatAgentTabsList(agentGroupId, agentTabId);

      systemPrompt = `You are a helpful browser automation and tool-using agent. Current date: ${dateStamp}.
You operate inside a dedicated Chrome tab group named "${AGENT_TAB_GROUP_TITLE}" using background tabs so the user can continue working in their own tabs uninterrupted.
Never assume you are on the user's active tab — use 'open_tab(url)' to open new pages or 'navigate(url)' to navigate your current agent tab.
You can open and work across multiple tabs in the "${AGENT_TAB_GROUP_TITLE}" tab group:
- 'open_tab(url)': open a new background tab inside the "${AGENT_TAB_GROUP_TITLE}" group and focus the agent on it
- 'list_tabs()': list all tabs currently open in the "${AGENT_TAB_GROUP_TITLE}" group
- 'switch_tab(tabId)': switch the agent's focus to another tab in the "${AGENT_TAB_GROUP_TITLE}" group
- 'close_tab(tabId)': close a tab inside the "${AGENT_TAB_GROUP_TITLE}" group (only Agent group tabs can be closed)
All DOM actions (click, type, read, navigate, scroll, key, screenshot) apply to your currently targeted agent tab.
In your reasoning step, if you need visual context (e.g. to inspect charts, canvas, layout, visual elements, or when the DOM tree is insufficient to solve the problem), you can call the 'screenshot' tool to request an image of the site (note: screenshots are only available if the agent tab is actively visible). If visual context is not needed, keep to the standard DOM loop without taking a screenshot.
When invoking tools, call the tool functions with appropriate parameters. Once you have the requested information or the task is finished, return the final answer clearly or call done(result).
${RICH_UI_PROMPT_GUIDE}`;
      taskPrompt = `TASK: ${task}\n\nAGENT GROUP TABS:\n${initialTabsList}\n\nCURRENT AGENT TAB (tabId ${agentTabId}):\n${snippet}`;
    }

    const messages = [{ role: 'system', content: systemPrompt }];
    fp16Cache.storeMessage('system', systemPrompt);
    for (const h of history) {
      if (h?.text) {
        const role = h.role === 'user' ? 'user' : 'assistant';
        messages.push({ role, content: h.text });
        fp16Cache.storeMessage(role, h.text);
      }
    }
    messages.push({ role: 'user', content: taskPrompt });
    fp16Cache.storeMessage('user', taskPrompt);

    let i = 1;
    while (true) {
      if (signal.aborted) { aborted(); return; }

      // Check if maxSteps limit reached — ask user rather than auto-terminating!
      if (i > maxSteps) {
        step('thinking', `Reached step limit (${maxSteps} steps).`);
        updateOverlay(`Max steps (${maxSteps}) reached`, { paused: true, suggestedIncrement: defaultIncrement });
        chrome.runtime.sendMessage({
          action: 'agentMaxStepsReached',
          messageId,
          currentSteps: i - 1,
          maxSteps,
          suggestedIncrement: defaultIncrement
        }).catch(() => {});

        const userChoice = await new Promise(resolve => {
          pendingAgentDecisions[messageId] = resolve;
        });

        if (signal.aborted || userChoice?.aborted) {
          aborted();
          return;
        }

        if (!userChoice || userChoice.decision !== 'continue') {
          done(`Task ended after ${i - 1} steps.`);
          return;
        }

        const added = Number(userChoice.additionalSteps) || defaultIncrement;
        maxSteps += added;
        step('action', `Authorized +${added} more steps (limit now ${maxSteps}).`);
        updateOverlay(`Step ${i}/${maxSteps}…`);
      }

      // Inject any user redirect messages sent from the in-page overlay pill
      const redirects = pendingRedirects.get(messageId);
      if (redirects?.length) {
        pendingRedirects.delete(messageId);
        for (const rText of redirects) {
          messages.push({
            role: 'user',
            content: `[USER REDIRECT]: ${rText}\nPlease adjust your current plan immediately to follow this instruction.`
          });
          step('action', `Applied redirect: "${rText}"`);
        }
      }

      step('thinking', `Step ${i} of ${maxSteps}…`);
      updateOverlay(`Step ${i}/${maxSteps}…`);

      let msg;
      try {
        msg = await callAgentLLM(model, messages, dynamicTools, signal);
      } catch (e) {
        if (signal.aborted || e.name === 'AbortError') {
          aborted();
          return;
        }
        step('error', `Model error: ${e.message}`);
        done('Agent stopped due to an error.');
        return;
      }

      if (signal.aborted) { aborted(); return; }

      let toolCalls = msg?.tool_calls;

      // Support models that output text <tool_call>... tags instead of structured tool_calls
      if (!toolCalls?.length && msg?.content) {
        const extracted = extractTextToolCalls(msg.content, mcpToolMap);
        if (extracted.length) {
          toolCalls = extracted;
        }
      }

      if (!toolCalls?.length) {
        const content = msg?.content?.trim() || '';
        const action = parseAction(content);
        if (action?.name === 'done') { done(action.args.result); return; }
        done(content || 'Task complete.');
        return;
      }

      // Ensure every tool call has a non-empty string tool_call_id
      const sanitizedToolCalls = toolCalls.map((tc, idx) => ({
        id: tc.id && String(tc.id).trim() ? String(tc.id) : `call_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
        type: tc.type || 'function',
        function: {
          name: tc.function?.name || '',
          arguments: typeof tc.function?.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function?.arguments || {})
        }
      }));

      messages.push({
        role: 'assistant',
        content: msg.content || '',
        tool_calls: sanitizedToolCalls
      });

      for (const tc of sanitizedToolCalls) {
        if (signal.aborted) { aborted(); return; }

        const name = tc.function.name;
        let args = tc.function.arguments;
        if (typeof args === 'string') {
          try { args = JSON.parse(args); } catch {}
        }

        if (name === 'done') { done(args.result); return; }

        if (name === 'screenshot' || name === 'capture_screenshot' || name === 'take_screenshot') {
          const reasonMsg = args?.reason ? ` (${args.reason})` : '';
          step('action', `Capturing webpage screenshot for visual reasoning${reasonMsg}`);

          const ensured = await ensureAgentTab(agentTabId, agentGroupId, agentWindowId);
          agentTabId = ensured.tab.id;
          agentGroupId = ensured.groupId;
          const currentTab = ensured.tab;

          if (!currentTab.active) {
            step('action', `Tab #${agentTabId} is running in background — skipping screenshot to avoid interrupting you`);
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: name,
              content: `Screenshot unavailable because agent tab #${agentTabId} is in the background so the user can keep working in their own tab. Continue using DOM actions (read, click, type, etc.).`
            });
            continue;
          }

          const winId = currentTab.windowId || agentWindowId || (await chrome.windows.getLastFocused().catch(() => null))?.id;
          const dataUrl = await captureTabScreenshot(winId);
          if (signal.aborted) { aborted(); return; }

          if (dataUrl) {
            const toolResult = 'Screenshot captured successfully. Visual snapshot of the page attached.';
            step('action', 'Screenshot captured — visual context added to reasoning');
            chrome.runtime.sendMessage({
              action: 'agentScreenshot',
              messageId,
              dataUrl
            }).catch(() => {});

            const newTree = await getTree(agentTabId);
            if (signal.aborted) { aborted(); return; }
            const newSnippet = newTree.length > 3000 ? newTree.slice(0, 3000) + '\n…[truncated]' : newTree;

            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: name,
              content: toolResult
            });

            messages.push({
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `[Visual Screenshot of Webpage Attached]\nTab: #${agentTabId}\nURL: ${currentTab.url || ''}\nVisual snapshot provided below.\n\nCurrent DOM Tree:\n${newSnippet}`
                },
                {
                  type: 'image_url',
                  image_url: {
                    url: dataUrl
                  }
                }
              ],
              _rawImage: dataUrl.replace(/^data:image\/[a-z]+;base64,/, '')
            });
            continue;
          } else {
            step('error', 'Screenshot capture failed; falling back to DOM tree');
          }
        }

        let toolResult = '';
        let isMcp = false;
        let skipTree = false;
        try {
          if (mcpToolMap[name]) {
            isMcp = true;
            const { server, originalName } = mcpToolMap[name];
            step('action', `[MCP ${server.name}] ${originalName}(${JSON.stringify(args || {})})`);
            const res = await MCPClient.callTool(server, originalName, args || {});
            toolResult = typeof res === 'object' ? JSON.stringify(res, null, 2) : String(res);
          } else if (name === 'open_tab') {
            const targetUrl = args?.url || 'about:blank';
            if (isMentionedTabMode && !hasTabGroup) {
              const perm = await requestTabGroupPermission(targetUrl);
              if (perm.aborted) { aborted(); return; }
              if (!perm.allowed) {
                step('action', `Permission denied to open new tab (${String(targetUrl).slice(0, 50)})`);
                updateOverlay(`Step ${i}/${maxSteps}…`);
                toolResult = `Permission denied by user: do not open a new tab or tab group. Continue working only in the @-mentioned tab(s).`;
                skipTree = true;
              } else {
                step('action', `Permission granted — opening "${AGENT_TAB_GROUP_TITLE}" tab group for ${String(targetUrl).slice(0, 50)}`);
                const created = await createAgentTab(targetUrl, agentWindowId);
                agentTabId = created.tab.id;
                agentGroupId = created.groupId;
                hasTabGroup = agentGroupId !== null;
                updateOverlay(`Step ${i}/${maxSteps}…`);
                if (targetUrl && targetUrl !== 'about:blank') {
                  await waitLoad(agentTabId, 8000, signal);
                }
                const tabsList = await formatAgentTabsList(agentGroupId, agentTabId);
                toolResult = `Permission granted. Opened new tab #${agentTabId} in "${AGENT_TAB_GROUP_TITLE}" tab group and switched agent focus to it.\n\nAgent group tabs:\n${tabsList}`;
              }
            } else {
              step('action', `Open new tab in "${AGENT_TAB_GROUP_TITLE}" group: ${String(targetUrl).slice(0, 60)}`);
              const created = await createAgentTab(targetUrl, agentWindowId);
              agentTabId = created.tab.id;
              agentGroupId = created.groupId;
              hasTabGroup = agentGroupId !== null;
              if (targetUrl && targetUrl !== 'about:blank') {
                await waitLoad(agentTabId, 8000, signal);
              }
              const tabsList = await formatAgentTabsList(agentGroupId, agentTabId);
              toolResult = `Opened new tab #${agentTabId} in "${AGENT_TAB_GROUP_TITLE}" tab group and switched agent focus to it.\n\nAgent group tabs:\n${tabsList}`;
            }
          } else if (name === 'switch_tab') {
            const targetId = Number(args?.tabId);
            if (!hasTabGroup && isMentionedTabMode) {
              if (!allowedMentionedIds.has(targetId)) {
                step('error', `Tab #${targetId} was not @-mentioned`);
                toolResult = `Error: tabId ${targetId} is not in the @-mentioned tabs.`;
                skipTree = true;
              } else {
                agentTabId = targetId;
                step('action', `Switched focus to mentioned tab #${agentTabId}`);
                toolResult = `Switched focus to mentioned tab #${agentTabId}.`;
              }
            } else {
              const activeGroupId = (await getAgentGroupId(agentWindowId)) ?? agentGroupId;
              const groupTabs = await getAgentGroupTabs(activeGroupId);
              const targetTab = groupTabs.find(t => t.id === targetId) || (allowedMentionedIds.has(targetId) ? await chrome.tabs.get(targetId).catch(() => null) : null);
              if (!targetTab) {
                step('error', `Tab #${targetId} is not in the "${AGENT_TAB_GROUP_TITLE}" tab group`);
                const tabsList = await formatAgentTabsList(activeGroupId, agentTabId);
                toolResult = `Error: tabId ${targetId} does not belong to the "${AGENT_TAB_GROUP_TITLE}" tab group. You may only interact with tabs in the "${AGENT_TAB_GROUP_TITLE}" group.\n\nAvailable agent tabs:\n${tabsList}`;
                skipTree = true;
              } else {
                agentTabId = targetTab.id;
                agentGroupId = targetTab.groupId ?? activeGroupId;
                step('action', `Switched agent focus to tab #${agentTabId} (${String(targetTab.title || targetTab.url || '').slice(0, 50)})`);
                toolResult = `Switched agent focus to tab #${agentTabId}.`;
              }
            }
          } else if (name === 'list_tabs') {
            if (!hasTabGroup && isMentionedTabMode) {
              step('action', 'List @-mentioned tabs');
              toolResult = `Mentioned tabs:\n` + mentionedTabs.map(t => `- tabId ${t.id}${Number(t.id) === agentTabId ? ' [CURRENT]' : ''}: "${t.title || 'Untitled'}" (${t.url || ''})`).join('\n');
              skipTree = true;
            } else {
              const activeGroupId = (await getAgentGroupId(agentWindowId)) ?? agentGroupId;
              agentGroupId = activeGroupId;
              step('action', `List tabs in "${AGENT_TAB_GROUP_TITLE}" group`);
              const tabsList = await formatAgentTabsList(agentGroupId, agentTabId);
              toolResult = `Tabs in "${AGENT_TAB_GROUP_TITLE}" tab group:\n${tabsList}`;
              skipTree = true;
            }
          } else if (name === 'close_tab') {
            if (!hasTabGroup && isMentionedTabMode) {
              toolResult = `Cannot close a user's @-mentioned tab.`;
              skipTree = true;
            } else {
              const activeGroupId = (await getAgentGroupId(agentWindowId)) ?? agentGroupId;
              agentGroupId = activeGroupId;
              const groupTabs = await getAgentGroupTabs(agentGroupId);
              const targetId = args?.tabId ? Number(args.tabId) : agentTabId;
              const targetTab = groupTabs.find(t => t.id === targetId);
              if (!targetTab) {
                step('error', `Cannot close tab #${targetId} — not in "${AGENT_TAB_GROUP_TITLE}" group`);
                toolResult = `Error: tabId ${targetId} is not in the "${AGENT_TAB_GROUP_TITLE}" tab group.`;
                skipTree = true;
              } else {
                step('action', `Closing agent tab #${targetId}`);
                await chrome.tabs.remove(targetId);
                if (targetId === agentTabId) {
                  const remaining = groupTabs.filter(t => t.id !== targetId);
                  if (remaining.length > 0) {
                    agentTabId = remaining[0].id;
                    toolResult = `Closed tab #${targetId}. Switched agent focus to tab #${agentTabId}.`;
                  } else {
                    const fresh = await createAgentTab('about:blank', agentWindowId);
                    agentTabId = fresh.tab.id;
                    agentGroupId = fresh.groupId;
                    toolResult = `Closed tab #${targetId}. Created fresh tab #${agentTabId} in "${AGENT_TAB_GROUP_TITLE}" group.`;
                  }
                } else {
                  toolResult = `Closed tab #${targetId}. Current agent tab remains #${agentTabId}.`;
                }
              }
            }
          } else if (name === 'navigate') {
            await ensureTargetTab();
            step('action', `Navigate tab #${agentTabId} to ${String(args.url || '').slice(0, 50)}`);
            await chrome.tabs.update(agentTabId, { url: args.url });
            await waitLoad(agentTabId, 8000, signal);
            toolResult = `Navigated tab #${agentTabId}.`;
          } else if (name === 'read') {
            await ensureTargetTab();
            step('action', `Read visible page content (tab #${agentTabId})`);
            const text = await extractTab(agentTabId);
            toolResult = text;
          } else {
            await ensureTargetTab();
            const desc = {
              click:    `Click ${args.refId} (tab #${agentTabId})`,
              type:     `Type "${String(args.text || '').slice(0, 40)}" into ${args.refId} (tab #${agentTabId})`,
              key:      `Press ${args.key} (tab #${agentTabId})`,
              scroll:   `Scroll ${args.direction} (tab #${agentTabId})`
            }[name] || name;
            step('action', desc);

            const result = await chrome.tabs.sendMessage(agentTabId, { action: 'executeTool', tool: name, args });
            if (result?.success === false) {
              step('error', result.error);
              toolResult = `Error: ${result.error}`;
            } else {
              toolResult = 'Action completed.';
              await sleep(1500, signal);
            }
          }
        } catch (e) {
          if (signal.aborted || e.name === 'AbortError') {
            aborted();
            return;
          }
          step('error', `Action failed: ${e.message}`);
          toolResult = `Error: ${e.message}`;
        }

        if (signal.aborted) { aborted(); return; }

        let toolMessageContent = toolResult;
        if (!isMcp && !skipTree) {
          const newTree = await getTree(agentTabId);
          if (signal.aborted) { aborted(); return; }
          const newSnippet = newTree.length > 3000 ? newTree.slice(0, 3000) + '\n…[truncated]' : newTree;
          toolMessageContent = `${toolResult}\n\nUpdated page (tabId ${agentTabId}):\n${newSnippet}`;
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: name,
          content: toolMessageContent
        });
      }

      i++;
    }
  } finally {
    if (typeof overlayTabId !== 'undefined' && overlayTabId) {
      sendTabOverlay(overlayTabId, {
        type: 'hide',
        messageId,
        status: signal.aborted ? 'Stopped' : 'Done',
        delayMs: signal.aborted ? 700 : 1400
      });
    }
    pendingRedirects.delete(messageId);
    delete pendingAgentDecisions[messageId];
    activeTasks.delete(messageId);
  }
}

// ── AgentOS Background Scheduler ─────────────────────────────────────────

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name.startsWith('agentos_')) {
      const agentId = alarm.name.slice('agentos_'.length);
      AgentOS.executeAgent(agentId, 'scheduled', {
        callAgentLLM,
        extractTextToolCalls,
        MCPClient,
        fp16Cache
      }).catch(console.error);
    }
  });
}

chrome.runtime.onStartup?.addListener(() => {
  AgentOS.syncAlarms().catch(console.error);
});

AgentOS.syncAlarms().catch(console.error);

// ── Open side panel on icon click ────────────────────────────────────────

chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
});

console.log('[Local-Agent Ollama] background ready');
