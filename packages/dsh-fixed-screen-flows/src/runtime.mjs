// Pure deterministic interpreter used by generated cua_run_code programs.
// It intentionally has no network, filesystem, shell, or dynamic-code access.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runCompiledFlow(cua, flow, inputs = {}) {
  const receipt = { flow: flow.name, ok: false, steps: 0, screenshots: [], values: {}, startedAt: new Date().toISOString() };
  const pool = {};
  const get = (path, scope) => {
    const parts = String(path).split('.');
    let cur = scope;
    if (!(cur !== null && cur !== undefined && parts[0] in Object(cur)) && parts[0] in pool) cur = pool;
    for (const key of parts) {
      if (cur === null || cur === undefined || !(key in Object(cur))) throw new Error('missing value: ' + path);
      cur = cur[key];
    }
    return cur;
  };
  const resolveValue = (value, scope) => {
    if (typeof value === 'string') {
      const exact = value.match(/^\{\{([^}]+)\}\}$/);
      if (exact) return get(exact[1].trim(), scope);
      return value.replace(/\{\{([^}]+)\}\}/g, (_match, name) => String(get(name.trim(), scope)));
    }
    if (Array.isArray(value)) return value.map((entry) => resolveValue(entry, scope));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolveValue(entry, scope)]));
    return value;
  };
  const execute = async (steps, scope) => {
    for (const step of steps) {
      const op = step.op;
      if (op === 'forEach') {
        const items = typeof step.in === 'string' && !step.in.includes('{{') ? get(step.in, scope) : resolveValue(step.in, scope);
        if (!Array.isArray(items)) throw new Error('forEach source is not an array: ' + step.in);
        for (let index = 0; index < items.length; index++) {
          await execute(step.steps, { ...scope, [step.as]: items[index], [step.as + '_index']: index });
        }
      } else if (op === 'getCapabilities') {
        pool[step.as || 'caps'] = await cua.getCapabilities();
        receipt.steps++;
      } else if (op === 'getApp') {
        pool[step.as || 'app'] = await cua.getApp(resolveValue(step.id ?? flow.appId, scope));
        receipt.steps++;
      } else if (op === 'getWindow') {
        const app = pool[step.app || 'app'];
        if (!app) throw new Error('getWindow before getApp');
        const pick = resolveValue(step.pick || {}, scope);
        const rows = await app.getWindows();
        const found = rows.filter((w) => (pick.title === undefined || w.title === pick.title)
          && (pick.isOnScreen === undefined || w.isOnScreen === pick.isOnScreen)
          && (pick.minWidth === undefined || w.bounds.width >= pick.minWidth)
          && (pick.maxWidth === undefined || w.bounds.width <= pick.maxWidth)
          && (pick.minHeight === undefined || w.bounds.height >= pick.minHeight));
        if (found.length !== 1) throw new Error('getWindow expected exactly one match, got ' + found.length);
        pool[step.as || 'win'] = await app.getWindow(found[0].windowId);
        receipt.values.window = { id: found[0].windowId, title: found[0].title, bounds: found[0].bounds };
        receipt.steps++;
      } else if (op === 'click') {
        const win = pool[step.window || 'win'];
        if (!win) throw new Error('click before getWindow');
        const x = Number(resolveValue(step.x, scope));
        const y = Number(resolveValue(step.y, scope));
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('click resolved to non-numeric coordinates');
        const options = {};
        for (const key of ['mouseButton', 'clickCount', 'modifiers', 'holdMs']) {
          if (step[key] !== undefined) options[key] = resolveValue(step[key], scope);
        }
        await win.click([x, y], Object.keys(options).length ? options : undefined);
        receipt.steps++;
      } else if (op === 'typeText') {
        const app = pool[step.app || 'app'];
        if (!app) throw new Error('typeText before getApp');
        const text = resolveValue(step.text, scope);
        if (typeof text !== 'string') throw new Error('typeText did not resolve to a string');
        await app.typeText(text);
        receipt.steps++;
      } else if (op === 'pressKey') {
        const app = pool[step.app || 'app'];
        if (!app) throw new Error('pressKey before getApp');
        await app.pressKey(resolveValue(step.key, scope), step.modifiers ? resolveValue(step.modifiers, scope) : undefined);
        receipt.steps++;
      } else if (op === 'wait') {
        await sleep(Number(resolveValue(step.ms ?? 1000, scope)));
      } else if (op === 'screenshot') {
        const win = pool[step.window || 'win'];
        if (!win) throw new Error('screenshot before getWindow');
        const shot = await win.getScreenshot();
        pool[step.as || 'shot'] = shot;
        receipt.screenshots.push({ label: resolveValue(step.label || step.as || 'window', scope), path: shot.path, width: shot.width, height: shot.height });
        receipt.steps++;
      } else if (op === 'set') {
        pool[step.as] = resolveValue(step.value, scope);
      } else if (op === 'assert') {
        const actual = resolveValue(step.value, scope);
        if (Object.prototype.hasOwnProperty.call(step, 'equals') && actual !== resolveValue(step.equals, scope)) throw new Error('assert failed: ' + (step.message || 'value mismatch'));
        if (Object.prototype.hasOwnProperty.call(step, 'includes') && !String(actual).includes(String(resolveValue(step.includes, scope)))) throw new Error('assert failed: ' + (step.message || 'value does not include expected text'));
        receipt.steps++;
      } else {
        throw new Error('unsupported operation: ' + op);
      }
    }
  };
  try {
    await execute(flow.steps, inputs);
    receipt.ok = true;
  } catch (error) {
    receipt.error = error instanceof Error ? error.message : String(error);
  }
  receipt.finishedAt = new Date().toISOString();
  return receipt;
}
