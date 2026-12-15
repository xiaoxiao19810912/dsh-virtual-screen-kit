// DeepSeek public list prices in CNY per million tokens (checked 2026-12-15).
export const PRICES = Object.freeze({
  flash: Object.freeze({
    peak: Object.freeze({ cacheRead: 0.04, cacheMiss: 2, output: 8 }),
    offpeak: Object.freeze({ cacheRead: 0.02, cacheMiss: 1, output: 4 }),
  }),
  pro: Object.freeze({
    peak: Object.freeze({ cacheRead: 0.30, cacheMiss: 9, output: 27 }),
    offpeak: Object.freeze({ cacheRead: 0.15, cacheMiss: 4.5, output: 13.5 }),
  }),
});

const num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
const money = (v) => Math.round(v * 1e6) / 1e6;
const pct = (v) => Math.round(v * 1000) / 10;

export function pricesFor(mode = 'peak', model = 'flash') {
  const family = PRICES[model] || PRICES.flash;
  return family[mode] || family.peak;
}

export function costOf(usage, mode = 'peak', model = 'flash') {
  const p = pricesFor(mode, model);
  return money((num(usage.uncachedInputTokens) * p.cacheMiss
    + num(usage.cacheReadTokens) * p.cacheRead
    + num(usage.cacheWriteTokens) * p.cacheMiss
    + num(usage.outputTokens) * p.output) / 1e6);
}

/**
 * Build an audit-shaped snapshot from a live Session's committed events.
 * Needed on a brand-new Session before its projection cache has been folded.
 */
export function rawFromSessionEvents(events) {
  const totals = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let steps = 0;
  let last = null;
  const turnIds = new Set();
  let lastPrompt = 0;
  for (const event of events) {
    if (event?.type !== 'assistant/message') continue;
    const data = event.data || {};
    const usage = data.usage;
    if (!usage) continue;
    steps++;
    if (data.turn !== undefined) turnIds.add(data.turn);
    totals.uncachedInputTokens += num(usage.inputTokens);
    totals.outputTokens += num(usage.outputTokens);
    totals.cacheReadTokens += num(usage.cacheReadTokens);
    totals.cacheWriteTokens += num(usage.cacheWriteTokens);
    lastPrompt = num(usage.inputTokens) + num(usage.cacheReadTokens) + num(usage.cacheWriteTokens);
    last = { turn: data.turn, step: data.step, buckets: {
      uncachedInputTokens: num(usage.inputTokens), outputTokens: num(usage.outputTokens),
      cacheReadTokens: num(usage.cacheReadTokens), cacheWriteTokens: num(usage.cacheWriteTokens),
    } };
  }
  return { record: { rows: {
    tokenUsage: { seq: events.length - 1, val: { totals, last } },
    sessionStats: { val: { turns: turnIds.size, steps } },
    contextPressure: { val: { pressureTokens: lastPrompt, surfaceTokens: lastPrompt, contextWindow: 1048576 } },
    contextBreakdown: { val: { breakdown: { systemTokens: 0, toolsTokens: 0, messageTokens: 0 } } },
  } } };
}

export function auditUsage(raw, { mode = 'peak', prices = PRICES } = {}) {
  const rows = raw?.record?.rows || raw?.rows || {};
  const usageRow = rows.tokenUsage;
  if (!usageRow?.val?.totals) throw new Error('投影中没有 tokenUsage；这不是受支持的 DSH 会话投影');
  const t = usageRow.val.totals;
  const uncached = num(t.uncachedInputTokens);
  const read = num(t.cacheReadTokens);
  const write = num(t.cacheWriteTokens);
  const output = num(t.outputTokens);
  const total = uncached + read + write + output;
  const peak = prices.flash.peak;
  const p = prices.flash[mode] || peak;
  const costs = {
    cacheMiss: uncached * p.cacheMiss / 1e6 + write * p.cacheMiss / 1e6,
    cacheRead: read * p.cacheRead / 1e6,
    output: output * p.output / 1e6,
  };
  const cost = costs.cacheMiss + costs.cacheRead + costs.output;
  const stats = rows.sessionStats?.val || {};
  const pressure = rows.contextPressure?.val || {};
  const breakdown = rows.contextBreakdown?.val?.breakdown || {};
  const usage = {
    uncachedInputTokens: uncached, cacheReadTokens: read, cacheWriteTokens: write,
    outputTokens: output, totalTokens: total, steps: num(stats.steps), turns: num(stats.turns),
  };
  const context = {
    pressureTokens: num(pressure.pressureTokens), surfaceTokens: num(pressure.surfaceTokens),
    contextWindow: num(pressure.contextWindow) || 1048576,
    systemTokens: num(breakdown.systemTokens), toolsTokens: num(breakdown.toolsTokens),
    messageTokens: num(breakdown.messageTokens),
  };
  const tokenShares = {
    uncachedInput: total ? pct(uncached / total) : 0,
    cacheRead: total ? pct(read / total) : 0,
    cacheWrite: total ? pct(write / total) : 0,
    output: total ? pct(output / total) : 0,
  };
  const costShares = {
    uncachedInput: cost ? pct(costs.cacheMiss / cost) : 0,
    cacheRead: cost ? pct(costs.cacheRead / cost) : 0,
    output: cost ? pct(costs.output / cost) : 0,
  };
  const findings = [];
  if (total && read / total >= 0.8) findings.push({
    code: 'CONTEXT_REPLAY', severity: 'high',
    message: `${tokenShares.cacheRead}% 计费 token 是缓存命中的历史重放；每个模型步骤都重读整个上下文。`,
    hint: '给每个虚拟屏任务新建短会话，并减少每任务的模型步骤数。',
  });
  const heuristicTotal = context.systemTokens + context.toolsTokens + context.messageTokens;
  if (heuristicTotal && context.messageTokens / heuristicTotal >= 0.6) findings.push({
    code: 'MESSAGE_HEAVY', severity: 'high',
    message: `上下文的启发式构成中，消息、工具结果和截图约占 ${pct(context.messageTokens / heuristicTotal)}%。`,
    hint: '只在关键检查点把截图返回模型；中间截图留在磁盘，成功时只返回路径或摘要。',
  });
  if (context.contextWindow && context.pressureTokens / context.contextWindow >= 0.3) findings.push({
    code: 'CONTEXT_GROWING', severity: context.pressureTokens / context.contextWindow >= 0.6 ? 'high' : 'medium',
    message: `上下文压力约 ${context.pressureTokens} / ${context.contextWindow} tokens，冷启动和后续每次调用都会变贵。`,
    hint: '开启自动压缩与工具结果裁剪；跨任务不要复用长历史。',
  });
  if (usage.steps >= 12) findings.push({
    code: 'MANY_MODEL_STEPS', severity: usage.steps >= 24 ? 'high' : 'medium',
    message: `本会话已有 ${usage.steps} 个模型步骤，约 ${(usage.steps / Math.max(1, usage.turns)).toFixed(1)} 步/轮。`,
    hint: '把固定点击、输入和校验合并成一个确定性程序或宏，只把紧凑回执返回模型。',
  });
  const recommendations = [
    '每次定时触发新建短会话（target=new），不要继承调试历史。',
    '虚拟屏执行者用 low/off 推理；复杂规划和异常诊断才升到 high。',
    '一个 cua_run_code 程序批量执行动作；每位收件人最多返回发送前、发送后两张关键截图。',
    '启用 compaction-basic（阈值 0.4、保留 0.08）与 tool-result-pruner 作为长任务保险。',
    '可延后的任务放到空闲时段：Flash 空闲价是高峰价的一半。',
  ];
  return {
    snapshotSeq: rows.tokenUsage.seq,
    last: usageRow.val.last || null,
    usage, tokenShares, costShares,
    cost: { mode, model: 'deepseek-flash', peakCNY: money(costOf(usage, 'peak')), offpeakCNY: money(costOf(usage, 'offpeak')), selectedCNY: money(cost), componentsSelectedCNY: Object.fromEntries(Object.entries(costs).map(([k,v]) => [k, money(v)])) },
    context, contextHeuristicSharePercent: heuristicTotal ? { system: pct(context.systemTokens / heuristicTotal), tools: pct(context.toolsTokens / heuristicTotal), messages: pct(context.messageTokens / heuristicTotal) } : null,
    findings, recommendations,
  };
}

/**
 * Transparent budget model, calibrated on a measured 17-step three-recipient run:
 * a comfortable automation run emits ~8k output tokens, adds ~16k uncached tokens after the first call,
 * averages initialContext + 10.4k prompt tokens per step, and grows history ~22.4k tokens per run.
 */
export function projectSavings(currentUsage, currentContext, options = {}) {
  const o = {
    stepsPerRun: 17, perStepGrowth: 10400, outputTokens: 8000, newUncachedTokens: 16000,
    freshContextTokens: 20000, currentStartTokens: Math.max(258000, num(currentContext?.pressureTokens) || 0),
    growthPerRun: 22425, runs: 24,
    ...options,
  };
  const run = (start, cold) => {
    const prompt = o.stepsPerRun * (start + o.perStepGrowth);
    const hit = Math.max(0, prompt - (cold ? start : 0) - o.newUncachedTokens);
    const miss = o.newUncachedTokens + (cold ? start : 0);
    const usage = { uncachedInputTokens: miss, cacheReadTokens: hit, outputTokens: o.outputTokens };
    return {
      tokens: prompt + o.outputTokens,
      peakCNY: costOf(usage, 'peak'), offpeakCNY: costOf(usage, 'offpeak'),
    };
  };
  const makeSeries = (start, cold, growth) => {
    let p = start; const rows = [];
    for (let i = 0; i < o.runs; i++) { rows.push({ run: i + 1, startContext: p, ...run(p, cold) }); p += growth; }
    const tokens = rows.reduce((s, r) => s + r.tokens, 0);
    const peak = rows.reduce((s, r) => s + r.peakCNY, 0);
    return { runs: rows.length, totalTokens: tokens, peakCNY: money(peak), offpeakCNY: money(peak / 2), first: rows[0], last: rows.at(-1), monthlyAveragePeakCNY: money(peak / 12) };
  };
  return {
    assumptions: {
      stepsPerRun: o.stepsPerRun, perStepGrowth: o.perStepGrowth, outputTokens: o.outputTokens,
      newUncachedTokens: o.newUncachedTokens, freshContextTokens: o.freshContextTokens,
      growthPerRun: o.growthPerRun, runs: o.runs,
      note: 'Estimate at current Flash list prices. A cold run charges its first large prompt as cache-miss; within a run later prompts usually hit cache. Off-peak is half the peak price.',
    },
    currentSession: {
      warmFirst: run(o.currentStartTokens, false),
      coldFirst: run(o.currentStartTokens, true),
      growing24Runs: makeSeries(o.currentStartTokens, true, o.growthPerRun),
    },
    freshShortSession: { coldFirst: run(o.freshContextTokens, true), warmFirst: run(o.freshContextTokens, false) },
    insight: 'Fresh short sessions are the dominant saving. Automatic compaction is a long-session safety net, not a substitute for session isolation.',
  };
}

export function renderAuditText(a) {
  return JSON.stringify(a);
}
