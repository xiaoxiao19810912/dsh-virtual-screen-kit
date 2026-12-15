import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFlow, loadFlows, validateFlow } from '../packages/dsh-fixed-screen-flows/src/engine.mjs';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function fakeCua() {
  const calls = { click: [], text: [], keys: [], screenshots: 0 };
  const win = {
    async click(point, options) { calls.click.push({ point, options }); },
    async getScreenshot() { calls.screenshots++; return { path: `/tmp/shot-${calls.screenshots}.webp`, width: 1024, height: 980 }; },
  };
  const app = {
    async getWindows() { return [{ windowId: 'w1', title: '微信', isOnScreen: true, bounds: { x: 8, y: 30, width: 1024, height: 980 } }]; },
    async getWindow(id) { assert.equal(id, 'w1'); return win; },
    async typeText(text) { calls.text.push(text); },
    async pressKey(key, modifiers) { calls.keys.push([key, modifiers]); },
  };
  return {
    calls,
    cua: {
      async getCapabilities() { return { platform: 'macos', systemInput: false, sessionLocked: false }; },
      async getApp(id) { assert.equal(id, 'com.tencent.xinWeChat'); return app; },
    },
  };
}

test('built-in diagnostics flow is read-only, compiles without confirmation and runs using no image tokens', async () => {
  const flows = await loadFlows({ privateFlows: false });
  const result = compileFlow('window-diagnostics', flows['window-diagnostics'], {});
  assert.equal(result.mutating, false);
  assert.match(result.program, /"op":"screenshot"/);
  assert.equal((result.program.match(/\binspect\s*\(/g) || []).length, 1);
  assert.match(result.program, /inspect\(__receipt\);$/);
  const { cua, calls } = fakeCua();
  let receipt;
  await new AsyncFunction('cua', 'inspect', result.program)(cua, (value) => { receipt = value; });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.values.window.title, '微信');
  assert.equal(receipt.screenshots.length, 1);
  assert.equal(receipt.screenshots[0].path, '/tmp/shot-1.webp');
  assert.equal(calls.click.length, 0);
  assert.equal(calls.text.length, 0);
});

test('mutating flows fail closed without confirm=true', async () => {
  const flow = {
    description: 'fake send', mutating: true,
    defaults: { contacts: [{ name: '甲', y: 200 }], message: 'hello' },
    steps: [
      { op: 'getApp', as: 'app', id: 'com.example.im' },
      { op: 'getWindow', app: 'app', as: 'win', pick: { title: '微信', isOnScreen: true } },
      { op: 'forEach', in: 'contacts', as: 'contact', steps: [
        { op: 'click', window: 'win', x: 150, y: '{{contact.y}}' },
        { op: 'wait', ms: 0 },
        { op: 'click', window: 'win', x: 650, y: 880 },
        { op: 'typeText', app: 'app', text: '{{message}} / {{contact.name}}' },
        { op: 'screenshot', window: 'win', label: '{{contact.name}}' },
      ] },
    ],
  };
  assert.throws(() => compileFlow('fake-send', flow, {}), /confirm=true/);
  const result = compileFlow('fake-send', flow, { message: '你好' }, { confirm: true });
  const { cua, calls } = fakeCua();
  // Accept the fake app's id in this test.
  const getApp = cua.getApp;
  cua.getApp = async (id) => { if (id === 'com.example.im') return getApp('com.tencent.xinWeChat'); return getApp(id); };
  let receipt;
  await new AsyncFunction('cua', 'inspect', result.program)(cua, (value) => { receipt = value; });
  assert.equal(receipt.ok, true);
  assert.deepEqual(calls.click.map((c) => c.point), [[150, 200], [650, 880]]);
  assert.deepEqual(calls.text, ['你好 / 甲']);
  assert.equal(receipt.screenshots[0].path, '/tmp/shot-1.webp');
});

test('invalid operation is rejected before any program is emitted', () => {
  assert.throws(() => validateFlow('bad', { description: 'bad', steps: [{ op: 'eval' }] }), /不支持/);
});
