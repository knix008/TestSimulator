// What a model can do with the program: read and write the files of the shown project, typeset it, look at the pages
// that come out, get packages. Used by the assistant in the panel and by programs outside (outside.js).
import { ask } from '../engine.js';
import { ask as desk } from '../platform/backend.js';
import * as native from '../platform/native.js';
import { isText, textOf } from '../project.js';
import { noteText, problemText } from '../notes.js';
import { getLanguage } from '../i18n.js';

const LONG = 60000;
const text = (description) => ({ type: 'string', description }); const whole = (description) => ({ type: 'integer', description });
const tool = (name, description, properties, required) => ({ name, description, schema: { type: 'object', properties, required } });
export const toolList = () => [
  tool('project', 'What there is: the files of the shown project, its main file, document class, packages, outline, labels, bibliography entries, and what the editor sees is wrong (missing labels, sources, files, unclosed environments).', {}, []),
  tool('read', 'Reads a text file of the project with its line numbers (`12| text`; the number and the bar are not part of the file).', { path: text('As `project` lists it'), from: whole('First line, from 1; left out: the start'), to: whole('Last line; left out: the end') }, ['path']),
  tool('write', 'Writes a whole text file of the project: a new one, or in place of what is there. For small changes use `edit`.', { path: text('Relative to the project, such as chapters/intro.tex'), text: text('All of the file') }, ['path', 'text']),
  tool('edit', 'Changes text files: in each change `text` takes the place of `find`, which must stand in the file exactly once, letter for letter. When one change fails the rest is not done; what was done before stays.', { changes: { type: 'array', items: { type: 'object', properties: { path: text('The file'), find: text('What stands there now, without line numbers'), text: text('What shall stand there') }, required: ['path', 'find', 'text'] } } }, ['changes']),
  tool('typeset', 'Saves and typesets the project, and tells the errors and warnings with file and line and how many pages came out. Missing packages are fetched by itself.', {}, []),
  tool('look', 'A picture of a page that came out of the last typesetting, or of the shown PDF file. Use it to check the layout after larger changes.', { page: whole('From 1') }, ['page']),
  tool('page_text', 'The words on the pages of the last typesetting, or of the shown PDF file.', { page: whole('From 1; left out: all') }, []),
  tool('packages', 'The packages of the TeX network. search: those that fit `text` (a name, a purpose or a file such as booktabs.sty); installed: what was installed; install: gets the package `name`.', { action: { type: 'string', enum: ['search', 'installed', 'install'] }, text: text('What to look for'), name: text('Name of the package') }, ['action']),
  tool('documents', 'The open documents. list: the open files and the templates; switch: shows the file `path` of the project; new: a new project called `name` from `template` (left out: an empty article)' + (native.desktop ? '; open: opens the .tex, .pdf, .ps or .eps file at the full `path`' : '') + '.', { action: { type: 'string', enum: ['list', 'switch', 'new', ...(native.desktop ? ['open'] : [])] }, path: text('A path'), name: text('Name of the project'), template: text('Id of a template, from list') }, ['action']),
];

/** What a call would change, for the question before it: names, or [] when it only looks. */
export function changesOf(name, v) {
  if (name === 'write') return [String(v.path ?? '')]; if (name === 'edit') return [...new Set((Array.isArray(v.changes) ? v.changes : []).map((c) => String(c?.path ?? '')))];
  if (name === 'packages') return v.action === 'install' ? [`\\usepackage{${v.name ?? ''}}`] : []; if (name === 'documents') return ['new', 'open'].includes(v.action) ? [`${v.action} ${v.name ?? v.path ?? ''}`.trim()] : [];
  return [];
}
const say = (value) => { const s = typeof value === 'string' ? value : JSON.stringify(value ?? 'done'); return s.length > LONG ? `${s.slice(0, LONG)}\n… (cut off: ${s.length} letters; ask for a smaller part)` : s; };
function encode(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); }
const need = (app) => { const p = app.onStart ? null : app.project; if (!p) throw new Error('No project is shown (documents: new or switch).'); return p; };
const pages = (app) => { const p = app.onStart ? null : app.pdfNow(); if (!p) throw new Error('There are no pages yet: typeset first.'); return p; };
/** The text as it is now: in the editor, or on the disk. */
async function now(app, p, path) { const open = app.docs.find((d) => d.project === p && d.path === path && d.kind === 'tex'); if (open) return open.view.text(); if (!p.has(path)) throw new Error(`No such file: ${path}`); if (!isText(path)) throw new Error(`Not a text file: ${path}`); return textOf((await p.read(path)).bytes).replace(/\r\n?/g, '\n'); }
/** Puts the whole text in, seen in the editor, as one step of undo. */
async function put(app, p, path, words) {
  if (p.readOnly) throw new Error('This project may only be read'); if (!isText(path)) throw new Error(`Not a text file: ${path}`);
  if (!p.has(path)) { await p.write(path, words); await app.openIn(p, path); return; }
  const d = app.docs.find((x) => x.project === p && x.path === path) ?? await app.openIn(p, path); if (d !== app.doc) app.show(d);
  for (let i = 0; i < 40 && d.view.readOnly; i += 1) await new Promise((done) => { setTimeout(done, 100); });
  if (d.view.readOnly) throw new Error(`${path} cannot be changed`);
  if (d.view.text() !== words) { d.view.replace(words); app.learn(d); (app.aiSteps ??= []).push(d); }
}
async function run(app, name, v) {
  const ko = getLanguage() === 'ko';
  switch (name) {
    case 'project': {
      const p = need(app); const i = p.info();
      return { name: p.name, main: i.main, class: i.class, options: i.options, engine: app.buildOptions().engine, shown: app.doc.path, files: p.files.filter((f) => !f.dir).map((f) => `${f.path} (${f.size})`), packages: i.packages.map((x) => x.name), outline: i.outline.map((x) => `${'  '.repeat(x.depth ?? 0)}${x.name} — ${x.file}:${x.line}`), labels: i.labels.map((x) => `${x.name} — ${x.file}:${x.line}`), sources: i.sources.map((s) => `${s.key}: ${s.fields.author ?? ''} ${s.fields.year ?? ''} ${s.fields.title ?? ''}`), problems: i.problems.map((x) => `${x.file}:${x.line} ${x.code} ${x.name ?? ''}${ko ? ` (${problemText(x)})` : ''}`) };
    }
    case 'read': { const p = need(app); const l = (await now(app, p, v.path)).split('\n'); const a = Math.max(1, v.from ?? 1); return l.slice(a - 1, v.to ?? l.length).map((x, i) => `${a + i}| ${x}`).join('\n') || '(empty)'; }
    case 'write': { const p = need(app); if (typeof v.text !== 'string' || !v.path) throw new Error('path and text are needed'); await put(app, p, v.path, v.text.replace(/\r\n?/g, '\n')); return 'written'; }
    case 'edit': {
      const p = need(app); if (!Array.isArray(v.changes) || !v.changes.length) throw new Error('changes is an array of {path, find, text}');
      for (const [i, c] of v.changes.entries()) { const t = await now(app, p, c.path); const n = c.find ? t.split(c.find).length - 1 : 0; if (n !== 1) throw new Error(`Change ${i + 1} (${c.path}): ${n ? `find stands there ${n} times; take more of the text around it` : 'find is not in the file'}. ${i} of ${v.changes.length} changes were done.`); await put(app, p, c.path, t.replace(c.find, () => String(c.text ?? ''))); }
      return `${v.changes.length} done`;
    }
    case 'typeset': {
      const p = need(app); const r = await app.build({ quiet: true }); if (!r) return 'Typesetting was stopped.';
      const l = (level) => r.notes.filter((n) => n.level === level).slice(0, 30).map((n) => `${n.file ?? ''}:${n.line ?? ''} ${n.text}${n.near ? ` [${n.near}]` : ''}${ko && noteText(n) !== n.text ? ` (${noteText(n)})` : ''}`);
      return { ok: r.ok, pages: p.pdf?.pages.length ?? 0, seconds: r.seconds, installed: r.installed, errors: l('error'), warnings: l('warning') };
    }
    case 'look': { const d = pages(app); const page = Math.max(1, v.page ?? 1) - 1; if (page >= d.pages) throw new Error(`There are ${d.pages} pages`); return { image: encode(ask('pdf_page', { pdf: d.id, page, scale: 1.5 }).data), text: `page ${page + 1} of ${d.pages}` }; }
    case 'page_text': { const d = pages(app); return ask('pdf_text', { pdf: d.id, ...(v.page ? { page: v.page - 1 } : {}) }).value; }
    case 'packages': {
      if (v.action === 'installed') return (await desk('packages')).installed.map((x) => `${x.name} ${x.version ?? ''} — ${x.about}`); if (v.action === 'search') return (await desk('package_search', { text: v.text ?? '', most: 25 })).list.map((x) => `${x.name} — ${x.about}`);
      if (!v.name) throw new Error('name is missing'); const r = await desk('package_install', { name: v.name }); return `installed ${r.name ?? v.name}${r.trouble ? `, but it does not work with the built-in engine: ${r.trouble}` : ''}`;
    }
    case 'documents': {
      if (v.action === 'switch') { const p = need(app); if (!p.has(v.path)) throw new Error(`No such file: ${v.path}`); await app.openIn(p, v.path); return 'shown'; }
      if (v.action === 'new') { if (v.template && !app.samples.samples.some((s) => s.id === v.template)) throw new Error('No template has this id'); await app.newProject('', { sample: v.template ?? '', name: v.name || 'document', language: getLanguage(), author: app.settings.author }); return `shown: ${app.doc?.path}`; }
      if (v.action === 'open') { if (!native.desktop) throw new Error('Files are opened by the user in a browser'); if (!v.path) throw new Error('path is missing'); if (!await app.openFile({ path: v.path })) throw new Error('The file cannot be opened'); return 'opened'; }
      return { open: app.docs.map((d) => ({ name: d.name, project: d.project?.name, path: d.path, shown: d === app.doc && !app.onStart })), templates: app.samples.samples.map((s) => `${s.id}: ${s.en}`) };
    }
    default: throw new Error(`No tool is named ${name}`);
  }
}
/** Runs one tool → { text, image, bad }. Never throws. */
export async function runTool(app, name, input = {}) {
  try { const r = await run(app, name, input ?? {}); app.note(`ai ${name}`, input?.path ?? input?.action ?? ''); return r?.image ? r : { text: say(r) }; } catch (error) { return { text: String(error?.message ?? error), bad: true }; }
}
