// Local-Agent Ollama — side panel

const chat             = document.getElementById('chat');
const input            = document.getElementById('input');
const sendBtn          = document.getElementById('send-btn');
const modelSelect      = document.getElementById('model-select');
const statusDot        = document.getElementById('status-dot');
const statusText       = document.getElementById('status-text');
const agentBtn         = document.getElementById('agent-btn');
const agentBtnText     = document.getElementById('agent-btn-text');
const autocomplete     = document.getElementById('autocomplete');
const autocompleteList = document.getElementById('autocomplete-list');

// Minimalist redesign elements
const modelShelf       = document.getElementById('model-shelf');
const modelPopover     = document.getElementById('model-popover');
const currentModelName = document.getElementById('current-model-name');
const modelList        = document.getElementById('model-list');
const modelCountBadge  = document.getElementById('model-count-badge');
const refreshModelsBtn = document.getElementById('refresh-models-btn');
const settingsBtn      = document.getElementById('settings-btn');
const sidebarBtn       = document.getElementById('sidebar-btn');
const chatSidebar      = document.getElementById('chat-sidebar');
const chatSidebarBackdrop = document.getElementById('chat-sidebar-backdrop');
const chatSidebarList  = document.getElementById('chat-sidebar-list');
const sidebarCloseBtn  = document.getElementById('sidebar-close-btn');
const sidebarNewChatBtn = document.getElementById('sidebar-new-chat-btn');
const openFullscreenBtn = document.getElementById('open-fullscreen-btn');
const appEl            = document.querySelector('.app');
const isFullscreen     = new URLSearchParams(window.location.search).get('fullscreen') === '1';
const micBlockedBanner      = document.getElementById('mic-blocked-banner');
const sidepanelUnlockMicBtn = document.getElementById('sidepanel-unlock-mic-btn');
const dismissMicBannerBtn   = document.getElementById('dismiss-mic-banner-btn');

let history       = [];     // { role, text, timestamp }
let chats         = [];     // { id, title, createdAt, updatedAt, messages }
let currentChatId = null;
let allTabs       = [];
let selectedModel = null;
let isLoading     = false;
let agentMode     = false;
let tabIdx        = -1;
let activeStreams = {};     // messageId -> { loadingEl, el, text, resolve, reject }
let activeAgents  = {};     // messageId -> { card, stepsEl, headerEl, spinnerEl }
let isRecording   = false;
let speechRec     = null;
let savedRange    = null;

// AgentOS / Errands state
let workspaceMode = 'chat'; // 'chat' | 'errands'
let errandAgents = [];
let selectedErrandAgentId = null;
let selectedErrandTab = 'chat';
let selectedErrandMcp = new Set();

const modeChatBtn          = document.getElementById('mode-chat-btn');
const modeErrandsBtn       = document.getElementById('mode-errands-btn');
const errandsView          = document.getElementById('errands-view');
const errandsDirectory     = document.getElementById('errands-directory');
const errandsWorkspace     = document.getElementById('errands-workspace');
const errandsStats         = document.getElementById('errands-stats');
const errandsSearch        = document.getElementById('errands-search');
const errandsAgentList     = document.getElementById('errands-agent-list');
const wsBackBtn            = document.getElementById('ws-back-btn');
const wsAgentName          = document.getElementById('ws-agent-name');
const wsAgentStatus        = document.getElementById('ws-agent-status');
const wsRunBtn             = document.getElementById('ws-run-btn');
const wsPauseBtn           = document.getElementById('ws-pause-btn');
const wsPanelChat          = document.getElementById('ws-panel-chat');
const wsPanelTasks         = document.getElementById('ws-panel-tasks');
const wsPanelActivity      = document.getElementById('ws-panel-activity');
const wsPanelMemory        = document.getElementById('ws-panel-memory');
const composerGroup        = document.getElementById('composer-group');
const errandsConfigShelf   = document.getElementById('errands-config-shelf');
const errandsShelfToggle   = document.getElementById('errands-shelf-toggle');
const errandsShelfBody     = document.getElementById('errands-shelf-body');
const errandsShelfSummary  = document.getElementById('errands-shelf-summary');
const errandScheduleType   = document.getElementById('errand-schedule-type');
const errandTimeField      = document.getElementById('errand-time-field');
const errandScheduleTime   = document.getElementById('errand-schedule-time');
const errandDatetimeField  = document.getElementById('errand-datetime-field');
const errandScheduleDatetime = document.getElementById('errand-schedule-datetime');
const errandMonthdayField  = document.getElementById('errand-monthday-field');
const errandMonthday       = document.getElementById('errand-monthday');
const errandRepeaterField  = document.getElementById('errand-repeater-field');
const errandRepeaterMins   = document.getElementById('errand-repeater-mins');
const errandRepeaterCustomField = document.getElementById('errand-repeater-custom-field');
const errandRepeaterCustom = document.getElementById('errand-repeater-custom');
const errandWeekdaysField  = document.getElementById('errand-weekdays-field');
const errandWeekdays       = document.getElementById('errand-weekdays');
const errandAgentName      = document.getElementById('errand-agent-name');
const errandAutonomy       = document.getElementById('errand-autonomy');
const errandMaxSteps       = document.getElementById('errand-max-steps');
const errandTemperature    = document.getElementById('errand-temperature');
const errandMemoryEnabled  = document.getElementById('errand-memory-enabled');
const errandBrowserAccess  = document.getElementById('errand-browser-access');
const errandsMcpList       = document.getElementById('errands-mcp-list');

const SEND_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>`;
const STOP_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`;

// ── Utilities ─────────────────────────────────────────────────────────────

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function ts(ms) {
  return new Date(ms).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' });
}

function scrollBottom() {
  chat.scrollTop = chat.scrollHeight;
}

// ── Prebuilt Rich UI Components & Markdown ────────────────────────────────

function safeHref(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return esc(s);
  return '';
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function parseJsonSafe(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

function renderChecklistUI(raw) {
  let title = '';
  let items = [];
  const data = parseJsonSafe(raw);
  if (data && typeof data === 'object') {
    if (Array.isArray(data)) {
      items = data.map(it => typeof it === 'string'
        ? { text: it, done: false }
        : { text: String(it.text || it.label || it.title || ''), done: Boolean(it.done || it.checked) });
    } else {
      title = String(data.title || '');
      const list = Array.isArray(data.items) ? data.items : [];
      items = list.map(it => typeof it === 'string'
        ? { text: it, done: false }
        : { text: String(it.text || it.label || it.title || ''), done: Boolean(it.done || it.checked) });
    }
  } else {
    raw.split('\n').forEach(line => {
      const t = line.trim();
      if (!t) return;
      const m = t.match(/^(?:[-*]\s*)?\[([ xX])\]\s*(.+)$/);
      if (m) {
        items.push({ done: m[1].toLowerCase() === 'x', text: m[2].trim() });
      } else if (/^#\s+/.test(t) && !title) {
        title = t.replace(/^#\s+/, '').trim();
      } else {
        items.push({ done: false, text: t.replace(/^[-*]\s*/, '') });
      }
    });
  }

  items = items.filter(it => it.text);
  if (!items.length) return `<pre><code>${esc(raw)}</code></pre>`;
  const doneCount = items.filter(it => it.done).length;
  const pct = Math.round((doneCount / items.length) * 100);

  const itemsHtml = items.map(it => `
    <label class="ui-check-item${it.done ? ' is-done' : ''}">
      <input type="checkbox" class="ui-check-input"${it.done ? ' checked' : ''}/>
      <span class="ui-check-box" aria-hidden="true"></span>
      <span class="ui-check-label">${esc(it.text)}</span>
    </label>`).join('');

  return `<div class="ui-widget ui-checklist" data-total="${items.length}">
    <div class="ui-checklist-header">
      <span class="ui-checklist-title">${esc(title || 'Checklist')}</span>
      <span class="ui-checklist-count">${doneCount}/${items.length}</span>
    </div>
    <div class="ui-checklist-bar"><div class="ui-checklist-fill" style="width:${pct}%"></div></div>
    <div class="ui-checklist-items">${itemsHtml}</div>
  </div>`;
}

function renderPillsUI(raw) {
  let title = '';
  let pills = [];
  const data = parseJsonSafe(raw);
  if (data && typeof data === 'object') {
    if (Array.isArray(data)) {
      pills = data.map(p => typeof p === 'string'
        ? { label: '', value: p }
        : { label: String(p.label || p.key || ''), value: String(p.value ?? p.text ?? ''), tone: String(p.tone || '') });
    } else {
      title = String(data.title || '');
      const list = Array.isArray(data.items) ? data.items : Object.entries(data.values || data).filter(([k]) => k !== 'title').map(([k, v]) => ({ label: k, value: String(v) }));
      pills = list.map(p => typeof p === 'string'
        ? { label: '', value: p }
        : { label: String(p.label || p.key || ''), value: String(p.value ?? p.text ?? ''), tone: String(p.tone || '') });
    }
  } else {
    raw.split('\n').forEach(line => {
      const t = line.trim().replace(/^[-*]\s*/, '');
      if (!t) return;
      const idx = t.indexOf(':');
      if (idx > 0 && idx < 40) {
        pills.push({ label: t.slice(0, idx).trim(), value: t.slice(idx + 1).trim() });
      } else {
        pills.push({ label: '', value: t });
      }
    });
  }

  pills = pills.filter(p => p.value || p.label);
  if (!pills.length) return `<pre><code>${esc(raw)}</code></pre>`;

  const pillsHtml = pills.map(p => {
    const toneClass = /^(ok|good|success|green|info|blue|warn|warning|amber|error|danger|red)$/i.test(p.tone || '')
      ? ` tone-${p.tone.toLowerCase()}`
      : '';
    const copyVal = p.value || p.label;
    return `<button type="button" class="ui-pill${toneClass}" data-copy="${esc(copyVal)}" title="Click to copy">
      ${p.label ? `<span class="ui-pill-label">${esc(p.label)}</span>` : ''}
      <span class="ui-pill-value">${esc(p.value || p.label)}</span>
    </button>`;
  }).join('');

  return `<div class="ui-widget ui-pills-wrap">
    ${title ? `<div class="ui-widget-title">${esc(title)}</div>` : ''}
    <div class="ui-pills">${pillsHtml}</div>
  </div>`;
}

function renderCitationsUI(raw) {
  let citations = [];
  const data = parseJsonSafe(raw);
  if (Array.isArray(data)) {
    citations = data;
  } else if (data && Array.isArray(data.sources || data.citations || data.items)) {
    citations = data.sources || data.citations || data.items;
  } else {
    raw.split('\n').forEach(line => {
      const t = line.trim().replace(/^[-*]\s*/, '');
      if (!t) return;
      const parts = t.split('|').map(s => s.trim());
      if (parts.length >= 2) {
        citations.push({ title: parts[0], url: parts[1], snippet: parts[2] || '' });
      } else if (/^https?:\/\//i.test(t)) {
        citations.push({ title: getDomain(t) || t, url: t });
      }
    });
  }

  if (!citations.length) return `<pre><code>${esc(raw)}</code></pre>`;

  const cardsHtml = citations.map((c, idx) => {
    const href = safeHref(c.url || c.href || '');
    const label = esc(c.title || c.label || getDomain(c.url) || `Source ${idx + 1}`);
    const domain = esc(c.domain || getDomain(c.url || c.href || ''));
    const num = esc(c.id ?? idx + 1);
    const snippet = c.snippet ? `<div class="ui-cite-snippet">${esc(c.snippet)}</div>` : '';
    const inner = `
      <span class="ui-cite-num">${num}</span>
      <span class="ui-cite-body">
        <span class="ui-cite-title">${label}</span>
        ${domain ? `<span class="ui-cite-domain">${domain}</span>` : ''}
        ${snippet}
      </span>`;
    return href
      ? `<a class="ui-cite-card" href="${href}" target="_blank" rel="noopener noreferrer">${inner}</a>`
      : `<div class="ui-cite-card">${inner}</div>`;
  }).join('');

  return `<div class="ui-widget ui-citations">${cardsHtml}</div>`;
}

function renderTabLinksUI(raw) {
  let tabs = [];
  const data = parseJsonSafe(raw);
  if (Array.isArray(data)) {
    tabs = data;
  } else if (data && typeof data === 'object') {
    tabs = Array.isArray(data.tabs) ? data.tabs : [data];
  } else {
    raw.split('\n').forEach(line => {
      const t = line.trim().replace(/^[-*]\s*/, '');
      if (!t) return;
      const parts = t.split('|').map(s => s.trim());
      if (parts.length >= 2) {
        const isNum = /^\d+$/.test(parts[0]);
        tabs.push(isNum ? { tabId: Number(parts[0]), title: parts[1], url: parts[2] || '' } : { title: parts[0], url: parts[1] });
      } else if (/^https?:\/\//i.test(t)) {
        tabs.push({ title: getDomain(t) || t, url: t });
      }
    });
  }

  if (!tabs.length) return `<pre><code>${esc(raw)}</code></pre>`;

  const btnsHtml = tabs.map(t => {
    const tabIdAttr = (t.tabId !== undefined && t.tabId !== null && /^\d+$/.test(String(t.tabId)))
      ? ` data-tab-id="${esc(t.tabId)}"` : '';
    const urlAttr = safeHref(t.url || '') ? ` data-tab-url="${safeHref(t.url)}"` : '';
    const label = esc(t.title || t.label || (t.tabId ? `Tab #${t.tabId}` : getDomain(t.url || '')) || 'Open tab');
    const sub = t.url ? getDomain(t.url) : (t.tabId ? `Tab #${t.tabId}` : '');
    return `<button type="button" class="ui-tab-btn"${tabIdAttr}${urlAttr} title="Navigate to tab">
      <span class="material-symbols-outlined ui-tab-icon">open_in_new</span>
      <span class="ui-tab-label">${label}</span>
      ${sub ? `<span class="ui-tab-sub">${esc(sub)}</span>` : ''}
    </button>`;
  }).join('');

  return `<div class="ui-widget ui-tab-links">${btnsHtml}</div>`;
}

function renderMatrixTable(title, columns, rows) {
  if (!columns.length) return '';
  const thHtml = columns.map(c => `<th>${esc(c)}</th>`).join('');
  const bodyHtml = rows.map(row => {
    const cells = columns.map((_, idx) => {
      const val = row[idx] !== undefined && row[idx] !== null ? String(row[idx]) : '';
      const trimmed = val.trim();
      let cellContent = esc(trimmed);
      let cls = '';
      if (/^(✓|✔|yes|true)$/i.test(trimmed)) {
        cls = ' class="ui-cell-yes"';
        cellContent = '✓';
      } else if (/^(✗|✘|no|false)$/i.test(trimmed)) {
        cls = ' class="ui-cell-no"';
        cellContent = '✗';
      } else if (/^(partial|maybe|~)$/i.test(trimmed)) {
        cls = ' class="ui-cell-warn"';
      }
      return `<td${cls}>${cellContent}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  return `<div class="ui-widget ui-matrix">
    ${title ? `<div class="ui-matrix-title">${esc(title)}</div>` : ''}
    <div class="ui-matrix-scroll">
      <table class="ui-matrix-table">
        <thead><tr>${thHtml}</tr></thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>
  </div>`;
}

function renderMatrixUI(raw) {
  const data = parseJsonSafe(raw);
  if (data && typeof data === 'object') {
    const title = String(data.title || '');
    const columns = Array.isArray(data.columns) ? data.columns : (Array.isArray(data.headers) ? data.headers : []);
    let rows = Array.isArray(data.rows) ? data.rows : [];
    rows = rows.map(r => Array.isArray(r) ? r : columns.map(c => r[c] ?? ''));
    if (columns.length) return renderMatrixTable(title, columns, rows);
  }

  // Markdown pipe table fallback inside ui:matrix
  const lines = raw.trim().split('\n').map(l => l.trim()).filter(l => l.includes('|'));
  if (lines.length >= 2) {
    const splitRow = l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const columns = splitRow(lines[0]);
    const startIdx = /^[\s|:-]+$/.test(lines[1]) ? 2 : 1;
    const rows = lines.slice(startIdx).map(splitRow);
    return renderMatrixTable('', columns, rows);
  }

  return `<pre><code>${esc(raw)}</code></pre>`;
}

function renderCalloutUI(raw) {
  const data = parseJsonSafe(raw);
  let type = 'info';
  let title = '';
  let body = '';
  if (data && typeof data === 'object') {
    type = String(data.type || data.tone || 'info').toLowerCase();
    title = String(data.title || '');
    body = String(data.text || data.body || data.message || '');
  } else {
    const lines = raw.split('\n');
    const first = lines[0]?.trim() || '';
    const m = first.match(/^(info|tip|warning|warn|error|danger|success)\s*[:\-]\s*(.*)$/i);
    if (m) {
      type = m[1].toLowerCase() === 'warn' ? 'warning' : (m[1].toLowerCase() === 'danger' ? 'error' : m[1].toLowerCase());
      title = m[2].trim();
      body = lines.slice(1).join('\n').trim();
    } else {
      body = raw.trim();
    }
  }
  const icons = { info: 'info', tip: 'lightbulb', warning: 'warning', error: 'error', success: 'check_circle' };
  const icon = icons[type] || 'info';
  return `<div class="ui-widget ui-callout tone-${esc(type)}">
    <span class="material-symbols-outlined ui-callout-icon">${icon}</span>
    <div class="ui-callout-content">
      ${title ? `<div class="ui-callout-title">${esc(title)}</div>` : ''}
      ${body ? `<div class="ui-callout-body">${esc(body).replace(/\n/g, '<br>')}</div>` : ''}
    </div>
  </div>`;
}

function renderKvUI(raw) {
  let title = '';
  let entries = [];
  const data = parseJsonSafe(raw);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    title = String(data.title || '');
    const obj = (data.items && typeof data.items === 'object' && !Array.isArray(data.items)) ? data.items : data;
    entries = Object.entries(obj).filter(([k]) => k !== 'title' && k !== 'items');
  } else {
    raw.split('\n').forEach(line => {
      const idx = line.indexOf(':');
      if (idx > 0) entries.push([line.slice(0, idx).trim().replace(/^[-*]\s*/, ''), line.slice(idx + 1).trim()]);
    });
  }
  if (!entries.length) return `<pre><code>${esc(raw)}</code></pre>`;
  const rowsHtml = entries.map(([k, v]) => `
    <div class="ui-kv-row">
      <span class="ui-kv-key">${esc(k)}</span>
      <span class="ui-kv-val">${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>
    </div>`).join('');
  return `<div class="ui-widget ui-kv">
    ${title ? `<div class="ui-widget-title">${esc(title)}</div>` : ''}
    ${rowsHtml}
  </div>`;
}

function renderActionsUI(raw) {
  const data = parseJsonSafe(raw);
  const actions = Array.isArray(data) ? data : (Array.isArray(data?.actions) ? data.actions : []);
  if (!actions.length) return `<pre><code>${esc(raw)}</code></pre>`;
  const btnsHtml = actions.map(a => {
    const label = esc(a.label || a.title || 'Action');
    const attrs = [];
    if (a.prompt) attrs.push(`data-action-prompt="${esc(a.prompt)}"`);
    if (safeHref(a.url || '')) attrs.push(`data-tab-url="${safeHref(a.url)}"`);
    if (a.tabId !== undefined && /^\d+$/.test(String(a.tabId))) attrs.push(`data-tab-id="${esc(a.tabId)}"`);
    return `<button type="button" class="ui-action-btn" ${attrs.join(' ')}>${label}</button>`;
  }).join('');
  return `<div class="ui-widget ui-actions">${btnsHtml}</div>`;
}

function renderUiBlock(kind, raw) {
  const k = kind.toLowerCase();
  if (k === 'checklist' || k === 'todo') return renderChecklistUI(raw);
  if (k === 'pills' || k === 'tags' || k === 'extract') return renderPillsUI(raw);
  if (k === 'citations' || k === 'sources') return renderCitationsUI(raw);
  if (k === 'tab' || k === 'tabs' || k === 'navigate') return renderTabLinksUI(raw);
  if (k === 'matrix' || k === 'compare' || k === 'table') return renderMatrixUI(raw);
  if (k === 'callout' || k === 'alert' || k === 'note') return renderCalloutUI(raw);
  if (k === 'kv' || k === 'summary' || k === 'metrics') return renderKvUI(raw);
  if (k === 'actions' || k === 'buttons') return renderActionsUI(raw);
  return `<pre><code>${esc(raw)}</code></pre>`;
}

function md(text) {
  const blocks = [];
  const stash = html => {
    blocks.push(html);
    return `\x00B${blocks.length - 1}\x00`;
  };

  // 1. Fenced ui:* blocks and standard code blocks
  let out = String(text || '').replace(/```([a-zA-Z0-9_:-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const trimmed = code.trim();
    if (/^ui:/i.test(lang)) {
      return stash(renderUiBlock(lang.slice(3), trimmed));
    }
    const escaped = trimmed.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return stash(`<pre><code>${escaped}</code></pre>`);
  });

  // 2. Standard Markdown pipe tables -> Structured Comparison Matrix
  out = out.replace(/(^|\n)(\|[^\n]+\|\n\|[\s|:-]+\|\n(?:\|[^\n]+\|(?:\n|$))+)/g, (_, prefix, tbl) => {
    return prefix + stash(renderMatrixUI(tbl));
  });

  // 3. Inline prebuilt tokens before escaping
  out = out.replace(/\[\[pill:([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => {
    const label = b ? a.trim() : '';
    const value = (b ? b : a).trim();
    return stash(`<button type="button" class="ui-pill ui-pill-inline" data-copy="${esc(value)}" title="Click to copy">${label ? `<span class="ui-pill-label">${esc(label)}</span>` : ''}<span class="ui-pill-value">${esc(value)}</span></button>`);
  });

  out = out.replace(/\[\[cite:([^|\]]+)\|([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_, num, title, url) => {
    const href = safeHref(url || '');
    const inner = `<span class="ui-cite-pill-num">${esc(num.trim())}</span><span>${esc(title.trim())}</span>`;
    return stash(href
      ? `<a class="ui-cite-pill" href="${href}" target="_blank" rel="noopener noreferrer" title="${esc(url.trim())}">${inner}</a>`
      : `<span class="ui-cite-pill">${inner}</span>`);
  });

  out = out.replace(/\[\[tab:([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
    const t = target.trim();
    const isNum = /^\d+$/.test(t);
    const href = !isNum ? safeHref(t) : '';
    const textLabel = (label || (isNum ? `Tab #${t}` : getDomain(t) || t)).trim();
    const attrs = isNum ? `data-tab-id="${esc(t)}"` : (href ? `data-tab-url="${href}"` : '');
    return stash(`<button type="button" class="ui-tab-pill" ${attrs} title="Navigate to tab"><span class="material-symbols-outlined ui-tab-icon">open_in_new</span><span>${esc(textLabel)}</span></button>`);
  });

  // 4. Standard markdown formatting
  out = out.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  out = out.replace(/`([^`\n]+)`/g, (_, c) => `<code>${c.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</code>`);
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
  out = out.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  out = out.replace(/^## (.+)$/gm,  '<h2>$1</h2>');
  out = out.replace(/^# (.+)$/gm,   '<h1>$1</h1>');
  out = out.replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>');
  out = out.replace(/^\s*[-*] (.+)$/gm, '<li>$1</li>');
  out = out.replace(/^(\d+)\. (.+)$/gm, '<li>$2</li>');
  out = out.replace(/(<li>[\s\S]*?<\/li>)/g, m => `<ul>${m}</ul>`);
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  out = out.replace(/\n/g, '<br>');
  blocks.forEach((b, i) => { out = out.replace(`\x00B${i}\x00`, b); });
  return out;
}

// Delegated event handlers for interactive prebuilt UI components
document.addEventListener('change', (e) => {
  const cb = e.target.closest?.('.ui-check-input');
  if (!cb) return;
  const item = cb.closest('.ui-check-item');
  const list = cb.closest('.ui-checklist');
  if (item) item.classList.toggle('is-done', cb.checked);
  if (list) {
    const all = list.querySelectorAll('.ui-check-input');
    const checked = list.querySelectorAll('.ui-check-input:checked').length;
    const countEl = list.querySelector('.ui-checklist-count');
    const fillEl = list.querySelector('.ui-checklist-fill');
    if (countEl) countEl.textContent = `${checked}/${all.length}`;
    if (fillEl) fillEl.style.width = `${all.length ? Math.round((checked / all.length) * 100) : 0}%`;
  }
});

document.addEventListener('click', (e) => {
  // Extraction pill copy
  const pill = e.target.closest?.('.ui-pill[data-copy]');
  if (pill) {
    const val = pill.getAttribute('data-copy') || '';
    navigator.clipboard?.writeText(val).then(() => {
      pill.classList.add('is-copied');
      setTimeout(() => pill.classList.remove('is-copied'), 1200);
    }).catch(() => {});
    return;
  }

  // Navigate to tab button / pill
  const tabBtn = e.target.closest?.('.ui-tab-btn, .ui-tab-pill');
  if (tabBtn) {
    const tabId = tabBtn.getAttribute('data-tab-id');
    const url = tabBtn.getAttribute('data-tab-url');
    chrome.runtime.sendMessage({
      action: 'focusTab',
      tabId: tabId ? Number(tabId) : null,
      url: url || null
    }).catch(() => {});
    return;
  }

  // Action button (follow-up prompt, tab focus, or URL open)
  const actBtn = e.target.closest?.('.ui-action-btn');
  if (actBtn) {
    const prompt = actBtn.getAttribute('data-action-prompt');
    const tabId = actBtn.getAttribute('data-tab-id');
    const url = actBtn.getAttribute('data-tab-url');
    if (prompt && !isLoading) {
      setInputPlain(prompt);
      handleSend();
    } else if (tabId || url) {
      chrome.runtime.sendMessage({
        action: 'focusTab',
        tabId: tabId ? Number(tabId) : null,
        url: url || null
      }).catch(() => {});
    }
  }
});

// ── Message rendering ──────────────────────────────────────────────────────

function renderMsg(role, text, timestamp, imageDataUrl = null) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  if (role === 'user') {
    avatar.textContent = 'U';
  } else {
    avatar.innerHTML = `<svg width="14" height="14" viewBox="0 0 691 691" fill="none"><rect width="691" height="691" rx="124" fill="#10a37f"/><rect x="138" y="138" width="121" height="415" rx="42" fill="white"/><rect x="138" y="432" width="415" height="121" rx="42" fill="white"/></svg>`;
  }

  const body = document.createElement('div');
  body.className = 'msg-body';

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  if (role === 'assistant') {
    bubble.innerHTML = md(text);
  } else {
    if (imageDataUrl) {
      const img = document.createElement('img');
      img.className = 'msg-user-image';
      img.src = imageDataUrl;
      img.alt = 'Captured region';
      bubble.appendChild(img);
    }
    if (text) {
      const span = document.createElement('span');
      span.textContent = text;
      bubble.appendChild(span);
    }
  }

  const footer = document.createElement('div');
  footer.className = 'msg-footer';

  const time = document.createElement('div');
  time.className = 'msg-time';
  time.textContent = ts(timestamp);
  footer.appendChild(time);

  if (role === 'assistant') {
    const copy = document.createElement('button');
    copy.className = 'copy-btn';
    copy.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(text).then(() => {
        copy.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> Copied`;
        copy.classList.add('copied');
        setTimeout(() => {
          copy.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
          copy.classList.remove('copied');
        }, 2000);
      });
    });
    footer.appendChild(copy);
  }

  body.appendChild(bubble);
  body.appendChild(footer);
  el.appendChild(avatar);
  el.appendChild(body);
  chat.appendChild(el);
  scrollBottom();
  return el;
}

function addThinking() {
  const el = document.createElement('div');
  el.className = 'thinking';
  el.innerHTML = `
    <div class="msg-avatar" style="background:var(--surface-3)">
      <svg width="14" height="14" viewBox="0 0 691 691" fill="none"><rect width="691" height="691" rx="124" fill="#10a37f"/><rect x="138" y="138" width="121" height="415" rx="42" fill="white"/><rect x="138" y="432" width="415" height="121" rx="42" fill="white"/></svg>
    </div>
    <div class="thinking-dots"><span></span><span></span><span></span></div>`;
  chat.appendChild(el);
  scrollBottom();
  return el;
}

function addError(msg) {
  const el = document.createElement('div');
  el.className = 'error-msg';
  el.textContent = `Error: ${msg}`;
  chat.appendChild(el);
  scrollBottom();
}

// ── Streaming & Agent Message Handler ──────────────────────────────────────

chrome.runtime.onMessage.addListener(msg => {
  if (msg.action === 'agentosUpdated') {
    loadErrandAgents();
    return;
  }

  // Chat streaming
  const stream = activeStreams[msg.messageId];
  if (stream) {
    if (msg.action === 'streamChunk') {
      stream.text = msg.fullText;
      if (!stream.el) {
        stream.loadingEl.remove();
        stream.el = document.createElement('div');
        stream.el.className = 'msg assistant';
        stream.el.innerHTML = `
          <div class="msg-avatar"><svg width="14" height="14" viewBox="0 0 691 691" fill="none"><rect width="691" height="691" rx="124" fill="#10a37f"/><rect x="138" y="138" width="121" height="415" rx="42" fill="white"/><rect x="138" y="432" width="415" height="121" rx="42" fill="white"/></svg></div>
          <div class="msg-body"><div class="msg-bubble"></div></div>`;
        chat.appendChild(stream.el);
      }
      stream.el.querySelector('.msg-bubble').innerHTML = md(stream.text) + '<span class="cursor"></span>';
      scrollBottom();
    }
    if (msg.action === 'streamComplete') {
      (stream.el || stream.loadingEl).remove();
      renderMsg('assistant', msg.text, Date.now());
      history.push({ role: 'assistant', text: msg.text, timestamp: Date.now() });
      saveHistory();
      stream.resolve(msg.text);
      delete activeStreams[msg.messageId];
    }
    if (msg.action === 'streamError') {
      stream.loadingEl?.remove();
      stream.el?.remove();
      addError(msg.error);
      stream.reject(new Error(msg.error));
      delete activeStreams[msg.messageId];
    }
    if (msg.action === 'streamAborted') {
      finalizeAbortedStream(msg.messageId, msg.text ?? stream.text);
      isLoading = false;
      updateSend();
    }
  }

  // Agent updates
  const agent = activeAgents[msg.messageId];
  if (agent) {
    if (msg.action === 'agentStep') {
      if (msg.type === 'action') {
        agent.spinnerEl.style.display = 'none';
        agent.stepsEl.querySelectorAll('.agent-step-prompt').forEach(el => el.remove());
      }
      if (msg.type === 'action' || msg.type === 'error' || msg.type === 'result') {
        agent.steps?.push(`${msg.type}: ${msg.content}`);
      }
      const icons = { thinking: '·', action: '→', error: '✗', result: '✓' };
      const step = document.createElement('div');
      step.className = `agent-step ${msg.type}`;
      step.innerHTML = `<span class="step-icon">${icons[msg.type] || '·'}</span><span>${esc(msg.content)}</span>`;
      agent.stepsEl.appendChild(step);
      scrollBottom();
    }

    if (msg.action === 'agentScreenshot' && msg.dataUrl) {
      const container = document.createElement('div');
      container.className = 'agent-step action';
      container.innerHTML = `
        <span class="step-icon"><span class="material-symbols-outlined" style="font-size:12px;line-height:1;">imagesmode</span></span>
        <div class="screenshot-thumb-container">
          <img src="${msg.dataUrl}" class="screenshot-thumb" alt="Captured Screenshot" title="Click to open full screenshot" />
        </div>
      `;
      container.querySelector('img').addEventListener('click', () => {
        window.open(msg.dataUrl, '_blank');
      });
      agent.stepsEl.appendChild(container);
      scrollBottom();
    }

    // Step limit confirmation requested
    if (msg.action === 'agentMaxStepsReached') {
      agent.spinnerEl.style.display = 'none';
      const promptCard = document.createElement('div');
      promptCard.className = 'agent-step-prompt';
      promptCard.innerHTML = `
        <div class="prompt-desc">Reached step limit (${msg.currentSteps} steps). Would you like to continue?</div>
        <div class="prompt-actions">
          <button class="prompt-btn continue" type="button">Continue (+${msg.suggestedIncrement || 10} steps)</button>
          <button class="prompt-btn end" type="button">End task</button>
        </div>
      `;
      agent.stepsEl.appendChild(promptCard);
      scrollBottom();

      promptCard.querySelector('.continue').addEventListener('click', () => {
        agent.spinnerEl.style.display = 'block';
        promptCard.remove();
        chrome.runtime.sendMessage({
          action: 'agentDecision',
          messageId: msg.messageId,
          decision: 'continue',
          additionalSteps: msg.suggestedIncrement || 10
        });
      });

      promptCard.querySelector('.end').addEventListener('click', () => {
        promptCard.remove();
        chrome.runtime.sendMessage({
          action: 'agentDecision',
          messageId: msg.messageId,
          decision: 'end'
        });
      });
    }

    // Permission requested to open a new tab / "Agent" tab group
    if (msg.action === 'agentTabGroupPermission') {
      agent.spinnerEl.style.display = 'none';
      const promptCard = document.createElement('div');
      promptCard.className = 'agent-step-prompt';
      const targetInfo = msg.url ? ` (${esc(String(msg.url).slice(0, 60))})` : '';
      promptCard.innerHTML = `
        <div class="prompt-desc">Agent wants to open a new tab${targetInfo} in an "Agent" tab group. Allow?</div>
        <div class="prompt-actions">
          <button class="prompt-btn continue" type="button">Allow tab group</button>
          <button class="prompt-btn end" type="button">Deny</button>
        </div>
      `;
      agent.stepsEl.appendChild(promptCard);
      scrollBottom();

      promptCard.querySelector('.continue').addEventListener('click', () => {
        agent.spinnerEl.style.display = 'block';
        promptCard.remove();
        chrome.runtime.sendMessage({
          action: 'agentDecision',
          messageId: msg.messageId,
          decision: 'allow'
        });
      });

      promptCard.querySelector('.end').addEventListener('click', () => {
        agent.spinnerEl.style.display = 'block';
        promptCard.remove();
        chrome.runtime.sendMessage({
          action: 'agentDecision',
          messageId: msg.messageId,
          decision: 'deny'
        });
      });
    }

    if (msg.action === 'agentComplete') {
      agent.spinnerEl.style.display = 'none';
      agent.headerEl.textContent = 'Agent done';
      const result = document.createElement('div');
      result.className = 'agent-result';
      result.innerHTML = md(msg.text);
      agent.card.appendChild(result);
      delete activeAgents[msg.messageId];
      history.push({ role: 'assistant', text: msg.text, timestamp: Date.now() });
      saveHistory();
      isLoading = false;
      updateSend();
      scrollBottom();
    }

    if (msg.action === 'agentAborted') {
      finalizeAbortedAgent(msg.messageId);
      isLoading = false;
      updateSend();
      scrollBottom();
    }
  }
});

// ── Contenteditable Input Helpers ─────────────────────────────────────────

function getInputText() {
  let text = '';
  input.childNodes.forEach(node => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent;
    } else if (node.classList?.contains('mcp-pill')) {
      const server = node.dataset.mcpServer || '';
      const tool = node.dataset.mcpTool || '';
      text += tool ? `/[${server}:${tool}] ` : `/[${server}] `;
    } else if (node.classList?.contains('mention-pill')) {
      text += `@"${node.dataset.tabTitle}" `;
    } else if (node.nodeName === 'BR') {
      text += '\n';
    } else {
      text += node.innerText || node.textContent || '';
    }
  });
  return text.trim();
}

function clearInput() {
  input.innerHTML = '';
  updateSend();
}

function setInputPlain(text) {
  input.innerHTML = '';
  if (text) {
    input.appendChild(document.createTextNode(text));
  }
  updateSend();
}

function getMentionedTabs() {
  const pills = input.querySelectorAll('.mention-pill:not(.mcp-pill)');
  const tabs = [];
  pills.forEach(p => {
    const id = Number(p.dataset.tabId);
    const tab = allTabs.find(t => t.id === id) || {
      id,
      title: p.dataset.tabTitle,
      url: p.dataset.tabUrl
    };
    tabs.push(tab);
  });

  // Also include any typed text mentions
  const textTabs = parseTabMentions(getInputText());
  textTabs.forEach(t => {
    if (!tabs.some(existing => existing.id === t.id)) {
      tabs.push(t);
    }
  });

  return tabs;
}

function parseMcpMentions(text) {
  const mcp = [];
  const regex = /\/\[([^\]:]+)(?::([^\]]+))?\]/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    mcp.push({
      server: match[1].trim(),
      tool: match[2] ? match[2].trim() : null
    });
  }
  return mcp;
}

function getMentionedMCP() {
  const pills = input.querySelectorAll('.mention-pill.mcp-pill');
  const mcp = [];
  pills.forEach(p => {
    mcp.push({
      server: p.dataset.mcpServer,
      tool: p.dataset.mcpTool || null
    });
  });

  const textMcp = parseMcpMentions(getInputText());
  textMcp.forEach(m => {
    if (!mcp.some(existing => existing.server.toLowerCase() === m.server.toLowerCase() && existing.tool === m.tool)) {
      mcp.push(m);
    }
  });

  return mcp;
}

// ── Send ──────────────────────────────────────────────────────────────────

async function handleSend() {
  const query = getInputText();
  if (!query || isLoading || !selectedModel) return;

  if (workspaceMode === 'errands') {
    await handleErrandsSend(query);
    return;
  }

  const mentionedTabs = getMentionedTabs();
  const mentionedMCP = getMentionedMCP();

  clearInput();
  hideAutocomplete();
  document.getElementById('welcome')?.remove();

  const now = Date.now();
  const messageId = now.toString();
  history.push({ role: 'user', text: query, timestamp: now });
  renderMsg('user', query, now);
  isLoading = true;
  updateSend();

  const historyContext = history.slice(-31, -1).map(m => ({ role: m.role, text: m.text }));

  if (agentMode) {
    startAgent(messageId, query);
    chrome.runtime.sendMessage({
      action: 'agentTask',
      data: {
        task: query,
        model: selectedModel,
        messageId,
        mentionedTabs: mentionedTabs.map(t => ({ id: t.id, title: t.title, url: t.url })),
        mentionedMCP,
        history: historyContext
      }
    });
    saveHistory();
  } else {
    const loadingEl = addThinking();

    const streamDone = new Promise((resolve, reject) => {
      activeStreams[messageId] = { loadingEl, el: null, text: '', resolve, reject };
    });

    chrome.runtime.sendMessage({
      action: 'queryStream',
      data: {
        query,
        model: selectedModel,
        mentionedTabs: mentionedTabs.map(t => ({ id: t.id, title: t.title, url: t.url })),
        mentionedMCP,
        history: historyContext,
        messageId
      }
    });

    try { await streamDone; }
    catch {}
    finally { isLoading = false; updateSend(); }
    saveHistory();
  }
}

function startAgent(messageId, task) {
  const run = document.createElement('div');
  run.className = 'agent-run';
  run.innerHTML = `
    <div class="msg-avatar" style="background:var(--surface-3)">
      <svg width="14" height="14" viewBox="0 0 691 691" fill="none"><rect width="691" height="691" rx="124" fill="#10a37f"/><rect x="138" y="138" width="121" height="415" rx="42" fill="white"/><rect x="138" y="432" width="415" height="121" rx="42" fill="white"/></svg>
    </div>
    <div class="agent-card">
      <div class="agent-header">
        <div class="agent-spinner"></div>
        <span class="agent-header-text">Agent working…</span>
      </div>
      <div class="agent-steps"></div>
    </div>`;
  chat.appendChild(run);
  scrollBottom();
  activeAgents[messageId] = {
    card:      run.querySelector('.agent-card'),
    stepsEl:   run.querySelector('.agent-steps'),
    headerEl:  run.querySelector('.agent-header-text'),
    spinnerEl: run.querySelector('.agent-spinner'),
    steps:     []
  };
}

// ── Models & Shelf ────────────────────────────────────────────────────────

let openrouterModelMetadata = {};

async function fetchOpenRouterModelMetadata(forceRefresh = false) {
  try {
    const { openrouterApiKey, openrouterModelMetadata: cachedMeta, openrouterMetadataTimestamp } = await chrome.storage.local.get([
      'openrouterApiKey',
      'openrouterModelMetadata',
      'openrouterMetadataTimestamp'
    ]);

    if (!forceRefresh && cachedMeta && openrouterMetadataTimestamp && (Date.now() - openrouterMetadataTimestamp < 1000 * 60 * 60)) {
      openrouterModelMetadata = cachedMeta;
      return openrouterModelMetadata;
    }

    const headers = {};
    if (openrouterApiKey) headers['Authorization'] = `Bearer ${openrouterApiKey}`;

    const res = await fetch('https://openrouter.ai/api/v1/models', { headers });
    if (res.ok) {
      const data = await res.json();
      const meta = {};
      (data.data || []).forEach(m => {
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
      openrouterModelMetadata = meta;
      await chrome.storage.local.set({
        openrouterModelMetadata: meta,
        openrouterMetadataTimestamp: Date.now()
      });
      return meta;
    }
  } catch (e) {
    console.warn('Could not fetch OpenRouter models metadata:', e);
  }
  return openrouterModelMetadata || {};
}

function updateShelfModelDisplay(m) {
  if (!m) {
    currentModelName.textContent = selectedModel || 'Select model…';
    return;
  }
  if (m.supportsImage) {
    currentModelName.innerHTML = `${esc(m.name)} <span class="material-symbols-outlined" style="font-size:13px;vertical-align:middle;margin-left:4px;" title="Image input available">imagesmode</span>`;
  } else {
    currentModelName.textContent = m.name;
  }
}

function renderModelList(models) {
  modelList.innerHTML = '';
  if (modelCountBadge) modelCountBadge.textContent = models.length;

  const ollamaModels = models.filter(m => m.provider === 'ollama');
  const openrouterModels = models.filter(m => m.provider === 'openrouter');

  function createModelItem(m) {
    const item = document.createElement('div');
    item.className = `model-item ${m.name === selectedModel ? 'active' : ''}`;
    const imageIconHtml = m.supportsImage
      ? `<span class="material-symbols-outlined" title="Image input available">imagesmode</span>`
      : '';

    item.innerHTML = `
      <div class="model-item-meta">
        <span class="model-item-title" title="${esc(m.name)}">${esc(m.name)}</span>
        ${imageIconHtml}
      </div>
      ${m.name === selectedModel ? `
        <span class="model-item-check">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
        </span>
      ` : ''}
    `;

    item.addEventListener('click', async () => {
      selectedModel = m.name;
      modelSelect.value = m.name;
      updateShelfModelDisplay(m);
      await chrome.storage.local.set({ selectedModel });
      closeModelPopover();
      renderModelList(models);
      updateSend();
    });

    return item;
  }

  // 1. Ollama Models Section
  const ollamaSection = document.createElement('div');
  ollamaSection.className = 'model-section';
  ollamaSection.innerHTML = `
    <div class="model-section-header">
      <span class="model-section-title">Ollama</span>
    </div>
  `;
  if (ollamaModels.length) {
    ollamaModels.forEach(m => ollamaSection.appendChild(createModelItem(m)));
  } else {
    const empty = document.createElement('div');
    empty.className = 'model-empty-hint';
    empty.textContent = 'No local Ollama models found. Ensure Ollama is running.';
    ollamaSection.appendChild(empty);
  }
  modelList.appendChild(ollamaSection);

  // 2. OpenRouter Models Section (under Ollama models)
  const orSection = document.createElement('div');
  orSection.className = 'model-section';
  orSection.innerHTML = `
    <div class="model-section-header">
      <span class="model-section-title">OpenRouter</span>
    </div>
  `;
  if (openrouterModels.length) {
    openrouterModels.forEach(m => orSection.appendChild(createModelItem(m)));
  } else {
    const empty = document.createElement('div');
    empty.className = 'model-empty-hint';
    empty.innerHTML = `No OpenRouter models connected.<br/><button class="model-configure-link" type="button">Configure in Settings</button>`;
    empty.querySelector('.model-configure-link')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeModelPopover();
      chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });
    });
    orSection.appendChild(empty);
  }
  modelList.appendChild(orSection);
}

async function loadModels(forceRefresh = false) {
  try {
    const [res, orMeta] = await Promise.all([
      chrome.runtime.sendMessage({ action: 'getModels' }),
      fetchOpenRouterModelMetadata(forceRefresh)
    ]);

    if (res?.success && res.models?.length) {
      // Enrich models with OpenRouter metadata if needed
      res.models.forEach(m => {
        if (m.provider === 'openrouter') {
          const meta = orMeta[m.name.toLowerCase()] || orMeta[m.name];
          if (meta && meta.supportsImage !== undefined) {
            m.supportsImage = meta.supportsImage;
          }
        }
      });

      modelSelect.innerHTML = '';
      res.models.forEach(m => {
        const opt = document.createElement('option');
        opt.value = m.name;
        opt.textContent = m.name;
        modelSelect.appendChild(opt);
      });

      const saved = (await chrome.storage.local.get('selectedModel')).selectedModel;
      let activeModelObj = null;
      if (saved && res.models.some(m => m.name === saved)) {
        modelSelect.value = saved;
        selectedModel = saved;
        activeModelObj = res.models.find(m => m.name === saved);
      } else {
        selectedModel = res.models[0].name;
        modelSelect.value = selectedModel;
        activeModelObj = res.models[0];
      }

      updateShelfModelDisplay(activeModelObj);
      renderModelList(res.models);
    } else {
      modelSelect.innerHTML = '<option>No models</option>';
      currentModelName.textContent = 'Select model…';
      renderModelList([]);
      if (modelCountBadge) modelCountBadge.textContent = '0';
    }
  } catch (e) {
    modelSelect.innerHTML = '<option>Offline</option>';
    currentModelName.textContent = 'Server offline';
    modelList.innerHTML = '<div class="model-empty">Cannot reach model provider.</div>';
    if (modelCountBadge) modelCountBadge.textContent = '0';
  }
}

function toggleModelPopover() {
  const isOpen = modelPopover.style.display !== 'none';
  if (isOpen) {
    closeModelPopover();
  } else {
    modelPopover.style.display = 'flex';
    modelShelf.classList.add('open');
  }
}

function closeModelPopover() {
  modelPopover.style.display = 'none';
  modelShelf.classList.remove('open');
}

// ── Connection ────────────────────────────────────────────────────────────

async function checkConn() {
  try {
    const { connected } = await chrome.runtime.sendMessage({ action: 'checkConnection' });
    if (statusDot) statusDot.className = `dot ${connected ? 'connected' : 'disconnected'}`;
    if (statusText) statusText.textContent = connected ? 'Connected' : 'Disconnected';
  } catch {
    if (statusDot) statusDot.className = 'dot disconnected';
    if (statusText) statusText.textContent = 'Offline';
  }
}

// ── Tabs & Autocomplete with Editable Mention Pills ───────────────────────

async function loadTabs() {
  try {
    const res = await chrome.runtime.sendMessage({ action: 'getTabs' });
    if (res.success) allTabs = res.tabs;
  } catch {}
}

function parseTabMentions(text) {
  const out = [];
  const re = /@"([^"]+)"/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const tab = allTabs.find(t => t.title === m[1]) || allTabs.find(t => t.url === m[1]);
    if (tab) out.push(tab);
  }
  return out;
}

let allMcpServers = [];

async function loadMcpServers() {
  try {
    const data = await chrome.storage.local.get('mcpServers');
    allMcpServers = Array.isArray(data.mcpServers) ? data.mcpServers : [];
  } catch {}
}

function detectTrigger() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) { hideAutocomplete(); return; }
  const range = sel.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) { hideAutocomplete(); return; }

  const textBefore = node.textContent.slice(0, range.startOffset);
  const atIdx = textBefore.lastIndexOf('@');
  const slashIdx = textBefore.lastIndexOf('/');

  const triggerIdx = Math.max(atIdx, slashIdx);
  if (triggerIdx === -1) { hideAutocomplete(); return; }

  // Ensure trigger is at the start of text or preceded by whitespace
  if (triggerIdx > 0 && !/\s/.test(textBefore[triggerIdx - 1])) {
    hideAutocomplete();
    return;
  }

  const triggerChar = textBefore[triggerIdx]; // '@' or '/'
  const query = textBefore.slice(triggerIdx + 1).toLowerCase();
  if (query.includes('\n')) { hideAutocomplete(); return; }

  if (triggerChar === '@') {
    const hits = allTabs.filter(t =>
      t.title?.toLowerCase().includes(query) || t.url?.toLowerCase().includes(query)
    );

    if (!hits.length) { hideAutocomplete(); return; }

    savedRange = {
      trigger: '@',
      node,
      atOffset: triggerIdx,
      endOffset: range.startOffset
    };

    showAutocomplete(hits, '@');
  } else if (triggerChar === '/') {
    const hits = [];
    allMcpServers.forEach(server => {
      const sName = (server.name || '').toLowerCase();
      const sMatch = sName.includes(query);
      if (sMatch) {
        hits.push({
          type: 'mcp-server',
          server,
          title: `/${server.name}`,
          description: `${server.tools?.length || 0} tools · ${server.authType || 'none'}`,
          url: server.originalUrl || server.url
        });
      }

      if (server.tools && server.tools.length) {
        server.tools.forEach(tool => {
          const tName = (tool.name || '').toLowerCase();
          const tDesc = (tool.description || '').toLowerCase();
          if (tName.includes(query) || tDesc.includes(query) || sMatch) {
            hits.push({
              type: 'mcp-tool',
              server,
              tool,
              title: `/${server.name}:${tool.name}`,
              description: tool.description || `Tool from ${server.name}`,
              url: server.name
            });
          }
        });
      }
    });

    if (!allMcpServers.length) {
      hits.push({
        type: 'mcp-empty',
        title: 'No MCP servers connected',
        description: 'Click to open Settings and connect an MCP server',
        url: 'settings.html'
      });
    } else if (!hits.length) {
      hideAutocomplete();
      return;
    }

    savedRange = {
      trigger: '/',
      node,
      atOffset: triggerIdx,
      endOffset: range.startOffset
    };

    showAutocomplete(hits, '/');
  }
}

function showAutocomplete(items, trigger = '@') {
  autocompleteList.innerHTML = '';
  tabIdx = -1;
  items.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'tab-item';
    el.dataset.i = i;

    if (trigger === '@') {
      const tab = item;
      if (tab.favIconUrl) {
        const img = document.createElement('img');
        img.className = 'tab-favicon';
        img.src = tab.favIconUrl;
        img.width = img.height = 14;
        img.onerror = () => img.remove();
        el.appendChild(img);
      }
      const info = document.createElement('div');
      info.className = 'tab-info';
      info.innerHTML = `<div class="tab-title">${esc(tab.title || 'Untitled')}</div><div class="tab-url">${esc(tab.url)}</div>`;
      el.appendChild(info);

      el.addEventListener('mousedown', e => e.preventDefault());
      el.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        insertMentionPill(tab);
      });
    } else {
      const mcpItem = item;
      const icon = document.createElement('span');
      icon.className = 'mcp-icon';
      icon.textContent = mcpItem.type === 'mcp-server' ? 'S' : (mcpItem.type === 'mcp-empty' ? '⚙' : 'T');
      el.appendChild(icon);

      const info = document.createElement('div');
      info.className = 'tab-info';
      info.innerHTML = `<div class="tab-title">${esc(mcpItem.title)}</div><div class="tab-url">${esc(mcpItem.description || mcpItem.url)}</div>`;
      el.appendChild(info);

      el.addEventListener('mousedown', e => e.preventDefault());
      el.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        if (mcpItem.type === 'mcp-empty') {
          hideAutocomplete();
          chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });
          return;
        }
        insertMCPPill(mcpItem);
      });
    }

    autocompleteList.appendChild(el);
  });
  autocomplete.style.display = 'block';
}

function hideAutocomplete() {
  autocomplete.style.display = 'none';
  tabIdx = -1;
  savedRange = null;
}

function navAutocomplete(dir) {
  const items = autocompleteList.querySelectorAll('.tab-item');
  if (!items.length) return;
  if (tabIdx >= 0) items[tabIdx].classList.remove('selected');
  tabIdx = (tabIdx + dir + items.length) % items.length;
  items[tabIdx].classList.add('selected');
  items[tabIdx].scrollIntoView({ block: 'nearest' });
}

function stripTrailingTriggerBefore(pill, trigger = '@') {
  let prev = pill.previousSibling;
  while (prev) {
    if (prev.nodeType === Node.TEXT_NODE) {
      if (prev.textContent.endsWith(trigger)) {
        prev.textContent = prev.textContent.slice(0, -1);
      } else if (new RegExp(`\\${trigger}\\s*$`).test(prev.textContent)) {
        prev.textContent = prev.textContent.replace(new RegExp(`\\${trigger}\\s*$`), '');
      }
      break;
    } else if (prev.classList?.contains('mention-pill')) {
      break;
    }
    prev = prev.previousSibling;
  }
}

function cleanAllStrayTriggers() {
  const pills = input.querySelectorAll('.mention-pill');
  pills.forEach(p => {
    stripTrailingTriggerBefore(p, '@');
    stripTrailingTriggerBefore(p, '/');
  });
}

function insertMentionPill(tab) {
  const rangeInfo = savedRange;
  hideAutocomplete();

  const pill = document.createElement('span');
  pill.className = 'mention-pill';
  pill.contentEditable = 'false';
  pill.dataset.tabId = tab.id;
  pill.dataset.tabTitle = tab.title || 'Untitled';
  pill.dataset.tabUrl = tab.url || '';
  pill.innerHTML = `
    <span class="pill-at">@</span>
    <span class="pill-title">${esc(tab.title || 'Untitled')}</span>
    <button class="pill-remove" type="button" tabindex="-1" title="Remove">×</button>
  `;

  pill.querySelector('.pill-remove').addEventListener('click', (e) => {
    e.stopPropagation();
    pill.remove();
    updateSend();
    input.focus();
  });

  const space = document.createTextNode('\u00A0');
  const sel = window.getSelection();
  let inserted = false;

  if (rangeInfo && rangeInfo.node && rangeInfo.node.parentNode) {
    try {
      const r = document.createRange();
      r.setStart(rangeInfo.node, rangeInfo.atOffset);
      r.setEnd(rangeInfo.node, rangeInfo.endOffset);
      r.deleteContents();
      r.insertNode(space);
      r.insertNode(pill);

      const caretRange = document.createRange();
      caretRange.setStartAfter(space);
      caretRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caretRange);
      inserted = true;
    } catch (err) {
      console.warn('Range insertion error, falling back:', err);
    }
  }

  if (!inserted) {
    cleanTrailingTrigger('@');
    input.appendChild(pill);
    input.appendChild(space);
    const caretRange = document.createRange();
    caretRange.setStartAfter(space);
    caretRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caretRange);
  }

  // Ensure absolutely no stray @ remains in preceding text nodes
  stripTrailingTriggerBefore(pill, '@');
  cleanAllStrayTriggers();

  savedRange = null;
  input.focus();
  updateSend();
}

function insertMCPPill(item) {
  const rangeInfo = savedRange;
  hideAutocomplete();

  const pill = document.createElement('span');
  pill.className = 'mention-pill mcp-pill';
  pill.contentEditable = 'false';

  const isTool = item.type === 'mcp-tool';
  const serverName = item.server?.name || '';
  const toolName = isTool ? item.tool?.name : '';

  pill.dataset.mcpServer = serverName;
  if (isTool) pill.dataset.mcpTool = toolName;

  const displayTitle = isTool ? `${serverName}:${toolName}` : serverName;

  pill.innerHTML = `
    <span class="pill-at">/</span>
    <span class="pill-title">${esc(displayTitle)}</span>
    <button class="pill-remove" type="button" tabindex="-1" title="Remove">×</button>
  `;

  pill.querySelector('.pill-remove').addEventListener('click', (e) => {
    e.stopPropagation();
    pill.remove();
    updateSend();
    input.focus();
  });

  const space = document.createTextNode('\u00A0');
  const sel = window.getSelection();
  let inserted = false;

  if (rangeInfo && rangeInfo.node && rangeInfo.node.parentNode) {
    try {
      const r = document.createRange();
      r.setStart(rangeInfo.node, rangeInfo.atOffset);
      r.setEnd(rangeInfo.node, rangeInfo.endOffset);
      r.deleteContents();
      r.insertNode(space);
      r.insertNode(pill);

      const caretRange = document.createRange();
      caretRange.setStartAfter(space);
      caretRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caretRange);
      inserted = true;
    } catch (err) {
      console.warn('Range insertion error, falling back:', err);
    }
  }

  if (!inserted) {
    cleanTrailingTrigger('/');
    input.appendChild(pill);
    input.appendChild(space);
    const caretRange = document.createRange();
    caretRange.setStartAfter(space);
    caretRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caretRange);
  }

  // Ensure no stray / remains in preceding text nodes
  stripTrailingTriggerBefore(pill, '/');
  cleanAllStrayTriggers();

  savedRange = null;
  input.focus();
  updateSend();
}

function cleanTrailingTrigger(trigger = '@') {
  for (let i = input.childNodes.length - 1; i >= 0; i--) {
    const child = input.childNodes[i];
    if (child.nodeType === Node.TEXT_NODE) {
      const re = new RegExp(`\\${trigger}([a-zA-Z0-9_\\-\\s]*)$`);
      const m = child.textContent.match(re);
      if (m) {
        child.textContent = child.textContent.slice(0, child.textContent.length - m[0].length);
        break;
      }
    }
  }
}

// ── Voice Dictation ───────────────────────────────────────────────────────

function initSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return null;

  const rec = new SpeechRec();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-US';

  rec.onstart = () => {
    isRecording = true;
    dictateBtn.classList.add('recording');
    dictateBtn.title = 'Listening… click to finish';
  };

  rec.onresult = event => {
    let finalTranscript = '';
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      if (event.results[i].isFinal) {
        finalTranscript += event.results[i][0].transcript;
      }
    }
    if (finalTranscript) {
      const current = input.textContent.trim();
      const space = current.length ? ' ' : '';
      input.appendChild(document.createTextNode(space + finalTranscript.trim()));
      updateSend();
    }
  };

  rec.onerror = event => {
    console.warn('Speech recognition error:', event.error);
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      showMicBlockedBanner();
    }
    stopRecording();
  };

  rec.onend = () => {
    stopRecording();
  };

  return rec;
}

function showMicBlockedBanner() {
  if (micBlockedBanner) micBlockedBanner.style.display = 'flex';
}

function hideMicBlockedBanner() {
  if (micBlockedBanner) micBlockedBanner.style.display = 'none';
}

async function toggleDictation() {
  try {
    if (navigator.permissions?.query) {
      const perm = await navigator.permissions.query({ name: 'microphone' }).catch(() => null);
      if (perm?.state === 'denied') {
        showMicBlockedBanner();
        return;
      }
    }
  } catch {}

  if (!speechRec) {
    speechRec = initSpeechRecognition();
  }

  if (!speechRec) {
    alert('Web Speech API is not supported in this browser. Please use Google Chrome or a compatible Chromium browser.');
    return;
  }

  if (isRecording) {
    stopRecording();
  } else {
    try {
      speechRec.start();
    } catch (e) {
      console.warn('Error starting speech recognition:', e);
      showMicBlockedBanner();
      stopRecording();
    }
  }
}

function stopRecording() {
  isRecording = false;
  try { speechRec?.stop(); } catch {}
}

// ── Input Event Handlers ──────────────────────────────────────────────────

function finalizeAbortedStream(messageId, finalText = '') {
  const stream = activeStreams[messageId];
  if (!stream) return;

  const text = (finalText || stream.text || '').trim();
  (stream.el || stream.loadingEl)?.remove();

  if (text) {
    renderMsg('assistant', text, Date.now());
    history.push({ role: 'assistant', text, timestamp: Date.now() });
    saveHistory();
  }

  stream.resolve(text);
  delete activeStreams[messageId];
}

function finalizeAbortedAgent(messageId) {
  const agent = activeAgents[messageId];
  if (!agent) return;

  agent.spinnerEl.style.display = 'none';
  agent.headerEl.textContent = 'Agent stopped';
  agent.stepsEl.querySelectorAll('.agent-step-prompt').forEach(el => el.remove());

  const step = document.createElement('div');
  step.className = 'agent-step error';
  step.innerHTML = `<span class="step-icon">■</span><span>Stopped by user.</span>`;
  agent.stepsEl.appendChild(step);

  const summary = agent.steps?.length
    ? `[Agent task stopped by user. Steps taken:\n${agent.steps.join('\n')}]`
    : '[Agent task stopped by user.]';
  history.push({ role: 'assistant', text: summary, timestamp: Date.now() });
  saveHistory();

  delete activeAgents[messageId];
}

function handleStop() {
  const streamIds = Object.keys(activeStreams);
  const agentIds = Object.keys(activeAgents);

  for (const id of streamIds) {
    chrome.runtime.sendMessage({ action: 'stopTask', messageId: id }).catch(() => {});
    finalizeAbortedStream(id);
  }

  for (const id of agentIds) {
    chrome.runtime.sendMessage({ action: 'stopTask', messageId: id }).catch(() => {});
    finalizeAbortedAgent(id);
  }

  if (!streamIds.length && !agentIds.length) {
    chrome.runtime.sendMessage({ action: 'stopTask' }).catch(() => {});
  }

  isLoading = false;
  updateSend();
  scrollBottom();
}

function updateSend() {
  const text = getInputText();
  if (isLoading) {
    sendBtn.disabled = false;
    if (!sendBtn.classList.contains('stop-mode')) {
      sendBtn.classList.add('stop-mode');
      sendBtn.title = 'Stop generating';
      sendBtn.setAttribute('aria-label', 'Stop generating');
      sendBtn.innerHTML = STOP_ICON_SVG;
    }
  } else {
    sendBtn.disabled = !text || !selectedModel;
    if (sendBtn.classList.contains('stop-mode')) {
      sendBtn.classList.remove('stop-mode');
      sendBtn.title = 'Send message';
      sendBtn.setAttribute('aria-label', 'Send message');
      sendBtn.innerHTML = SEND_ICON_SVG;
    }
  }
  detectTrigger();
}

input.addEventListener('input', updateSend);

input.addEventListener('keydown', e => {
  if (autocomplete.style.display !== 'none') {
    if (e.key === 'ArrowDown')  { e.preventDefault(); navAutocomplete(1); return; }
    if (e.key === 'ArrowUp')    { e.preventDefault(); navAutocomplete(-1); return; }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault();
      const items = autocompleteList.querySelectorAll('.tab-item');
      if (tabIdx >= 0 && items[tabIdx]) {
        items[tabIdx].click();
      } else if (items.length) {
        items[0].click();
      }
      return;
    }
    if (e.key === 'Escape')     { hideAutocomplete(); return; }
  }

  // Atomic Backspace for mention pills
  if (e.key === 'Backspace') {
    const sel = window.getSelection();
    if (sel && sel.isCollapsed && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      if (range.startOffset === 0) {
        const prev = range.startContainer.previousSibling;
        if (prev?.classList?.contains('mention-pill')) {
          e.preventDefault();
          prev.remove();
          updateSend();
          return;
        }
      }
    }
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (!isLoading && !sendBtn.disabled) handleSend();
  }
});

// Paste plain text only into contenteditable
input.addEventListener('paste', e => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, text);
  updateSend();
});

sendBtn.addEventListener('click', () => {
  if (isLoading) handleStop();
  else handleSend();
});

// ── New Chat & Sidebar Directory ──────────────────────────────────────────

function deriveChatTitle(messages) {
  const firstUser = messages.find(m => m.role === 'user' && m.text?.trim());
  const raw = (firstUser?.text || 'New chat').replace(/\s+/g, ' ').trim();
  return raw.length > 44 ? raw.slice(0, 44) + '…' : raw;
}

function formatChatDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function openSidebar() {
  renderSidebar();
  if (chatSidebarBackdrop) chatSidebarBackdrop.style.display = 'block';
  if (chatSidebar) chatSidebar.classList.add('open');
  if (isFullscreen) appEl?.classList.add('sidebar-docked');
}

function closeSidebar() {
  if (chatSidebar) chatSidebar.classList.remove('open');
  if (chatSidebarBackdrop) chatSidebarBackdrop.style.display = 'none';
  if (isFullscreen) appEl?.classList.remove('sidebar-docked');
}

function toggleSidebar() {
  if (chatSidebar?.classList.contains('open')) closeSidebar();
  else openSidebar();
}

function renderSidebar() {
  if (!chatSidebarList) return;
  chatSidebarList.innerHTML = '';

  const sorted = [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'chat-sidebar-empty';
    empty.textContent = 'No previous chats yet.';
    chatSidebarList.appendChild(empty);
    return;
  }

  sorted.forEach(c => {
    const item = document.createElement('div');
    item.className = `chat-sidebar-item${c.id === currentChatId ? ' active' : ''}`;

    const info = document.createElement('div');
    info.className = 'chat-sidebar-item-info';
    const count = c.messages?.length || 0;
    const metaText = `${formatChatDate(c.updatedAt)} · ${count} msg${count === 1 ? '' : 's'}`;
    info.innerHTML = `
      <div class="chat-sidebar-item-title" title="${esc(c.title || 'New chat')}">${esc(c.title || 'New chat')}</div>
      <div class="chat-sidebar-item-meta">${esc(metaText)}</div>
    `;

    const delBtn = document.createElement('button');
    delBtn.className = 'chat-sidebar-delete';
    delBtn.type = 'button';
    delBtn.title = 'Delete chat';
    delBtn.setAttribute('aria-label', 'Delete chat');
    delBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
    delBtn.addEventListener('click', e => {
      e.stopPropagation();
      deleteChat(c.id);
    });

    item.appendChild(info);
    item.appendChild(delBtn);
    item.addEventListener('click', () => selectChat(c.id));
    chatSidebarList.appendChild(item);
  });
}

async function selectChat(chatId) {
  const target = chats.find(c => c.id === chatId);
  if (!target) return;

  if (isLoading) handleStop();

  currentChatId = target.id;
  history = Array.isArray(target.messages) ? [...target.messages] : [];
  await chrome.storage.local.set({ activeChatId: currentChatId, chatHistory: history }).catch(() => {});

  chat.innerHTML = '';
  if (history.length) {
    history.forEach(m => renderMsg(m.role, m.text, m.timestamp || Date.now(), m.imageDataUrl || null));
    scrollBottom();
  } else {
    renderWelcome();
  }

  if (!isFullscreen || window.innerWidth < 768) {
    closeSidebar();
  } else {
    renderSidebar();
  }
  clearInput();
}

async function deleteChat(chatId) {
  chats = chats.filter(c => c.id !== chatId);
  await chrome.storage.local.set({ chats }).catch(() => {});
  if (chatId === currentChatId) {
    await newChat();
  } else {
    renderSidebar();
  }
}

function renderWelcome() {
  chat.innerHTML = '';
  const welcome = document.createElement('div');
  welcome.id = 'welcome';
  welcome.className = 'welcome';
  welcome.innerHTML = `
    <h2 class="welcome-title">How can I help you today?</h2>
    <p class="welcome-desc">Chat, navigate web tasks, or reference open tabs with <code>@tabname</code>. Fully private and customizable.</p>
    <div class="suggestions">
      <button class="suggestion" data-q="Summarize @">Summarize a tab</button>
      <button class="suggestion" data-q="What are the key points in @">Key points</button>
      <button class="suggestion" data-q="Explain @">Explain this page</button>
    </div>`;
  chat.appendChild(welcome);
  attachSuggestionListeners(welcome);
}

async function newChat() {
  if (isLoading) handleStop();
  currentChatId = null;
  history = [];
  await chrome.storage.local.set({ activeChatId: null, chatHistory: [] }).catch(() => {});
  renderWelcome();
  if (!isFullscreen || window.innerWidth < 768) {
    closeSidebar();
  } else {
    renderSidebar();
  }
  clearInput();
}

function attachSuggestionListeners(parent) {
  parent.querySelectorAll('.suggestion').forEach(btn => {
    btn.addEventListener('click', () => {
      setInputPlain(btn.dataset.q);
      input.focus();
      updateSend();
    });
  });
}

// ── History ───────────────────────────────────────────────────────────────

async function saveHistory() {
  try {
    if (history.length > 0) {
      if (!currentChatId) {
        currentChatId = `chat_${Date.now()}`;
      }
      const now = Date.now();
      const title = deriveChatTitle(history);
      const idx = chats.findIndex(c => c.id === currentChatId);
      if (idx >= 0) {
        chats[idx] = {
          ...chats[idx],
          title,
          updatedAt: now,
          messages: [...history]
        };
      } else {
        chats.unshift({
          id: currentChatId,
          title,
          createdAt: history[0]?.timestamp || now,
          updatedAt: now,
          messages: [...history]
        });
      }
      await chrome.storage.local.set({
        chats,
        activeChatId: currentChatId,
        chatHistory: history
      });
      if (chatSidebar?.classList.contains('open')) {
        renderSidebar();
      }
    } else {
      await chrome.storage.local.set({ chatHistory: [] });
    }
  } catch {}
}

async function loadHistory() {
  try {
    const data = await chrome.storage.local.get(['chats', 'activeChatId', 'chatHistory']);
    if (Array.isArray(data.chats)) {
      chats = data.chats;
    }

    // Migrate legacy single-chat storage if needed
    if (!chats.length && Array.isArray(data.chatHistory) && data.chatHistory.length) {
      const migratedId = `chat_${data.chatHistory[0]?.timestamp || Date.now()}`;
      chats = [{
        id: migratedId,
        title: deriveChatTitle(data.chatHistory),
        createdAt: data.chatHistory[0]?.timestamp || Date.now(),
        updatedAt: data.chatHistory[data.chatHistory.length - 1]?.timestamp || Date.now(),
        messages: [...data.chatHistory]
      }];
      currentChatId = migratedId;
      await chrome.storage.local.set({ chats, activeChatId: currentChatId }).catch(() => {});
    } else {
      currentChatId = data.activeChatId || null;
    }

    const activeChat = currentChatId ? chats.find(c => c.id === currentChatId) : null;
    if (activeChat?.messages?.length) {
      history = [...activeChat.messages];
      document.getElementById('welcome')?.remove();
      history.forEach(m => renderMsg(m.role, m.text, m.timestamp || Date.now(), m.imageDataUrl || null));
      scrollBottom();
    }
  } catch {}
}

// ── Boot ──────────────────────────────────────────────────────────────────

async function init() {
  if (isFullscreen) {
    document.body.classList.add('fullscreen-mode');
  }

  // Theme toggle
  document.getElementById('theme-btn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-mode') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-mode', next);
    localStorage.setItem('la-theme', next);
  });

  // Top toolbar buttons
  document.getElementById('new-chat-btn').addEventListener('click', newChat);
  sidebarBtn?.addEventListener('click', toggleSidebar);
  sidebarCloseBtn?.addEventListener('click', closeSidebar);
  chatSidebarBackdrop?.addEventListener('click', closeSidebar);
  sidebarNewChatBtn?.addEventListener('click', newChat);

  // Settings: open full settings page in a tab
  settingsBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });
  });

  // Open optimized fullscreen view in a new tab
  openFullscreenBtn?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html?fullscreen=1') });
    closeSidebar();
  });

  // Agent mode switcher
  agentBtn.addEventListener('click', () => {
    agentMode = !agentMode;
    agentBtn.classList.toggle('active', agentMode);
    agentBtnText.textContent = agentMode ? 'Agent' : 'Chat';
    input.dataset.placeholder = agentMode ? 'Describe a task for the agent…' : 'Ask anything…';
  });

  // Unlock Microphone Handlers
  if (sidepanelUnlockMicBtn) {
    sidepanelUnlockMicBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('settings.html?unlockMic=1') });
      hideMicBlockedBanner();
    });
  }
  if (dismissMicBannerBtn) {
    dismissMicBannerBtn.addEventListener('click', hideMicBlockedBanner);
  }

  try {
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'microphone' }).then(perm => {
        if (perm.state === 'granted') hideMicBlockedBanner();
        perm.onchange = () => {
          if (perm.state === 'granted') hideMicBlockedBanner();
        };
      }).catch(() => {});
    }
  } catch {}

  // Model Shelf toggle
  modelShelf.addEventListener('click', toggleModelPopover);
  modelShelf.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleModelPopover();
    }
  });

  refreshModelsBtn.addEventListener('click', async e => {
    e.stopPropagation();
    refreshModelsBtn.style.transform = 'rotate(180deg)';
    await loadModels(true);
    setTimeout(() => { refreshModelsBtn.style.transform = ''; }, 300);
  });

  // Dismiss model popover on click outside
  document.addEventListener('click', e => {
    if (!modelShelf.contains(e.target) && !modelPopover.contains(e.target)) {
      closeModelPopover();
    }
  });

  // Reconnect button (if present)
  const reconnectBtn = document.getElementById('reconnect-btn');
  if (reconnectBtn) {
    reconnectBtn.addEventListener('click', async () => {
      if (statusDot) statusDot.className = 'dot connecting';
      if (statusText) statusText.textContent = 'Connecting…';
      await checkConn();
      await loadModels();
    });
  }

  // Initial welcome suggestion buttons
  attachSuggestionListeners(document);

  await loadTabs();
  setInterval(loadTabs, 10000);
  await loadMcpServers();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.mcpServers) {
      allMcpServers = Array.isArray(changes.mcpServers.newValue) ? changes.mcpServers.newValue : [];
    }
  });
  await loadModels();
  checkConn();
  setInterval(checkConn, 6000);
  await loadHistory();
  initErrandsUI();
  if (isFullscreen && window.innerWidth >= 768) {
    openSidebar();
  }
}

init();


// ── AgentOS / Errands UI Controller ───────────────────────────────────────

const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
let selectedWeekdays = new Set([1]); // Default Monday

function getShelfScheduleConfig() {
  const type = errandScheduleType?.value || 'manual';
  const runAtVal = errandScheduleDatetime?.value ? new Date(errandScheduleDatetime.value).getTime() : null;
  const rawRepeater = errandRepeaterMins?.value || '30';
  const intervalMinutes = rawRepeater === 'custom'
    ? Math.max(1, Number(errandRepeaterCustom?.value) || 45)
    : Math.max(1, Number(rawRepeater) || 30);

  return {
    type,
    timeOfDay: errandScheduleTime?.value || '08:00',
    daysOfWeek: selectedWeekdays.size ? Array.from(selectedWeekdays).sort((a, b) => a - b) : [1],
    dayOfMonth: Math.min(31, Math.max(1, Number(errandMonthday?.value) || 1)),
    runAt: runAtVal,
    intervalMinutes,
    enabled: type !== 'manual'
  };
}

function getShelfConfig() {
  const customName = errandAgentName?.value?.trim();
  return {
    ...(customName ? { name: customName } : {}),
    schedule: getShelfScheduleConfig(),
    autonomyLevel: Number(errandAutonomy?.value) || 3,
    maxSteps: Math.max(1, Number(errandMaxSteps?.value) || 15),
    temperature: Math.min(1, Math.max(0, Number(errandTemperature?.value ?? 0.4))),
    memoryEnabled: Boolean(errandMemoryEnabled?.checked ?? true),
    browserAccess: Boolean(errandBrowserAccess?.checked ?? true),
    mcpServers: Array.from(selectedErrandMcp)
  };
}

function renderWeekdayPills() {
  if (!errandWeekdays) return;
  errandWeekdays.querySelectorAll('.weekday-pill').forEach(btn => {
    const day = Number(btn.dataset.day);
    btn.classList.toggle('active', selectedWeekdays.has(day));
  });
}

function updateShelfVisibilityAndSummary() {
  const type = errandScheduleType?.value || 'manual';
  const isCustomRepeater = type === 'interval' && errandRepeaterMins?.value === 'custom';

  if (errandTimeField) errandTimeField.style.display = (type === 'daily' || type === 'weekly' || type === 'monthly') ? 'flex' : 'none';
  if (errandDatetimeField) errandDatetimeField.style.display = type === 'once' ? 'flex' : 'none';
  if (errandMonthdayField) errandMonthdayField.style.display = type === 'monthly' ? 'flex' : 'none';
  if (errandRepeaterField) errandRepeaterField.style.display = type === 'interval' ? 'flex' : 'none';
  if (errandRepeaterCustomField) errandRepeaterCustomField.style.display = isCustomRepeater ? 'flex' : 'none';
  if (errandWeekdaysField) errandWeekdaysField.style.display = type === 'weekly' ? 'flex' : 'none';

  let schedLabel = 'Manual';
  if (type === 'interval') {
    const mins = errandRepeaterMins?.value === 'custom'
      ? (Number(errandRepeaterCustom?.value) || 45)
      : (Number(errandRepeaterMins?.value) || 30);
    schedLabel = `Every ${mins}m`;
  } else if (type === 'once') {
    schedLabel = 'One-time';
  } else if (type === 'daily') {
    schedLabel = `Daily ${errandScheduleTime?.value || '08:00'}`;
  } else if (type === 'weekly') {
    const daysText = Array.from(selectedWeekdays).sort((a, b) => a - b).map(d => DAY_LABELS[d]).join(',');
    schedLabel = `${daysText || 'Mo'} ${errandScheduleTime?.value || '08:00'}`;
  } else if (type === 'monthly') {
    schedLabel = `Day ${errandMonthday?.value || 1} ${errandScheduleTime?.value || '08:00'}`;
  }

  const mcpCount = selectedErrandMcp.size;
  const lvl = errandAutonomy?.value || '3';
  if (errandsShelfSummary) {
    errandsShelfSummary.textContent = `${schedLabel} · ${mcpCount} MCP · L${lvl}`;
  }
}

function applyAgentToShelf(agent) {
  if (!agent) return;
  const sched = agent.schedule || { type: 'manual' };
  if (errandAgentName) errandAgentName.value = agent.name || '';
  if (errandScheduleType) errandScheduleType.value = sched.type || 'manual';
  if (errandScheduleTime && sched.timeOfDay) errandScheduleTime.value = sched.timeOfDay;
  if (errandMonthday && sched.dayOfMonth) errandMonthday.value = String(sched.dayOfMonth);
  selectedWeekdays = new Set(Array.isArray(sched.daysOfWeek) && sched.daysOfWeek.length ? sched.daysOfWeek : [1]);
  renderWeekdayPills();

  if (errandRepeaterMins && sched.intervalMinutes) {
    const presetVals = ['5', '15', '30', '60', '360', '1440'];
    if (presetVals.includes(String(sched.intervalMinutes))) {
      errandRepeaterMins.value = String(sched.intervalMinutes);
    } else {
      errandRepeaterMins.value = 'custom';
      if (errandRepeaterCustom) errandRepeaterCustom.value = String(sched.intervalMinutes);
    }
  }
  if (errandAutonomy) errandAutonomy.value = String(agent.autonomyLevel || 3);
  if (errandMaxSteps) errandMaxSteps.value = String(agent.maxSteps || 15);
  if (errandTemperature) errandTemperature.value = String(agent.temperature ?? 0.4);
  if (errandMemoryEnabled) errandMemoryEnabled.checked = agent.memoryEnabled !== false;
  if (errandBrowserAccess) errandBrowserAccess.checked = agent.browserAccess !== false;
  selectedErrandMcp = new Set(Array.isArray(agent.mcpServers) ? agent.mcpServers : []);
  renderErrandsMcpList();
  updateShelfVisibilityAndSummary();
}

async function syncShelfToSelectedAgent() {
  updateShelfVisibilityAndSummary();
  if (!selectedErrandAgentId) return;
  const cfg = getShelfConfig();
  await chrome.runtime.sendMessage({
    action: 'agentosUpdateAgent',
    id: selectedErrandAgentId,
    patch: cfg
  }).catch(() => {});
}

function renderErrandsMcpList() {
  if (!errandsMcpList) return;
  errandsMcpList.innerHTML = '';
  const servers = Array.isArray(allMcpServers) ? allMcpServers : [];
  if (!servers.length) {
    errandsMcpList.innerHTML = `<span class="shelf-muted">No MCP servers configured. Add them in Settings.</span>`;
    return;
  }
  servers.forEach(srv => {
    const id = srv.id || srv.name;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `mcp-chip-toggle${selectedErrandMcp.has(id) || selectedErrandMcp.has(srv.name) ? ' selected' : ''}`;
    chip.textContent = srv.name;
    chip.addEventListener('click', () => {
      if (selectedErrandMcp.has(id)) selectedErrandMcp.delete(id);
      else selectedErrandMcp.add(id);
      renderErrandsMcpList();
      syncShelfToSelectedAgent();
    });
    errandsMcpList.appendChild(chip);
  });
}

function setWorkspaceMode(mode) {
  workspaceMode = mode;
  modeChatBtn?.classList.toggle('active', mode === 'chat');
  modeErrandsBtn?.classList.toggle('active', mode === 'errands');
  modeChatBtn?.setAttribute('aria-selected', String(mode === 'chat'));
  modeErrandsBtn?.setAttribute('aria-selected', String(mode === 'errands'));

  if (chat) chat.style.display = mode === 'chat' ? 'flex' : 'none';
  if (errandsView) errandsView.style.display = mode === 'errands' ? 'flex' : 'none';
  if (errandsConfigShelf) errandsConfigShelf.style.display = mode === 'errands' ? 'flex' : 'none';
  composerGroup?.classList.toggle('has-errands-shelf', mode === 'errands');
  if (agentBtn) agentBtn.style.display = mode === 'chat' ? 'inline-flex' : 'none';

  if (mode === 'errands') {
    input.dataset.placeholder = selectedErrandAgentId
      ? 'Message or instruct this agent…'
      : 'Enter text instructions to create a new agent…';
    renderErrandsMcpList();
    updateShelfVisibilityAndSummary();
    loadErrandAgents();
  } else {
    input.dataset.placeholder = agentMode ? 'Describe a task for the agent…' : 'Ask anything…';
  }
}

async function loadErrandAgents() {
  try {
    const res = await chrome.runtime.sendMessage({ action: 'agentosGetAgents' });
    errandAgents = Array.isArray(res?.agents) ? res.agents : [];
    renderErrandsDirectory();
    if (selectedErrandAgentId) {
      const found = errandAgents.find(a => a.id === selectedErrandAgentId);
      if (found) renderAgentWorkspace(found);
      else closeAgentWorkspace();
    }
  } catch {}
}

function formatNextRun(tsMs) {
  if (!tsMs) return 'Manual';
  const d = new Date(tsMs);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderErrandsDirectory() {
  if (!errandsAgentList) return;
  const q = (errandsSearch?.value || '').trim().toLowerCase();
  const total = errandAgents.length;
  const running = errandAgents.filter(a => a.status === 'running').length;
  const paused = errandAgents.filter(a => a.status === 'paused').length;
  const scheduled = errandAgents.filter(a => a.schedule?.enabled).length;

  if (errandsStats) {
    errandsStats.innerHTML = `
      <span class="errands-stat-pill"><strong>${total}</strong> Total</span>
      <span class="errands-stat-pill"><strong>${running}</strong> Running</span>
      <span class="errands-stat-pill"><strong>${scheduled}</strong> Scheduled</span>
      <span class="errands-stat-pill"><strong>${paused}</strong> Paused</span>
    `;
  }

  const filtered = errandAgents.filter(a => {
    if (!q) return true;
    return (a.name || '').toLowerCase().includes(q)
      || (a.instructions || '').toLowerCase().includes(q)
      || (a.status || '').toLowerCase().includes(q)
      || (a.model || '').toLowerCase().includes(q);
  });

  errandsAgentList.innerHTML = '';
  if (!filtered.length) {
    errandsAgentList.innerHTML = `
      <div class="errands-empty">
        ${total ? 'No agents match your filter.' : 'No persistent agents yet.<br/>Configure the shelf below (optional) and type instructions in the chatbox to create your first autonomous agent.'}
      </div>
    `;
    return;
  }

  filtered.forEach(agent => {
    const card = document.createElement('div');
    card.className = 'agent-dir-card';
    const nextText = agent.schedule?.enabled ? `Next: ${formatNextRun(agent.schedule.nextRunAt)}` : 'Manual';
    const mcpCount = agent.mcpServers?.length || 0;

    card.innerHTML = `
      <div class="agent-dir-top">
        <span class="agent-dir-name">${esc(agent.name)}</span>
        <span class="agent-status-badge ${esc(agent.status || 'idle')}">${esc(agent.status || 'idle')}</span>
      </div>
      <div class="agent-dir-desc">${esc(agent.instructions || agent.description || '')}</div>
      <div class="agent-dir-meta">
        <span>${esc(agent.model || 'Default model')}</span>
        <span>· ${esc(nextText)}</span>
        <span>· ${mcpCount} MCP</span>
        <span>· L${agent.autonomyLevel || 3}</span>
      </div>
      <div class="agent-dir-actions">
        <button class="agent-mini-btn primary" data-act="run" type="button">Run</button>
        <button class="agent-mini-btn" data-act="toggle" type="button">${agent.status === 'paused' ? 'Resume' : 'Pause'}</button>
        <button class="agent-mini-btn danger" data-act="delete" type="button">Delete</button>
      </div>
    `;

    card.querySelector('[data-act="run"]').addEventListener('click', async e => {
      e.stopPropagation();
      await chrome.runtime.sendMessage({ action: 'agentosExecuteAgent', id: agent.id, trigger: 'manual' });
      loadErrandAgents();
    });

    card.querySelector('[data-act="toggle"]').addEventListener('click', async e => {
      e.stopPropagation();
      const act = agent.status === 'paused' ? 'agentosResumeAgent' : 'agentosPauseAgent';
      await chrome.runtime.sendMessage({ action: act, id: agent.id });
      loadErrandAgents();
    });

    card.querySelector('[data-act="delete"]').addEventListener('click', async e => {
      e.stopPropagation();
      await chrome.runtime.sendMessage({ action: 'agentosDeleteAgent', id: agent.id });
      if (selectedErrandAgentId === agent.id) closeAgentWorkspace();
      loadErrandAgents();
    });

    card.addEventListener('click', () => openAgentWorkspace(agent.id));
    errandsAgentList.appendChild(card);
  });
}

function openAgentWorkspace(id) {
  const agent = errandAgents.find(a => a.id === id);
  if (!agent) return;
  selectedErrandAgentId = id;
  if (errandsDirectory) errandsDirectory.style.display = 'none';
  if (errandsWorkspace) errandsWorkspace.style.display = 'flex';
  input.dataset.placeholder = 'Message or instruct this agent…';
  applyAgentToShelf(agent);
  renderAgentWorkspace(agent);
}

function closeAgentWorkspace() {
  selectedErrandAgentId = null;
  if (errandsWorkspace) errandsWorkspace.style.display = 'none';
  if (errandsDirectory) errandsDirectory.style.display = 'flex';
  input.dataset.placeholder = 'Enter text instructions to create a new agent…';
}

function renderAgentWorkspace(agent) {
  if (!agent) return;
  if (wsAgentName) wsAgentName.textContent = agent.name;
  if (wsAgentStatus) {
    wsAgentStatus.textContent = agent.status || 'idle';
    wsAgentStatus.className = `agent-status-badge ${agent.status || 'idle'}`;
  }
  if (wsPauseBtn) {
    wsPauseBtn.textContent = agent.status === 'paused' ? 'Resume' : 'Pause';
  }

  // Chat panel
  if (wsPanelChat) {
    wsPanelChat.innerHTML = '';
    (agent.messages || []).forEach(m => {
      const card = document.createElement('div');
      card.className = 'ws-item-card';
      card.innerHTML = `
        <div class="ws-item-meta">
          <strong>${m.role === 'user' ? 'You' : esc(agent.name)}</strong>
          <span>${ts(m.timestamp || Date.now())}</span>
        </div>
        <div>${m.role === 'assistant' ? md(m.text || '') : esc(m.text || '')}</div>
      `;
      wsPanelChat.appendChild(card);
    });
    wsPanelChat.scrollTop = wsPanelChat.scrollHeight;
  }

  // Tasks panel
  if (wsPanelTasks) {
    wsPanelTasks.innerHTML = '';
    const tasks = agent.tasks || [];
    if (!tasks.length) {
      wsPanelTasks.innerHTML = `<div class="shelf-muted">No tasks recorded.</div>`;
    } else {
      tasks.forEach(t => {
        const card = document.createElement('div');
        card.className = 'ws-item-card';
        card.innerHTML = `
          <div class="ws-item-meta">
            <strong>${esc(t.title)}</strong>
            <span>${esc(t.status)} · ${esc(t.priority || 'medium')}</span>
          </div>
          <div>${esc(t.description || '')}</div>
        `;
        wsPanelTasks.appendChild(card);
      });
    }
  }

  // Activity panel
  if (wsPanelActivity) {
    wsPanelActivity.innerHTML = '';
    const execs = agent.executions || [];
    if (!execs.length) {
      wsPanelActivity.innerHTML = `<div class="shelf-muted">No executions yet. Click Run to execute this agent now.</div>`;
    } else {
      execs.forEach(ex => {
        const card = document.createElement('div');
        card.className = 'ws-item-card';
        card.innerHTML = `
          <div class="ws-item-meta">
            <strong>${esc((ex.trigger || 'manual').toUpperCase())} · ${esc((ex.status || '').toUpperCase())}</strong>
            <span>${ts(ex.startedAt || Date.now())}</span>
          </div>
          <div>${md(ex.summary || ex.error || '')}</div>
        `;
        wsPanelActivity.appendChild(card);
      });
    }
  }

  // Memory panel
  if (wsPanelMemory) {
    wsPanelMemory.innerHTML = '';
    const mems = agent.memory?.longTerm || [];
    if (!mems.length) {
      wsPanelMemory.innerHTML = `<div class="shelf-muted">No long-term memories saved yet.</div>`;
    } else {
      mems.forEach(m => {
        const card = document.createElement('div');
        card.className = 'ws-item-card';
        card.innerHTML = `
          <div class="ws-item-meta">
            <strong>Memory</strong>
            <span>${ts(m.createdAt || Date.now())}</span>
          </div>
          <div>${esc(m.text || '')}</div>
        `;
        wsPanelMemory.appendChild(card);
      });
    }
  }
}

async function handleErrandsSend(query) {
  clearInput();
  hideAutocomplete();
  isLoading = true;
  updateSend();

  try {
    if (!selectedErrandAgentId) {
      const cfg = getShelfConfig();
      const res = await chrome.runtime.sendMessage({
        action: 'agentosCreateAgent',
        data: {
          instructions: query,
          model: selectedModel,
          ...cfg
        }
      });
      await loadErrandAgents();
      if (res?.agent?.id) {
        openAgentWorkspace(res.agent.id);
      }
    } else {
      await chrome.runtime.sendMessage({
        action: 'agentosSendMessage',
        id: selectedErrandAgentId,
        text: query
      });
      await loadErrandAgents();
    }
  } finally {
    isLoading = false;
    updateSend();
  }
}

function initErrandsUI() {
  modeChatBtn?.addEventListener('click', () => setWorkspaceMode('chat'));
  modeErrandsBtn?.addEventListener('click', () => setWorkspaceMode('errands'));
  errandsSearch?.addEventListener('input', renderErrandsDirectory);
  wsBackBtn?.addEventListener('click', closeAgentWorkspace);

  wsRunBtn?.addEventListener('click', async () => {
    if (!selectedErrandAgentId) return;
    await chrome.runtime.sendMessage({ action: 'agentosExecuteAgent', id: selectedErrandAgentId, trigger: 'manual' });
    loadErrandAgents();
  });

  wsPauseBtn?.addEventListener('click', async () => {
    if (!selectedErrandAgentId) return;
    const agent = errandAgents.find(a => a.id === selectedErrandAgentId);
    const act = agent?.status === 'paused' ? 'agentosResumeAgent' : 'agentosPauseAgent';
    await chrome.runtime.sendMessage({ action: act, id: selectedErrandAgentId });
    loadErrandAgents();
  });

  document.querySelectorAll('.ws-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      selectedErrandTab = tab.dataset.tab;
      document.querySelectorAll('.ws-tab').forEach(t => t.classList.toggle('active', t === tab));
      if (wsPanelChat) wsPanelChat.style.display = selectedErrandTab === 'chat' ? 'flex' : 'none';
      if (wsPanelTasks) wsPanelTasks.style.display = selectedErrandTab === 'tasks' ? 'flex' : 'none';
      if (wsPanelActivity) wsPanelActivity.style.display = selectedErrandTab === 'activity' ? 'flex' : 'none';
      if (wsPanelMemory) wsPanelMemory.style.display = selectedErrandTab === 'memory' ? 'flex' : 'none';
    });
  });

  errandsShelfToggle?.addEventListener('click', () => {
    const expanded = errandsShelfToggle.getAttribute('aria-expanded') === 'true';
    errandsShelfToggle.setAttribute('aria-expanded', String(!expanded));
    if (errandsShelfBody) errandsShelfBody.style.display = expanded ? 'none' : 'flex';
  });

  errandWeekdays?.querySelectorAll('.weekday-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const day = Number(btn.dataset.day);
      if (selectedWeekdays.has(day)) {
        if (selectedWeekdays.size > 1) selectedWeekdays.delete(day);
      } else {
        selectedWeekdays.add(day);
      }
      renderWeekdayPills();
      syncShelfToSelectedAgent();
    });
  });

  [
    errandScheduleType,
    errandScheduleTime,
    errandScheduleDatetime,
    errandMonthday,
    errandRepeaterMins,
    errandRepeaterCustom,
    errandAgentName,
    errandAutonomy,
    errandMaxSteps,
    errandTemperature,
    errandMemoryEnabled,
    errandBrowserAccess
  ].forEach(el => {
    el?.addEventListener('change', syncShelfToSelectedAgent);
  });

  renderWeekdayPills();
  updateShelfVisibilityAndSummary();
}
