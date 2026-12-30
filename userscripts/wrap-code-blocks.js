// @name Wrap Markdown & Text Code Blocks
// @name:zh-CN 代码块智能自动折行
// @name:zh-TW 程式碼區塊智慧自動折行
// @description Automatically word-wrap Markdown and plain-text code blocks, with a per-block wrap toggle button in every code block header.
// @description:zh-CN 默认对 Markdown 与纯文本代码块自动折行，并在每个代码块右上角工具栏添加折行一键切换按钮。
// @description:zh-TW 預設對 Markdown 與純文字程式碼區塊自動折行，並在每個程式碼區塊右上角工具列加入折行一鍵切換按鈕。
// @target all

const SVG_NS = 'http://www.w3.org/2000/svg';
const ATTR_WRAP = 'data-gdu-code-wrap';
const ATTR_MANUAL = 'data-gdu-code-wrap-manual';
const ATTR_BTN = 'data-gdu-code-wrap-btn';
const BTN_CLASS = 'gdu-code-wrap-btn';
const FLUSH_DELAY_MS = 40;

const DEFAULT_WRAP_LANGS = new Set([
  'markdown',
  'md',
  'mkd',
  'mkdn',
  'mdown',
  'mdx',
  'text',
  'txt',
  'plain',
  'plaintext',
  'plain text',
  'plain-text',
  '纯文本',
  '純文字',
  '无格式文本',
  '無格式文字',
  'prompt',
  'rst',
  'restructuredtext',
  'asciidoc',
  'adoc',
  'org',
]);

const I18N = {
  btn_wrap_on: {
    zh_CN: '自动折行：已开启（点击关闭）',
    zh_TW: '自動折行：已開啟（點擊關閉）',
    en: 'Word wrap: On (click to disable)',
  },
  btn_wrap_off: {
    zh_CN: '自动折行：已关闭（点击开启）',
    zh_TW: '自動折行：已關閉（點擊開啟）',
    en: 'Word wrap: Off (click to enable)',
  },
};

const CSS = `
code-block[${ATTR_WRAP}="on"] pre,
code-block[${ATTR_WRAP}="on"] pre code,
code-block[${ATTR_WRAP}="on"] code.code-container {
  white-space: pre-wrap !important;
  overflow-wrap: anywhere !important;
  word-break: normal !important;
  overflow-x: auto !important;
  max-width: 100% !important;
  box-sizing: border-box !important;
}

code-block[${ATTR_WRAP}="on"] pre code *,
code-block[${ATTR_WRAP}="on"] code.code-container * {
  white-space: inherit !important;
  overflow-wrap: inherit !important;
  word-break: inherit !important;
}

.${BTN_CLASS} {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  vertical-align: top;
  width: 36px;
  height: 36px;
  padding: 0;
  margin: 0;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: inherit;
  opacity: 0.78;
  cursor: pointer;
  outline: none;
  box-sizing: border-box;
  flex-shrink: 0;
  transition: background-color 150ms ease, opacity 150ms ease, box-shadow 150ms ease;
  -webkit-tap-highlight-color: transparent;
}

.${BTN_CLASS}:hover {
  opacity: 1;
  background-color: color-mix(in srgb, currentColor 12%, transparent);
}

.${BTN_CLASS}:active {
  background-color: color-mix(in srgb, currentColor 20%, transparent);
}

.${BTN_CLASS}:focus-visible {
  opacity: 1;
  box-shadow: inset 0 0 0 2px color-mix(in srgb, currentColor 55%, transparent);
}

.${BTN_CLASS}[aria-pressed="true"] {
  opacity: 1;
  background-color: color-mix(in srgb, currentColor 16%, transparent);
}

.${BTN_CLASS}[aria-pressed="true"]:hover {
  background-color: color-mix(in srgb, currentColor 24%, transparent);
}

.${BTN_CLASS} svg {
  width: 20px;
  height: 20px;
  display: block;
  pointer-events: none;
}
`;

let disposed = false;
let observer = null;
let flushTimer = null;
let fullScanPending = false;
const dirtyBlocks = new Set();
const manualWrapState = new WeakMap();
const unsubscribers = [];

function tr(key) {
  const dict = I18N[key];
  return geminiUserscript.t(dict, dict ? dict.en : key);
}

function normalizeLanguage(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function detectCodeBlockLanguage(block) {
  if (!block || typeof block.querySelector !== 'function') return '';

  const codeEl = block.querySelector('pre code, code.code-container, code');
  if (codeEl) {
    const dataLang = normalizeLanguage(codeEl.getAttribute?.('data-code-language'));
    if (dataLang) return dataLang;

    const className = typeof codeEl.className === 'string' ? codeEl.className : '';
    const m = /(?:^|\s)language-([a-z0-9_+-]+)/i.exec(className);
    if (m && m[1]) return normalizeLanguage(m[1]);
  }

  const deco = block.querySelector('.code-block-decoration');
  if (deco) {
    const buttons = deco.querySelector?.('.buttons');
    const children = Array.from(deco.childNodes || []).filter(n => n && n.nodeType === 1);
    for (const child of children) {
      if (child === buttons) continue;
      if (child.getAttribute?.(ATTR_BTN) === '1') continue;
      if (child.classList?.contains?.('buttons')) continue;
      if (child.tagName?.toLowerCase() === 'button') continue;
      const text = normalizeLanguage(child.textContent);
      if (text) return text;
    }
  }

  return '';
}

function shouldWrapByDefault(lang) {
  if (!lang) return false;
  return DEFAULT_WRAP_LANGS.has(lang);
}

function createWrapIconSvg() {
  const createEl = typeof document.createElementNS === 'function'
    ? (tag) => document.createElementNS(SVG_NS, tag)
    : (tag) => document.createElement(tag);

  const svg = createEl('svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const paths = [
    'M4 6h16',
    'M4 12h13a3 3 0 0 1 0 6h-4',
    'M15 16l-2 2 2 2',
    'M4 18h5',
  ];
  for (const d of paths) {
    const path = createEl('path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function updateButtonState(btn, wrapped) {
  const label = tr(wrapped ? 'btn_wrap_on' : 'btn_wrap_off');
  btn.setAttribute('aria-pressed', wrapped ? 'true' : 'false');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
}

function applyWrapState(block, wrapped, manual) {
  block.setAttribute(ATTR_WRAP, wrapped ? 'on' : 'off');
  if (manual) {
    manualWrapState.set(block, wrapped);
    block.setAttribute(ATTR_MANUAL, '1');
  }
  const btn = block.querySelector?.(`button[${ATTR_BTN}="1"]`);
  if (btn) updateButtonState(btn, wrapped);
}

function findButtonMountPoint(block) {
  const deco = block.querySelector?.('.code-block-decoration');
  if (!deco) return null;

  const buttons = deco.querySelector?.('.buttons');
  if (buttons) {
    return {container: buttons, before: buttons.firstChild || buttons.childNodes?.[0] || null};
  }

  const existingBtn = deco.querySelector?.('gem-icon-button, button');
  if (existingBtn && existingBtn.parentNode) {
    return {container: existingBtn.parentNode, before: existingBtn};
  }

  return {container: deco, before: null};
}

function ensureToggleButton(block, wrapped) {
  let btn = block.querySelector?.(`button[${ATTR_BTN}="1"]`);
  if (btn) {
    updateButtonState(btn, wrapped);
    return btn;
  }

  const mount = findButtonMountPoint(block);
  if (!mount || !mount.container) return null;

  btn = document.createElement('button');
  btn.type = 'button';
  btn.className = BTN_CLASS;
  btn.setAttribute(ATTR_BTN, '1');
  btn.appendChild(createWrapIconSvg());
  updateButtonState(btn, wrapped);

  btn.addEventListener('click', (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    if (disposed) return;
    const nextWrapped = block.getAttribute(ATTR_WRAP) !== 'on';
    applyWrapState(block, nextWrapped, true);
  });

  if (mount.before && typeof mount.container.insertBefore === 'function') {
    mount.container.insertBefore(btn, mount.before);
  } else {
    mount.container.appendChild(btn);
  }
  return btn;
}

function syncCodeBlock(block) {
  if (!block || disposed) return;
  let wrapped;
  if (manualWrapState.has(block)) {
    wrapped = manualWrapState.get(block);
  } else if (block.getAttribute?.(ATTR_MANUAL) === '1') {
    wrapped = block.getAttribute(ATTR_WRAP) === 'on';
  } else {
    const lang = detectCodeBlockLanguage(block);
    wrapped = shouldWrapByDefault(lang);
  }
  applyWrapState(block, wrapped, false);
  ensureToggleButton(block, wrapped);
}

function scanAllCodeBlocks() {
  if (disposed || typeof document.querySelectorAll !== 'function') return;
  const blocks = document.querySelectorAll('code-block');
  for (const block of blocks) {
    syncCodeBlock(block);
  }
}

function flushPending() {
  flushTimer = null;
  if (disposed) {
    dirtyBlocks.clear();
    fullScanPending = false;
    return;
  }
  if (fullScanPending) {
    fullScanPending = false;
    dirtyBlocks.clear();
    scanAllCodeBlocks();
    return;
  }
  const batch = Array.from(dirtyBlocks);
  dirtyBlocks.clear();
  for (const block of batch) {
    if (block.isConnected === false) continue;
    syncCodeBlock(block);
  }
}

function scheduleFlush() {
  if (disposed || flushTimer !== null) return;
  flushTimer = setTimeout(flushPending, FLUSH_DELAY_MS);
}

function scheduleFullScan() {
  if (disposed) return;
  fullScanPending = true;
  scheduleFlush();
}

function isOwnButtonNode(node) {
  if (!node || node.nodeType !== 1) return false;
  return node.getAttribute?.(ATTR_BTN) === '1' || Boolean(node.closest?.(`button[${ATTR_BTN}="1"]`));
}

function collectBlocksFromNode(node) {
  if (!node || node.nodeType !== 1 || isOwnButtonNode(node)) return;
  if (node.tagName?.toLowerCase() === 'code-block') {
    dirtyBlocks.add(node);
    return;
  }
  const ancestorBlock = node.closest?.('code-block');
  if (ancestorBlock) {
    dirtyBlocks.add(ancestorBlock);
    return;
  }
  if (typeof node.querySelectorAll === 'function') {
    const nested = node.querySelectorAll('code-block');
    for (const block of nested) {
      dirtyBlocks.add(block);
    }
  }
}

function onMutations(records) {
  if (disposed) return;
  let queued = false;
  for (const rec of records) {
    if (!rec) continue;
    if (rec.target && rec.target.nodeType === 1 && !isOwnButtonNode(rec.target)) {
      const targetBlock = rec.target.tagName?.toLowerCase() === 'code-block'
        ? rec.target
        : rec.target.closest?.('code-block');
      if (targetBlock) {
        const onlyOwnBtn = rec.addedNodes?.length > 0 &&
          Array.from(rec.addedNodes).every(isOwnButtonNode);
        if (!onlyOwnBtn) {
          dirtyBlocks.add(targetBlock);
          queued = true;
        }
      }
    }
    if (rec.addedNodes && rec.addedNodes.length > 0) {
      const before = dirtyBlocks.size;
      for (const added of rec.addedNodes) {
        collectBlocksFromNode(added);
      }
      if (dirtyBlocks.size > before) queued = true;
    }
  }
  if (queued) scheduleFlush();
}

function injectStyles() {
  if (typeof CSSStyleSheet === 'function' && Array.isArray(document.adoptedStyleSheets)) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet);
    };
  }
  const style = document.createElement('style');
  style.setAttribute('data-gemini-userscript', geminiUserscript.filename);
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);
  return () => {
    style.remove();
  };
}

const removeStyles = injectStyles();
scanAllCodeBlocks();

if (typeof MutationObserver === 'function') {
  const rootTarget = document.body || document.documentElement || document;
  if (rootTarget) {
    observer = new MutationObserver(onMutations);
    observer.observe(rootTarget, {childList: true, subtree: true});
  }
}

window.addEventListener?.('popstate', scheduleFullScan);

try {
  const unsubReset = window.geminiNative?.onResetMiniChat?.(scheduleFullScan);
  if (typeof unsubReset === 'function') unsubscribers.push(unsubReset);
} catch {}

geminiUserscript.log('mounted smart code-block word-wrap');

return () => {
  disposed = true;
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  dirtyBlocks.clear();
  fullScanPending = false;

  window.removeEventListener?.('popstate', scheduleFullScan);
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {}
  }
  unsubscribers.length = 0;

  if (typeof document.querySelectorAll === 'function') {
    for (const btn of document.querySelectorAll(`button[${ATTR_BTN}="1"]`)) {
      btn.remove?.();
    }
    for (const block of document.querySelectorAll(`code-block[${ATTR_WRAP}], code-block[${ATTR_MANUAL}]`)) {
      block.removeAttribute?.(ATTR_WRAP);
      block.removeAttribute?.(ATTR_MANUAL);
    }
  }

  removeStyles();
};
