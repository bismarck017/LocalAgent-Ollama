// Local-Agent Ollama — content script

// ── Page content extraction ───────────────────────────────────────────────

function extractPageContent() {
  try {
    const selectors = ['article','main','[role="main"]','.article-body','.article-content','.post-content','#article-body','#main-content','#content'];
    let el = null;
    for (const s of selectors) { el = document.querySelector(s); if (el) break; }
    if (!el) el = document.body;

    let content = (el.innerText || el.textContent || '')
      .replace(/\t/g,' ').replace(/ {2,}/g,' ').replace(/\n{3,}/g,'\n\n').trim();
    if (content.length > 10000) content = content.slice(0, 10000) + '\n[…truncated]';

    return { success: true, data: { title: document.title, url: location.href, content, contentLength: content.length } };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Accessibility tree ────────────────────────────────────────────────────

function buildPageTree() {
  window.__la_refs = {};
  let counter = 0;

  const TAG_ROLES = { a:'link', button:'button', input:'input', textarea:'textbox', select:'combobox', h1:'heading', h2:'heading', h3:'heading', img:'img', form:'form' };

  function getRole(el) { return el.getAttribute('role') || TAG_ROLES[el.tagName.toLowerCase()] || null; }

  function getLabel(el) {
    return (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt') || el.getAttribute('title') || el.innerText?.trim().replace(/\s+/g,' ') || '').slice(0, 80);
  }

  function isInteractive(el) {
    const t = el.tagName.toLowerCase();
    return ['a','button','input','select','textarea'].includes(t)
      || el.getAttribute('role') === 'button'
      || el.getAttribute('role') === 'link'
      || el.getAttribute('role') === 'textbox'
      || el.isContentEditable
      || el.getAttribute('onclick') !== null
      || (el.getAttribute('tabindex') !== null && el.getAttribute('tabindex') !== '-1');
  }

  function walk(el, depth) {
    if (depth > 12 || !el?.tagName) return '';
    const t = el.tagName.toLowerCase();
    if (['script','style','noscript','head','svg','canvas','iframe'].includes(t)) return '';
    if (el.id === 'la-agent-overlay-host') return '';
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return '';

    const rect = el.getBoundingClientRect();
    const isContainer = ['div','section','main','article','form','ul','ol','li','nav'].includes(t);
    if (rect.width === 0 && rect.height === 0 && !isContainer) return '';

    let out = '';
    if (isInteractive(el)) {
      const label = getLabel(el);
      if (label) {
        const id = `ref_${counter++}`;
        window.__la_refs[id] = el;
        const role = getRole(el) || t;
        const extra = t === 'input' ? ` [type=${el.type||'text'}]` : t === 'a' && el.href ? ` [href=${el.href.slice(0,60)}]` : '';
        const editable = el.isContentEditable ? ' [editable]' : '';
      out += `${'  '.repeat(depth)}[${id}] ${role}${extra}${editable}: "${label}"\n`;
      }
    }
    for (const child of el.children) out += walk(child, depth + 1);
    return out;
  }

  let tree = walk(document.body, 0);
  if (tree.length > 8000) {
    // Keep first 4000 (nav/main actions) + last 3000 (dialogs/modals rendered at end of DOM)
    tree = tree.slice(0, 4000) + '\n…[middle truncated]…\n' + tree.slice(-3000);
  }
  return `Page: ${document.title}\nURL: ${location.href}\n\n${tree || '(no interactive elements found)'}`;
}

// ── Tool execution ────────────────────────────────────────────────────────

function runTool(tool, args) {
  const refs = window.__la_refs || {};
  try {
    if (tool === 'click') {
      const el = refs[args.refId];
      if (!el) return { success: false, error: `${args.refId} not found — try getTree again` };
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      el.focus(); el.click();
      return { success: true };
    }
    if (tool === 'type') {
      const el = refs[args.refId];
      if (!el) return { success: false, error: `${args.refId} not found` };
      el.focus();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, args.text); else el.value = args.text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el.isContentEditable) {
        el.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, args.text);
      } else {
        el.value = args.text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return { success: true };
    }
    if (tool === 'scroll') {
      window.scrollBy({ top: args.direction === 'up' ? -500 : 500, behavior: 'smooth' });
      return { success: true };
    }
    if (tool === 'key') {
      const el = document.activeElement || document.body;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: args.key, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup',   { key: args.key, bubbles: true }));
      return { success: true };
    }
    return { success: false, error: `Unknown tool: ${tool}` };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Agent Overlay Pill (Bottom-Center Shadow DOM) ─────────────────────────

const OVERLAY_HOST_ID = 'la-agent-overlay-host';
let overlayState = {
  visible: false,
  messageId: null,
  mode: 'agent', // 'agent' | 'chat'
  status: 'Agent working…',
  paused: false,
  suggestedIncrement: 10,
  expanded: false,
  redirectFeedback: '',
  hideTimer: null
};
let overlayShadow = null;

function ensureOverlay() {
  let host = document.getElementById(OVERLAY_HOST_ID);
  if (host && overlayShadow) return overlayShadow;

  if (!document.body) return null;
  host = document.createElement('div');
  host.id = OVERLAY_HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
  overlayShadow = host.attachShadow({ mode: 'open' });

  overlayShadow.innerHTML = `
    <style>
      :host { all: initial; }
      .wrap {
        position: fixed;
        bottom: 20px;
        left: 50%;
        transform: translateX(-50%) translateY(16px);
        opacity: 0;
        pointer-events: none;
        transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.18s ease;
        z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      }
      .wrap.visible {
        transform: translateX(-50%) translateY(0);
        opacity: 1;
        pointer-events: auto;
      }
      .pill {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 7px 9px 7px 12px;
        background: rgba(24, 24, 27, 0.92);
        color: #f4f4f5;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.38), 0 1px 0 rgba(255, 255, 255, 0.06) inset;
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        max-width: min(560px, calc(100vw - 32px));
        transition: width 0.2s ease, border-color 0.15s ease;
      }
      .pill.paused {
        border-color: rgba(245, 158, 11, 0.5);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #10a37f;
        flex-shrink: 0;
        box-shadow: 0 0 0 0 rgba(16, 163, 127, 0.65);
        animation: pulse 1.8s infinite;
      }
      .pill.paused .dot {
        background: #f59e0b;
        animation: none;
        box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.22);
      }
      @keyframes pulse {
        0% { box-shadow: 0 0 0 0 rgba(16, 163, 127, 0.65); }
        70% { box-shadow: 0 0 0 6px rgba(16, 163, 127, 0); }
        100% { box-shadow: 0 0 0 0 rgba(16, 163, 127, 0); }
      }
      .status {
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 240px;
        letter-spacing: 0.01em;
      }
      .sep {
        width: 1px;
        height: 16px;
        background: rgba(255, 255, 255, 0.14);
        flex-shrink: 0;
      }
      .redirect-form {
        display: none;
        align-items: center;
        gap: 6px;
        flex: 1;
        min-width: 0;
      }
      .pill.expanded .status {
        display: none;
      }
      .pill.expanded .redirect-form {
        display: flex;
      }
      .redirect-input {
        width: 230px;
        max-width: 45vw;
        background: rgba(255, 255, 255, 0.09);
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 999px;
        padding: 5px 11px;
        color: #ffffff;
        font-size: 12.5px;
        font-family: inherit;
        outline: none;
        transition: border-color 0.12s ease, background 0.12s ease;
      }
      .redirect-input::placeholder {
        color: rgba(244, 244, 245, 0.55);
      }
      .redirect-input:focus {
        border-color: #10a37f;
        background: rgba(255, 255, 255, 0.13);
      }
      button {
        all: unset;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        cursor: pointer;
        border-radius: 999px;
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        flex-shrink: 0;
        transition: background 0.12s ease, color 0.12s ease, transform 0.08s ease;
      }
      button:active {
        transform: scale(0.95);
      }
      .icon-btn {
        width: 28px;
        height: 28px;
        color: #e4e4e7;
        background: rgba(255, 255, 255, 0.08);
      }
      .icon-btn:hover {
        background: rgba(255, 255, 255, 0.18);
        color: #ffffff;
      }
      .send-btn {
        height: 28px;
        padding: 0 11px;
        background: #10a37f;
        color: #ffffff;
      }
      .send-btn:hover {
        background: #0e8c6d;
      }
      .continue-btn {
        display: none;
        height: 28px;
        padding: 0 11px;
        background: #f59e0b;
        color: #18181b;
      }
      .continue-btn:hover {
        background: #fbbf24;
      }
      .pill.paused .continue-btn {
        display: inline-flex;
      }
      .stop-btn {
        height: 28px;
        padding: 0 10px;
        background: rgba(239, 68, 68, 0.18);
        color: #fca5a5;
        border: 1px solid rgba(239, 68, 68, 0.35);
      }
      .stop-btn:hover {
        background: rgba(239, 68, 68, 0.32);
        color: #ffffff;
      }
      .stop-square {
        width: 8px;
        height: 8px;
        border-radius: 2px;
        background: currentColor;
      }
      .pill.mode-chat .search-btn,
      .pill.mode-chat .continue-btn,
      .pill.mode-chat .redirect-form {
        display: none !important;
      }
    </style>
    <div class="wrap" id="wrap">
      <div class="pill" id="pill" role="status" aria-live="polite">
        <span class="dot"></span>
        <span class="status" id="status">Agent working…</span>
        <form class="redirect-form" id="redirect-form">
          <input type="text" class="redirect-input" id="redirect-input" placeholder="Redirect agent…" autocomplete="off"/>
          <button type="submit" class="send-btn" title="Send redirect">Go</button>
        </form>
        <span class="sep"></span>
        <button type="button" class="icon-btn search-btn" id="search-btn" title="Redirect agent" aria-label="Redirect agent">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="7"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
        </button>
        <button type="button" class="continue-btn" id="continue-btn" title="Continue agent steps">Continue</button>
        <button type="button" class="stop-btn" id="stop-btn" title="Stop agent" aria-label="Stop">
          <span class="stop-square"></span>
          <span>Stop</span>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(host);

  const searchBtn = overlayShadow.getElementById('search-btn');
  const redirectForm = overlayShadow.getElementById('redirect-form');
  const redirectInput = overlayShadow.getElementById('redirect-input');
  const continueBtn = overlayShadow.getElementById('continue-btn');
  const stopBtn = overlayShadow.getElementById('stop-btn');

  searchBtn.addEventListener('click', () => {
    overlayState.expanded = !overlayState.expanded;
    renderOverlay();
    if (overlayState.expanded) {
      setTimeout(() => redirectInput.focus(), 20);
    }
  });

  redirectInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      overlayState.expanded = false;
      renderOverlay();
    }
    e.stopPropagation();
  });

  redirectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = redirectInput.value.trim();
    if (!text) return;
    redirectInput.value = '';
    overlayState.expanded = false;
    overlayState.paused = false;
    overlayState.redirectFeedback = 'Redirecting…';
    renderOverlay();
    try {
      chrome.runtime.sendMessage({
        action: 'agentRedirect',
        messageId: overlayState.messageId,
        text
      });
    } catch {}
  });

  continueBtn.addEventListener('click', () => {
    overlayState.paused = false;
    overlayState.status = 'Continuing…';
    renderOverlay();
    try {
      chrome.runtime.sendMessage({
        action: 'agentDecision',
        messageId: overlayState.messageId,
        decision: 'continue',
        additionalSteps: overlayState.suggestedIncrement || 10
      });
    } catch {}
  });

  stopBtn.addEventListener('click', () => {
    overlayState.status = 'Stopping…';
    overlayState.paused = false;
    overlayState.expanded = false;
    renderOverlay();
    try {
      chrome.runtime.sendMessage({
        action: 'stopTask',
        messageId: overlayState.messageId
      });
    } catch {}
  });

  return overlayShadow;
}

function renderOverlay() {
  const shadow = ensureOverlay();
  if (!shadow) return;
  const wrap = shadow.getElementById('wrap');
  const pill = shadow.getElementById('pill');
  const statusEl = shadow.getElementById('status');
  const continueBtn = shadow.getElementById('continue-btn');

  wrap.classList.toggle('visible', overlayState.visible);
  pill.classList.toggle('paused', Boolean(overlayState.paused));
  pill.classList.toggle('expanded', Boolean(overlayState.expanded));
  pill.classList.toggle('mode-chat', overlayState.mode === 'chat');
  statusEl.textContent = overlayState.redirectFeedback || overlayState.status || 'Agent working…';
  continueBtn.textContent = `Continue (+${overlayState.suggestedIncrement || 10})`;
}

function handleOverlayMessage(req) {
  if (overlayState.hideTimer) {
    clearTimeout(overlayState.hideTimer);
    overlayState.hideTimer = null;
  }

  if (req.type === 'hide') {
    if (req.status) {
      overlayState.status = req.status;
      overlayState.paused = false;
      overlayState.expanded = false;
      overlayState.redirectFeedback = '';
      renderOverlay();
      overlayState.hideTimer = setTimeout(() => {
        overlayState.visible = false;
        renderOverlay();
      }, req.delayMs ?? 1200);
    } else {
      overlayState.visible = false;
      overlayState.expanded = false;
      overlayState.paused = false;
      overlayState.redirectFeedback = '';
      renderOverlay();
    }
    return;
  }

  overlayState.visible = true;
  if (req.messageId) overlayState.messageId = req.messageId;
  if (req.mode) overlayState.mode = req.mode;
  if (typeof req.paused === 'boolean') overlayState.paused = req.paused;
  if (req.suggestedIncrement) overlayState.suggestedIncrement = Number(req.suggestedIncrement);
  if (req.status) {
    overlayState.status = req.status;
    overlayState.redirectFeedback = '';
  }
  renderOverlay();
}

// ── Message listener ──────────────────────────────────────────────────────

try {
  chrome.runtime.onMessage.addListener((req, _sender, respond) => {
    if (req.action === 'extractContent') { respond(extractPageContent()); return true; }
    if (req.action === 'getTree')        { try { respond({ success: true, tree: buildPageTree() }); } catch (e) { respond({ success: false, error: e.message }); } return true; }
    if (req.action === 'executeTool')    { respond(runTool(req.tool, req.args)); return true; }
    if (req.action === 'agentOverlay')   { handleOverlayMessage(req); respond({ success: true }); return true; }
  });
} catch (e) {
  // Extension was reloaded — this content script is stale, ignore silently
}
