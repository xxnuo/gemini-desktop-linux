// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const REPO_TMP_ROOT = path.join(__dirname, '..', '.tmp');

function makeTempDir(t, prefix) {
  fs.mkdirSync(REPO_TMP_ROOT, {recursive: true});
  const dir = fs.mkdtempSync(path.join(REPO_TMP_ROOT, prefix));
  t.after(() => {
    try { fs.rmSync(dir, {recursive: true, force: true}); } catch {}
  });
  return dir;
}

function loadLinuxWithMocks(t, {extraEnv = {}, electronOverrides = {}, nativeAddon = null} = {}) {
  const linuxPath = path.join(__dirname, 'linux.cjs');
  const nativePath = path.join(__dirname, 'gemini_native.node');
  const origLoad = Module._load;
  const savedEnv = {};

  for (const k of Object.keys(extraEnv)) {
    savedEnv[k] = process.env[k];
    if (extraEnv[k] === undefined) delete process.env[k];
    else process.env[k] = extraEnv[k];
  }

  const appEmitter = new EventEmitter();
  appEmitter.setDesktopName = () => {};
  appEmitter.commandLine = {
    getSwitchValue: () => '',
    appendSwitch: () => {},
    hasSwitch: () => false,
  };
  appEmitter.setPath = () => {};
  appEmitter.getPath = name => path.join(REPO_TMP_ROOT, `mock-${name}`);
  appEmitter.getLocale = () => 'en-US';
  appEmitter.isReady = () => true;
  appEmitter.whenReady = async () => {};

  const mockTrayInstances = [];
  class MockTray extends EventEmitter {
    constructor(icon) {
      super();
      this.icon = icon;
      this.destroyed = false;
      this.menu = null;
      mockTrayInstances.push(this);
    }
    setToolTip(tip) { this.tooltip = tip; }
    setContextMenu(menu) { this.menu = menu; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const mockElectron = {
    app: appEmitter,
    BaseWindow: {getAllWindows: () => []},
    Menu: {buildFromTemplate: tpl => ({template: tpl, popup() {}})},
    Tray: MockTray,
    clipboard: {writeText: () => {}},
    desktopCapturer: {getSources: async () => []},
    globalShortcut: {
      register: () => true,
      unregister() {},
      unregisterAll() {},
      isRegistered: () => false,
    },
    nativeImage: {createFromPath: () => ({resize: () => ({})})},
    Notification: class MockNotification {
      static isSupported() { return true; }
      constructor(opts) { this.opts = opts; }
      show() {}
    },
    screen: {getAllDisplays: () => []},
    shell: {},
    dialog: {},
    webContents: {getAllWebContents: () => []},
    ...electronOverrides,
  };

  if (electronOverrides.app) {
    mockElectron.app = Object.assign(appEmitter, electronOverrides.app);
  }

  delete require.cache[linuxPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return mockElectron;
    if (nativeAddon !== null && (request === './gemini_native.node' || request === nativePath)) {
      if (nativeAddon instanceof Error) throw nativeAddon;
      return nativeAddon;
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let mod;
  try {
    mod = require(linuxPath);
  } catch (err) {
    Module._load = origLoad;
    throw err;
  } finally {
    if (nativeAddon === null) {
      Module._load = origLoad;
    }
  }

  t.after(() => {
    Module._load = origLoad;
    try { mod.stop?.(); } catch {}
    delete require.cache[linuxPath];
    for (const k of Object.keys(extraEnv)) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  return {linux: mod, mockElectron, appEmitter, mockTrayInstances};
}

test('resolveAutostartExec honors sanitized GEMINI_DESKTOP_EXEC and non-FHS fallback', t => {
  const {linux} = loadLinuxWithMocks(t);

  assert.equal(
    linux.resolveAutostartExec('  /nix/store/abc/bin/gemini-desktop\n', () => true),
    '/nix/store/abc/bin/gemini-desktop',
  );
  assert.equal(
    linux.resolveAutostartExec('/opt/gemini\nExec=evil', () => true),
    '/usr/bin/gemini-desktop',
  );
  assert.equal(
    linux.resolveAutostartExec('/opt/gemini\rExec=evil', () => false),
    'gemini-desktop',
  );
  assert.equal(
    linux.resolveAutostartExec('   \r\n  ', () => true),
    '/usr/bin/gemini-desktop',
  );
  assert.equal(
    linux.resolveAutostartExec('', () => false),
    'gemini-desktop',
  );
  assert.equal(
    linux.resolveAutostartExec(undefined, p => p === '/usr/bin/gemini-desktop'),
    '/usr/bin/gemini-desktop',
  );
});

test('setAutostart writes desktop entry with GEMINI_DESKTOP_EXEC and removes it on disable', t => {
  const xdgConfig = makeTempDir(t, 'test-autostart-');
  const {linux} = loadLinuxWithMocks(t, {
    extraEnv: {
      XDG_CONFIG_HOME: xdgConfig,
      GEMINI_DESKTOP_EXEC: '  /run/current-system/sw/bin/gemini-desktop  ',
    },
  });

  assert.equal(linux.setAutostart(true), true);
  assert.equal(linux.autostartStatus(), true);
  const desktopPath = path.join(xdgConfig, 'autostart', 'com.google.Gemini.desktop');
  const content = fs.readFileSync(desktopPath, 'utf8');
  assert.match(content, /^Exec=\/run\/current-system\/sw\/bin\/gemini-desktop --hide$/m);
  assert.match(content, /^TryExec=\/run\/current-system\/sw\/bin\/gemini-desktop$/m);

  assert.equal(linux.setAutostart(false), true);
  assert.equal(linux.autostartStatus(), false);
  assert.equal(fs.existsSync(desktopPath), false);
});

function loadAuthWithMocks(t, {electronMock = null} = {}) {
  const authPath = path.join(__dirname, 'linux-auth.cjs');
  const origLoad = Module._load;

  delete require.cache[authPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      if (electronMock === null) {
        const err = new Error('Cannot find module electron');
        err.code = 'MODULE_NOT_FOUND';
        throw err;
      }
      return electronMock;
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let auth;
  try {
    auth = require(authPath);
  } finally {
    // Keep patched _load active only while test calls lazy getElectron()
  }

  t.after(() => {
    Module._load = origLoad;
    delete require.cache[authPath];
  });

  return auth;
}

test('fetchWithTimeout uses electron.net.fetch with credentials: omit when ready', async t => {
  const calls = [];
  const auth = loadAuthWithMocks(t, {
    electronMock: {
      app: {isReady: () => true, whenReady: async () => {}},
      net: {
        async fetch(url, opts) {
          calls.push({url, opts});
          return {ok: true, status: 200, text: async () => 'ok'};
        },
      },
    },
  });

  const resp = await auth.fetchWithTimeout('https://example.test/token', {method: 'POST'}, 500);
  assert.equal(resp.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.test/token');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.credentials, 'omit');
  assert.ok(calls[0].opts.signal instanceof AbortSignal);
  assert.equal(calls[0].opts.signal.aborted, false);
});

test('fetchWithTimeout awaits app.whenReady() before starting the request timeout timer', async t => {
  let ready = false;
  const calls = [];
  const auth = loadAuthWithMocks(t, {
    electronMock: {
      app: {
        isReady: () => ready,
        whenReady: () => new Promise(resolve => {
          setTimeout(() => {
            ready = true;
            resolve();
          }, 70);
        }),
      },
      net: {
        fetch(url, opts) {
          calls.push({url, opts});
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve({ok: true, status: 200}), 50);
            opts.signal.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            }, {once: true});
          });
        },
      },
    },
  });

  // Total time ~120ms > 90ms timeoutMs, so this only passes if timeout starts AFTER whenReady()
  const resp = await auth.fetchWithTimeout('https://example.test/ready', {}, 90);
  assert.equal(resp.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.credentials, 'omit');
});

test('fetchWithTimeout aborts electron.net.fetch when request exceeds timeoutMs', async t => {
  let aborted = false;
  const auth = loadAuthWithMocks(t, {
    electronMock: {
      app: {isReady: () => true, whenReady: async () => {}},
      net: {
        fetch(_url, opts) {
          return new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              aborted = true;
              reject(new DOMException('Aborted', 'AbortError'));
            }, {once: true});
          });
        },
      },
    },
  });

  await assert.rejects(
    () => auth.fetchWithTimeout('https://example.test/slow', {}, 40),
    err => err && err.name === 'AbortError',
  );
  assert.equal(aborted, true);
});

test('fetchWithTimeout bounds hanging whenReady() and falls back to global fetch', async t => {
  const origFetch = globalThis.fetch;
  const globalCalls = [];
  globalThis.fetch = async (url, opts) => {
    globalCalls.push({url, opts});
    return {ok: true, status: 200};
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const auth = loadAuthWithMocks(t, {
    electronMock: {
      app: {
        isReady: () => false,
        whenReady: () => new Promise(() => {}),
      },
      net: {
        fetch: async () => { throw new Error('should not call net.fetch while not ready'); },
      },
    },
  });

  const resp = await auth.fetchWithTimeout('https://example.test/hang-ready', {method: 'GET'}, 40);
  assert.equal(resp.ok, true);
  assert.equal(globalCalls.length, 1);
  assert.equal(globalCalls[0].url, 'https://example.test/hang-ready');
  assert.ok(globalCalls[0].opts.signal instanceof AbortSignal);
});

test('fetchWithTimeout falls back to global fetch outside Electron and enforces timeout', async t => {
  const origFetch = globalThis.fetch;
  const globalCalls = [];
  globalThis.fetch = (url, opts) => {
    globalCalls.push({url, opts});
    if (url.endsWith('/ok')) {
      return Promise.resolve({ok: true, status: 200});
    }
    return new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      }, {once: true});
    });
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const auth = loadAuthWithMocks(t, {electronMock: null});

  const okResp = await auth.fetchWithTimeout('https://example.test/ok', {method: 'GET'}, 200);
  assert.equal(okResp.ok, true);
  assert.equal(globalCalls.length, 1);
  assert.equal(globalCalls[0].opts.credentials, undefined);

  await assert.rejects(
    () => auth.fetchWithTimeout('https://example.test/timeout', {}, 35),
    err => err && err.name === 'AbortError',
  );
});

test('linux.cjs fallback refreshConnectorToken reuses electron.net.fetch via linux-auth.cjs', async t => {
  const xdgConfig = makeTempDir(t, 'test-proxy-refresh-');
  const authDir = path.join(xdgConfig, 'gemini-desktop');
  fs.mkdirSync(authDir, {recursive: true});
  fs.writeFileSync(path.join(authDir, 'connector-auth.json'), JSON.stringify({
    refreshToken: 'rt-test',
    accountKey: 'acct-key-1',
    email: 'user@example.test',
  }));

  const netCalls = [];
  const origLoad = Module._load;
  const authPath = path.join(__dirname, 'linux-auth.cjs');
  const linuxPath = path.join(__dirname, 'linux.cjs');

  const mockElectron = {
    app: Object.assign(new EventEmitter(), {
      setDesktopName() {},
      commandLine: {getSwitchValue: () => '', appendSwitch() {}, hasSwitch: () => false},
      setPath() {},
      getPath: name => path.join(REPO_TMP_ROOT, `mock-${name}`),
      getLocale: () => 'en-US',
      isReady: () => true,
      whenReady: async () => {},
    }),
    net: {
      async fetch(url, opts) {
        netCalls.push({url, opts});
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({access_token: 'new-token', expires_in: 3600}),
        };
      },
    },
    BaseWindow: {getAllWindows: () => []},
    Menu: {buildFromTemplate: () => ({popup() {}})},
    Tray: class {},
    clipboard: {writeText() {}},
    desktopCapturer: {getSources: async () => []},
    globalShortcut: {register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false},
    nativeImage: {createFromPath: () => ({resize: () => ({})})},
    screen: {getAllDisplays: () => []},
    shell: {},
    dialog: {},
    webContents: {getAllWebContents: () => []},
  };

  const savedXdg = process.env.XDG_CONFIG_HOME;
  const savedAccessToken = process.env.GEMINI_ACCESS_TOKEN;
  process.env.XDG_CONFIG_HOME = xdgConfig;
  delete process.env.GEMINI_ACCESS_TOKEN;

  delete require.cache[authPath];
  delete require.cache[linuxPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return mockElectron;
    return origLoad.call(this, request, parent, isMain);
  };

  t.after(() => {
    Module._load = origLoad;
    delete require.cache[authPath];
    delete require.cache[linuxPath];
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
    if (savedAccessToken === undefined) delete process.env.GEMINI_ACCESS_TOKEN;
    else process.env.GEMINI_ACCESS_TOKEN = savedAccessToken;
  });

  const linux = require(linuxPath);
  const ok = await linux.refreshConnectorToken(true);
  assert.equal(ok, true);
  assert.equal(netCalls.length, 1);
  assert.equal(netCalls[0].url, 'https://www.googleapis.com/oauth2/v4/token');
  assert.equal(netCalls[0].opts.credentials, 'omit');
  assert.ok(netCalls[0].opts.signal instanceof AbortSignal);
});

test('sanitizeDownloadFilename strips path traversal, control chars, invalid chars, and clamps UTF-8 length', t => {
  const {linux} = loadLinuxWithMocks(t);

  assert.equal(linux.sanitizeDownloadFilename(''), 'download');
  assert.equal(linux.sanitizeDownloadFilename('.'), 'download');
  assert.equal(linux.sanitizeDownloadFilename('..'), 'download');
  assert.equal(linux.sanitizeDownloadFilename('   ...   '), 'download');
  assert.equal(linux.sanitizeDownloadFilename('../../../etc/passwd'), 'passwd');
  assert.equal(linux.sanitizeDownloadFilename('C:\\Users\\alice\\Gemini_Image.webp'), 'Gemini_Image.webp');
  assert.equal(linux.sanitizeDownloadFilename('bad\x00name\nwith:chars?.png'), 'badnamewith_chars_.png');

  const longAscii = `${'a'.repeat(300)}.png`;
  const cleanAscii = linux.sanitizeDownloadFilename(longAscii);
  assert.ok(Buffer.byteLength(cleanAscii, 'utf8') <= 240);
  assert.ok(cleanAscii.endsWith('.png'));

  const longUtf8 = `${'图'.repeat(100)}.webp`;
  const cleanUtf8 = linux.sanitizeDownloadFilename(longUtf8);
  assert.ok(Buffer.byteLength(cleanUtf8, 'utf8') <= 240);
  assert.ok(cleanUtf8.endsWith('.webp'));
});

test('resolveUniqueDownloadPath deduplicates existing files and broken symlinks', t => {
  const dir = makeTempDir(t, 'test-dl-dedup-');
  const {linux} = loadLinuxWithMocks(t);

  const first = linux.resolveUniqueDownloadPath(dir, 'image.png');
  assert.equal(first, path.join(dir, 'image.png'));

  fs.writeFileSync(first, '1');
  const second = linux.resolveUniqueDownloadPath(dir, 'image.png');
  assert.equal(second, path.join(dir, 'image_1.png'));

  // Broken symlink at image_1.png must also be avoided
  fs.symlinkSync(path.join(dir, 'missing-target'), second);
  const third = linux.resolveUniqueDownloadPath(dir, 'image.png');
  assert.equal(third, path.join(dir, 'image_2.png'));
});

test('handleWillDownload creates downloads dir, calls setSavePath synchronously, and notifies only on real failure', t => {
  const baseDir = makeTempDir(t, 'test-will-dl-');
  const downloadsDir = path.join(baseDir, 'nested', 'Downloads');
  const shownNotifications = [];

  class TrackingNotification {
    static isSupported() { return true; }
    constructor(opts) { this.opts = opts; }
    show() { shownNotifications.push(this.opts); }
  }

  const {linux} = loadLinuxWithMocks(t, {
    electronOverrides: {
      app: {getPath: name => (name === 'downloads' ? downloadsDir : baseDir)},
      Notification: TrackingNotification,
    },
  });

  const makeItem = (filename, url = 'blob:null/12345678-1234-1234-1234-1234567890ab') => {
    const item = new EventEmitter();
    let savedPath = '';
    item.setSavePathCalls = [];
    item.cancelled = false;
    item.getURL = () => url;
    item.getFilename = () => filename;
    item.setSavePath = p => {
      savedPath = p;
      item.setSavePathCalls.push(p);
    };
    item.getSavePath = () => savedPath;
    item.cancel = () => { item.cancelled = true; };
    return item;
  };

  const logs = {info: [], warn: []};
  const logger = {
    info: (...args) => logs.info.push(args),
    warn: (...args) => logs.warn.push(args),
  };

  // 1. Directory does not exist yet -> created synchronously, setSavePath called synchronously
  assert.equal(fs.existsSync(downloadsDir), false);
  const item1 = makeItem('generated.webp');
  const savePath1 = linux.handleWillDownload({}, item1, {log: logger, formatUrl: u => u});
  assert.equal(fs.existsSync(downloadsDir), true);
  assert.equal(savePath1, path.join(downloadsDir, 'generated.webp'));
  assert.deepEqual(item1.setSavePathCalls, [savePath1]);

  // Simulate completed download -> no failure notification
  fs.writeFileSync(savePath1, 'img-bytes');
  item1.emit('done', {}, 'completed');
  assert.equal(shownNotifications.length, 0);

  // 2. Second download with same filename -> deduplicated to generated_1.webp; cancelled -> no notification
  const item2 = makeItem('generated.webp');
  const savePath2 = linux.handleWillDownload({}, item2, {log: logger});
  assert.equal(savePath2, path.join(downloadsDir, 'generated_1.webp'));
  assert.deepEqual(item2.setSavePathCalls, [savePath2]);
  item2.emit('done', {}, 'cancelled');
  assert.equal(shownNotifications.length, 0);

  // 3. Interrupted failure -> warns and shows desktop notification
  const item3 = makeItem('broken.png');
  linux.handleWillDownload({}, item3, {log: logger});
  item3.emit('done', {}, 'interrupted');
  assert.equal(shownNotifications.length, 1);
  assert.equal(shownNotifications[0].title, 'Download failed');
  assert.match(shownNotifications[0].body, /broken\.png/);
  assert.match(shownNotifications[0].body, /interrupted/);
  assert.ok(logs.warn.some(args => args.join(' ').includes('Download failed')));
});

test('closeToTray hides when enabled, emits QUIT when disabled, and returns false while quitting', t => {
  const xdgConfig = makeTempDir(t, 'test-close-to-tray-');
  const {linux, appEmitter, mockTrayInstances} = loadLinuxWithMocks(t, {
    extraEnv: {XDG_CONFIG_HOME: xdgConfig},
  });

  const events = [];
  const settings = {openAtLogin: false};
  const getSetting = (key, def) => (Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : def);
  linux.start(msg => events.push(msg), getSetting, k => k);
  events.length = 0;

  const makeCloseEvent = () => {
    const ev = {prevented: false, preventDefault() { this.prevented = true; }};
    return ev;
  };

  // Default (unset) -> closeToTray defaults to true -> HIDE
  const evDefault = makeCloseEvent();
  assert.equal(linux.closeToTray(evDefault), true);
  assert.equal(evDefault.prevented, true);
  assert.deepEqual(events, [{cmd: 'HIDE'}]);

  // Explicit closeToTray = true -> HIDE
  events.length = 0;
  settings.closeToTray = true;
  const evTrue = makeCloseEvent();
  assert.equal(linux.closeToTray(evTrue), true);
  assert.equal(evTrue.prevented, true);
  assert.deepEqual(events, [{cmd: 'HIDE'}]);

  // Explicit closeToTray = false -> emits QUIT (critical so upstream MiniChat / !rw && EP() do not block exit)
  events.length = 0;
  settings.closeToTray = false;
  const evFalse = makeCloseEvent();
  assert.equal(linux.closeToTray(evFalse), true);
  assert.equal(evFalse.prevented, true);
  assert.deepEqual(events, [{cmd: 'QUIT'}]);

  // Even when tray is destroyed, closeToTray = false still emits QUIT
  events.length = 0;
  mockTrayInstances[0].destroy();
  const evFalseNoTray = makeCloseEvent();
  assert.equal(linux.closeToTray(evFalseNoTray), true);
  assert.equal(evFalseNoTray.prevented, true);
  assert.deepEqual(events, [{cmd: 'QUIT'}]);

  // When closeToTray = true and tray is destroyed -> returns false
  events.length = 0;
  settings.closeToTray = true;
  const evTrueNoTray = makeCloseEvent();
  assert.equal(linux.closeToTray(evTrueNoTray), false);
  assert.equal(evTrueNoTray.prevented, false);
  assert.deepEqual(events, []);

  // Once app emits before-quit -> quitting=true -> returns false without preventing close
  events.length = 0;
  settings.closeToTray = false;
  appEmitter.emit('before-quit');
  const evQuitting = makeCloseEvent();
  assert.equal(linux.closeToTray(evQuitting), false);
  assert.equal(evQuitting.prevented, false);
  assert.deepEqual(events, []);
});

test('settingsMessages exposes localized close-to-tray strings for all supported locales', t => {
  for (const locale of ['en-US', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR']) {
    const {linux} = loadLinuxWithMocks(t, {
      electronOverrides: {app: {getLocale: () => locale}},
    });
    const msgs = linux.settingsMessages();
    assert.ok(typeof msgs.linux_close_to_tray_label === 'string' && msgs.linux_close_to_tray_label.length > 0, locale);
    assert.ok(typeof msgs.linux_close_to_tray_desc === 'string' && msgs.linux_close_to_tray_desc.length > 0, locale);
  }
});

test('registerStcShortcut honors speakToWindowEnabled setting and GEMINI_ENABLE_SPEAK_TO_WINDOW overrides', t => {
  const makeMockShortcut = () => {
    const callbacks = new Map();
    const registered = [];
    const unregistered = [];
    return {
      callbacks,
      registered,
      unregistered,
      api: {
        register(accel, cb) {
          registered.push(accel);
          callbacks.set(accel, cb);
          return true;
        },
        unregister(accel) {
          unregistered.push(accel);
          callbacks.delete(accel);
        },
        unregisterAll() { callbacks.clear(); },
        isRegistered: accel => callbacks.has(accel),
      },
    };
  };

  // 1. Env unset + speakToWindowEnabled=true -> registers Alt+Shift+D and reacts to CONFIG_CHANGED toggle
  {
    const xdgConfig = makeTempDir(t, 'test-stc-setting-');
    const sc = makeMockShortcut();
    const {linux} = loadLinuxWithMocks(t, {
      extraEnv: {
        XDG_CONFIG_HOME: xdgConfig,
        GEMINI_ENABLE_SPEAK_TO_WINDOW: undefined,
        WAYLAND_DISPLAY: 'wayland-0',
      },
      electronOverrides: {globalShortcut: sc.api},
    });
    const events = [];
    const settings = {openAtLogin: false, speakToWindowEnabled: true, stcShortcut: 'Alt+Shift+D'};
    const getSetting = (k, d) => (Object.prototype.hasOwnProperty.call(settings, k) ? settings[k] : d);

    linux.start(msg => events.push(msg), getSetting, k => k);
    assert.ok(sc.registered.includes('Alt+Shift+D'));
    assert.ok(events.some(e => e.cmd === 'HOTKEY_STATUS' && e.slot === 'stc' && e.registered === true));

    events.length = 0;
    sc.callbacks.get('Alt+Shift+D')?.();
    assert.deepEqual(events, [{cmd: 'STC_TRIGGER'}]);

    // Turning off via CONFIG_CHANGED unregisters
    settings.speakToWindowEnabled = false;
    linux.send({cmd: 'CONFIG_CHANGED', key: 'speakToWindowEnabled', value: false});
    assert.ok(sc.unregistered.includes('Alt+Shift+D'));
    assert.equal(sc.callbacks.has('Alt+Shift+D'), false);
  }

  // 2. GEMINI_ENABLE_SPEAK_TO_WINDOW=true overrides speakToWindowEnabled=false
  {
    const xdgConfig = makeTempDir(t, 'test-stc-env-true-');
    const sc = makeMockShortcut();
    const {linux} = loadLinuxWithMocks(t, {
      extraEnv: {
        XDG_CONFIG_HOME: xdgConfig,
        GEMINI_ENABLE_SPEAK_TO_WINDOW: 'true',
      },
      electronOverrides: {globalShortcut: sc.api},
    });
    const settings = {openAtLogin: false, speakToWindowEnabled: false, stcShortcut: 'Ctrl+Shift+D'};
    linux.start(() => {}, (k, d) => (Object.prototype.hasOwnProperty.call(settings, k) ? settings[k] : d), k => k);
    assert.ok(sc.registered.includes('Control+Shift+D'));
  }

  // 3. GEMINI_ENABLE_SPEAK_TO_WINDOW=false overrides speakToWindowEnabled=true
  {
    const xdgConfig = makeTempDir(t, 'test-stc-env-false-');
    const sc = makeMockShortcut();
    const {linux} = loadLinuxWithMocks(t, {
      extraEnv: {
        XDG_CONFIG_HOME: xdgConfig,
        GEMINI_ENABLE_SPEAK_TO_WINDOW: 'false',
      },
      electronOverrides: {globalShortcut: sc.api},
    });
    const settings = {openAtLogin: false, speakToWindowEnabled: true, stcShortcut: 'Alt+Shift+D'};
    linux.start(() => {}, (k, d) => (Object.prototype.hasOwnProperty.call(settings, k) ? settings[k] : d), k => k);
    assert.equal(sc.registered.includes('Alt+Shift+D'), false);
  }
});

test('writeStcFallbackClipboard prefers Wayland data-control native addon and falls back to electron.clipboard', async t => {
  await t.test('Wayland + native addon succeeds without calling Electron clipboard', async st => {
    const nativeWrites = [];
    const electronWrites = [];
    const {linux} = loadLinuxWithMocks(st, {
      extraEnv: {WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland'},
      electronOverrides: {clipboard: {writeText: txt => electronWrites.push(txt)}},
      nativeAddon: {
        writeClipboardTextExcluded(txt) {
          nativeWrites.push(txt);
          return {status: 'ok', sequence: 1};
        },
      },
    });
    const ok = await linux.writeStcFallbackClipboard('hello wayland');
    assert.equal(ok, true);
    assert.deepEqual(nativeWrites, ['hello wayland']);
    assert.deepEqual(electronWrites, []);
  });

  await t.test('Wayland + native addon returns failed -> falls back to Electron clipboard', async st => {
    const nativeWrites = [];
    const electronWrites = [];
    const {linux} = loadLinuxWithMocks(st, {
      extraEnv: {WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland'},
      electronOverrides: {clipboard: {writeText: txt => electronWrites.push(txt)}},
      nativeAddon: {
        writeClipboardTextExcluded(txt) {
          nativeWrites.push(txt);
          return {status: 'failed', sequence: 0};
        },
      },
    });
    const ok = await linux.writeStcFallbackClipboard('fallback text');
    assert.equal(ok, true);
    assert.deepEqual(nativeWrites, ['fallback text']);
    assert.deepEqual(electronWrites, ['fallback text']);
  });

  await t.test('Wayland + native addon throws -> falls back to Electron clipboard', async st => {
    const electronWrites = [];
    const {linux} = loadLinuxWithMocks(st, {
      extraEnv: {WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland'},
      electronOverrides: {clipboard: {writeText: txt => electronWrites.push(txt)}},
      nativeAddon: new Error('native addon load failure'),
    });
    const ok = await linux.writeStcFallbackClipboard('addon missing');
    assert.equal(ok, true);
    assert.deepEqual(electronWrites, ['addon missing']);
  });

  await t.test('X11 -> uses Electron clipboard directly without calling native data-control', async st => {
    const nativeWrites = [];
    const electronWrites = [];
    const {linux} = loadLinuxWithMocks(st, {
      extraEnv: {WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11'},
      electronOverrides: {clipboard: {writeText: txt => electronWrites.push(txt)}},
      nativeAddon: {
        writeClipboardTextExcluded(txt) {
          nativeWrites.push(txt);
          return {status: 'ok', sequence: 1};
        },
      },
    });
    const ok = await linux.writeStcFallbackClipboard('hello x11');
    assert.equal(ok, true);
    assert.deepEqual(nativeWrites, []);
    assert.deepEqual(electronWrites, ['hello x11']);
  });
});

test('parseChromiumProxyString maps Chromium resolveProxy strings to Go-compatible proxy URLs', t => {
  const {linux} = loadLinuxWithMocks(t);
  assert.equal(linux.parseChromiumProxyString('DIRECT'), null);
  assert.equal(linux.parseChromiumProxyString('DIRECT; PROXY 127.0.0.1:7897'), null);
  assert.equal(linux.parseChromiumProxyString('PROXY 127.0.0.1:7897; DIRECT'), 'http://127.0.0.1:7897');
  assert.equal(linux.parseChromiumProxyString('HTTP [::1]:7897'), 'http://[::1]:7897');
  assert.equal(linux.parseChromiumProxyString('HTTPS proxy.example.com:8443'), 'https://proxy.example.com:8443');
  assert.equal(linux.parseChromiumProxyString('SOCKS5 127.0.0.1:1080'), 'socks5://127.0.0.1:1080');
  assert.equal(linux.parseChromiumProxyString('SOCKS 127.0.0.1:1080'), 'socks5://127.0.0.1:1080');
  assert.equal(linux.parseChromiumProxyString(''), null);
});

test('syncProxyEnvFromSystem propagates Chromium system proxy to env without overriding explicit vars', async t => {
  await t.test('populates proxy and default NO_PROXY when env has no proxy vars', async st => {
    const {linux} = loadLinuxWithMocks(st);
    const env = {};
    const url = await linux.syncProxyEnvFromSystem({
      env,
      resolveProxyFn: async () => 'PROXY 127.0.0.1:7897; DIRECT',
    });
    assert.equal(url, 'http://127.0.0.1:7897');
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.https_proxy, 'http://127.0.0.1:7897');
    assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.http_proxy, 'http://127.0.0.1:7897');
    assert.equal(env.NO_PROXY, 'localhost,127.0.0.1,::1');
    assert.equal(env.no_proxy, 'localhost,127.0.0.1,::1');
  });

  await t.test('preserves existing NO_PROXY when injecting resolved proxy', async st => {
    const {linux} = loadLinuxWithMocks(st);
    const env = {NO_PROXY: 'internal.local'};
    const url = await linux.syncProxyEnvFromSystem({
      env,
      resolveProxyFn: async () => 'SOCKS5 127.0.0.1:1080',
    });
    assert.equal(url, 'socks5://127.0.0.1:1080');
    assert.equal(env.HTTPS_PROXY, 'socks5://127.0.0.1:1080');
    assert.equal(env.NO_PROXY, 'internal.local');
    assert.equal(env.no_proxy, undefined);
  });

  await t.test('does not override explicit proxy env vars', async st => {
    const {linux} = loadLinuxWithMocks(st);
    let called = false;
    const env = {HTTPS_PROXY: 'http://127.0.0.1:8080'};
    const url = await linux.syncProxyEnvFromSystem({
      env,
      resolveProxyFn: async () => {
        called = true;
        return 'PROXY 127.0.0.1:7897';
      },
    });
    assert.equal(url, null);
    assert.equal(called, false);
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:8080');
  });

  await t.test('leaves env untouched on DIRECT or resolver error', async st => {
    const {linux} = loadLinuxWithMocks(st);
    const envDirect = {};
    assert.equal(await linux.syncProxyEnvFromSystem({env: envDirect, resolveProxyFn: async () => 'DIRECT'}), null);
    assert.deepEqual(envDirect, {});

    const envErr = {};
    assert.equal(await linux.syncProxyEnvFromSystem({
      env: envErr,
      resolveProxyFn: async () => { throw new Error('proxy query failed'); },
    }), null);
    assert.deepEqual(envErr, {});
  });
});

test('1.30.5 multi-account switch enters NEEDS_COOKIE_EXCHANGE and validates userAlias on completion', async t => {
  const xdgConfig = makeTempDir(t, 'test-auth-switch-');
  const authDir = path.join(xdgConfig, 'gemini-desktop');
  fs.mkdirSync(authDir, {recursive: true});
  const futureExp = Date.now() + 3600_000;
  const requiredScopes = [
    'openid',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/assistant',
    'https://www.googleapis.com/auth/experimentsandconfigs',
    'https://www.googleapis.com/auth/cclog',
    'https://www.googleapis.com/auth/supportcontent',
    'https://www.googleapis.com/auth/drive',
  ];
  fs.writeFileSync(path.join(authDir, 'accounts.json'), JSON.stringify({
    version: 1,
    activeUserAlias: 'user1',
    accounts: [
      {
        userAlias: 'user1',
        credentialContext: 1,
        gaiaId: 'gaia-1',
        email: 'one@example.test',
        refreshToken: 'rt-1',
        accessToken: 'at-1',
        accessTokenExpirationTimeMs: futureExp,
        hasSigninCookies: true,
        signinCookiesExpirationTimeMs: futureExp,
        scopes: requiredScopes,
      },
      {
        userAlias: 'user2',
        credentialContext: 1,
        gaiaId: 'gaia-2',
        email: 'two@example.test',
        refreshToken: 'rt-2',
        accessToken: 'at-2',
        accessTokenExpirationTimeMs: futureExp,
        hasSigninCookies: false,
        signinCookiesExpirationTimeMs: 0,
        scopes: requiredScopes,
      },
    ],
  }));

  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = xdgConfig;
  t.after(() => {
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
  });

  const auth = loadAuthWithMocks(t, {electronMock: null});
  await new Promise(resolve => auth.argoLib.initialize(() => resolve()));
  assert.equal(auth.argoLib.getRuntimeAuthInfo().signinStatus, auth.SigninStatus.SIGNIN_STATUS_SIGNED_IN);

  // Switching to an account with a valid accessToken but cleared cookies must require cookie exchange.
  assert.equal(auth.argoLib.setActiveAccount('user2'), true);
  assert.equal(auth.argoLib.getRuntimeAuthInfo().signinStatus, auth.SigninStatus.SIGNIN_STATUS_NEEDS_COOKIE_EXCHANGE);

  // Completing cookie exchange for a stale userAlias must be ignored.
  auth.argoLib.reportCookieExchangeComplete(futureExp, 'user1');
  assert.equal(auth.argoLib.getRuntimeAuthInfo().signinStatus, auth.SigninStatus.SIGNIN_STATUS_NEEDS_COOKIE_EXCHANGE);

  // Completing cookie exchange for the active userAlias transitions back to SIGNED_IN.
  auth.argoLib.reportCookieExchangeComplete(futureExp, 'user2');
  assert.equal(auth.argoLib.getRuntimeAuthInfo().signinStatus, auth.SigninStatus.SIGNIN_STATUS_SIGNED_IN);
});

test('1.30.5 linux-patches.json preserves narrow settings sidebar width and wires CUA/Wayland fixes', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'linux-patches.json'), 'utf8'));
  const byId = new Map(rules.map(r => [r.id, r]));

  const narrowRule = byId.get('linux-narrow-settings-layout');
  assert.ok(narrowRule, 'missing linux-narrow-settings-layout');
  assert.match(narrowRule.fix, /@media \(max-width:560px\)\{.*\.sidebar\{width:100%;/);
  assert.doesNotMatch(narrowRule.fix, /max-width:760px/);

  assert.ok(byId.get('linux-connector-disconnect-cua-reset'), 'missing linux-connector-disconnect-cua-reset');
  assert.ok(byId.get('linux-minichat-wayland-plain-shape'), 'missing linux-minichat-wayland-plain-shape');

  const focusMainRule = byId.get('linux-focus-main-view-only-when-focused');
  assert.ok(focusMainRule, 'missing linux-focus-main-view-only-when-focused');
  assert.match(focusMainRule.fix, /focusWebContentsIfWindowFocused\(\$WIN, \$VIEW\)/);
});

test('focusWebContentsIfWindowFocused guards unfocused, hidden, minimized, and already-focused views', t => {
  const {linux} = loadLinuxWithMocks(t);

  const makeWin = (overrides = {}) => ({
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
    ...overrides,
  });

  const makeWc = (overrides = {}) => {
    const wc = {
      focusCalls: 0,
      isDestroyed: () => false,
      isFocused: () => false,
      focus() { this.focusCalls += 1; },
      ...overrides,
    };
    return wc;
  };

  // Unfocused window (e.g. stale BaseWindow focus event during KDE Wayland Alt+Tab/Win+Tab) must not call wc.focus()
  {
    const wc = makeWc();
    assert.equal(linux.focusWebContentsIfWindowFocused(makeWin({isFocused: () => false}), {webContents: wc}), false);
    assert.equal(wc.focusCalls, 0);
  }

  // Hidden, minimized, destroyed, or missing windows must not call wc.focus()
  for (const win of [
    null,
    makeWin({isDestroyed: () => true}),
    makeWin({isVisible: () => false}),
    makeWin({isMinimized: () => true}),
  ]) {
    const wc = makeWc();
    assert.equal(linux.focusWebContentsIfWindowFocused(win, {webContents: wc}), false);
    assert.equal(wc.focusCalls, 0);
  }

  // Destroyed or already-focused WebContents must not trigger redundant wc.focus() / xdg_activation_v1
  {
    const destroyedWc = makeWc({isDestroyed: () => true});
    assert.equal(linux.focusWebContentsIfWindowFocused(makeWin(), {webContents: destroyedWc}), false);
    assert.equal(destroyedWc.focusCalls, 0);

    const alreadyFocusedWc = makeWc({isFocused: () => true});
    assert.equal(linux.focusWebContentsIfWindowFocused(makeWin(), {webContents: alreadyFocusedWc}), false);
    assert.equal(alreadyFocusedWc.focusCalls, 0);
  }

  // Focused, visible, non-minimized window with unfocused WebContentsView or WebContents focuses cleanly
  {
    const viewWc = makeWc();
    assert.equal(linux.focusWebContentsIfWindowFocused(makeWin(), {webContents: viewWc}), true);
    assert.equal(viewWc.focusCalls, 1);

    const directWc = makeWc();
    assert.equal(linux.focusWebContentsIfWindowFocused(makeWin(), directWc), true);
    assert.equal(directWc.focusCalls, 1);
  }
});

test('syncProxyEnvSync resolves proxy synchronously from CLI switch, GNOME gsettings, or KDE kioslaverc', async t => {
  await t.test('parses --proxy-server and --proxy-bypass-list CLI switches', st => {
    const {linux} = loadLinuxWithMocks(st);
    assert.equal(linux.parseProxyServerSwitch('http://127.0.0.1:7897'), 'http://127.0.0.1:7897');
    assert.equal(linux.parseProxyServerSwitch('127.0.0.1:7897'), 'http://127.0.0.1:7897');
    assert.equal(linux.parseProxyServerSwitch('http=127.0.0.1:7898;https=127.0.0.1:7897'), 'http://127.0.0.1:7897');
    assert.equal(linux.parseProxyServerSwitch('socks5://127.0.0.1:1080'), 'socks5://127.0.0.1:1080');

    const env = {};
    const url = linux.syncProxyEnvSync({
      env,
      proxySwitch: 'http://127.0.0.1:7897',
      proxyBypassSwitch: 'localhost;127.0.0.1,.local',
    });
    assert.equal(url, 'http://127.0.0.1:7897');
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.NO_PROXY, 'localhost,127.0.0.1,.local');
  });

  await t.test('parses GNOME manual proxy and ignore-hosts from gsettings', st => {
    const {linux} = loadLinuxWithMocks(st);
    const sample = [
      "org.gnome.system.proxy mode 'manual'",
      "org.gnome.system.proxy ignore-hosts ['localhost', '127.0.0.1', '::1']",
      "org.gnome.system.proxy.http host '127.0.0.1'",
      'org.gnome.system.proxy.http port 7897',
      "org.gnome.system.proxy.https host '127.0.0.1'",
      'org.gnome.system.proxy.https port 7897',
    ].join('\n');
    const env = {};
    const url = linux.syncProxyEnvSync({
      env,
      proxySwitch: '',
      readGsettings: () => sample,
      readKioslaverc: () => null,
    });
    assert.equal(url, 'http://127.0.0.1:7897');
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.NO_PROXY, 'localhost,127.0.0.1,::1');
  });

  await t.test('ignores GNOME gsettings when mode is none and falls back to KDE kioslaverc', st => {
    const {linux} = loadLinuxWithMocks(st);
    const kdeSample = [
      '[Proxy Settings]',
      'ProxyType=1',
      'httpsProxy=http://127.0.0.1 7897',
      'NoProxyFor=localhost,127.0.0.1',
    ].join('\n');
    const env = {};
    const url = linux.syncProxyEnvSync({
      env,
      proxySwitch: '',
      readGsettings: () => "org.gnome.system.proxy mode 'none'\n",
      readKioslaverc: () => kdeSample,
    });
    assert.equal(url, 'http://127.0.0.1:7897');
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
    assert.equal(env.NO_PROXY, 'localhost,127.0.0.1');

    const kdeSocksReversed = [
      '[Proxy Settings]',
      'ProxyType=1',
      'socksProxy=127.0.0.1 1080',
      'NoProxyFor=example.com',
      'ReversedException=true',
    ].join('\n');
    const envSocks = {};
    const socksUrl = linux.syncProxyEnvSync({
      env: envSocks,
      proxySwitch: '',
      readGsettings: () => null,
      readKioslaverc: () => kdeSocksReversed,
    });
    assert.equal(socksUrl, 'socks5://127.0.0.1:1080');
    assert.equal(envSocks.NO_PROXY, 'localhost,127.0.0.1,::1');
  });

  await t.test('does not override explicit proxy env vars', st => {
    const {linux} = loadLinuxWithMocks(st);
    let called = false;
    const env = {HTTPS_PROXY: 'http://127.0.0.1:9999'};
    const url = linux.syncProxyEnvSync({
      env,
      proxySwitch: 'http://127.0.0.1:7897',
      readGsettings: () => { called = true; return ''; },
    });
    assert.equal(url, null);
    assert.equal(called, false);
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:9999');
  });
});
