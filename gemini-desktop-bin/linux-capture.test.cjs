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

function createFrame() {
  const document = {querySelector: selector => selector === 'window-picker' ? document.panel : null};
  return {
    open() { document.panel = {dataset: {}}; },
    close() { document.panel = null; },
    executeJavaScript: async code => require('node:vm').runInNewContext(code, {document}),
  };
}

test('opening a new picker switches from a screen to a window, polling never prompts', async t => {
  const frame = createFrame();
  const results = [
    [{id: 'screen:0:0', name: 'Monitor', thumbnail: image('AAAA')}],
    [{id: 'window:3:0', name: 'Editor', thumbnail: image('BBBB')}],
  ];
  const getSources = t.mock.fn(async () => results.shift());
  const linux = loadCapture(t, getSources);
  assert.deepEqual(await linux.listWindowSources(frame), []);
  frame.open();
  const [first] = await linux.listWindowSources(frame);
  assert.equal(first.thumbnailDataUrl, 'data:image/png;base64,AAAA');
  assert.deepEqual(await linux.listWindowSources(frame), [first]);
  frame.close();
  assert.deepEqual(await linux.listWindowSources(frame), [first]);
  assert.equal(getSources.mock.callCount(), 1);
  frame.open();
  const [second] = await linux.listWindowSources(frame);
  assert.notEqual(second.id, first.id);
  assert.equal(second.name, 'Editor');
  frame.close();
  assert.deepEqual(await linux.listWindowSources(frame), [second]);
  await assert.rejects(linux.captureWindowSource(frame, first.id));
  await assert.rejects(linux.captureWindowSource(createFrame(), second.id));
  assert.equal(await linux.captureWindowSource(frame, second.id), 'data:image/png;base64,BBBB');
  await assert.rejects(linux.captureWindowSource(frame, second.id));
  assert.equal(getSources.mock.callCount(), 2);
});

test('cancellation and ambiguous results never select a different screen', async t => {
  const frame = createFrame();
  const results = [[], [{thumbnail: image('AAAA')}, {thumbnail: image('BBBB')}], [{thumbnail: image('CCCC')}]];
  const linux = loadCapture(t, async () => results.shift());
  frame.open();
  assert.deepEqual(await linux.listWindowSources(frame), []);
  frame.open();
  assert.deepEqual(await linux.listWindowSources(frame), []);
  frame.open();
  const [source] = await linux.listWindowSources(frame);
  assert.equal(await linux.captureWindowSource(frame, source.id), 'data:image/png;base64,CCCC');
});
