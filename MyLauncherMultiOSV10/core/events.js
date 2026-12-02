// Events for the UI: the window long-polls `events.poll({ since, wait })` and
// refreshes what changed (apps, sources, jobs, tools) or shows a notice (new
// programs in a repository, updates, an installation finished).
'use strict';

function createEvents({ keep = 500 } = {}) {
  const list = [];
  let next = 1;
  const waiters = new Set();
  // Bursts of the same refresh event (a scan touches every app) collapse into one per 200 ms.
  const pending = new Map();

  function push(type, data) {
    list.push({ n: next++, t: Date.now(), type, ...data });
    if (list.length > keep) list.splice(0, list.length - keep);
    for (const w of waiters) w();
    waiters.clear();
  }

  function emit(type, data = {}) {
    const refresh = ['apps', 'sources', 'jobs', 'tools'].includes(type);
    if (!refresh) { push(type, data); return; }
    if (pending.has(type)) return;
    pending.set(type, setTimeout(() => { pending.delete(type); push(type, data); }, 200));
  }

  async function poll({ since = 0, wait = 0 } = {}) {
    if (since > next) since = 0;   // the service restarted: start over
    if (wait && !list.some((e) => e.n > since)) {
      await new Promise((resolve) => { const w = () => resolve(); waiters.add(w); setTimeout(() => { waiters.delete(w); resolve(); }, Math.min(wait, 30000)); });
    }
    return { events: list.filter((e) => e.n > since), next: next - 1 };
  }

  return { emit, poll, last: () => next - 1 };
}

module.exports = { createEvents };
