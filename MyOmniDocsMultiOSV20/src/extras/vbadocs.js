// What a VBA macro does with other documents and files: open, make, save and close documents, read and
// write text files, look into folders. Nothing happens without the user: each file or folder is asked
// for once in a run (this file, or its whole folder), reading and writing apart, and a file that is
// there already is not replaced without another question. Programs and scripts are never written.
import { H, core, desktop, invoke, typeOf, extOf } from './host.js';
import * as native from '../platform/native.js';
import { t, getLanguage as lang } from '../i18n.js';
import { confirmDialog } from '../ui/dialog.js';
import { pictureAsks } from './vbapictures.js';
import { actAsks } from './vbaacts.js';

const RISKY = /\.(exe|com|scr|pif|cpl|dll|ocx|sys|drv|msi|msp|mst|bat|cmd|psm?1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|inf|jar|sh|app|desktop|scf|library-ms)[. ]*$/i;

/** The computer's files; the tests put their own in. */
export const disk = {
  on: desktop,
  files: (what, path, more = {}) => invoke('macro_files', { what, path, ...more }),
  read: (path) => native.readBase64({ path }),
  write: (path, data) => native.writeBase64({ path }, data, native.extOf(path) || 'txt', 'export'),
  act: (request) => invoke('macro_act', { request }),
  actEnd: (run) => { invoke('macro_act_end', { run }).catch(() => {}); },
  open: (path, password) => H.openFile({ path, password }),
  saveDoc: (doc, options) => H.saveDocument(doc, options),
  choose: native.chooseFiles, save: native.saveBytes, savePath: native.chooseSavePath, folder: native.chooseFolder,
};

/** Another document's name for the macros. */
export const keyOf = (doc) => String(doc.id);
export const docOf = (key) => H.state.docs.find((d) => keyOf(d) === key) ?? null;
export const nameOf = (doc) => (/\.[a-z0-9]+$/i.test(doc.name) ? doc.name : doc.path ? `${doc.name}.${extOf(doc)}` : doc.name);
const placeOf = (doc) => (doc.path && !doc.web ? native.dirOf(doc.path) : '');
export const titleOf = (doc) => ({ key: keyOf(doc), name: nameOf(doc), path: placeOf(doc) });
/** The other open documents of the same kind. */
export const othersOf = (doc) => H.state.docs.filter((d) => d !== doc && typeOf(d) === typeOf(doc)).map(titleOf);

/** A text file's letters: UTF-8 or UTF-16, else the code page of the language. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder(lang() === 'ko' ? 'euc-kr' : 'windows-1252').decode(bytes); }
}

// ───────────────────────── paths and permissions

const windows = (path) => /^[a-z]:|^\\\\/i.test(path) || path.includes('\\');
const full = (path) => /^([a-z]:[\\/]|[\\/])/i.test(path);
/** A path without `.` and `..`, from the macro's own folder when it is not a full one. */
export function resolvePath(path, home) {
  let p = String(path ?? '').trim();
  if (!full(p)) p = home ? `${home}${home.includes('\\') ? '\\' : '/'}${p}` : p;
  const sep = windows(p) ? '\\' : '/';
  const head = /^([a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/]?|[\\/])/i.exec(p)?.[0] ?? '';
  const out = [];
  for (const part of p.slice(head.length).split(/[\\/]/)) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  const tail = /[\\/]$/.test(p) && out.length ? sep : '';
  return head.replace(/[\\/]/g, sep) + (head && !/[\\/]$/.test(head) && out.length ? sep : '') + out.join(sep) + tail;
}
const same = (path) => { const p = path.replace(/[\\/]+$/, ''); return windows(p) || /Windows/i.test(navigator.userAgent) ? p.toLowerCase() : p; };
const within = (folder, path) => { const f = same(folder); const p = same(path); return p === f || p.startsWith(`${f}${windows(folder) ? '\\' : '/'}`); };

/** What the user allowed in this run. */
export const newGrants = () => ({ read: { files: new Set(), folders: [] }, write: { files: new Set(), folders: [] }, made: new Set(), docs: new Set() });

export class Refused extends Error {}
const refuse = () => { throw new Refused(t('macro.vba.files.refused')); };

/** Asks once for a file or its folder. `whole`: only the folder will do. */
async function consent(run, kind, path, { whole = false } = {}) {
  const g = run.grants[kind];
  const key = same(path);
  if (g.files.has(key) || run.grants.made.has(key) || g.folders.some((f) => within(f, path))) return;
  if (g.refused?.has(key)) refuse();
  const folder = whole ? path.replace(/[\\/]+$/, '') || path : native.dirOf(path);
  const answer = await confirmDialog({
    title: t('macro.box'), icon: 'macroVba', message: t(`macro.vba.files.${kind}${whole ? 'Folder' : ''}`, { name: run.name }), detail: path,
    yes: t(whole ? 'macro.vba.files.allowFolder' : 'macro.vba.files.allowFile'), no: t('macro.vba.files.deny'), extra: whole ? null : { label: t('macro.vba.files.allowFolder'), icon: 'folder' },
  });
  if (answer === 'yes') { if (whole) g.folders.push(folder); else g.files.add(key); } else if (answer === 'extra') g.folders.push(folder);
  else { (g.refused ??= new Set()).add(key); refuse(); }
}

/** The user picked or named these files in this run: no second question. */
export function granted(run, kind, path) { run.grants[kind].files.add(same(path)); }

async function mayWrite(run, path) {
  if (RISKY.test(path) || /:/.test(native.baseName(path))) throw new Refused(t('macro.vba.files.risky', { name: native.baseName(path) }));
  const picked = run.grants.write.files.has(same(path)); // a name from the system's own dialog, which asked already
  await consent(run, 'write', path);
  if (picked || run.grants.made.has(same(path)) || !(await disk.files('stat', path))) return;
  const answer = await confirmDialog({ title: t('macro.box'), icon: 'macroVba', message: t('macro.vba.files.replace', { name: run.name }), detail: path, yes: t('macro.vba.files.replaceYes') });
  if (answer !== 'yes') refuse();
}

const serial = (ms) => ms / 86400000 + 25569 - new Date(ms).getTimezoneOffset() / 1440;
const known = (x) => (x ? { ...x, date: serial(x.ms ?? 0) } : null);

// ───────────────────────── the questions

/**
 * The answers to a macro's questions about documents and files.
 * ctx: { run() → the run, stateFor(doc), modules(doc), write(doc): the modules it changed, settle(doc): the macro's changes become a step of the document }.
 */
export function docAsks(ctx) {
  const run = () => ctx.run();
  // (The folder ChDir named, else the document's.)
  const home = () => run().cwd || placeOf(run().doc) || run().place || '';
  const at = (path) => resolvePath(path, home());
  const onDisk = () => { if (!disk.on) throw new Refused(t('macro.vba.files.desktopOnly')); };

  const hand = async (doc) => { run().grants.docs.add(doc); return { ...titleOf(doc), ...(typeOf(doc) === 'sheet' ? { book: doc.editor.id } : {}), state: await ctx.stateFor(doc) }; };
  const target = (q) => { const doc = q.doc ? docOf(q.doc) : run().doc; if (!doc) throw new Refused(t('macro.vba.files.closed')); return doc; };

  /** The user decides about an open document the macro was not made for. */
  async function useDoc(doc) {
    if (doc === run().doc || run().grants.docs.has(doc)) return;
    const answer = await confirmDialog({ title: t('macro.box'), icon: 'macroVba', message: t('macro.vba.files.useDoc', { name: run().name }), detail: nameOf(doc), yes: t('macro.vba.files.allow'), no: t('macro.vba.files.deny') });
    if (answer !== 'yes') refuse();
    run().grants.docs.add(doc);
  }

  /** A document from a file: read on the desktop, picked in the browser. */
  async function openAt(path, password) {
    const type = typeOf(run().doc);
    const there = H.state.docs.find((d) => d.path && !d.web && same(d.path) === same(path));
    if (there) { await useDoc(there); return there; }
    if (disk.on) {
      await consent(run(), 'read', path);
      if (!(await disk.files('stat', path))) throw new Refused(t('macro.vba.files.missing', { name: path }));
    }
    const before = new Set(H.state.docs);
    const file = disk.on ? null : run().files.get(path) ?? (await disk.choose([{ name: t('macro.vba.openFile', { name: native.baseName(path) }), extensions: ['*'] }], { multiple: false }))[0];
    if (!disk.on && !file) return null;
    const doc = disk.on ? await disk.open(path, password) : await H.openFile(file);
    if (!doc) return null;
    if (typeOf(doc) !== type) { if (!before.has(doc)) await H.closeDocument(doc, { force: true }); throw new Refused(t('macro.vba.files.otherKind', { name: native.baseName(path) })); }
    return doc;
  }

  /** Text with the separators a macro named, as a workbook. */
  async function openText(path, o) {
    const bytes = await bytesOf(path);
    if (!bytes) return null;
    const label = { 949: 'euc-kr', 932: 'shift_jis', 936: 'gbk', 950: 'big5', 1252: 'windows-1252', 65001: 'utf-8', 1200: 'utf-16le' }[o.codePage];
    const text = label ? new TextDecoder(label).decode(bytes) : decode(bytes);
    const marks = new Set([o.tab && '\t', o.semicolon && ';', o.comma && ',', o.space && ' ', o.other].filter(Boolean));
    const quote = o.quote === 2 ? "'" : o.quote === -4142 ? null : '"';
    const rows = [[]];
    let cell = '';
    let inside = false;
    const s = text.replace(/\r\n?/g, '\n');
    for (let i = 0; i < s.length; i += 1) {
      const c = s[i];
      if (inside) { if (c === quote && s[i + 1] === quote) { cell += c; i += 1; } else if (c === quote) inside = false; else cell += c; } else if (c === quote && !cell) inside = true;
      else if (c === '\n' || marks.has(c)) {
        rows[rows.length - 1].push(cell);
        cell = '';
        if (c === '\n') rows.push([]); else if (o.consecutive) while (marks.has(s[i + 1])) i += 1;
      } else cell += c;
    }
    rows[rows.length - 1].push(cell);
    const csv = rows.slice(Math.max(0, (o.startRow ?? 1) - 1)).map((r) => r.map((x) => `"${x.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const data = native.toBase64(new TextEncoder().encode(`\ufeff${csv}`));
    const name = native.baseName(path);
    return H.addOfficeDocument('sheet', await core('sheet.open', { name: `${name}.csv`, data }), { name });
  }

  /** A file's bytes, or null when it is not there. */
  async function bytesOf(path) {
    let file = run().files.get(path);
    if (!file || file.save) {
      if (disk.on) {
        await consent(run(), 'read', path);
        if (!(await disk.files('stat', path))) return null;
        return native.fromBase64(await disk.read(path));
      }
      [file] = await disk.choose([{ name: t('macro.vba.openFile', { name: native.baseName(path) }), extensions: ['*'] }], { multiple: false });
      if (!file) return null;
      run().files.set(path, file);
    }
    return native.fromBase64(await native.readBase64(file));
  }

  /** Saves a document under its name or another one; false: it was not saved. */
  async function save(doc, { as = false, name = null, copy = false, ext = null } = {}) {
    ctx.settle(doc);
    await ctx.write?.(doc);
    if (name && disk.on) {
      let path = at(name);
      if (!native.extOf(path)) path += `.${ext ?? extOf(doc)}`;
      if (doc.path && !doc.web && same(doc.path) === same(path) && !copy) { return Boolean(await disk.saveDoc(doc, {})); }
      await mayWrite(run(), path);
      if (!(await disk.saveDoc(doc, { as: !copy, copy, path }))) return false;
      run().grants.made.add(same(path));
      return true;
    }
    return Boolean(await disk.saveDoc(doc, { as, copy, ...(name ? { suggested: native.extOf(name) || !ext ? native.baseName(name) : `${native.baseName(name)}.${ext}` } : {}) }));
  }

  async function close(doc, q) {
    const wants = q.save ?? null;
    if (wants === null) {
      if (doc.editor ? doc.editor.dirty : H.isDirty(doc)) {
        const answer = await confirmDialog({ title: t('confirm.closeTitle'), message: t('confirm.unsaved', { name: doc.name }), detail: t('confirm.unsavedDetail'), yes: t('cmd.save'), no: t('confirm.dontSave'), icon: 'save' });
        if (answer === 'cancel' || (answer === 'yes' && !(await save(doc)))) return false;
      }
    } else if (wants && !(await save(doc, q.name ? { as: true, name: q.name } : {}))) return false;
    if (doc === run().doc) { run().after.push(() => H.closeDocument(doc, { force: true })); return true; } // it ends with the macro
    await H.closeDocument(doc, { force: true });
    return true;
  }
  /** Writes a file a macro made: where it says on the desktop, as a download or saved by the user in the browser. */
  async function writeFile(to, bytes, kind) {
    if (disk.on) {
      const path = at(to);
      await mayWrite(run(), path);
      await disk.write(path, native.toBase64(bytes));
      run().grants.made.add(same(path));
      return true;
    }
    const name = native.baseName(to) || 'output.txt';
    return (await disk.save(bytes, name, kind, native.extOf(name) || 'txt')) ? true : null;
  }
  const mine = () => H.state.docs.filter((d) => d !== run().doc && run().grants.docs.has(d));

  return {
    ...actAsks({ run, at, home, target, settle: ctx.settle, nameOf, disk, modules: ctx.modules }),
    ...pictureAsks({ settle: ctx.settle, target, read: (path) => bytesOf(at(path)), write: writeFile, picker: disk }),
    attach: async (q) => { const doc = target(q); await useDoc(doc); return hand(doc); },
    openDoc: async (q) => {
      const path = at(q.path);
      const doc = q.text && typeOf(run().doc) === 'sheet' ? await openText(path, q.text) : await openAt(path, q.password);
      return doc ? hand(doc) : null;
    },
    newDoc: async (q) => {
      const type = typeOf(run().doc);
      let doc;
      if (q.path) {
        const bytes = await bytesOf(at(q.path));
        if (!bytes) throw new Refused(t('macro.vba.files.missing', { name: q.path }));
        doc = await H.openBytesAs(native.baseName(q.path), native.toBase64(bytes));
        if (doc) doc.name = doc.name.replace(/\.[^.]+$/, '');
      } else doc = type === 'word' ? await H.newDocument(q.model ?? null) : await H.newOffice(type);
      return doc ? hand(doc) : null;
    },
    closeDoc: async (q) => {
      const doc = target(q);
      await useDoc(doc);
      const done = await close(doc, q);
      if (done && doc === run().doc) run().ending = true;
      return done;
    },
    saveBook: async (q) => {
      const doc = target(q);
      const done = await save(doc, { as: Boolean(q.as), name: q.name ?? null, copy: Boolean(q.copy), ext: q.ext ?? null });
      return done ? { renamed: titleOf(doc) } : { error: t('macro.vba.files.notSaved', { name: doc.name }) };
    },
    saveAll: async () => { for (const doc of [...mine(), run().doc]) await save(doc); return true; },
    closeAll: async () => { for (const doc of mine()) if (!(await close(doc, {}))) return false; if (await close(run().doc, {})) run().ending = true; return true; },
    // (A browser's page does not close: its documents do, and the start page is left.)
    quit: () => { run().after.push(async () => { if (desktop) { await H.requestExit(); return; } for (const doc of [...H.state.docs]) if (!(await H.closeDocument(doc))) return; }); run().ending = true; return true; },
    open: async (q) => {
      const bytes = await bytesOf(at(q.path));
      if (!bytes) { if (q.append || q.bytes) return null; throw Object.assign(new Refused(t('macro.vba.files.missing', { name: q.path })), { number: 53 }); }
      return q.bytes ? { data: native.toBase64(bytes) } : { text: decode(bytes) };
    },
    save: async (q) => {
      if (q.data !== undefined) return writeFile(q.path, native.fromBase64(q.data), t('macro.vba.dataFile'));
      // A byte order mark, so that other programs read the letters of every language.
      const text = new TextEncoder().encode(q.text);
      const bytes = text.length === q.text.length ? text : new Uint8Array([0xef, 0xbb, 0xbf, ...text]);
      return writeFile(q.path, bytes, t('macro.vba.textFile'));
    },
    files: async (q) => {
      if (q.what === 'current') return { text: home() };
      const path = at(q.path);
      if (q.what === 'chdir') { run().cwd = path.replace(/(.[^:])[\\/]+$/, '$1'); return true; }
      if (!disk.on && q.what === 'stat' && run().files.has(path)) { const { file } = run().files.get(path); return known({ path, folder: false, size: file?.size ?? 0, ms: file?.lastModified ?? 0 }); }
      onDisk();
      if (q.what === 'dir') {
        // A plain name asks for that one file, a pattern for the folder.
        const pattern = native.baseName(path);
        if (pattern && !/[*?]/.test(pattern)) await consent(run(), 'read', path); else await consent(run(), 'read', native.dirOf(path), { whole: true });
        return disk.files('dir', path, { folders: Boolean(q.folders) });
      }
      if (q.what === 'stat') { await consent(run(), 'read', path); return known(await disk.files('stat', path)); }
      if (q.what === 'list') { await consent(run(), 'read', path, { whole: true }); return { items: (await disk.files('list', path)).items.map(known) }; }
      if (q.what === 'mkdir') { await consent(run(), 'write', path); await disk.files('mkdir', path); run().grants.made.add(same(path)); run().grants.write.folders.push(path); run().grants.read.folders.push(path); return true; }
      if (q.what === 'copy') {
        const to = at(q.to);
        await consent(run(), 'read', path);
        await mayWrite(run(), to);
        await disk.files('copy', path, { to });
        run().grants.made.add(same(to));
        return true;
      }
      return null;
    },
    /** A file's bytes for InsertFile, templates and pictures by path. */
    bytes: async (q) => { const bytes = await bytesOf(at(q.path)); return bytes ? { name: native.baseName(q.path), data: native.toBase64(bytes) } : null; },
  };
}
