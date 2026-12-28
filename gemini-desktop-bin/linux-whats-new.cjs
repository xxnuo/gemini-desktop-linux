// SPDX-License-Identifier: MIT
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VALID_TABS = new Set(['general', 'privacy', 'tasks', 'userscripts', 'about']);
const ELEMENT_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const REPO_URL_PREFIX = 'https://github.com/xxnuo/gemini-desktop-linux';
const AUTO_SHOW_SETTLE_MS = 450;
const PENDING_NAV_TTL_MS = 15_000;

const UI_MESSAGES = {
  en: {
    dialog_title_welcome: 'Welcome to Gemini Desktop',
    dialog_title_upgrade: "What's New in Gemini Desktop",
    dialog_title_manual: "What's New & Feature Guide",
    tab_whats_new: "What's New",
    tab_guide: 'Linux Features',
    tab_changelog: 'Update History',
    btn_open_setting: 'Go to setting',
    btn_got_it: 'Got it',
    btn_close: 'Close',
    btn_releases: 'GitHub Releases',
    notes_heading: 'Requirements & Notes',
    empty_highlights: 'Minor updates and stability improvements.',
    about_title: "What's New & Feature Guide",
    about_desc: 'View recent changes and find where Linux features live in Settings.',
    about_btn: 'Open',
    location_prefix: 'Location: ',
    version_date_sep: ' · ',
  },
  zh_CN: {
    dialog_title_welcome: '欢迎使用 Gemini Desktop',
    dialog_title_upgrade: 'Gemini Desktop 已更新',
    dialog_title_manual: '更新内容与功能指南',
    tab_whats_new: '本次更新',
    tab_guide: 'Linux 专属功能',
    tab_changelog: '历史更新',
    btn_open_setting: '前往设置',
    btn_got_it: '知道了',
    btn_close: '关闭',
    btn_releases: 'GitHub Releases',
    notes_heading: '环境与依赖说明',
    empty_highlights: '包含常规更新与稳定性改进。',
    about_title: '更新内容与功能指南',
    about_desc: '查看版本更新亮点，并快速定位各项 Linux 功能的设置入口。',
    about_btn: '查看',
    location_prefix: '位置：',
    version_date_sep: ' · ',
  },
  zh_TW: {
    dialog_title_welcome: '歡迎使用 Gemini Desktop',
    dialog_title_upgrade: 'Gemini Desktop 已更新',
    dialog_title_manual: '更新內容與功能指南',
    tab_whats_new: '本次更新',
    tab_guide: 'Linux 專屬功能',
    tab_changelog: '歷史更新',
    btn_open_setting: '前往設定',
    btn_got_it: '知道了',
    btn_close: '關閉',
    btn_releases: 'GitHub Releases',
    notes_heading: '環境與相依說明',
    empty_highlights: '包含一般更新與穩定性改進。',
    about_title: '更新內容與功能指南',
    about_desc: '檢視版本更新亮點，並快速定位各項 Linux 功能的設定入口。',
    about_btn: '檢視',
    location_prefix: '位置：',
    version_date_sep: ' · ',
  },
};

function defaultConfigDir() {
  return path.join((process.env.XDG_CONFIG_HOME || '').trim() || path.join(os.homedir(), '.config'), 'gemini-desktop');
}

function defaultStateFile(configDirOverride) {
  return path.join(configDirOverride || defaultConfigDir(), 'whats-new.json');
}

function defaultNotesFile() {
  const candidates = [
    path.join(__dirname, '..', 'release-notes.json'),
    path.join(__dirname, 'release-notes.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return candidates[0];
}

function normalizeVersion(raw) {
  const match = /(\d+\.\d+\.\d+)/.exec(String(raw || '').trim());
  return match ? match[1] : String(raw || '').trim();
}

function resolveCurrentVersion() {
  try {
    const {app} = require('electron');
    const v = normalizeVersion(app?.getVersion?.());
    if (v) return v;
  } catch {}
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const v = normalizeVersion(pkg?.version);
    if (v) return v;
  } catch {}
  return '0.0.0';
}

function isTruthyEnv(value) {
  return /^(1|true|yes|on)$/i.test(String(value || '').trim());
}

function resolveCurrentReleaseKey(notesData = loadReleaseNotes(), currentVersion = resolveCurrentVersion()) {
  const curVer = normalizeVersion(currentVersion);
  if (!curVer || curVer === '0.0.0') return curVer;
  const releases = Array.isArray(notesData?.releases) ? notesData.releases : [];
  const match = releases.find(r => normalizeVersion(r.version || r.tag) === curVer);
  const tag = typeof match?.tag === 'string' ? match.tag.trim() : '';
  return tag || curVer;
}

function readState(stateFile = defaultStateFile()) {
  try {
    const raw = fs.readFileSync(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return {
      lastSeenVersion: typeof parsed.lastSeenVersion === 'string' ? parsed.lastSeenVersion.trim() : '',
      dismissedAt: typeof parsed.dismissedAt === 'string' ? parsed.dismissedAt : '',
    };
  } catch {
    return {};
  }
}

function writeState(stateFile, nextState) {
  try {
    fs.mkdirSync(path.dirname(stateFile), {recursive: true, mode: 0o700});
    const tmp = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(nextState, null, 2)}\n`, {mode: 0o600});
    fs.renameSync(tmp, stateFile);
    return true;
  } catch {
    return false;
  }
}

function shouldAutoShow({currentVersion, state, env = process.env, argv = process.argv} = {}) {
  if (isTruthyEnv(env?.GEMINI_DISABLE_WHATS_NEW)) return null;
  if (Array.isArray(argv) && argv.includes('--no-whats-new')) return null;
  const cur = String(currentVersion || '').trim();
  if (!cur || normalizeVersion(cur) === '0.0.0') return null;
  const seen = String(state?.lastSeenVersion || '').trim();
  if (!seen) return 'welcome';
  if (seen !== cur) return 'upgrade';
  return null;
}

function sanitizeNavTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return null;
  const tab = typeof target.tab === 'string' ? target.tab.trim() : '';
  if (!VALID_TABS.has(tab)) return null;
  const elementId = typeof target.elementId === 'string' && ELEMENT_ID_RE.test(target.elementId.trim())
    ? target.elementId.trim()
    : '';
  return elementId ? {tab, elementId} : {tab};
}

function isAllowedExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.href === REPO_URL_PREFIX || parsed.href.startsWith(`${REPO_URL_PREFIX}/`);
  } catch {
    return false;
  }
}

function resolveUiLocale(rawLocale) {
  const norm = String(rawLocale || '').split('.')[0].trim().replace(/-/g, '_').toLowerCase();
  if (norm === 'zh_tw' || norm === 'zh_hk' || norm === 'zh_mo' || norm.startsWith('zh_hant')) return 'zh_TW';
  if (norm === 'zh' || norm === 'zh_cn' || norm === 'zh_sg' || norm.startsWith('zh_hans')) return 'zh_CN';
  return 'en';
}

function pickLocalized(value, locale) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return value[locale] || value.en || value.zh_CN || value.zh_TW || '';
}

function loadReleaseNotes(notesFile = defaultNotesFile()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(notesFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return {repoUrl: REPO_URL_PREFIX, releases: [], guide: []};
    return parsed;
  } catch {
    return {repoUrl: REPO_URL_PREFIX, releases: [], guide: []};
  }
}

function buildLocalizedPayload({notesData, currentVersion, locale, mode = 'manual'}) {
  const uiLocale = resolveUiLocale(locale);
  const labels = UI_MESSAGES[uiLocale] || UI_MESSAGES.en;
  const releasesRaw = Array.isArray(notesData?.releases) ? notesData.releases : [];
  const localizedReleases = releasesRaw.map(rel => ({
    tag: String(rel.tag || ''),
    version: normalizeVersion(rel.version || rel.tag),
    date: String(rel.date || ''),
    previousTag: typeof rel.previousTag === 'string' ? rel.previousTag : '',
    title: pickLocalized(rel.title, uiLocale),
    summary: pickLocalized(rel.summary, uiLocale),
    highlights: (Array.isArray(rel.highlights) ? rel.highlights : []).map(item => ({
      title: pickLocalized(item.title, uiLocale),
      desc: pickLocalized(item.desc, uiLocale),
      location: pickLocalized(item.location, uiLocale),
      target: sanitizeNavTarget(item.target),
    })),
    notes: Array.isArray(rel.notes?.[uiLocale])
      ? rel.notes[uiLocale].filter(n => typeof n === 'string' && n.trim())
      : (Array.isArray(rel.notes?.en) ? rel.notes.en.filter(n => typeof n === 'string' && n.trim()) : []),
  }));
  const curNorm = normalizeVersion(currentVersion);
  const currentRelease = localizedReleases.find(r => r.version === curNorm) || localizedReleases[0] || null;
  const guideRaw = Array.isArray(notesData?.guide) ? notesData.guide : [];
  const guide = guideRaw.map(group => ({
    id: String(group.id || ''),
    title: pickLocalized(group.title, uiLocale),
    items: (Array.isArray(group.items) ? group.items : []).map(item => ({
      title: pickLocalized(item.title, uiLocale),
      desc: pickLocalized(item.desc, uiLocale),
      location: pickLocalized(item.location, uiLocale),
      defaultState: pickLocalized(item.defaultState, uiLocale),
      target: sanitizeNavTarget(item.target),
    })),
  }));
  const repoUrl = isAllowedExternalUrl(notesData?.repoUrl) ? notesData.repoUrl.replace(/\/+$/, '') : REPO_URL_PREFIX;
  return {
    locale: uiLocale,
    mode: mode === 'welcome' || mode === 'upgrade' ? mode : 'manual',
    version: curNorm,
    repoUrl,
    releasesUrl: `${repoUrl}/releases`,
    labels,
    currentRelease,
    releases: localizedReleases,
    guide,
  };
}

let hooks = null;
let activeView = null;
let activeWin = null;
let activeMode = 'manual';
let activeResizeHandler = null;
let activeClosedHandler = null;
let ipcRegistered = false;
let settingsIpcRegistered = false;
let autoTriggeredThisSession = false;
let autoShowTimer = null;
let pendingNav = null; // {target, expiresAt}
let trackedWins = new WeakSet();
let trackedWcs = new WeakSet();

function currentLocale() {
  try { return hooks?.resolveLocale?.() || 'en'; } catch { return 'en'; }
}

function getTargetWindow(explicitWin) {
  if (explicitWin && !explicitWin.isDestroyed?.()) return explicitWin;
  try { return hooks?.mainWindow?.() || null; } catch { return null; }
}

function isBlockingOverlayUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  if (/\/(?:settings|permission_dialog|display_capture_dialog|crash_reporting_dialog|loading|offline|whats_new)\.html(?:[?#]|$)/.test(rawUrl)) {
    return true;
  }
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'accounts.google.com') return true;
    if (/\/sign_?in(?:\/|$)/i.test(u.pathname)) return true;
  } catch {}
  return false;
}

function isWindowReadyForAutoShow(win) {
  if (!win || win.isDestroyed?.()) return false;
  if (typeof win.isVisible === 'function' && !win.isVisible()) return false;
  if (typeof win.isMinimized === 'function' && win.isMinimized()) return false;
  const children = Array.isArray(win.contentView?.children) ? win.contentView.children : [];
  let hasGeminiMain = false;
  for (const view of children) {
    if (!view || view === activeView) continue;
    const visible = typeof view.getVisible === 'function' ? view.getVisible() : true;
    if (!visible) continue;
    const wc = view.webContents;
    if (!wc || wc.isDestroyed?.()) continue;
    let url = '';
    try { url = String(wc.getURL?.() || ''); } catch {}
    if (!url) continue;
    if (isBlockingOverlayUrl(url)) return false;
    const isMain = hooks?.isGeminiMainPageUrl
      ? hooks.isGeminiMainPageUrl(url)
      : (url.startsWith('https://gemini.google.com/') && !/^(\/u\/\d+)?\/mini(\/|$)/.test((() => { try { return new URL(url).pathname; } catch { return ''; } })()));
    if (isMain) hasGeminiMain = true;
  }
  return hasGeminiMain;
}

function clearAutoShowTimer() {
  if (autoShowTimer !== null) {
    clearTimeout(autoShowTimer);
    autoShowTimer = null;
  }
}

function markSeen(version) {
  const cur = String(version !== undefined ? version : resolveCurrentReleaseKey()).trim();
  if (!cur || normalizeVersion(cur) === '0.0.0') return;
  writeState(defaultStateFile(), {
    lastSeenVersion: cur,
    dismissedAt: new Date().toISOString(),
  });
}

function syncBounds() {
  if (!activeView || !activeWin || activeWin.isDestroyed?.()) return;
  try {
    const b = activeWin.getContentBounds();
    activeView.setBounds({x: 0, y: 0, width: Math.max(0, b.width), height: Math.max(0, b.height)});
  } catch {}
}

function isAuthorizedSender(ev) {
  return Boolean(activeView && activeView.webContents && !activeView.webContents.isDestroyed?.() && ev?.sender === activeView.webContents);
}

function registerOverlayIpc() {
  if (ipcRegistered) return;
  const {ipcMain, shell} = require('electron');
  ipcRegistered = true;

  ipcMain.handle('whats-new:get-data', ev => {
    if (!isAuthorizedSender(ev)) return null;
    return buildLocalizedPayload({
      notesData: loadReleaseNotes(),
      currentVersion: resolveCurrentVersion(),
      locale: currentLocale(),
      mode: activeMode,
    });
  });

  ipcMain.on('whats-new:close', ev => {
    if (!isAuthorizedSender(ev)) return;
    markSeen();
    close();
  });

  ipcMain.handle('whats-new:navigate', (ev, rawTarget) => {
    if (!isAuthorizedSender(ev)) return {ok: false};
    const target = sanitizeNavTarget(rawTarget);
    if (!target) return {ok: false};
    markSeen();
    pendingNav = {target, expiresAt: Date.now() + PENDING_NAV_TTL_MS};
    close();
    try { hooks?.emit?.({cmd: 'OPEN_SETTINGS'}); } catch {}
    return {ok: true};
  });

  ipcMain.handle('whats-new:open-external', async (ev, rawUrl) => {
    if (!isAuthorizedSender(ev)) return {ok: false};
    if (!isAllowedExternalUrl(rawUrl)) return {ok: false};
    try {
      await shell.openExternal(rawUrl.trim());
      return {ok: true};
    } catch {
      return {ok: false};
    }
  });
}

function focusWebContentsIfWindowFocused(win, wc) {
  if (!win || win.isDestroyed?.()) return false;
  if (typeof win.isVisible === 'function' && !win.isVisible()) return false;
  if (typeof win.isMinimized === 'function' && win.isMinimized()) return false;
  if (typeof win.isFocused === 'function' && !win.isFocused()) return false;
  if (!wc || wc.isDestroyed?.()) return false;
  if (typeof wc.isFocused === 'function' && wc.isFocused()) return false;
  wc.focus?.();
  return true;
}

function open(explicitWin, options = {}) {
  const win = getTargetWindow(explicitWin);
  if (!win || !win.contentView) return false;
  const mode = options.mode === 'welcome' || options.mode === 'upgrade' ? options.mode : 'manual';
  activeMode = mode;
  registerOverlayIpc();

  if (activeView && activeWin === win && !activeView.webContents?.isDestroyed?.()) {
    try {
      win.contentView.removeChildView(activeView);
      win.contentView.addChildView(activeView);
    } catch {}
    syncBounds();
    try { focusWebContentsIfWindowFocused(win, activeView.webContents); } catch {}
    return true;
  }

  close({skipFocus: true});
  const {WebContentsView} = require('electron');
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'whats_new', 'whats_new_preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  view.setBackgroundColor('#00000000');
  activeView = view;
  activeWin = win;

  try {
    win.contentView.addChildView(view);
  } catch {
    activeView = null;
    activeWin = null;
    try { view.webContents?.close?.(); } catch {}
    return false;
  }
  syncBounds();

  activeResizeHandler = () => syncBounds();
  activeClosedHandler = () => {
    if (activeWin === win) close({skipFocus: true});
  };
  win.on?.('resize', activeResizeHandler);
  win.on?.('closed', activeClosedHandler);

  try {
    view.webContents.setWindowOpenHandler?.(() => ({action: 'deny'}));
    view.webContents.on?.('will-navigate', (ev, url) => {
      if (!String(url || '').startsWith('app://bundle/src/whats_new/')) {
        ev.preventDefault();
      }
    });
    view.webContents.loadURL('app://bundle/src/whats_new/whats_new.html');
    focusWebContentsIfWindowFocused(win, view.webContents);
  } catch {
    close();
    return false;
  }

  // Record seen version immediately once displayed so unexpected exits never loop popups.
  markSeen();
  return true;
}

function close(options = {}) {
  clearAutoShowTimer();
  const view = activeView;
  const win = activeWin;
  const resizeHandler = activeResizeHandler;
  const closedHandler = activeClosedHandler;
  activeView = null;
  activeWin = null;
  activeResizeHandler = null;
  activeClosedHandler = null;

  if (win && !win.isDestroyed?.()) {
    if (resizeHandler) try { win.removeListener?.('resize', resizeHandler); } catch {}
    if (closedHandler) try { win.removeListener?.('closed', closedHandler); } catch {}
    if (view && win.contentView) {
      try { win.contentView.removeChildView(view); } catch {}
    }
  }
  if (view && !view.webContents?.isDestroyed?.()) {
    try { view.webContents.close(); } catch {}
  }
  if (!options.skipFocus) {
    try {
      const mainWc = hooks?.findMainWebContents?.();
      focusWebContentsIfWindowFocused(win, mainWc);
    } catch {}
  }
}

function maybeAutoShow(explicitWin) {
  if (autoTriggeredThisSession || activeView) return;
  const win = getTargetWindow(explicitWin);
  if (!win) return;
  const curKey = resolveCurrentReleaseKey();
  const mode = shouldAutoShow({currentVersion: curKey, state: readState()});
  if (!mode) return;
  if (!isWindowReadyForAutoShow(win)) return;
  if (autoShowTimer !== null) return;

  autoShowTimer = setTimeout(() => {
    autoShowTimer = null;
    if (autoTriggeredThisSession || activeView) return;
    const liveWin = getTargetWindow(win);
    if (!liveWin || !isWindowReadyForAutoShow(liveWin)) return;
    const freshMode = shouldAutoShow({currentVersion: resolveCurrentReleaseKey(), state: readState()});
    if (!freshMode) return;
    autoTriggeredThisSession = true;
    open(liveWin, {mode: freshMode, source: 'auto'});
  }, AUTO_SHOW_SETTLE_MS);
  autoShowTimer.unref?.();
}

function observeChildViews(win) {
  const children = Array.isArray(win?.contentView?.children) ? win.contentView.children : [];
  for (const view of children) {
    if (!view || view === activeView) continue;
    const wc = view.webContents;
    if (!wc || wc.isDestroyed?.() || trackedWcs.has(wc)) continue;
    trackedWcs.add(wc);
    const onNav = () => maybeAutoShow(win);
    wc.on?.('did-finish-load', onNav);
    wc.on?.('did-navigate-in-page', onNav);
  }
}

function trackMainWindow(win) {
  if (!win || win.isDestroyed?.() || trackedWins.has(win)) return;
  trackedWins.add(win);
  const check = () => {
    observeChildViews(win);
    maybeAutoShow(win);
  };
  win.on?.('show', check);
  if (win.contentView && typeof win.contentView.addChildView === 'function' && !win.contentView.__linuxWhatsNewWrapped) {
    const origAdd = win.contentView.addChildView.bind(win.contentView);
    win.contentView.__linuxWhatsNewWrapped = true;
    win.contentView.addChildView = (...args) => {
      const res = origAdd(...args);
      setTimeout(check, 50).unref?.();
      return res;
    };
  }
  check();
}

function init(nextHooks) {
  hooks = nextHooks || null;
  const win = getTargetWindow();
  if (win) trackMainWindow(win);
}

function stop() {
  close({skipFocus: true});
  hooks = null;
}

function consumePendingNav() {
  if (!pendingNav) return null;
  const cur = pendingNav;
  pendingNav = null;
  if (cur.expiresAt < Date.now()) return null;
  return cur.target;
}

function registerSettingsIpc(ipcHelper, isAuthorized, closeSettingsFn) {
  if (settingsIpcRegistered) return;
  settingsIpcRegistered = true;

  ipcHelper.handleIpc('settings:consume-pending-nav', ev => {
    if (!isAuthorized(ev)) return null;
    if (activeView) close({skipFocus: true});
    return consumePendingNav();
  });

  ipcHelper.handleIpc('settings:open-whats-new', ev => {
    if (!isAuthorized(ev)) return {ok: false};
    try { closeSettingsFn?.(); } catch {}
    const ok = open(getTargetWindow(), {mode: 'manual', source: 'settings'});
    return {ok};
  });

  ipcHelper.handleIpc('settings:get-whats-new-meta', ev => {
    if (!isAuthorized(ev)) return null;
    const uiLocale = resolveUiLocale(currentLocale());
    const labels = UI_MESSAGES[uiLocale] || UI_MESSAGES.en;
    const notesData = loadReleaseNotes();
    const curVer = resolveCurrentVersion();
    const rel = (Array.isArray(notesData.releases) ? notesData.releases : [])
      .find(r => normalizeVersion(r.version || r.tag) === curVer) || notesData.releases?.[0] || null;
    return {
      version: curVer,
      tag: rel?.tag || `v${curVer}-1`,
      title: labels.about_title,
      desc: labels.about_desc,
      btn: labels.about_btn,
    };
  });
}

module.exports = {
  init,
  stop,
  open,
  close,
  trackMainWindow,
  maybeAutoShow,
  registerSettingsIpc,
  // Testable pure helpers
  normalizeVersion,
  resolveCurrentVersion,
  resolveCurrentReleaseKey,
  readState,
  writeState,
  shouldAutoShow,
  sanitizeNavTarget,
  isAllowedExternalUrl,
  resolveUiLocale,
  buildLocalizedPayload,
  loadReleaseNotes,
  defaultStateFile,
  focusWebContentsIfWindowFocused,
};
