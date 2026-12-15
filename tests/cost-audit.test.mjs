import test from 'node:test';
import assert from 'node:assert/strict';
import { auditUsage, costOf, projectSavings, rawFromSessionEvents } from '../packages/dsh-screen-cost-optimizer/src/audit.mjs';
import { installScheduledLowEffortPolicy, isLowEffortScheduledTitle } from '../packages/dsh-screen-cost-optimizer/src/scheduled-policy.mjs';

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

test('brand-new live sessions report positive usage before projection cache exists', () => {
  const raw = rawFromSessionEvents([
    { type: 'session/title', data: { title: '虚拟屏自动化｜自检' } },
    { type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 2872, outputTokens: 41, cacheReadTokens: 14336, cacheWriteTokens: 0 } } },
  ]);
  const a = auditUsage(raw);
  assert.equal(a.usage.totalTokens, 17249);
  assert.equal(a.usage.steps, 1);
  assert.equal(a.context.pressureTokens, 17208);
  assert.ok(a.cost.peakCNY > 0);
});

test('low reasoning is scoped to newly scheduled virtual-screen sessions', async () => {
  assert.equal(isLowEffortScheduledTitle('虚拟屏自动化｜每月1日、15日09:00微信报平安 · 2027-01-01 09:00'), true);
  assert.equal(isLowEffortScheduledTitle('普通编码任务'), false);
  const listeners = {};
  const selections = [];
  let title;
  const fakeAgent = { id: 'scheduled-session', session: {}, model: { current: () => ({ provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' }), select: (value) => selections.push(value) } };
  const fakeCtx = {
    on: (name, handler) => { listeners[name] = handler; },
    off: () => {},
    get: (name) => name === 'sessionTitle' ? { get: () => title === undefined ? undefined : { title } } : undefined,
  };
  const policy = installScheduledLowEffortPolicy(fakeCtx);
  listeners['session/event']({ id: 'ordinary-session' }, { type: 'session/title', data: { title: '虚拟屏自动化｜用户手工标题' } });
  assert.equal(selections.length, 0);
  listeners['agent/created']({ agent: fakeAgent });
  title = '虚拟屏自动化｜测试 · 2027-01-01 09:00';
  await new Promise((resolve) => setTimeout(resolve, 12));
  assert.deepEqual(selections, [{ provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' }]);
  assert.equal(policy.diagnostics.applied, 1);
  policy.dispose();
});
