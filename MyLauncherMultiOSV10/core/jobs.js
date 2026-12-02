// A queue of long-running jobs (fetch + build + install, uninstall, tool setup).
// One runs at a time — builds are heavy and installers are interactive. Each
// job keeps its log (also written to logs/<id>.log), stages and progress; the
// UI long-polls `log({ id, since, wait })` and the job list.
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_LINES = 20000;
const KEEP_JOBS = 60;

function createJobs({ logDir, onChange = () => {} }) {
  fs.mkdirSync(logDir, { recursive: true });
  const jobs = new Map();
  const queue = [];
  let running = null;
  let seq = 0;

  function summary(j) {
    return {
      id: j.id, appId: j.appId, toolId: j.toolId, action: j.action, title: j.title, subject: j.subject, status: j.status,
      stages: j.stages, stage: j.stage, progress: j.progress, startedAt: j.startedAt, endedAt: j.endedAt, queuedAt: j.queuedAt,
      error: j.error, cancelling: !!(j.signal.cancelled && j.status === 'running'), lines: j.lines.length + j.dropped, userStep: j.userStep || '', result: j.result || null, logFile: j.logFile,
    };
  }

  function changed(j) { onChange(summary(j)); for (const w of j.waiters.splice(0)) w(); }

  /**
   * Adds a job. `run(job)` is an async function using job.log / job.setStage /
   * job.progress / job.signal. stages: [{ id, label }].
   */
  function add({ appId = '', toolId = '', action, title, subject = '', stages = [], run }) {
    const id = `${Date.now().toString(36)}${(++seq).toString(36)}`;
    const j = {
      id, appId, toolId, action, title, subject, status: 'queued', stages: stages.map((s) => ({ ...s, status: 'pending' })), stage: '', queuedAt: Date.now(),
      startedAt: 0, endedAt: 0, error: '', lines: [], dropped: 0, waiters: [], progress: { value: -1, text: '' }, run,
      signal: { cancelled: false, onCancel: null }, logFile: path.join(logDir, `${id}.log`), userStep: '', result: null,
    };
    j.log = (text, stream = 'out') => {
      const line = { n: j.lines.length + j.dropped, t: Date.now(), text: String(text), stream };
      j.lines.push(line);
      if (j.lines.length > MAX_LINES) { j.lines.shift(); j.dropped++; }
      try { fs.appendFileSync(j.logFile, `${new Date(line.t).toISOString().slice(11, 19)} ${line.text}\n`); } catch { /* the log file is a convenience */ }
      for (const w of j.waiters.splice(0)) w();
    };
    j.setStage = (sid, status = 'running') => {
      for (const s of j.stages) {
        if (s.id === sid) s.status = status;
        else if (status === 'running' && s.status === 'running') s.status = 'done';
      }
      if (status === 'running') { j.stage = sid; j.progress = { value: -1, text: '' }; j.userStep = ''; }
      changed(j);
    };
    // A stage added while running (the clean-up after a cancel).
    j.addStage = (sid) => { if (!j.stages.some((x) => x.id === sid)) j.stages.push({ id: sid, status: 'pending' }); changed(j); };
    j.skipStage = (sid) => { const s = j.stages.find((x) => x.id === sid); if (s) s.status = 'skipped'; changed(j); };
    let lastProgress = 0;
    j.setProgress = (value, text = '') => {
      j.progress = { value, text };
      const now = Date.now();
      if (now - lastProgress > 300) { lastProgress = now; changed(j); }
    };
    j.setUserStep = (text) => { j.userStep = text || ''; changed(j); };
    jobs.set(id, j);
    queue.push(j);
    trim();
    changed(j);
    setImmediate(pump);
    return summary(j);
  }

  function trim() {
    const done = [...jobs.values()].filter((j) => j.status !== 'queued' && j.status !== 'running');
    while (jobs.size > KEEP_JOBS && done.length) jobs.delete(done.shift().id);
  }

  async function pump() {
    if (running || !queue.length) return;
    const j = queue.shift();
    if (j.status === 'cancelled') { setImmediate(pump); return; }
    running = j;
    j.status = 'running';
    j.startedAt = Date.now();
    j.log(`▶ ${j.title}`);
    changed(j);
    try {
      j.result = (await j.run(j)) || null;
      j.status = j.signal.cancelled ? 'cancelled' : 'done';
      for (const s of j.stages) if (s.status === 'running') s.status = 'done';
      j.log(j.status === 'done' ? '✔ Finished' : '■ Cancelled');
    } catch (err) {
      const cancelled = j.signal.cancelled || (err && err.code === 'ECANCELLED');
      j.status = cancelled ? 'cancelled' : 'failed';
      j.error = cancelled ? '' : String((err && err.message) || err);
      for (const s of j.stages) if (s.status === 'running') s.status = cancelled ? 'cancelled' : 'failed';
      j.log(cancelled ? '■ Cancelled' : `✘ ${j.error}`, 'err');
      // A programming error (TypeError …) gets its stack; an ordinary failure (exit code, HTTP) only its message.
      if (!cancelled && err && err.stack && err.constructor !== Error) j.log(String(err.stack).split('\n').slice(1, 4).join('\n'), 'err');
    } finally {
      j.endedAt = Date.now();
      j.userStep = '';
      j.progress = { value: -1, text: '' };
      running = null;
      changed(j);
      setImmediate(pump);
    }
  }

  function cancel(id) {
    const j = jobs.get(id);
    if (!j) return false;
    if (j.status === 'queued') { j.status = 'cancelled'; j.endedAt = Date.now(); const i = queue.indexOf(j); if (i >= 0) queue.splice(i, 1); changed(j); return true; }
    if (j.status !== 'running') return false;
    j.signal.cancelled = true;
    j.log('Cancelling…');
    if (j.signal.onCancel) { try { j.signal.onCancel(); } catch { /* already gone */ } }
    changed(j);
    return true;
  }

  async function log({ id, since = 0, wait = 0 }) {
    const j = jobs.get(id);
    if (!j) return { lines: [], next: since, status: 'gone' };
    const end = () => j.lines.length + j.dropped;
    if (wait && end() <= since && (j.status === 'running' || j.status === 'queued')) {
      await new Promise((resolve) => { j.waiters.push(resolve); setTimeout(resolve, Math.min(wait, 30000)); });
    }
    const start = Math.max(0, since - j.dropped);
    return { lines: j.lines.slice(start, start + 4000), next: end(), status: j.status, job: summary(j) };
  }

  return {
    add,
    cancel,
    log,
    list: () => [...jobs.values()].map(summary).sort((a, b) => b.queuedAt - a.queuedAt),
    get: (id) => (jobs.has(id) ? summary(jobs.get(id)) : null),
    activeFor: (appId) => [...jobs.values()].find((j) => j.appId === appId && (j.status === 'queued' || j.status === 'running')) || null,
    activeTool: (toolId) => [...jobs.values()].find((j) => j.toolId === toolId && (j.status === 'queued' || j.status === 'running')) || null,
    clearFinished() { for (const [id, j] of jobs) if (j.status !== 'queued' && j.status !== 'running') jobs.delete(id); return true; },
    shutdown() { for (const j of jobs.values()) if (j.status === 'running' || j.status === 'queued') cancel(j.id); },
  };
}

module.exports = { createJobs };
