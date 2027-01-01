// The whole document in another language, by the model server the user connected (Settings → AI
// connection): the text goes there only when the user starts this, piece by piece, and comes back
// into a copy that keeps the look — styles, tables, formulas and pictures stay where they are.
import { masked, wordLines } from '../latex/words.js';
import { H, core, docBytes, typeOf } from '../extras/host.js';
import { chat, configured, provider } from '../extras/ai.js';
import { formDialog } from '../ui/dialog.js';
import { t, getLanguage } from '../i18n.js';

export const LANGUAGES = [['English', 'en'], ['Korean', 'ko'], ['Japanese', 'ja'], ['Chinese (Simplified)', 'zh'], ['Chinese (Traditional)', 'zh-TW'], ['Spanish', 'es'], ['French', 'fr'], ['German', 'de'], ['Italian', 'it'], ['Portuguese', 'pt'], ['Russian', 'ru'], ['Vietnamese', 'vi'], ['Thai', 'th'], ['Indonesian', 'id'], ['Arabic', 'ar'], ['Hindi', 'hi']];
const nameOf = (code) => { try { return new Intl.DisplayNames([getLanguage()], { type: 'language' }).of(code); } catch { return LANGUAGES.find((l) => l[1] === code)?.[0] ?? code; } };
const worth = (text) => /\p{L}/u.test(text);

/** A paragraph's runs as one line: <0>first</0><1>second</1> (one run: its text alone). */
export function packRuns(runs) {
  if (runs.length === 1) return runs[0].text;
  return runs.map((r, i) => `<${i}>${r.text}</${i}>`).join('');
}
/** The answer put back into the runs; a line whose marks are gone goes into the first run as a whole. */
export function unpackRuns(line, runs) {
  if (runs.length === 1) { runs[0].text = line; return; }
  const parts = [...line.matchAll(/<(\d+)>([\s\S]*?)<\/\1>/g)];
  const good = parts.length > 0 && parts.every((m) => Number(m[1]) < runs.length);
  if (!good) { runs.forEach((r, i) => { r.text = i ? '' : line.replace(/<\/?\d+>/g, ''); }); return; }
  const by = new Map(parts.map((m) => [Number(m[1]), m[2]]));
  runs.forEach((r, i) => { r.text = by.get(i) ?? ''; });
}

/** The pieces of text of a word processor model: groups of runs, a group a paragraph. */
export function wordPieces(model) {
  const out = [];
  const blocks = (list) => { for (const b of list ?? []) block(b); };
  const inlines = (list) => {
    let group = [];
    const end = () => { if (group.some((r) => worth(r.text))) out.push(group); group = []; };
    for (const x of list ?? []) {
      if (x.type === 'text') { if (!x.code) group.push(x); else end(); } else {
        if (['break', 'tab', 'equation', 'image', 'shape'].includes(x.type)) end();
        if (x.type === 'shape') { blocks(x.blocks); inlines(x.parts); }
      }
    }
    end();
  };
  const block = (b) => {
    if (b.type === 'paragraph' && b.style !== 'code') inlines(b.inlines);
    for (const row of b.rows ?? []) for (const cell of row.cells ?? []) blocks(cell.blocks);
  };
  for (const part of ['blocks', 'header', 'footer', 'firstHeader', 'firstFooter', 'evenHeader', 'evenFooter']) blocks(model[part]);
  for (const note of [...(model.footnotes ?? []), ...(model.endnotes ?? [])]) blocks(note.blocks);
  return out;
}

export function slidePieces(pres) {
  const out = [];
  const body = (text) => { for (const p of text?.paragraphs ?? []) { const runs = (p.runs ?? []).filter((r) => typeof r.text === 'string'); if (runs.some((r) => worth(r.text))) out.push(runs); } };
  const elements = (list) => { for (const el of list ?? []) { body(el.text); elements(el.children ?? el.elements); for (const row of el.table?.rows ?? el.rows ?? []) for (const cell of row.cells ?? row ?? []) body(cell?.text?.paragraphs ? cell.text : cell); } };
  for (const s of pres.slides) { elements(s.elements); if (s.notes && typeof s.notes === 'object') body(s.notes); else if (typeof s.notes === 'string' && worth(s.notes)) { const holder = { get text() { return s.notes; }, set text(v) { s.notes = v; } }; out.push([holder]); } }
  return out;
}

/** The lines in groups the model can take at once. */
export function groupsOf(lines, size = 3000) {
  const out = [[]];
  let n = 0;
  lines.forEach((line, i) => { if (n + line.length > size && out.at(-1).length) { out.push([]); n = 0; } out.at(-1).push(i); n += line.length; });
  return out.filter((g) => g.length);
}

/** The numbered answer ("3| text") as a map; null when lines are missing. */
export function readAnswer(answer, wanted) {
  const got = new Map();
  let at = null;
  for (const raw of String(answer).split('\n')) {
    const m = /^\s*(\d+)\s*[|｜]\s?(.*)$/.exec(raw);
    if (m && wanted.includes(Number(m[1]))) { at = Number(m[1]); got.set(at, m[2]); } else if (at !== null && raw.trim() && !/^```/.test(raw)) got.set(at, `${got.get(at)}\u2028${raw}`);
  }
  return got;
}

let running = null;
export const translating = () => Boolean(running);
export function stop() { if (running) { running.stopped = true; running.cancel?.(); } }

async function ask(lines, indexes, target) {
  const messages = [
    { role: 'system', content: `[task:translateDoc] You translate documents. Translate every numbered line into ${target}. Keep the number and the "|" in front of each line, one line for each number, in the same order. Keep marks such as <0> and </0> around the words they belong to. Keep numbers, names of files, addresses and code as they are. Answer with the lines only.` },
    { role: 'user', content: indexes.map((i) => `${i}| ${lines[i].replace(/\r?\n/g, '\u2028')}`).join('\n') },
  ];
  const { promise, cancel } = chat(messages, () => {});
  running.cancel = cancel;
  return readAnswer(await promise, indexes);
}

/** Translates `lines` one group after another. → the lines in the other language (what did not come back stays). */
async function translateLines(lines, target, progress) {
  const out = [...lines];
  let missing = 0;
  const groups = groupsOf(lines);
  for (const [n, group] of groups.entries()) {
    if (running.stopped) break;
    progress(n + 1, groups.length);
    let got = await ask(lines, group, target);
    const left = group.filter((i) => !got.has(i));
    // Lines the model left out are asked for once more, by themselves.
    if (left.length && !running.stopped) got = new Map([...got, ...await ask(lines, left, target)]);
    for (const i of group) { if (got.has(i)) out[i] = got.get(i).replace(/\u2028/g, '\n').trim() || lines[i]; else missing += 1; }
  }
  return { out, missing };
}

/** Review → Translate the document…: values { target } answer for the checks. → the new document */
export async function translateDocument(values = null) {
  const doc = H.activeDoc();
  const type = typeOf(doc);
  if (!doc) return null;
  if (type === 'pdf') { H.run('ai.pdfTranslate'); return null; }
  if (!configured()) { H.notify('warning', t('ai.notConfigured')); H.openSettings('ai'); return null; }
  if (running) { stop(); return null; }
  if (!values) {
    const last = globalThis.localStorage?.getItem('myomnidocs.translateTo') || (getLanguage() === 'ko' ? 'en' : 'ko');
    values = await formDialog({ title: t('cmd.app.translate'), icon: 'translateDoc', width: 520, ok: t('translate.start'), note: t('translate.note', { server: provider().url }), fields: [
      { id: 'target', label: t('translate.to'), icon: 'globe', type: 'select', value: last, options: LANGUAGES.map(([, code]) => [code, nameOf(code)]) },
      { id: 'server', label: t('ai.url'), icon: 'server', type: 'info', value: `${provider().url} · ${provider().model}` },
    ] });
    if (!values) return null;
    try { localStorage.setItem('myomnidocs.translateTo', values.target); } catch { /* private mode */ }
  }
  const target = LANGUAGES.find((l) => l[1] === values.target)?.[0] ?? 'English';
  running = { stopped: false, cancel: null };
  const progress = (n, of) => H.notify('info', t('translate.progress', { n, total: of }));
  const name = `${String(doc.name).replace(/\.[^.]+$/, '')} (${nameOf(values.target)})`;
  try {
    let made = null;
    let missing = 0;
    if (type === 'word') {
      const model = JSON.parse(JSON.stringify(await H.modelOf(doc)));
      const pieces = wordPieces(model);
      const r = await translateLines(pieces.map(packRuns), target, progress);
      if (running.stopped) { H.notify('info', t('translate.stopped')); return null; }
      pieces.forEach((p, i) => unpackRuns(r.out[i], p));
      model.meta.language = values.target;
      missing = r.missing;
      made = await H.newDocument(model, name);
    } else if (type === 'slide') {
      const pres = JSON.parse(JSON.stringify(doc.editor.pres));
      const pieces = slidePieces(pres);
      const r = await translateLines(pieces.map(packRuns), target, progress);
      if (running.stopped) { H.notify('info', t('translate.stopped')); return null; }
      pieces.forEach((p, i) => unpackRuns(r.out[i], p));
      missing = r.missing;
      made = await H.addOfficeDocument('slide', pres, { name, format: 'pptx' });
    } else if (type === 'markdown') {
      // The words of the lines; the marks before them, listings and rules of tables stay as they are.
      const lines = doc.editor.text.split('\n');
      const parts = lines.map((l, i) => { const m = /^(\s*(?:>\s?)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s)?)?)(.*)$/.exec(l); return { i, lead: m[1], words: m[2] }; })
        .filter((p) => !doc.editor.states[p.i] && !/^\s*(?:>\s?)*(?:`{3,}|~{3,}|<!--|<\/?[a-z][^>]*>\s*$)/i.test(lines[p.i]) && !/^[\s|:-]*$/.test(p.words) && worth(p.words));
      const unique = [...new Set(parts.map((p) => p.words))];
      const r = await translateLines(unique, target, progress);
      if (running.stopped) { H.notify('info', t('translate.stopped')); return null; }
      const by = new Map(unique.map((u, i) => [u, r.out[i]]));
      for (const p of parts) lines[p.i] = p.lead + by.get(p.words).replace(/\n/g, ' ');
      missing = r.missing;
      made = await H.addOfficeDocument('markdown', { text: lines.join('\n'), sample: doc.editor.sample }, { name, format: 'md' });
      for (const [n, p] of await doc.editor.named()) if (p) made.editor.pictures.keep(n, p.bytes, p.type);
      made.editor.shown = null; await made.editor.preview();
    } else if (type === 'latex') {
      // The words of each line; commands and formulas go along as marks and come back in their places.
      const lines = doc.editor.text.split('\n');
      const parts = wordLines(doc.editor.text).map((p) => ({ i: p.i, ...masked(lines[p.i], p.marks) })).filter((p) => worth(p.words.replace(/⟦\d+⟧/g, ' ')));
      const unique = [...new Set(parts.map((p) => p.words))];
      const r = await translateLines(unique, target, progress);
      if (running.stopped) { H.notify('info', t('translate.stopped')); return null; }
      const by = new Map(unique.map((u, i) => [u, r.out[i]]));
      missing = r.missing;
      for (const p of parts) { const put = p.back(by.get(p.words)); if (put === null) missing += 1; else lines[p.i] = put; }
      made = await H.latexDesk().copyWith(doc.editor.doc, lines.join('\n'), name);
    } else if (type === 'diagram') {
      // The words in the shapes, the names of the pages.
      const drawing = JSON.parse(JSON.stringify(doc.editor.drawing));
      const pieces = [...drawing.pages.map((p) => [p, 'name']), ...drawing.pages.flatMap((p) => p.shapes.map((s) => [s, 'text']))].filter(([o, key]) => worth(o[key] ?? ''));
      const unique = [...new Set(pieces.map(([o, key]) => o[key]))];
      const r = await translateLines(unique, target, progress);
      if (running.stopped) { H.notify('info', t('translate.stopped')); return null; }
      const by = new Map(unique.map((u, i) => [u, r.out[i]]));
      for (const [o, key] of pieces) o[key] = by.get(o[key]);
      missing = r.missing;
      made = await H.addOfficeDocument('diagram', drawing, { name, format: 'mdg' });
    } else {
      const book = await core('sheet.open', { name: 'copy.xlsx', data: await docBytes(doc, 'xlsx') });
      const cells = (await core('sheet.texts', { id: book.id })).filter((c) => worth(c.text));
      // The same words in many cells are asked for once.
      const unique = [...new Set(cells.map((c) => c.text))];
      const r = await translateLines(unique, target, progress);
      if (running.stopped) { core('sheet.close', { id: book.id }).catch(() => {}); H.notify('info', t('translate.stopped')); return null; }
      const by = new Map(unique.map((u, i) => [u, r.out[i]]));
      await core('sheet.apply', { id: book.id, label: 'translate', ops: cells.map((c) => ({ op: 'set', sheet: c.sheet, r: c.r, c: c.c, input: /^[=+\-@']/.test(by.get(c.text)) ? `'${by.get(c.text)}` : by.get(c.text) })) });
      missing = r.missing;
      made = await H.addOfficeDocument('sheet', await core('sheet.snapshot', { id: book.id }), { name, format: 'xlsx' });
    }
    if (made?.editor) made.editor.dirty = true; else if (made) made.savedSerial = -1;
    H.notify(missing ? 'warning' : 'success', missing ? t('translate.some', { n: missing }) : t('translate.done', { name }));
    H.renderAll();
    return made;
  } finally { running = null; }
}
