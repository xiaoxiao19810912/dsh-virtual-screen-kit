import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_FILE = path.join(HERE, '..', 'flows.json');
const PRIVATE_FILE = path.join(HERE, '..', 'private-flows.json');
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const OPS = new Set(['getCapabilities', 'getApp', 'getWindow', 'click', 'typeText', 'pressKey', 'wait', 'screenshot', 'assert', 'set', 'forEach']);
const MUTATING_OPS = new Set(['click', 'typeText', 'pressKey']);

async function readJson(file, optional = false) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (optional && error.code === 'ENOENT') return {};
    throw new Error(`无法读取流程定义 ${file}: ${error.message}`);
  }
}

export async function loadFlows({ privateFlows = true } = {}) {
  const builtin = await readJson(BUILTIN_FILE);
  const local = privateFlows ? await readJson(PRIVATE_FILE, true) : {};
  return { ...builtin, ...local };
}

export function validateFlow(name, flow) {
  if (!NAME_RE.test(name)) throw new Error('流程名必须为 1–64 位小写字母、数字、下划线或连字符');
  if (!flow || typeof flow !== 'object' || Array.isArray(flow)) throw new Error(`流程 ${name} 必须是对象`);
  if (typeof flow.description !== 'string' || !flow.description.trim()) throw new Error(`流程 ${name} 缺少 description`);
  if (!Array.isArray(flow.steps) || flow.steps.length === 0) throw new Error(`流程 ${name} 缺少 steps`);
  if (flow.steps.length > 80) throw new Error(`流程 ${name} 超过 80 步上限`);
  const dynamic = (v) => Number.isFinite(v) || (typeof v === 'string' && /^\{\{[^}]+\}\}$/.test(v));
  const scan = (steps, depth = 0) => {
    if (depth > 2) throw new Error('forEach 最多嵌套两层');
    for (const step of steps) {
      if (!step || !OPS.has(step.op)) throw new Error(`流程 ${name} 含不支持的操作 ${step?.op}`);
      if (step.op === 'forEach') {
        if (typeof step.in !== 'string' || typeof step.as !== 'string') throw new Error('forEach 需要 in 和 as');
        if (!Array.isArray(step.steps)) throw new Error('forEach 需要 steps');
        scan(step.steps, depth + 1);
      }
      if (step.op === 'click' && (!dynamic(step.x) || !dynamic(step.y))) throw new Error('click 需要数字坐标或占位符 x,y');
      if (step.op === 'wait' && step.ms !== undefined && (!dynamic(step.ms) || (Number.isFinite(step.ms) && (step.ms < 0 || step.ms > 120000)))) throw new Error('wait.ms 必须在 0–120000');
      if (step.op === 'pressKey' && typeof step.key !== 'string') throw new Error('pressKey 需要 key');
      if (step.op === 'typeText' && typeof step.text !== 'string') throw new Error('typeText 需要 text');
    }
  };
  scan(flow.steps);
  return true;
}

export function isMutating(steps) {
  for (const step of steps) {
    if (MUTATING_OPS.has(step.op)) return true;
    if (step.op === 'forEach' && isMutating(step.steps)) return true;
  }
  return false;
}

/**
 * Compile a flow to a very small cua_run_code program. The generated program
 * imports only the bundled deterministic interpreter and does not embed it.
 */
export function compileFlow(name, flow, inputs = {}, { confirm = false } = {}) {
  validateFlow(name, flow);
  const mutating = isMutating(flow.steps) || flow.mutating === true;
  if (mutating && confirm !== true) throw new Error(`流程 ${name} 会点击或输入；确认目标后传 confirm=true 才会生成程序`);
  const merged = { ...(flow.defaults || {}), ...(inputs || {}) };
  const safeFlow = { name, description: flow.description, steps: flow.steps, appId: flow.appId || null };
  const runtimeUrl = pathToFileURL(path.join(HERE, 'runtime.mjs')).href;
  const program = [
    '// dsh-fixed-screen-flows deterministic program; screenshots stay on disk and are not printed.',
    `const { runCompiledFlow } = await import(${JSON.stringify(runtimeUrl)});`,
    `const __receipt = await runCompiledFlow(cua, ${JSON.stringify(safeFlow)}, ${JSON.stringify(merged)});`,
    'inspect(__receipt);',
  ].join('\n');
  return { name, description: flow.description, mutating, runtime: 'cua_run_code', program };
}
