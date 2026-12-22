// SPDX-License-Identifier: MIT
'use strict';

const {spawn} = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

// One process owns one portal session and its restricted PipeWire fd.
function openPortal(onEnd) {
  const child = spawn('/usr/bin/python3', ['-I', path.join(__dirname, 'linux-capture.py')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = readline.createInterface({input: child.stdout});
  let pending;
  let closed = false;
  function close(error) {
    if (closed) return;
    closed = true;
    if (pending) {
      clearTimeout(pending.timer);
      if (error instanceof Error) pending.reject(error);
      else pending.resolve(null);
    }
    lines.close();
    child.stdin.end();
    // Allow the helper to send Session.Close. Bound shutdown if the backend stalls.
    if (child.exitCode === null && !child.signalCode) {
      const kill = setTimeout(() => child.kill(), 1000);
      kill.unref();
      child.once('exit', () => clearTimeout(kill));
    }
    onEnd();
  }
  function receive(timeout) {
    if (closed || pending) throw new Error('Capture unavailable.');
    const {promise, resolve, reject} = Promise.withResolvers();
    pending = {resolve, reject, timer: setTimeout(close, timeout)};
    return promise;
  }
  lines.on('line', line => {
    if (!pending || closed) return;
    try {
      const message = JSON.parse(line);
      if (!message.png?.startsWith('data:image/png;base64,')) return close();
      clearTimeout(pending.timer);
      pending.resolve(message);
      pending = null;
    } catch { close(); }
  });
  child.on('error', close);
  child.on('exit', code => close(code ? new Error('Wayland capture failed. Check the portal and GStreamer dependencies.') : null));
  child.stdin.on('error', close);
  child.stdout.on('error', close);
  return {
    preview: receive(120_000),
    async grab() {
      const response = receive(6000);
      child.stdin.write('frame\n');
      const frame = await response;
      if (!frame) throw new Error('Screen sharing ended.');
      return frame.png;
    },
    close,
  };
}

// Gemini polls the same IPC endpoint it uses to open the picker. Mark each
// panel once, and distinguish accepting a replacement from dismissing it.
function pickerState(mark) {
  const root = document.documentElement;
  const panel = document.querySelector('window-picker');
  const opened = !!(mark && panel && !panel.dataset.geminiPortalRequested);
  if (opened) {
    panel.dataset.geminiPortalRequested = mark;
    panel.addEventListener('click', function onClick(event) {
      if (event.target.closest('.empty-status gem-button, .error-status gem-button')) {
        delete panel.dataset.geminiPortalRequested;
        panel.removeEventListener('click', onClick, true);
        return;
      }
      if (event.target.closest('.continue-button') && panel.querySelector('.window-tile[aria-pressed="true"]')) {
        root.dataset.geminiPortalAccepted = mark;
      }
    }, true);
  }
  return {
    opened, panel: panel?.dataset.geminiPortalRequested,
    accepted: root.dataset.geminiPortalAccepted,
    sharing: !!document.querySelector('shared-window-chips'),
  };
}

function createCapture(sourceName, open = openPortal) {
  const sessions = new Map();
  let nextId = 900000;
  const inspect = async (frame, mark = '') => {
    let timer;
    try {
      return await Promise.race([
        frame.executeJavaScript(`(${pickerState})(${JSON.stringify(mark)})`),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Capture page unresponsive.')), 5000);
        }),
      ]);
    } finally { clearTimeout(timer); }
  };

  function stop(frame, state) {
    if (sessions.get(frame) !== state) return;
    sessions.delete(frame);
    clearInterval(state.timer);
    state.candidate?.stream.close();
    state.active?.stream.close();
  }

  function reconcile(frame, state, ui) {
    if (sessions.get(frame) !== state) return;
    const pending = state.candidate;
    if (pending) {
      if (ui.panel === pending.id) return;
      const accepted = ui.accepted === pending.id && pending.source;
      // Gemini can unmount the picker seconds before mounting the first chip.
      if (accepted && !ui.panel && !ui.sharing) {
        pending.chipDeadline ??= Date.now() + 5000;
        if (Date.now() < pending.chipDeadline) return;
      }
      state.candidate = null;
      if (accepted && ui.sharing) {
        const previous = state.active;
        state.active = pending;
        previous?.stream.close();
      } else {
        pending.stream.close();
      }
    }
    if (!ui.sharing || !state.active) stop(frame, state);
  }

  function watch(frame) {
    const state = {active: null, candidate: null};
    sessions.set(frame, state);
    // Poll independently of Gemini: it stops polling when the chip is removed.
    state.timer = setInterval(async () => {
      if (state.checking) return;
      state.checking = true;
      try {
        if (frame.detached || frame.isDestroyed?.()) return stop(frame, state);
        const candidate = state.candidate;
        const ui = await inspect(frame);
        if (state.candidate === candidate) reconcile(frame, state, ui);
      } catch {
        stop(frame, state);
      } finally { state.checking = false; }
    }, 500);
    state.timer.unref();
    return state;
  }

  async function listWindowSources(frame) {
    if (!frame) return [];
    const id = `window:${++nextId}:0`;
    const ui = await inspect(frame, id);
    let state = sessions.get(frame);
    if (state) reconcile(frame, state, ui);
    state = sessions.get(frame);
    if (!ui.opened) {
      const entry = state?.candidate || state?.active;
      return entry?.source ? [entry.source] : [];
    }
    state ||= watch(frame);
    const entry = {id};
    state.candidate = entry;
    entry.stream = open(() => {
      if (state.candidate === entry) state.candidate = null;
      if (state.active === entry) state.active = null;
      if (!state.candidate && !state.active) stop(frame, state);
    });
    try {
      const preview = await entry.stream.preview;
      if (!preview) {
        entry.stream.close();
        // Cancelling a replacement leaves the original source selected.
        return sessions.get(frame) === state && !state.candidate && state.active ? [state.active.source] : [];
      }
      if (state.candidate !== entry) return [];
      entry.source = {id, name: sourceName(preview.kind), thumbnailDataUrl: preview.png};
      return [entry.source];
    } catch (error) {
      entry.stream.close();
      throw error;
    }
  }

  async function captureWindowSource(frame, id) {
    const state = sessions.get(frame);
    if (!state) throw new Error('Invalid window source.');
    reconcile(frame, state, await inspect(frame));
    const entry = state.candidate?.id === id ? state.candidate : state.active;
    if (!entry?.source || entry.id !== id || sessions.get(frame) !== state) throw new Error('Invalid window source.');
    const png = await entry.stream.grab();
    if (sessions.get(frame) !== state || (entry !== state.active && entry !== state.candidate)) {
      throw new Error('Screen sharing ended.');
    }
    return png;
  }

  function stopAll() {
    for (const [frame, state] of sessions) stop(frame, state);
  }
  return {listWindowSources, captureWindowSource, stopAll};
}

module.exports = {createCapture};
