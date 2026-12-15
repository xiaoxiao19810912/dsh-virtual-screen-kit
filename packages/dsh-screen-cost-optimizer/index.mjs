import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { auditUsage, projectSavings, PRICES, rawFromSessionEvents, renderAuditText } from './src/audit.mjs';
import { installScheduledLowEffortPolicy } from './src/scheduled-policy.mjs';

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
  // Scoped opt-in: only scheduled `new` sessions whose title begins with
  // "虚拟屏自动化" are lowered to low reasoning; the current chat is untouched.
  const lowEffortPolicy = installScheduledLowEffortPolicy(ctx);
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
      let raw;
      let source = 'projection';
      try {
        raw = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        if (!exec?.agent?.session || args.sessionId || args.projectionPath) throw error;
      }
      const totals = raw?.record?.rows?.tokenUsage?.val?.totals;
      const projected = totals ? Object.values(totals).reduce((sum, value) => sum + Number(value || 0), 0) : 0;
      if (projected <= 0 && exec?.agent?.session) {
        const session = exec.agent.session;
        const events = typeof session.readEvents === 'function' ? await session.readEvents() : session.snapshotEvents();
        raw = rawFromSessionEvents(events);
        source = 'live-session-events';
      }
      if (!raw?.record?.rows?.tokenUsage?.val?.totals) throw new Error('投影中没有 tokenUsage；这不是受支持的 DSH 会话投影');
      const audit = auditUsage(raw, { mode: args.mode || 'peak', prices: PRICES });
      return asJsonValue({ file, source, ...audit, savingsProjection: projectSavings(audit.usage, audit.context), lowReasoningPolicy: lowEffortPolicy.diagnostics });
    },
  }));
}
