// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadCapture(t, getSources) {
  const electron = {
    app: {
      setDesktopName() {}, on() {}, getLocale: () => 'en',
      commandLine: {getSwitchValue: () => '', appendSwitch() {}},
    },
    nativeImage: {createFromPath: () => image('icon')},
    screen: {getAllDisplays: () => []},
    desktopCapturer: {getSources},
  };
  const load = Module._load;
  const file = require.resolve('./linux.cjs');
  t.after(() => { delete require.cache[file]; });
  try {
    Module._load = (name, ...args) => name === 'electron' ? electron : load(name, ...args);
    return require(file);
  } finally {
    Module._load = load;
  }
}

function image(value) {
  return {
    isEmpty: () => false, getSize: () => ({width: 64, height: 64}),
    resize() { return this; }, toDataURL: () => `data:image/png;base64,${value}`,
  };
}

test('Wayland list refreshes never open the picker, including during capture', async t => {
  const getSources = t.mock.fn(async () => [{id: 'screen:0:0', thumbnail: image('AAAA')}]);
  const linux = loadCapture(t, getSources);
  const [source] = await linux.listWindowSources();
  const refreshed = await linux.listWindowSources();
  assert.equal(getSources.mock.callCount(), 0);
  assert.deepEqual(refreshed, [source]);
  const pending = linux.captureWindowSource(source.id);
  const refresh = linux.listWindowSources();
  await assert.rejects(linux.captureWindowSource(source.id), /already in progress/);
  assert.deepEqual(await refresh, [source]);
  assert.equal(await pending, 'data:image/png;base64,AAAA');
  assert.equal(getSources.mock.callCount(), 1);
});

test('Wayland never picks an arbitrary screen when the backend enumerates multiple sources', async t => {
  const linux = loadCapture(t, async () => [
    {id: 'screen:0:0', thumbnail: image('AAAA')},
    {id: 'screen:1:0', thumbnail: image('BBBB')},
  ]);
  const [source] = await linux.listWindowSources();
  await assert.rejects(linux.captureWindowSource(source.id), /multiple sources/);
});

test('Wayland rejects unknown sources and never reuses a previous screenshot on cancellation', async t => {
  const results = [[{thumbnail: image('AAAA')}], [], [{thumbnail: image('BBBB')}]];
  const linux = loadCapture(t, async () => results.shift());
  const [source] = await linux.listWindowSources();
  await assert.rejects(linux.captureWindowSource('window:123:0'), /Invalid window source/);
  assert.equal(await linux.captureWindowSource(source.id), 'data:image/png;base64,AAAA');
  await assert.rejects(linux.captureWindowSource(source.id));
  assert.equal(await linux.captureWindowSource(source.id), 'data:image/png;base64,BBBB');
});
