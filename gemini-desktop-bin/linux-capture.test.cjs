// SPDX-License-Identifier: MIT
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {spawn, spawnSync} = require('node:child_process');
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const {createCapture} = require('./linux-capture.cjs');

function fixture(t) {
  const streams = [];
  const document = {
    documentElement: {dataset: {}},
    querySelector(selector) {
      if (selector === 'window-picker') return this.panel;
      if (selector === 'shared-window-chips') return this.chip;
    },
  };
  const frame = {executeJavaScript: async code => vm.runInNewContext(code, {document})};
  const capture = createCapture(kind => kind === 1 ? 'Screen' : 'Window', onEnd => {
    const stream = {
      preview: Promise.resolve(document.cancel ? null : {kind: streams.length ? 2 : 1, png: 'preview'}),
      current: 'initial',
      async grab() { return this.current; },
      close() { this.closed = true; onEnd(); },
    };
    streams.push(stream);
    return stream;
  });
  t.after(capture.stopAll);
  const list = () => capture.listWindowSources(frame);
  return {
    streams, frame, list, document, capture,
    async open() {
      document.panel = {
        dataset: {}, addEventListener(type, fn) { this[type] = fn; },
        removeEventListener(type) { delete this[type]; },
        querySelector: selector => selector === '.window-tile[aria-pressed="true"]',
      };
      return (await list())[0];
    },
    async confirm(sharing = true) {
      document.panel.click({target: {closest: selector => selector === '.continue-button'}});
      document.panel = null;
      document.chip = sharing;
      return list();
    },
    grab: source => capture.captureWindowSource(frame, source.id),
  };
}

test('each send samples the current frame without reopening the portal', async t => {
  const f = fixture(t);
  assert.deepEqual(await f.list(), []);
  const source = await f.open();
  assert.deepEqual(await f.list(), [source]);
  assert.deepEqual(await f.confirm(), [source]);
  assert.equal(await f.grab(source), 'initial');
  f.streams[0].current = 'edited';
  assert.deepEqual(await f.list(), [source]);
  assert.equal(await f.grab(source), 'edited');
  assert.equal(f.streams.length, 1);
  await assert.rejects(f.capture.captureWindowSource({}, source.id));
});

test('an accepted source survives a delayed chip but stops when the chip is removed', async t => {
  t.mock.timers.enable({apis: ['Date']});
  const f = fixture(t);
  const source = await f.open();
  assert.deepEqual(await f.confirm(false), [source]);
  t.mock.timers.tick(2500);
  f.document.chip = true;
  assert.equal(await f.grab(source), 'initial');
  f.document.chip = false;
  assert.deepEqual(await f.list(), []);
  assert.equal(f.streams[0].closed, true);
});

test('polling cannot extend the wait for a missing chip', async t => {
  t.mock.timers.enable({apis: ['Date']});
  const f = fixture(t);
  const source = await f.open();
  await f.confirm(false);
  t.mock.timers.tick(4999);
  assert.deepEqual(await f.list(), [source]);
  t.mock.timers.tick(1);
  assert.deepEqual(await f.list(), []);
  assert.equal(f.streams[0].closed, true);
});

test('cancel preserves the previous selection, replacement closes it and invalidates old IDs', async t => {
  const f = fixture(t);
  const screen = await f.open();
  await f.confirm();
  const cancelled = await f.open();
  f.document.panel = null;
  assert.deepEqual(await f.list(), [screen]);
  assert.equal(f.streams[1].closed, true);
  await assert.rejects(f.grab(cancelled));
  assert.equal(await f.grab(screen), 'initial');
  const window = await f.open();
  assert.equal(window.name, 'Window');
  assert.deepEqual(await f.confirm(), [window]);
  assert.equal(f.streams[0].closed, true);
  await assert.rejects(f.grab(screen));
  f.streams[2].close();
  assert.deepEqual(await f.list(), []);
  await assert.rejects(f.grab(window));
});

test('cancelling the portal restores the active tile in the same picker response', async t => {
  const f = fixture(t);
  const screen = await f.open();
  await f.confirm();
  f.document.cancel = true;
  assert.deepEqual(await f.open(), screen);
  assert.deepEqual(await f.list(), [screen]);
  assert.equal(f.streams.length, 2);
  assert.equal(f.streams[1].closed, true);
  assert.equal(await f.grab(screen), 'initial');
});

test('explicit retry reopens a cancelled portal without reopening on background refresh', async t => {
  const f = fixture(t);
  f.document.cancel = true;
  assert.equal(await f.open(), undefined);
  assert.deepEqual(await f.list(), []);
  f.document.cancel = false;
  f.document.panel.click({target: {closest: selector => selector.includes('.empty-status')}});
  const [retry] = await f.list();
  assert.ok(retry);
  assert.equal(f.streams.length, 2);
});

test('removing the chip or losing the frame releases capture without Gemini polling', async t => {
  const f = fixture(t);
  await f.open();
  await f.confirm();
  f.document.chip = false;
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(f.streams[0].closed, true);
  await f.open();
  f.frame.detached = true;
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.equal(f.streams[1].closed, true);
});

test('shutdown closes a pending picker and a running stream, dropping in-flight frames', async t => {
  const f = fixture(t);
  const screen = await f.open();
  await f.confirm();
  await f.open();
  const {promise, resolve} = Promise.withResolvers();
  f.streams[0].grab = () => promise;
  const reading = f.grab(screen);
  await new Promise(done => setImmediate(done));
  f.capture.stopAll();
  resolve('stale');
  await assert.rejects(reading);
  assert.ok(f.streams.every(stream => stream.closed));
});

function withGStreamer(t, run) {
  const python = '/usr/bin/python3';
  const probe = spawnSync(python, ['-I', '-c', `
import gi
gi.require_version('Gst', '1.0')
gi.require_version('GstVideo', '1.0')
from gi.repository import Gst, GstVideo
Gst.init(None)
assert all(Gst.ElementFactory.find(name) for name in ('videotestsrc', 'pngenc'))`]);
  if (probe.status !== 0) return t.skip('Optional PyGObject and GStreamer plugins unavailable');
  return run(python);
}

test('frame rate negotiation and first-frame fallback', t => withGStreamer(t, python => {
  const rates = spawnSync(python, ['-IB', 'linux-capture.test.py'], {cwd: __dirname, encoding: 'utf8'});
  assert.equal(rates.status, 0, rates.stderr);
}));

test('GStreamer returns fresh PNGs from one stream and stops on EOF', {timeout: 12000}, t => withGStreamer(t, async python => {
  const child = spawn(python, ['-I', '-c', `
import runpy
capture = runpy.run_path('linux-capture.py')
Gst = capture['Gst']
Gst.init(None)
pipeline = Gst.parse_launch('videotestsrc is-live=true pattern=ball ! '
                            'video/x-raw,width=640,height=360 ! fakesink name=latest sync=false')
capture['serve'](pipeline, 1)`], {cwd: __dirname, stdio: ['pipe', 'pipe', 'inherit']});
  t.after(() => child.kill());
  const exit = once(child, 'exit');
  const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  async function read(width) {
    const {png} = JSON.parse((await lines.next()).value);
    const bytes = Buffer.from(png.split(',')[1], 'base64');
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
    assert.equal(bytes.readUInt32BE(16), width);
    return png;
  }
  await read(320);
  child.stdin.write('frame\n');
  const first = await read(640);
  await new Promise(resolve => setTimeout(resolve, 180));
  child.stdin.write('frame\n');
  assert.ok(await read(640) !== first);
  child.stdin.end();
  assert.deepEqual(await exit, [0, null]);
}));
