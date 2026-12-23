// What every screen shares, whichever window it is in: the engine's state (accounts, folders,
// categories …), the settings, and how to say something, ask for a letter window or remember a step
// for Undo. The window's own script (app.js, viewwindow.js, dialogwindow.js) fills it in.
import { api, errorText } from './core.js';
import { L } from './i18n.js';

export const ctx = {
  /** The engine's "state": { accounts, folders, categories, settings, away, offline, zone, vaultInSystem }. */
  state: { accounts: [], folders: [], categories: [], settings: {}, away: {}, offline: false },
  settings: () => ({}),
  updateSettings() {},
  notify() {},
  /** Shows an error in words. */
  fail: async (error) => { console.warn(error); },
  /** { kind: 'new' | 'reply' | 'replyAll' | 'forward' | 'attach' | 'edit' | 'again', id, to, cc, subject, html, attachments } */
  compose() {},
  openMessage() {},
  /** A finished step that can be taken back: { label, undo, redo }. */
  done() {},
  run() {},
  /** An error in words. */
  errorText,
  /** Asks the engine for its state again. */
  reload: () => loadState(),
};

export async function loadState() {
  ctx.state = await api('state');
  return ctx.state;
}

export const accountOf = (id) => ctx.state.accounts.find((a) => a.id === id) ?? null;
export const mailAccounts = () => ctx.state.accounts.filter((a) => a.kind !== 'local' && a.enabled !== false);
export const folderOf = (id) => ctx.state.folders.find((f) => f.id === id) ?? null;
export const roleFolder = (accountId, role) => ctx.state.folders.find((f) => f.accountId === accountId && f.role === role) ?? null;
export const categoryOf = (id) => ctx.state.categories.find((c) => c.id === id) ?? null;
export const accountName = (a) => (a?.kind === 'local' ? L('이 컴퓨터', 'This computer') : a?.name || a?.email || '');
/** Every address mail can be sent from: [{ accountId, name, email }]. */
export const senders = () => mailAccounts().flatMap((a) => [{ accountId: a.id, name: a.displayName || '', email: a.email }, ...(a.aliases ?? []).map((x) => ({ accountId: a.id, name: x.name || a.displayName || '', email: x.email }))]);
/** Runs work; a failure becomes a message instead of an unhandled error. */
export const attempt = (work) => async (...args) => { try { return await work(...args); } catch (error) { await ctx.fail(error); return undefined; } };
