import test from 'node:test';
import assert from 'node:assert/strict';
import { auditUsage, costOf, projectSavings } from '../packages/dsh-screen-cost-optimizer/src/audit.mjs';

const fixture = {
  record: { rows: {
    tokenUsage: { seq: 9, val: { totals: { uncachedInputTokens: 200000, cacheReadTokens: 13000000, cacheWriteTokens: 0, outputTokens: 78000 }, last: { turn: 4, step: 18 } } },
    sessionStats: { val: { turns: 4, steps: 98 } },
    contextPressure: { val: { pressureTokens: 263000, surfaceTokens: 188000, contextWindow: 1048576 } },
    contextBreakdown: { val: { breakdown: { systemTokens: 5845, toolsTokens: 9450, messageTokens: 182911 } } },
  } },
};

test('audit matches measured provider totals and DeepSeek Flash list prices', () => {
  const a = auditUsage(fixture);
  assert.equal(a.usage.totalTokens, 13278000);
  assert.equal(a.tokenShares.cacheRead, 97.9);
  assert.equal(a.cost.peakCNY, 1.544);
  assert.equal(a.cost.offpeakCNY, 0.772);
  assert.equal(a.cost.componentsSelectedCNY.output, 0.624);
  assert.ok(a.findings.some((x) => x.code === 'CONTEXT_REPLAY'));
  assert.ok(a.findings.some((x) => x.code === 'MESSAGE_HEAVY'));
  assert.ok(a.findings.some((x) => x.code === 'MANY_MODEL_STEPS'));
});

test('fresh short session is much cheaper than a 300k cold inherited context', () => {
  const a = auditUsage(fixture);
  const p = projectSavings(a.usage, a.context);
  assert.ok(p.currentSession.coldFirst.peakCNY > 0.75);
  assert.ok(p.freshShortSession.coldFirst.peakCNY < 0.2);
  assert.ok(p.freshShortSession.coldFirst.tokens < 600000);
  assert.ok(p.currentSession.growing24Runs.peakCNY > 25);
  assert.ok(p.freshShortSession.coldFirst.peakCNY < p.currentSession.coldFirst.peakCNY / 4);
});

test('off-peak output is exactly half of peak', () => {
  const u = { uncachedInputTokens: 100000, cacheReadTokens: 1000000, cacheWriteTokens: 0, outputTokens: 10000 };
  assert.equal(costOf(u, 'offpeak') * 2, costOf(u, 'peak'));
});
