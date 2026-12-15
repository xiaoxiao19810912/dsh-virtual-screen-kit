import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { auditUsage, projectSavings, PRICES, renderAuditText } from './src/audit.mjs';

export const name = 'screen-cost-optimizer';
export const inject = ['tools'];

function asJsonValue(value) {
  return JSON.parse(JSON.stringify(value));
}

export function resolveProjectionPath(sessionId, explicitPath) {
  if (explicitPath) return path.resolve(explicitPath);
  if (!sessionId) throw new Error('缺少 sessionId 或 projectionPath');
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`);
}

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'screen_cost_audit',
    description: 'Audit billed token usage for a virtual-screen agent session against current deepseek-flash list prices. Reads DSH local projections only; never sends data or changes configuration. Returns cost shares, context waste signals, and a cold/warm-cache savings projection.',
    parameters: {
      sessionId: { type: 'string', description: 'DSH session id; defaults to the calling Agent session when available.' },
      projectionPath: { type: 'string', description: 'Explicit path to a session projection JSON, mainly for tests or archived copies.' },
      mode: { type: 'string', enum: ['peak', 'offpeak'], description: 'Pricing window; defaults to peak.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderAuditText(value) }],
    },
    async execute(args, exec) {
      const sessionId = args.sessionId || exec?.agent?.id;
      const file = resolveProjectionPath(sessionId, args.projectionPath);
      const raw = JSON.parse(await fs.readFile(file, 'utf8'));
      const audit = auditUsage(raw, { mode: args.mode || 'peak', prices: PRICES });
      return asJsonValue({ file, ...audit, savingsProjection: projectSavings(audit.usage, audit.context) });
    },
  }));
}
