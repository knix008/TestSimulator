// Master documents: a document that links other files (sub-documents) and shows, numbers, finds and
// prints them with its own text. The marks in the text and the lock on what they hold: editor/master.js;
// the list at the left: ui/masterpanel.js; what the files keep: crates/docscore/src/master.rs.
//
// A link names its file from the master document's folder. The files are read when the document
// opens, on Refresh and after one of them is saved here. A file that is not found never loses
// anything: the text read last stays in the master document, marked. In the browser there are no
// folders: files are known by their names once they have been opened, chosen or saved in this session.
import { formDialog, confirmDialog } from './ui/dialog.js';
import { t } from './i18n.js';
import * as native from './platform/native.js';
import { cleanHtml } from './editor/docview.js';
import { START, regions, inner, whole, filled, regionAt, hasParts, fileName, touch, guardParts } from './editor/master.js';

const MAX_DEPTH = 8;
/** Formats that keep the links (the others get the whole text). */
const LINKING = new Set(['odocx', 'docx', 'docm', 'dotx', 'odt', 'odm']);
/** Of those, the ones that keep a link without the text it last had. */
const LINK_ONLY = new Set(['docx', 'docm', 'dotx']);
const WORD_FILES = ['odocx', 'mdoc', 'docx', 'docm', 'dotx', 'doc', 'odt', 'ott', 'odm', 'rtf', 'hwp', 'hwpx', 'html', 'htm', 'md', 'txt'];

// ───────────────────────── paths

const slashes = (path) => String(path ?? '').replace(/\\/g, '/');
const absolute = (path) => /^([a-z]:)?\//i.test(path);

/** A path without "." and "..". */
export function normal(path) {
  const p = slashes(path);
  const root = /^([a-z]:\/|\/\/|\/)/i.exec(p)?.[0] ?? '';
  const out = [];
  for (const part of p.slice(root.length).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else if (part !== '..' || !root) out.push(part);
  }
  return root + out.join('/');
}

/** A link's file: `href` seen from the folder `base`. */
export const resolve = (base, href) => (absolute(slashes(href)) || !base ? normal(href) : normal(`${base}/${href}`));

/** The way from the folder `base` to the file `path` (the path itself on another drive, or with no folder). */
export function relative(base, path) {
  const to = normal(path);
  if (!base || !absolute(to)) return to;
  const a = normal(base).split('/');
  const b = to.split('/');
  const same = (x, y) => x.toLowerCase() === y.toLowerCase();
  if (!same(a[0], b[0]) || slashes(base).startsWith('//') !== to.startsWith('//')) return to;
  let i = 0;
  while (i < a.length && i < b.length - 1 && same(a[i], b[i])) i += 1;
  if (to.startsWith('//') && i < 4) return to;
  return [...a.slice(i).filter(Boolean).map(() => '..'), ...b.slice(i)].join('/');
}

const safeName = (name) => (String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80)) || 'part';
const EXTENSION = new RegExp(`\\.(${WORD_FILES.join('|')})$`, 'i');

export function masterTools(ctx) {
  const { C } = ctx;
  const doc = () => ctx.activeDoc();
  const view = () => ctx.view();
  const has = () => ctx.onDoc();
  const core = (method, args) => native.core(method, args);

  /** Browser: the files of this session by name: { file } | { handle } | { model } | { data }. */
  const known = new Map();
  const keyOf = (path) => (native.desktop ? normal(path) : fileName(path)).toLowerCase();
  const baseOf = (d) => (native.desktop && d?.path && !d.web ? slashes(native.dirOf(d.path)) : '');
  const ownKey = (d) => (d?.path ? keyOf(d.path) : '\u0000');
  /** A path as the system writes it. */
  const osPath = (path) => (/^([a-z]:|\/\/)/i.test(path) ? path.replace(/\//g, '\\') : path);

  function remember(name, source) { known.set(fileName(name).toLowerCase(), source); }

  /** The model in a file (null: it is not there). */
  async function read(path) {
    if (native.desktop) {
      const [there] = await native.pathsExist([osPath(path)]);
      return there ? (await native.openDocument({ path: osPath(path) })).doc : null;
    }
    const source = known.get(keyOf(path));
    if (!source) return null;
    if (source.model) return structuredClone(source.model);
    if (source.data) return core('import', { name: fileName(path), data: source.data });
    return (await native.openDocument({ ...source, path: fileName(path) })).doc;
  }

  // ───────────────────────── reading the linked files

  /** The names in use (notes, comments, bookmarks, text boxes): the linked text's own are made to differ. */
  function take(taken, roots, skip = new Set()) {
    const add = (list, value) => { if (value) list.push(value); };
    for (const root of roots) {
      for (const top of root.children) {
        if (skip.has(top)) continue;
        for (const el of [top, ...top.querySelectorAll('[id], [data-note-body], [data-note], [data-comment], .shape[data-name]')]) {
          add(taken.bookmarks, el.id);
          add(taken.notes, el.dataset.noteBody ?? el.dataset.note);
          add(taken.comments, el.dataset.comment);
          if (el.matches('.shape')) add(taken.boxes, el.dataset.name);
        }
      }
    }
    return taken;
  }
  const namesIn = (roots, skip) => take({ notes: [], comments: [], bookmarks: [], boxes: [] }, roots, skip);

  /**
   * Reads the file a link names, with the files it links itself: { state, nodes, notes, sources }.
   * `stack`: the files this one is read for (a file that leads back to one of them is not read: 'cycle').
   */
  async function load(href, base, stack, taken, { page = null, last = false } = {}) {
    const path = native.desktop ? resolve(base, href) : fileName(href);
    const key = keyOf(path);
    if (stack.includes(key) || stack.length > MAX_DEPTH) return { state: 'cycle' };
    let model;
    try { model = await read(path); } catch { return { state: 'unreadable' }; }
    if (!model) return { state: 'missing' };
    const part = await core('subPart', { doc: model, taken, page, last });
    const body = document.createElement('div');
    const notes = document.createElement('div');
    body.innerHTML = part.body;
    notes.innerHTML = part.notes;
    take(taken, [body, notes]);
    const sources = [...(part.sources ?? [])];
    // Its own links are written from its folder: here they are written from the master document's.
    const folder = native.desktop ? slashes(native.dirOf(path)) : '';
    for (const hr of body.querySelectorAll(`:scope > ${START}`)) hr.dataset.href = native.desktop ? relative(base, resolve(folder, hr.dataset.href)) : fileName(hr.dataset.href);
    for (const r of regions(body)) {
      if (r.depth || !r.end) continue;
      const made = await load(r.start.dataset.href, base, [...stack, key], taken, { page: atSectionStart(r.start.previousElementSibling) ? null : model.page });
      fill(r, made, notes);
      sources.push(...(made.sources ?? []));
    }
    return { state: '', nodes: [...body.childNodes], notes: [...notes.children], sources };
  }

  /** Puts what was read between a link's marks (nothing read: the text it has stays, marked). */
  function fill(region, made, notesHost) {
    const { start } = region;
    if (made.state) start.dataset.state = made.state; else delete start.dataset.state;
    if (made.state && made.state !== 'cycle') return;
    for (const el of inner(region)) {
      if (el.nodeType === 1) for (const ref of el.querySelectorAll('sup.fn-ref[data-note]')) notesHost.querySelector(`:scope > [data-note-body="${CSS.escape(ref.dataset.note)}"]`)?.remove();
      el.remove();
    }
    if (made.state) return;
    start.after(...made.nodes);
    notesHost.append(...made.notes);
  }

  /** Nodes as they would be saved, to compare (the contents list gives headings names of their own). */
  const cleaned = (nodes) => {
    const box = document.createElement('div');
    for (const n of nodes) box.append(n.cloneNode(true));
    for (const el of box.querySelectorAll('[id^="h-"]')) el.removeAttribute('id');
    return cleanHtml(box);
  };
  const setupAt = (v, el) => ({ ...(v.sectionSetups()[v.sectionOf(el)] ?? {}) });
  const own = (el) => !el.hasAttribute('data-sub-gap') || Boolean(el.textContent);
  /** Whether nothing stands between `el` and the start of its section (the marks of links aside): a linked document with sections needs no break before it there. */
  const atSectionStart = (el) => { let x = el; while (x && (!own(x) || x.matches('hr.subdoc, hr.subdoc-end'))) x = x.previousElementSibling; return !x || x.matches('hr.section-break'); };
  const beside = (el, step) => { let x = el?.[step]; while (x && !own(x)) x = x[step]; return x ?? null; };

  function addSources(d, sources) {
    if (!sources?.length) return;
    const list = (d.model.sources ??= []);
    for (const s of sources) if (!list.some((o) => o.tag === s.tag)) list.push(s);
  }

  /**
   * A linked document with sections ends with a break that keeps its last page setup. With nothing after
   * the link, what follows goes on on that page: the document gets no empty page at its end.
   */
  function settleEnd(d) {
    const r = regions(d.view.body).filter((x) => !x.depth && x.end).at(-1);
    if (r && !beside(r.end, 'nextElementSibling') && inner(r).at(-1)?.matches?.('hr.section-break') && d.model.page) d.model.page.continuous = true;
  }

  /** Whether a link shows already what was read. */
  function shown(v, region, made) {
    if ((region.start.dataset.state ?? '') !== made.state) return false;
    if (made.state) return made.state !== 'cycle' || !inner(region).length;
    return cleaned(inner(region)) === cleaned(made.nodes)
      && made.notes.every((n) => { const now = v.notes.querySelector(`:scope > [data-note-body="${CSS.escape(n.dataset.noteBody)}"]`); return now && cleaned(now.childNodes) === cleaned(n.childNodes); });
  }

  /**
   * Reads the linked files again (`only`: these links). `opening`: it is part of opening the document,
   * not a change to it. → { read, changed, missing: [names], unreadable: [names], cycle: [names] }.
   */
  async function refresh(d = doc(), { only = null, opening = false, quiet = false } = {}) {
    const out = { read: 0, changed: 0, missing: [], unreadable: [], cycle: [] };
    const v = d?.view;
    if (!v || !hasParts(v.body)) return out;
    if (d === doc()) ctx.flushTyping();
    const wanted = regions(v.body).filter((r) => !r.depth && r.end && (!only || only.includes(r.start)));
    const skip = new Set(wanted.flatMap(whole));
    const notes = new Set([...skip].flatMap((el) => (el.nodeType === 1 ? [...el.querySelectorAll('sup.fn-ref[data-note]')].map((s) => s.dataset.note) : [])));
    for (const note of v.notes.children) if (notes.has(note.dataset.noteBody)) skip.add(note);
    const taken = namesIn([v.body, v.notes], skip);
    const base = baseOf(d);
    // (The text of the link before this one may have changed: what was read for it counts.)
    const startsSection = (r, made) => {
      const before = beside(r.start, 'previousElementSibling');
      const i = wanted.findIndex((w) => w.end === before);
      const last = made[i]?.nodes?.at(-1);
      return last ? Boolean(last.matches?.('hr.section-break')) : atSectionStart(before);
    };
    const work = async () => {
      const made = [];
      for (const r of wanted) made.push(await load(r.start.dataset.href, base, [ownKey(d)], taken, { page: startsSection(r, made) ? null : setupAt(v, r.start) }));
      return made;
    };
    const made = quiet || opening ? await work() : await ctx.busy(t('master.reading'), work);
    // (The text may have changed while the files were read.)
    if (!v.el.isConnected) return out;
    v.releaseParts();
    const live = new Map(regions(v.body).map((r) => [r.start, r]));
    wanted.forEach((was, i) => {
      const r = live.get(was.start);
      const m = made[i];
      if (!r?.end) return;
      if (m.state) out[m.state].push(fileName(r.start.dataset.href)); else out.read += 1;
      if (shown(v, r, m)) return;
      fill(r, m, v.notes);
      addSources(d, m.sources);
      out.changed += 1;
    });
    settleEnd(d);
    if (out.changed) {
      v.prepare(v.body);
      v.prepare(v.notes);
      v.renumberNotes();
      v.layout();
      if (ctx.updateTocs(v)) v.layout();
      const state = v.snapshot(null);
      if (opening && d.history.steps.length === 1) d.history.steps[0] = { ...state, label: 'open' };
      else if (d === doc()) ctx.commit('masterRefresh');
      else d.history.push(state, 'masterRefresh');
    }
    if (d === doc()) ctx.renderPanel();
    if (!quiet) report(out, opening);
    return out;
  }

  function report(out, opening = false) {
    const lost = out.missing.length + out.unreadable.length + out.cycle.length;
    if (out.missing.length) ctx.notify('warning', t(native.desktop ? 'master.missing' : 'master.missingWeb', { names: out.missing.join(', ') }));
    if (out.unreadable.length) ctx.notify('warning', t('master.unreadable', { names: out.unreadable.join(', ') }));
    if (out.cycle.length) ctx.notify('warning', t('master.cycle', { names: out.cycle.join(', ') }));
    if (!lost && !opening) ctx.notify('success', t('master.refreshed', { n: out.read }));
  }

  // ───────────────────────── the link a command is for

  const rootOf = (r) => { let top = r; while (top?.parent) top = top.parent; return top; };

  /**
   * The link picked in the list or on the page, or the one whose text holds the caret, or the only
   * one there is. `top`: the document's own link round it (a link inside a linked file is that file's).
   */
  function target(top = true) {
    const v = view();
    if (!has() || !v || !hasParts(v.body)) return null;
    const all = regions(v.body);
    let r = all.find((x) => x.start.hasAttribute('data-picked')) ?? null;
    if (!r) {
      const range = ctx.lastRange();
      if (range && v.body.contains(range.startContainer)) r = regionAt(v.body, range.startContainer);
    }
    if (!r && all.filter((x) => !x.depth).length === 1) [r] = all;
    return top ? rootOf(r) ?? null : r;
  }

  /** Picks a link (by its place among all links; null: none). */
  function pick(index) {
    for (const r of regions(view()?.body)) r.start.toggleAttribute('data-picked', r.index === index);
    ctx.renderPanel();
    ctx.renderToolbarState();
  }

  const change = (label, fn) => ctx.edit(label, () => { const ok = fn(); if (ok !== false) view().renumberNotes(); return ok; });
  const showLink = (start) => { const v = view(); v.reveal(start.hasAttribute('data-bar') ? start : start.nextElementSibling); };

  // ───────────────────────── the commands

  const filters = () => [{ name: t('filter.word'), extensions: WORD_FILES }];

  /** The document's own block the caret is in, or the end of the link it is in (no caret: the last block). */
  function place() {
    const v = view();
    const picked = regions(v.body).find((x) => x.start.hasAttribute('data-picked'));
    if (picked) return rootOf(picked).end;
    const range = ctx.lastRange();
    let el = range && v.body.contains(range.startContainer) ? range.startContainer : null;
    const r = el ? regionAt(v.body, el) : null;
    if (r) return rootOf(r).end;
    while (el && el.parentNode !== v.body) el = el.parentNode;
    return (el?.nodeType === 1 ? el : el?.nextElementSibling) ?? v.body.lastElementChild;
  }

  function marks(href) {
    const start = document.createElement('hr');
    start.className = 'subdoc';
    start.dataset.href = href;
    const end = document.createElement('hr');
    end.className = 'subdoc-end';
    return { start, end };
  }

  /** Puts nodes after `at` (an empty place for the caret: before it). */
  function put(at, ...nodes) {
    const { body } = view();
    if (at?.isConnected && !own(at)) at.before(...nodes);
    else if (at?.isConnected) at.after(...nodes);
    else body.append(...nodes);
  }

  /** Insert → Master document → Link files…: values { files: [{ path } | { file, path }] }. → how many were linked. */
  async function insertLinks(values = null) {
    if (!has()) return 0;
    const d = doc();
    const v = view();
    const at = place();
    const files = values?.files ?? await native.chooseFiles(filters());
    if (!files.length) return 0;
    const base = baseOf(d);
    const taken = namesIn([v.body, v.notes]);
    const list = [];
    for (const file of files) {
      const name = file.path ?? file.file?.name;
      if (!native.desktop && (file.file || file.handle || file.data || file.model)) remember(name, file);
      const href = native.desktop ? relative(base, name) : fileName(name);
      if (keyOf(name) === ownKey(d)) { ctx.notify('warning', t('master.self')); continue; }
      list.push({ href, made: await ctx.busy(t('master.reading'), () => load(href, base, [ownKey(d)], taken, { page: (list.length ? list.at(-1).made.nodes?.at(-1)?.matches?.('hr.section-break') : atSectionStart(at)) ? null : setupAt(v, at) })) });
    }
    if (!list.length) return 0;
    const starts = [];
    change('masterInsert', () => {
      let after = at;
      for (const { href, made } of list) {
        const { start, end } = marks(href);
        put(after, start, end);
        fill({ start, end }, made, v.notes);
        addSources(d, made.sources);
        after = end;
        starts.push(start);
      }
      settleEnd(d);
    });
    const out = { read: 0, missing: [], unreadable: [], cycle: [] };
    for (const { href, made } of list) if (made.state) out[made.state].push(fileName(href)); else out.read += 1;
    if (out.read === list.length) ctx.notify('success', t('master.linked', { n: list.length })); else report(out);
    showPanel();
    pick(regions(v.body).find((r) => r.start === starts[0])?.index ?? null);
    showLink(starts[0]);
    return list.length;
  }

  /** The part under the heading at the caret: that heading up to the next one of its level or higher, with the links between. */
  function headingPart(v) {
    const range = ctx.lastRange();
    if (!range || !v.body.contains(range.startContainer) || regionAt(v.body, range.startContainer)) return null;
    let el = range.startContainer;
    while (el && el.parentNode !== v.body) el = el.parentNode;
    const held = new Set(regions(v.body).flatMap(whole));
    const level = (x) => (x?.nodeType === 1 && !held.has(x) && /^H[1-6]$/.test(x.tagName) ? Number(x.tagName[1]) : 0);
    while (el && !level(el)) el = el.previousSibling;
    if (!el) return null;
    const nodes = [el];
    for (let n = el.nextSibling; n; n = n.nextSibling) {
      const l = level(n);
      if (l && l <= level(el)) break;
      if (n.nodeType === 1 && !own(n)) continue;
      nodes.push(n);
    }
    // A section break at the end stays: it closes this document's section.
    while (nodes.length > 1 && nodes[nodes.length - 1].nodeType === 1 && nodes[nodes.length - 1].matches('hr.section-break')) nodes.pop();
    return { title: el.textContent.trim(), nodes };
  }

  /**
   * Insert → Master document → New sub-document…: the part under the heading at the caret goes into
   * a file of its own, linked in its place; without a heading, a file with only a heading is made.
   * values { name, folder? (desktop, for a document not saved yet) }. → { path, name } or null.
   */
  async function split(values = null) {
    if (!has()) return null;
    const d = doc();
    const v = view();
    ctx.flushTyping();
    v.releaseParts();
    const part = headingPart(v);
    const at = place();
    values ??= await formDialog({ title: t('cmd.masterNew'), icon: 'masterNew', note: part ? t('master.newFrom', { title: part.title }) : t('master.newEmpty'), fields: [
      { id: 'name', label: t('master.fileName'), icon: 'textFile', type: 'text', value: safeName(part?.title || t('master.partName', { n: regions(v.body).length + 1 })), autofocus: true },
    ] });
    if (!values) return null;
    const format = ['docx', 'docm', 'dotx', 'doc'].includes(d.format) ? 'docx' : ['odt', 'odm'].includes(d.format) ? 'odt' : 'odocx';
    const name = safeName(String(values.name || part?.title || '').replace(EXTENSION, ''));
    let folder = baseOf(d);
    if (native.desktop && !folder) {
      folder = slashes(values.folder ?? await native.chooseFolder() ?? '');
      if (!folder) return null;
    }
    const nodes = part?.nodes ?? [Object.assign(document.createElement('h1'), { textContent: name }), Object.assign(document.createElement('p'), { innerHTML: '<br>' })];
    const text = document.createElement('div');
    for (const n of nodes) text.append(n.cloneNode(true));
    const used = new Set([...text.querySelectorAll('sup.fn-ref[data-note]')].map((s) => s.dataset.note));
    const notes = document.createElement('div');
    for (const note of v.notes.children) if (used.has(note.dataset.noteBody)) notes.append(note.cloneNode(true));
    if (native.desktop) for (const hr of text.querySelectorAll(START)) hr.dataset.href = relative(folder, resolve(baseOf(d), hr.dataset.href));
    const model = await core('fromEditor', { doc: { ...(await ctx.modelOf(d)), page: { ...setupAt(v, part?.nodes[0] ?? at), continuous: false, startNumber: 1 } }, parts: { ...v.parts, body: cleanHtml(text), notes: cleanHtml(notes) } });
    delete model.mailMerge;
    delete model.protection;
    model.meta = { ...model.meta, title: part?.title || name };
    let file = `${name}.${format}`;
    let saved;
    if (native.desktop) {
      for (let n = 2; (await native.pathsExist([osPath(`${folder}/${file}`)]))[0]; n += 1) file = `${name} (${n}).${format}`;
      saved = await native.saveDocument(model, format, { path: osPath(`${folder}/${file}`) });
    } else {
      for (let n = 2; known.has(file.toLowerCase()); n += 1) file = `${name} (${n}).${format}`;
      saved = await native.saveDocument(model, format, { name: file });
      if (saved) remember(saved.name, { model });
    }
    if (!saved) return null;
    // What stands there from now on is the file's text, as it is read every time.
    const { start, end } = marks(native.desktop ? relative(baseOf(d), saved.path) : saved.name);
    const skip = new Set([...nodes, ...[...v.notes.children].filter((note) => used.has(note.dataset.noteBody))]);
    const made = await load(start.dataset.href, baseOf(d), [ownKey(d)], namesIn([v.body, v.notes], skip), { page: part && !beside(nodes[0], 'previousElementSibling') ? null : setupAt(v, part?.nodes[0] ?? at) });
    change('masterSplit', () => {
      if (part) { nodes[0].before(start); nodes[nodes.length - 1].after(end); } else put(at, start, ...nodes, end);
      fill({ start, end }, made, v.notes);
    });
    ctx.notify('success', t('master.made', { name: saved.name }));
    showPanel();
    pick(regions(v.body).find((r) => r.start === start)?.index ?? null);
    return saved;
  }

  const setFold = (hr, fold) => { if (fold) hr.dataset.collapsed = '1'; else delete hr.dataset.collapsed; };
  function toggle(index = null) {
    const r = index === null ? target(false) : regions(view().body)[index];
    return r ? change('masterToggle', () => setFold(r.start, r.start.dataset.collapsed !== '1')) : false;
  }
  /** Folds all links away, or (when all are) unfolds them. */
  function toggleAll(fold = null) {
    const all = regions(view().body);
    const on = fold ?? all.some((r) => !r.depth && r.start.dataset.collapsed !== '1');
    return change('masterToggle', () => { for (const r of all) if (!on || !r.depth) setFold(r.start, on); });
  }

  /** Opens the linked file as a document of its own. */
  async function open(index = null) {
    const r = index === null ? target(false) : regions(view().body)[index];
    if (!r) return null;
    const { href } = r.start.dataset;
    if (native.desktop) {
      const path = osPath(resolve(baseOf(doc()), href));
      if ((await native.pathsExist([path]))[0]) return ctx.openFile({ path });
    } else {
      const name = fileName(href);
      const opened = ctx.state.docs.find((d) => d.view && d.name.toLowerCase() === name.toLowerCase());
      if (opened) { await ctx.activate(opened); return opened; }
      const source = known.get(name.toLowerCase());
      if (source?.model) return ctx.newDocument(structuredClone(source.model), name);
      if (source) return ctx.openFile(source.data ? { file: new File([native.fromBase64(source.data)], name), path: name } : { ...source, path: name });
    }
    ctx.notify('warning', t(native.desktop ? 'master.missing' : 'master.missingWeb', { names: fileName(href) }));
    return null;
  }

  /** Find file…: the user shows where a link's file is (values { file: { path } | { file, path } }). */
  async function locate(values = null, index = null) {
    const r = index === null ? target() : regions(view().body)[index];
    if (!r) return false;
    const d = doc();
    const [file] = values?.file ? [values.file] : await native.chooseFiles(filters(), { multiple: false });
    if (!file) return false;
    const name = file.path ?? file.file?.name;
    if (!native.desktop && (file.file || file.handle || file.data || file.model)) remember(name, file);
    if (keyOf(name) === ownKey(d)) { ctx.notify('warning', t('master.self')); return false; }
    change('masterLocate', () => { r.start.dataset.href = native.desktop ? relative(baseOf(d), name) : fileName(name); });
    await refresh(d, { only: [rootOf(r).start] });
    return true;
  }

  /** Takes the link away and keeps its text as this document's own. */
  async function unlink(confirmed = false) {
    const r = target();
    if (!r) return false;
    const name = fileName(r.start.dataset.href);
    if (!filled(r)) { ctx.notify('warning', t('master.nothingToKeep', { name })); return false; }
    if (!confirmed && (await confirmDialog({ title: t('cmd.masterUnlink'), message: t('master.unlinkAsk', { name }), icon: 'masterUnlink', yes: t('master.unlinkYes') })) !== 'yes') return false;
    return change('masterUnlink', () => {
      const now = regions(view().body).find((x) => x.start === r.start);
      if (!now) return false;
      now.end.remove();
      now.start.remove();
      return true;
    });
  }

  /** What stands before (-1) or after (1) a link: another link's mark, or a block of the document's own. */
  const nextTo = (r, dir) => (dir < 0 ? beside(r.start, 'previousElementSibling') : beside(r.end, 'nextElementSibling'));

  /** Moves the link with its text past the link next to it, or past the document's own text up to the next link. */
  function move(dir) {
    const r = target();
    let edge = r ? nextTo(r, dir) : null;
    if (!edge) return false;
    const nodes = whole(r);
    const others = regions(view().body).filter((x) => !x.depth).map((x) => [x, new Set(whole(x))]);
    const linkOf = (el) => others.find(([, set]) => set.has(el))?.[0] ?? null;
    const other = linkOf(edge);
    const step = dir < 0 ? 'previousElementSibling' : 'nextElementSibling';
    if (other) edge = dir < 0 ? other.start : other.end;
    else for (let n = edge; n && !linkOf(n); n = n[step]) if (own(n)) edge = n;
    const done = change('masterMove', () => { if (dir < 0) edge.before(...nodes); else edge.after(...nodes); });
    if (done) showLink(r.start);
    return done;
  }
  const canMove = (dir) => { const r = target(); return Boolean(r?.end && nextTo(r, dir)); };

  function showPanel() {
    const { leftTab, leftOpen } = ctx.state.settings;
    if (leftTab !== 'master' || !leftOpen) ctx.updateSettings({ leftOpen: true, leftTab: 'master' }, { quiet: true });
  }

  // ───────────────────────── the app's hooks

  /** A document was opened: its linked files are read. */
  async function opened(d) {
    if (!d?.view || !hasParts(d.view.body)) return;
    const out = await refresh(d, { opening: true });
    if (out.changed) ctx.renderAll();
  }

  /** A file was opened or saved here (`source`: where the browser finds it again): the documents that link it read it again. */
  function file(path, source = null) {
    if (!path) return;
    if (!native.desktop && source) remember(path, source);
    const key = keyOf(path);
    for (const d of ctx.state.docs) {
      if (!d.view || ownKey(d) === key || !hasParts(d.view.body)) continue;
      const base = baseOf(d);
      if (regions(d.view.body).some((r) => keyOf(native.desktop ? resolve(base, r.start.dataset.href) : r.start.dataset.href) === key)) d.staleParts = true;
    }
  }

  function activated(d) {
    if (!d?.view) return;
    wire(d.view);
    if (!d.staleParts) return;
    d.staleParts = false;
    refresh(d, { quiet: true }).catch(ctx.showError);
  }

  const wired = new WeakSet();
  /** The marks on the page: a click picks a link, a double-click opens its file. */
  function wire(v) {
    if (wired.has(v)) return;
    wired.add(v);
    const at = (event) => {
      const tab = event.target.closest?.('[data-sub-tab]');
      if (tab) return Number(tab.dataset.subTab);
      const hr = event.target.closest?.(START);
      return hr ? regions(v.body).find((r) => r.start === hr)?.index ?? null : null;
    };
    v.stack.addEventListener('click', (event) => {
      const index = at(event);
      if (index !== null) pick(index);
      else if (v.body.querySelector(`${START}[data-picked]`)) pick(null);
    });
    v.body.addEventListener('keydown', (event) => {
      if ((event.key.length > 1 && !['Enter', 'Backspace', 'Delete'].includes(event.key)) || event.ctrlKey || event.metaKey || event.altKey) return;
      const sel = getSelection();
      if (!sel.rangeCount || !hasParts(v.body) || touch(v.body, sel.getRangeAt(0)).kind !== 'part') return;
      event.preventDefault();
      ctx.notify('info', t('master.locked'));
    });
    v.stack.addEventListener('dblclick', (event) => {
      const index = at(event);
      if (index === null) return;
      event.stopPropagation();
      open(index).catch(ctx.showError);
    }, true);
  }

  /** Typing or deleting over a linked text: nothing there changes; a selection over a whole link takes it away. → true: stopped. */
  function guardInput(event, rootEl) {
    const v = view();
    if (!v || rootEl !== v.body || !hasParts(v.body) || /^history/.test(event.inputType)) return false;
    const sel = getSelection();
    const ranges = (event.getTargetRanges?.() ?? []).map((s) => { const r = document.createRange(); r.setStart(s.startContainer, s.startOffset); r.setEnd(s.endContainer, s.endOffset); return r; });
    if (sel.rangeCount) ranges.push(sel.getRangeAt(0));
    const links = new Set();
    let stop = false;
    for (const range of ranges) {
      const hit = touch(v.body, range);
      if (hit.kind === 'part' || (hit.kind === 'whole' && (sel.isCollapsed || ctx.state.settings.trackChanges))) stop = true;
      for (const r of hit.links) links.add(r.start);
    }
    if (stop) { event.preventDefault(); ctx.notify('info', t('master.locked')); return true; }
    for (const r of regions(v.body)) if (links.has(r.start)) for (const n of whole(r)) n.remove();
    return false;
  }

  /** Before a command changes the text: → what puts the linked texts back after it (null: there are none). */
  const guardEdit = (label) => (/^master/.test(label) || !view() ? null : guardParts(view().body));

  /**
   * Before a document is written to `path` in `format`: its links are written from that folder.
   * → false when the user does not want to save after all. `copy`: the open document stays as it is.
   */
  async function beforeSave(d, model, path, format, copy = false, answer = null) {
    if (!d?.view || !hasParts(d.view.body)) return true;
    const all = regions(d.view.body);
    if (LINK_ONLY.has(format)) {
      const names = all.filter((r) => !r.depth && r.start.dataset.state && filled(r)).map((r) => fileName(r.start.dataset.href));
      if (names.length && (answer ?? await confirmDialog({ title: t('master.saveTitle'), message: t('master.saveLoses', { names: names.join(', ') }), icon: 'warning', yes: t('master.saveAnyway'), danger: true })) !== 'yes') return false;
    } else if (!LINKING.has(format)) ctx.notify('info', t('master.flattened'));
    if (!native.desktop || !path) return true;
    const from = baseOf(d);
    const to = slashes(native.dirOf(path));
    const blocks = model.blocks.filter((b) => b.type === 'subDoc');
    const moved = new Map();
    all.forEach((r, i) => {
      const old = r.start.dataset.href;
      const now = relative(to, resolve(from, old));
      if (blocks[i]) blocks[i].href = now;
      if (now !== old) moved.set(old, now);
      if (!copy) r.start.dataset.href = now;
    });
    if (copy || !moved.size) return true;
    // The undo steps name the files from the new folder too.
    const attribute = (value) => { const el = document.createElement('i'); el.dataset.href = value; return / data-href="[^"]*"/.exec(el.outerHTML)[0]; };
    const pairs = new Map([...moved].map(([old, now]) => [attribute(old), attribute(now)]));
    for (const step of d.history.steps) step.body = step.body.replace(/(<hr class="subdoc"[^>]*?)( data-href="[^"]*")/g, (m, head, href) => head + (pairs.get(href) ?? href));
    d.view.lockParts();
    d.view.layout();
    return true;
  }

  /** The links for the list at the left. */
  function list() {
    const v = view();
    if (!v || !hasParts(v.body)) return [];
    return regions(v.body).map((r) => {
      const hr = r.start;
      const seen = !hr.hasAttribute('data-sub-hidden') && v.paged !== false;
      return { index: r.index, depth: r.depth, href: hr.dataset.href, name: fileName(hr.dataset.href), collapsed: hr.dataset.collapsed === '1', state: hr.dataset.state ?? '', picked: hr.hasAttribute('data-picked'), page: seen ? v.pageLabel(v.pageOf(hr.hasAttribute('data-bar') ? hr : hr.nextElementSibling ?? hr)) : null };
    });
  }

  const D = { enabled: has };
  const any = { enabled: () => has() && hasParts(view()?.body) };
  const one = { enabled: () => Boolean(target()) };
  const commands = {
    masterInsert: C('cmd.masterInsert', 'masterInsert', () => insertLinks(), D),
    masterNew: C('cmd.masterNew', 'masterNew', () => split(), D),
    masterOpen: C('cmd.masterOpen', 'masterOpen', () => open(), one),
    masterToggle: C('cmd.masterToggle', 'masterToggle', () => toggle(), one),
    masterToggleAll: C('cmd.masterToggleAll', 'masterToggleAll', () => toggleAll(), any),
    masterUp: C('cmd.masterUp', 'masterUp', () => move(-1), { enabled: () => canMove(-1) }),
    masterDown: C('cmd.masterDown', 'masterDown', () => move(1), { enabled: () => canMove(1) }),
    masterRefresh: C('cmd.masterRefresh', 'masterRefresh', () => refresh(), any),
    masterLocate: C('cmd.masterLocate', 'masterLocate', () => locate(), one),
    masterUnlink: C('cmd.masterUnlink', 'masterUnlink', () => unlink(), one),
  };
  const menu = ['masterInsert', 'masterNew', 'sep', 'masterOpen', 'masterToggle', 'masterToggleAll', 'masterUp', 'masterDown', 'sep', 'masterRefresh', 'masterLocate', 'masterUnlink'];
  /** Whether the caret is in a linked text. */
  const inside = () => { const v = view(); const range = ctx.lastRange(); return Boolean(v && range && hasParts(v.body) && v.body.contains(range.startContainer) && regionAt(v.body, range.startContainer)); };
  const show = (index) => { const r = regions(view()?.body)[index]; if (r && !r.start.hasAttribute('data-sub-hidden')) showLink(r.start); };
  return { commands, menu, hooks: { opened, file, activated, guardInput, guardEdit, beforeSave }, api: { insertLinks, split, toggle, toggleAll, open, locate, unlink, move, refresh, pick, show, inside, target, list, remember, beforeSave } };
}
