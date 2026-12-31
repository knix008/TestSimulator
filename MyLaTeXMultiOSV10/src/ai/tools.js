// What a model can do with the program: the same commands of the engine the menus use, a look at a page,
// and the documents. Used by the assistant in the panel and by programs outside (outside.js).
import { ask, call } from '../engine.js';
import * as native from '../platform/native.js';

const LONG = 60000;
const FORMATS = ['hwp', 'hwpx', 'docx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub', 'pdf'];
let table = null;
const commands = () => { table ??= new Map(call('commands').map((c) => [c.name, c])); return table; };

export function toolList() {
  const lines = [...commands().values()].map((c) => `- ${c.name}(${c.args}) — ${c.help}`).join('\n');
  return [
    { name: 'commands', description: `Runs commands of the word processor on the open HWP document, one after the other, and gives the answer of each. When one fails the rest does not run; what ran before stays. Every command that changes something is one step of undo. Letter sizes and paragraph margins are in points, sizes of pages and objects in millimetres, colours "#rrggbb". A place in the text is an array as other commands give it; do not make one up. To change the look of words: \`find\` selects them, then \`set_char\` or \`set_para\`. To write at the end: \`caret\` with the place \`info\` or \`read\` gives, or \`move\` {"unit":"document"}.\n\nCommands (a ? marks what can be left out):\n${lines}`,
      schema: { type: 'object', properties: { commands: { type: 'array', items: { type: 'object', properties: { method: { type: 'string', enum: [...commands().keys()] }, args: { type: 'object', description: 'The arguments by name; {} when there are none' } }, required: ['method'] } } }, required: ['commands'] } },
    { name: 'look', description: 'A picture of a page of the open document (HWP or PDF) as it is printed. Use it to check the layout after larger changes.',
      schema: { type: 'object', properties: { page: { type: 'integer', description: 'From 1' } }, required: ['page'] } },
    { name: 'documents', description: `The documents of the program. list: what is open; new: an empty HWP document; new_markdown: a Markdown document with \`text\`; switch: shows the document with \`id\`; examples: the ready-made documents; open_example: opens example \`n\` (good to start from); open: opens the file at \`path\`; save: writes the shown document to \`path\`, or as a copy in another \`format\` (${FORMATS.join(', ')}); to_hwp: turns the shown PDF or Markdown document into an editable HWP document.`,
      schema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'new', 'new_markdown', 'switch', 'examples', 'open_example', 'open', 'save', 'to_hwp'] }, id: { type: 'integer' }, n: { type: 'integer' }, path: { type: 'string', description: 'A full path' }, format: { type: 'string', enum: FORMATS }, text: { type: 'string' }, overwrite: { type: 'boolean', description: 'Write over another file that is there' } }, required: ['action'] } },
    { name: 'markdown', description: 'The text of the shown Markdown document. read: all of it; write: puts `text` in its place; replace: puts `text` where `find` stands (it must be there exactly once).',
      schema: { type: 'object', properties: { action: { type: 'string', enum: ['read', 'write', 'replace'] }, text: { type: 'string' }, find: { type: 'string' } }, required: ['action'] } },
    { name: 'pdf', description: 'The words of the shown PDF file. text: of `page`, or of all pages; find: where `text` stands.',
      schema: { type: 'object', properties: { action: { type: 'string', enum: ['text', 'find'] }, page: { type: 'integer', description: 'From 1' }, text: { type: 'string' } }, required: ['action'] } },
  ];
}

/** What a call would change, for the question before it: names, or [] when it only looks. */
export function changesOf(name, input) {
  if (name === 'commands') return [...new Set((Array.isArray(input.commands) ? input.commands : []).map((c) => c?.method).filter((m) => m && !commands().get(m)?.quiet))];
  if (name === 'documents') return ['open', 'save'].includes(input.action) ? [`${input.action} ${input.path ?? input.format ?? ''}`.trim()] : [];
  if (name === 'markdown') return input.action === 'read' ? [] : ['markdown'];
  return [];
}

const say = (value) => { const s = typeof value === 'string' ? value : JSON.stringify(value ?? 'done'); return s.length > LONG ? `${s.slice(0, LONG)}\n… (cut off: ${s.length} letters; ask for a smaller part)` : s; };
function encode(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); }
const need = (app, kind) => { const d = app.onStart ? null : app.doc; if (d?.kind !== kind) throw new Error(`The shown document is ${d ? `a ${d.kind.toUpperCase()} document` : 'the start page'}; this needs ${kind === 'hwp' ? 'an HWP document (documents: new, open_example, switch, to_hwp)' : kind === 'md' ? 'a Markdown document' : 'a PDF file'}.`); return d; };

const about = (app) => app.docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, shown: !app.onStart && d === app.doc, path: d.path ?? undefined, not_saved: app.dirty(d) || undefined, pages: d.kind === 'hwp' ? d.view.state?.pages : d.kind === 'pdf' ? d.view.sizes.length : undefined }));

async function documents(app, v) {
  const shown = () => { if (app.onStart || !app.doc) throw new Error('No document is shown'); return app.doc; };
  switch (v.action) {
    case 'list': return about(app);
    case 'new': app.newDoc(); return about(app);
    case 'new_markdown': app.newMarkdown(v.text ?? ''); return about(app);
    case 'switch': { const d = app.docs.find((x) => x.id === v.id); if (!d) throw new Error('No document has this id'); app.show(d); return about(app); }
    case 'examples': return app.sampleList().samples.map((s) => ({ n: s.n, name: s.ko, english: s.en }));
    case 'open_example': if (!app.sampleList().samples[v.n]) throw new Error('No example has this number'); await app.openSample(v.n); return about(app);
    case 'open': { if (!native.desktop) throw new Error('Files are opened by the user in a browser'); if (!v.path) throw new Error('path is missing'); if (!await app.openFile({ path: v.path })) throw new Error('The file cannot be opened'); return about(app); }
    case 'to_hwp': { const d = shown(); if (d.kind === 'hwp') throw new Error('It is an HWP document already'); await app.toDocument(); return about(app); }
    case 'save': {
      const d = shown();
      if (!v.path) { if (v.format && v.format !== d.format) { await app.exportTo(v.format, d); return 'done'; } return await app.save(d) ? 'saved' : 'not saved'; }
      if (!native.desktop) throw new Error('A browser does not write to a path; leave it out');
      const own = d.path?.toLowerCase() === v.path.toLowerCase();
      if (!own && !v.overwrite && (await native.pathsExist([v.path]))[0]) throw new Error('A file is there already; ask the user, then use overwrite');
      const format = v.format ?? native.extOf(v.path);
      if (!FORMATS.includes(format)) throw new Error(`The format ${format} cannot be written`);
      if (d.kind === 'md' ? format === 'md' : ['hwp', 'hwpx'].includes(format)) return await app.write(d, { path: v.path, name: native.baseName(v.path) }, format) ? 'saved' : 'not saved';
      const bytes = await app.bytesFor(d, format, { copy: true });
      await native.writeBytes({ path: v.path, name: native.baseName(v.path) }, bytes, format);
      return `written, ${bytes.length} bytes`;
    }
    default: throw new Error('No such action');
  }
}

function runCommands(app, list) {
  const d = need(app, 'hwp');
  if (!Array.isArray(list) || !list.length) throw new Error('commands is an array of {method, args}');
  const out = []; let changed = false;
  for (const [i, c] of list.entries()) {
    const known = commands().get(c?.method);
    let args = c?.args ?? {};
    if (typeof args === 'string') try { args = JSON.parse(args); } catch { /* the engine says what is missing */ }
    try {
      if (!known) throw new Error('no such command');
      out.push({ [c.method]: call(c.method, { ...args, doc: d.engine }) ?? 'done' });
      changed ||= !known.quiet;
      app.note(c.method, args);
    } catch (error) {
      d.view.refresh(changed);
      out.push({ [c?.method ?? i]: { error: String(error.message ?? error) } });
      if (i + 1 < list.length) out.push({ not_run: list.length - i - 1 });
      return { text: say(out), bad: true };
    }
  }
  d.view.refresh(true);
  return { text: say(out) };
}

/** Runs one tool → { text, image, bad }. Never throws. */
export async function runTool(app, name, input = {}) {
  try {
    if (name === 'commands') return runCommands(app, input.commands);
    if (name === 'look') {
      const d = app.onStart ? null : app.doc; const page = Math.max(1, input.page ?? 1) - 1;
      if (!d || d.kind === 'md') need(app, 'hwp');
      const pages = d.kind === 'pdf' ? d.view.sizes.length : d.view.state.pages;
      if (page >= pages) throw new Error(`The document has ${pages} pages`);
      const { data } = d.kind === 'pdf' ? ask('pdf_page', { pdf: d.engine, page, scale: 1.5 }) : ask('page_png', { doc: d.engine, page, scale: 1.5 });
      return { text: `page ${page + 1} of ${pages}`, image: encode(data) };
    }
    if (name === 'documents') return { text: say(await documents(app, input)) };
    if (name === 'markdown') {
      const e = need(app, 'md').view.ed;
      if (input.action === 'read') return { text: say(e.text) };
      if (typeof input.text !== 'string') throw new Error('text is missing');
      let want = input.text;
      if (input.action === 'replace') { const n = input.find ? e.text.split(input.find).length - 1 : 0; if (n !== 1) throw new Error(n ? `find stands there ${n} times` : 'find is not in the text'); want = e.text.replace(input.find, () => input.text); }
      await e.restore(want); app.changed(app.doc, 'edit');
      return { text: 'done' };
    }
    if (name === 'pdf') {
      const d = need(app, 'pdf');
      if (input.action === 'find') return { text: say(call('pdf_find', { pdf: d.engine, text: input.text ?? '' }).map((r) => ({ page: r.page + 1, box: r.box }))) };
      return { text: say(call('pdf_text', { pdf: d.engine, ...(input.page ? { page: input.page - 1 } : {}) })) };
    }
    throw new Error(`No tool is named ${name}`);
  } catch (error) { return { text: String(error?.message ?? error), bad: true }; }
}
