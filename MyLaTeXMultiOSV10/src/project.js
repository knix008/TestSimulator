// A project: a folder with a main file. It keeps the texts of its sources, what the engine knows about them
// (outline, labels, sources, what is missing), typesets, and holds the PDF that came out.
import { ask, tex, work } from './platform/backend.js';
import { call } from './engine.js';
import { desktop, extOf } from './platform/native.js';
import { T } from './i18n.js';

export const TEXTS = ['tex', 'bib', 'sty', 'cls', 'bst', 'txt', 'md', 'markdown', 'csv', 'tsv', 'def', 'cfg', 'ltx', 'tikz', 'log', 'aux', 'toc', 'py', 'r', 'json', 'bbx', 'cbx', 'dtx', 'ins', 'bbl'];
const SOURCES = ['tex', 'bib', 'sty', 'cls', 'ltx', 'tikz', 'bbl'];
export const isText = (path) => TEXTS.includes(extOf(path));
export const isSource = (path) => SOURCES.includes(extOf(path));
/** A text file whatever its letters are kept as: UTF-8, UTF-16, or the older Korean code. */
export function textOf(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}
const KEY = 'mylatex.projects';
const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };

export class Project {
  /** hooks: { files, building, built, shown } - each called with the project. */
  constructor(root, name, hooks, role = 'owner') {
    Object.assign(this, { root, name, hooks, role, files: [], texts: new Map(), people: [], version: 0, seen: -1, known: null, report: null, pdf: null, busy: null, step: '', waiting: [] });
    this.own = kept()[root] ?? {};
  }
  get readOnly() { return this.role === 'view'; }
  /** What is chosen for this project alone: main, engine. */
  choose(patch) { this.own = { ...this.own, ...patch }; const all = kept(); all[this.root] = { ...this.own, time: Date.now() }; const keys = Object.keys(all).sort((a, b) => all[b].time - all[a].time).slice(0, 200); try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]])))); } catch { /* full or blocked */ } this.touch(); }
  ask(method, v = {}, bytes = null) { return tex(method, { root: this.root, ...v }, bytes); }
  say(method, v = {}) { return call(method, { project: this.root, ...v }); }
  touch() { this.version += 1; }

  /** Reads the list of files, and the sources that are new or newer than what is known. */
  async load(except = () => false, heard = null) {
    this.files = await ask('files', { root: this.root });
    const names = this.files.filter((f) => !f.dir).map((f) => f.path);
    this.say('project_names', { names });
    for (const path of [...this.texts.keys()]) if (!names.includes(path)) this.texts.delete(path);
    const want = this.files.filter((f) => !f.dir && isSource(f.path) && f.size < 3e6 && !except(f.path) && this.texts.get(f.path)?.time !== f.time).slice(0, 400);
    for (let i = 0; i < want.length; i += 12) { heard?.(i, want.length); await Promise.all(want.slice(i, i + 12).map(async (f) => { try { const { data, value } = await this.ask('read', { path: f.path }); this.set(f.path, textOf(data).replace(/\r\n?/g, '\n'), value.time ?? f.time); } catch { /* gone or locked meanwhile */ } })); }
    this.touch(); this.hooks.files(this);
  }
  has(path) { return this.files.some((f) => f.path === path); }
  /** The text of a source as it is now, in the editor or on the disk. */
  set(path, text, time = null) { this.texts.set(path, { text, time }); if (isSource(path)) this.say('project_set', { path, text }); this.touch(); }
  text(path) { return this.texts.get(path)?.text ?? ''; }
  async read(path) { const { data, value } = await this.ask('read', { path }); return { bytes: data, time: value.time }; }
  async write(path, data, mark = false) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const { value } = await this.ask('write', { path, ...(mark ? { mark } : {}) }, bytes);
    if (typeof data === 'string' && isText(path)) this.set(path, data.replace(/\r\n?/g, '\n'), value.time);
    if (!this.has(path)) await this.load();
    return value.time;
  }

  /** Which file is typeset when `path` is worked on. */
  main(path = '') { const m = this.own.main; return m && this.has(m) ? m : this.say('project_main', { path }); }
  /** What the engine knows about the whole document; asked again only after a change. */
  info() { if (this.seen !== this.version) { this.seen = this.version; try { this.known = this.say('project_info', { main: this.main(this.at ?? '') }); } catch { this.known = null; } } return this.known ?? { main: '', files: [], outline: [], labels: [], floats: [], todos: [], sources: [], bibs: [], problems: [], packages: [] }; }

  /** Typesets. → the report, or null when it was stopped or replaced by a newer run */
  async build(options, path = '') {
    // Asked for while it is at work: once more afterwards, and that report is the answer.
    if (this.busy) { this.again = [options, path]; return new Promise((done) => { this.waiting.push(done); }); }
    const main = this.main(path);
    if (!main) throw new Error(T('조판할 .tex 파일이 없습니다', 'There is no .tex file to typeset'));
    this.step = ''; const w = work('build', { root: this.root, main, engine: this.own.engine || this.engineOf(main) || options.engine, unsaved: this.unsaved?.() ?? [], ...options.more }, (text) => { this.step = text; this.hooks.building(this); });
    this.busy = w; this.hooks.building(this); let report = null;
    try {
      report = (await w.done).value; report.main = main; report.time = Date.now(); this.report = report;
      if (report.pdf) await this.fetch(main, report.sync);
    } catch (error) { this.again = null; this.answer(null); throw error; } finally { this.busy = null; this.step = ''; this.hooks.building(this); }
    this.hooks.built(this, report);
    if (this.again) { const [o, p] = this.again; this.again = null; const waiting = this.waiting; this.waiting = []; let next = null; try { next = await this.build(o, p); } finally { for (const done of waiting) done(next); } return next; }
    return report;
  }
  answer(report) { const l = this.waiting; this.waiting = []; for (const done of l) done(report); }
  /** `% !TeX program = xelatex` at the top of the file chooses the engine. */
  engineOf(main) { const m = /^%\s*!\s*T[eE]X\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(this.text(main).slice(0, 2000))?.[1]?.toLowerCase(); return ['pdflatex', 'xelatex', 'lualatex', 'tectonic'].includes(m) ? m : ''; }
  stop() { this.again = null; this.answer(null); return this.busy?.stop(); }
  /** Brings in the PDF of the last run, also of an earlier session. */
  async fetch(main = this.main(this.at ?? ''), sync = true) {
    const { data } = await this.ask('result', { main, what: 'pdf' });
    const { pdf, pages } = call('open_pdf', {}, data);
    const old = this.pdf; this.pdf = { id: pdf, pages, bytes: data, main, time: Date.now(), sync: false };
    if (sync) try { this.say2('sync_open', (await this.ask('result', { main, what: 'sync' })).data); this.pdf.sync = true; } catch { /* without: no jumping between text and page */ }
    // The preview turns to the new pages before the old ones go.
    this.hooks.shown?.(this); if (old) call('close_pdf', { pdf: old.id });
  }
  say2(method, bytes) { return call(method, { project: this.root }, bytes); }
  /** Where a line of a source came to lie: [{ page, box }], and back. */
  forward(path, line) { return this.pdf?.sync ? this.say('sync_forward', { path, line }) : []; }
  back(page, x, y) { return this.pdf?.sync ? this.say('sync_back', { page, x, y }) : null; }
  close() { this.stop(); if (this.pdf) call('close_pdf', { pdf: this.pdf.id }); this.pdf = null; this.say('project_close'); try { this.say('sync_close'); } catch { /* none open */ } }
}
/** The name of a folder. */
export const nameOf = (root) => (desktop ? String(root).split(/[\\/]/).filter(Boolean).pop() ?? root : root);
