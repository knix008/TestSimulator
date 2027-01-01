// What a macro asks of the computer itself: programs, deleting, moving and renaming, drives, the
// environment, keys for other programs (vba.js asks here). The setting says whether a macro may ask at
// all; on the desktop the program (src-tauri/src/macroact.rs) then works out what is meant, shows it in
// the permission window and does it: this page cannot answer for the user. A browser has none of it.
// Also the small store of SaveSetting, the messages a macro sends, and the modules of VBProject.
import { H, docBytes, extOf, uid } from './host.js';
import { t } from '../i18n.js';
import { sendMessages } from './mailsend.js';
import { shareEmail } from './share.js';

const refused = (key, values) => { throw Object.assign(new Error(t(key, values)), { number: 70 }); };

// ───────────────────────── SaveSetting and GetSetting

const STORE = 'myomnidocs.vbaSettings';
const readAll = () => { try { return JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '[]'); } catch { return []; } };
const is = (a, b) => b === undefined || b === null || b === '' || String(a).toLowerCase() === String(b).toLowerCase();

/** The values macros keep between runs: [[app, section, key, value]], names in either case. */
export function macroSetting(q) {
  const all = readAll();
  if (!Array.isArray(all)) return null;
  const at = (row) => is(row[0], q.app) && is(row[1], q.section) && is(row[2], q.key);
  if (q.what === 'get') { const row = all.find(at); return row ? { text: row[3] } : null; }
  if (q.what === 'all') { const list = all.filter(at).map((row) => [row[2], row[3]]); return list.length ? { list } : null; }
  const rest = all.filter((row) => !at(row));
  if (q.what === 'delete' && rest.length === all.length) throw Object.assign(new Error(t('macro.act.noSetting')), { number: 5 });
  if (q.what === 'set') rest.push([q.app, q.section, q.key, String(q.value ?? '')]);
  const text = JSON.stringify(rest);
  if (text.length > 1000000) throw Object.assign(new Error(t('macro.act.settingsFull')), { number: 7 });
  globalThis.localStorage?.setItem(STORE, text);
  return true;
}

// ───────────────────────── the questions

/** ctx: { run() → the run, at(path), home(), target(q), settle(doc), nameOf(doc), disk, modules(doc) }. */
export function actAsks(ctx) {
  const { run, at, disk } = ctx;
  /** Whether a macro of this run may ask for what is outside its documents. */
  const mayAsk = () => {
    if (!disk.on) refused('macro.act.desktopOnly');
    if (H.settings().macroActions !== 'ask' || run().doc.macrosEnabled === false) refused('macro.act.off');
  };
  return {
    act: async (q) => {
      mayAsk();
      const me = run();
      me.actId ??= `run-${uid()}`;
      const r = await disk.act({ run: me.actId, name: me.name, document: ctx.nameOf(me.doc), what: q.what, path: q.path ? at(q.path) : '', to: q.to ? at(q.to) : '', text: String(q.text ?? ''), folder: ctx.home(), number: Math.trunc(Number(q.number) || 0), wait: Boolean(q.wait), output: Boolean(q.output), replace: Boolean(q.replace) });
      return r;
    },
    setting: (q) => macroSetting(q),
    /** Messages: shown to the user with their number and first recipients before anything is sent. */
    mail: async (q) => {
      const doc = ctx.target(q);
      ctx.settle(doc);
      const stem = String(doc.name).replace(/\.[^.]+$/, '');
      const list = q.messages ?? [];
      if (list.length === 1 && list[0].document && !list[0].to?.length) { await shareEmail(doc); return true; } // to the mail program, where the user writes the address
      if (!disk.on) refused('macro.act.desktopOnly');
      const messages = [];
      for (const { document: whole, ...m } of list) messages.push({ ...m, to: m.to ?? [], subject: m.subject ?? stem, text: m.text ?? '', attachments: whole ? [{ name: `${stem}.${extOf(doc)}`, data: await docBytes(doc) }] : m.attachments ?? [] });
      const r = await sendMessages(messages, { name: run().name, document: ctx.nameOf(run().doc) });
      if (r.refused) refused('macro.vba.files.refused');
      if (r.errors?.length) throw new Error(r.errors.join('\n'));
      return true;
    },
    /** The modules of a project, when the settings let macros see them. */
    modules: async (q) => {
      if (!H.settings().macroProject) return { error: t('macro.act.projectOff') };
      const doc = ctx.target(q);
      const i = await ctx.modules(doc);
      if (!i) return { name: 'VBAProject', modules: [] };
      if (!i.open) return { error: t('macro.vba.locked') };
      return { name: i.name || 'VBAProject', modules: i.modules.map(({ name, kind, code }) => ({ name, kind, code })) };
    },
  };
}

/** The run ended or is stopped: what was allowed for it ends with it. */
export function endActs(me, disk) {
  if (me?.actId) disk.actEnd(me.actId);
}
