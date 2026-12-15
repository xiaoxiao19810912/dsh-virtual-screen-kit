/** Title prefix that opts a newly scheduled `target:new` session into low reasoning effort. */
export const LOW_EFFORT_TITLE_PREFIX = '虚拟屏自动化';

export function isLowEffortScheduledTitle(title, prefix = LOW_EFFORT_TITLE_PREFIX) {
  return typeof title === 'string' && title.trimStart().startsWith(prefix);
}

/**
 * Scope the reasoning downgrade to new Sessions renamed by the scheduler with
 * the opt-in title prefix. Ordinary sessions and ad-hoc reasoning are untouched.
 *
 * Two independent signals are used so the selection wins the race with the
 * first model request: the Session's `session/title` event, plus a short poll
 * keyed to newly created live Agents (the scheduler names the Session right
 * after `agent/created` returns).
 */
export function installScheduledLowEffortPolicy(ctx, options = {}) {
  const prefix = options.titlePrefix || LOW_EFFORT_TITLE_PREFIX;
  const effort = options.reasoningEffort || 'low';
  const applied = [];
  const liveAgents = new Map();
  const diagnostics = { createdSeen: 0, titlesSeen: 0, applied: 0, last: null, lastError: null };
  const timers = new Set();

  const apply = (agent, title) => {
    if (!agent || !isLowEffortScheduledTitle(title, prefix)) return false;
    const model = agent.model;
    if (!model || typeof model.select !== 'function' || typeof model.current !== 'function') return false;
    const current = model.current();
    if (!current?.provider || !current?.model) return false;
    if (current.reasoningEffort === effort) return true;
    model.select({ provider: current.provider, model: current.model, reasoningEffort: effort });
    const record = { sessionId: agent.id, title, from: current.reasoningEffort, to: effort, at: new Date().toISOString() };
    applied.push(record);
    if (applied.length > 50) applied.shift();
    diagnostics.applied++;
    diagnostics.last = record;
    return true;
  };

  const onCreated = (payload) => {
    const agent = payload?.agent;
    if (!agent?.id) return;
    liveAgents.set(agent.id, agent);
    diagnostics.createdSeen++;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      try {
        const title = ctx.get?.('sessionTitle')?.get?.(agent.session)?.title;
        if (title !== undefined) {
          diagnostics.titlesSeen++;
          const done = apply(agent, title);
          if (done || attempts >= 100) { clearInterval(timer); timers.delete(timer); }
        } else if (attempts >= 100) { clearInterval(timer); timers.delete(timer); }
      } catch (error) {
        diagnostics.lastError = error instanceof Error ? error.message : String(error);
        clearInterval(timer); timers.delete(timer);
      }
    }, 2);
    timers.add(timer);
  };
  const onDisposed = (payload) => {
    const id = payload?.agent?.id ?? payload?.id;
    if (id) liveAgents.delete(id);
  };
  const onSessionEvent = (session, event) => {
    if (event?.type !== 'session/title') return;
    const title = event.data?.title;
    diagnostics.titlesSeen++;
    try { apply(liveAgents.get(session?.id), title); }
    catch (error) { diagnostics.lastError = error instanceof Error ? error.message : String(error); }
  };

  ctx.on('agent/created', onCreated);
  ctx.on('agent/disposed', onDisposed);
  ctx.on('session/event', onSessionEvent);
  return {
    diagnostics,
    applied,
    dispose: () => {
      for (const timer of timers) clearInterval(timer);
      timers.clear();
      liveAgents.clear();
      ctx.off?.('agent/created', onCreated);
      ctx.off?.('agent/disposed', onDisposed);
      ctx.off?.('session/event', onSessionEvent);
    },
  };
}
