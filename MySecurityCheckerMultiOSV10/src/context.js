// What every screen shares, whichever window it is in: the engine's state (targets, scans, AI
// connections …), the scan being looked at, the settings, and how to say something or remember a step
// for Undo. The window's own script (app.js, dialogwindow.js) fills it in.
import { api, errorText } from './core.js';
import { getLanguage } from './i18n.js';

export const ctx = {
  /** The engine's "state": { targets, scans, running, sets, ecosystems, ai: { chosen, list }, settings, nvdKey }. */
  state: { samples: [], targets: [], scans: [], running: [], sets: [], ecosystems: [], ai: { chosen: '', list: [] }, settings: {}, nvdKey: false },
  /** The scan on the screens: { scan, findings, assets, passed }, or null. */
  data: null,
  settings: () => ({}),
  updateSettings() {},
  notify() {},
  /** Shows an error in words. */
  fail: async (error) => { console.warn(error); },
  /** A finished step that can be taken back: { label, undo, redo }. */
  done() {},
  run() {},
  errorText,
  /** Asks the engine for its state again. */
  reload: () => loadState(),
};

export async function loadState() {
  ctx.state = await api('state');
  return ctx.state;
}
/** Fetches a scan with its findings and makes it the one on the screens; 0: none. */
export async function loadScan(id) {
  ctx.data = id ? await api('scan', { id, language: getLanguage() }) : null;
  return ctx.data;
}

export const targetOf = (id) => ctx.state.targets.find((t) => t.id === id) ?? null;
export const scanOf = (id) => ctx.state.scans.find((s) => s.id === id) ?? null;
export const scansOf = (targetId) => ctx.state.scans.filter((s) => s.targetId === targetId);
export const runningOf = (scanId) => ctx.state.running.find((r) => r.scanId === scanId) ?? null;
/** The scan that runs for a target now. */
export const runningFor = (targetId) => { const s = ctx.state.scans.find((x) => x.targetId === targetId && x.state === 'running'); return s ?? null; };
export const findingOf = (id) => ctx.data?.findings.find((f) => f.id === id) ?? null;
/** The AI connection in use, or null: the user works without AI. */
export const aiInUse = () => ctx.state.ai.list.find((p) => p.id === ctx.state.ai.chosen) ?? null;
/** Runs work; a failure becomes a message instead of an unhandled error. */
export const attempt = (work) => async (...args) => { try { return await work(...args); } catch (error) { await ctx.fail(error); return undefined; } };
/** Hours between two checks of a target: its own, or as the settings say; 0: only by hand. */
export const everyOf = (t) => (t.everyHours < 0 ? ctx.state.settings?.scanHours ?? 0 : t.everyHours);
