// Review → Spelling… and the wavy lines in the word processor, the presentation and the spreadsheet: what
// is checked in each, how a correction is written back, and the corrections in the context menu. The
// checker and the marks are in ui/spell.js, the dialog in ui/spellwindow.js.
import { wordLines } from './latex/words.js';
import * as spell from './ui/spell.js';
import { openSpelling } from './ui/spellwindow.js';
import { alertDialog } from './ui/dialog.js';
import { cellName } from './sheet/refs.js';
import { t } from './i18n.js';

const walk = (list, fn) => { for (const el of list ?? []) { fn(el); if (el.type !== 'diagram') walk(el.children, fn); } };
/** Writes `text` in place of a range, with the formatting of its first letter. */
const write = (range, text) => { range.deleteContents(); range.insertNode(document.createTextNode(text)); };
/** A diagram's drawn shapes show its text: they change with it. */
const redraw = (el, from, to) => walk(el.children, (c) => { for (const p of c.text?.paragraphs ?? []) { const runs = p.runs ?? []; if (runs.map((r) => r.text ?? '').join('') === from) runs.forEach((r, i) => { r.text = i ? '' : to; }); } });

/** app: { settings, updateSettings, activeDoc, edit, notify, refresh } */
export function createSpelling(app) {
  spell.useSettings(app.settings);

  /** A new document: its text is marked from now on. */
  function attach(doc) {
    if (doc.view) { spell.watch(doc.view.body); spell.watch(doc.view.notes); } else if (doc.type === 'slide') spell.watch(doc.editor.stage); else if (doc.type === 'sheet') spell.watch(doc.editor.shapes?.stage);
  }
  function detach(doc) {
    for (const el of [doc.view?.body, doc.view?.notes, doc.editor?.stage, doc.editor?.shapes?.stage]) if (el) spell.unwatch(el);
  }

  // ───────────────────────── the texts of each kind: [{ text, place, fix(list of { at, len, to }) }]

  const wordTargets = (doc) => [doc.view.body, doc.view.notes].flatMap((root) => [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, td, th, caption')]
    .map((block) => spell.blockText(block)).filter(Boolean)
    .map((entry) => ({ text: entry.text, place: '', fix: (list) => { for (const x of list) write(spell.issueRange(entry, x), x.to); } })));
  const bodyTargets = (elements, place) => {
    const out = [];
    const body = (b) => { for (const p of b?.paragraphs ?? []) { const runs = p.runs ?? []; const text = runs.map((r) => (r.field ? '\uFFFC'.repeat((r.text ?? '').length) : r.text ?? '')).join(''); if (text.trim()) out.push({ text, place, fix: (list) => { for (const x of list) spell.editRuns(runs, x); } }); } };
    walk(elements, (el) => {
      body(el.text);
      for (const row of el.table?.rows ?? []) for (const cell of row) body(cell.text);
      for (const n of el.diagram?.nodes ?? []) if (n.text?.trim()) out.push({ text: n.text, place, fix: (list) => { const old = n.text; for (const x of list) n.text = spell.splice(n.text, x); redraw(el, old, n.text); } });
    });
    return out;
  };
  const slideTargets = (doc) => doc.editor.pres.slides.flatMap((slide, i) => [
    ...bodyTargets(slide.elements, t('spelling.slidePlace', { n: i + 1 })),
    ...(slide.notes?.trim() ? [{ text: slide.notes, place: t('spelling.slideNotes', { n: i + 1 }), fix: (list) => { for (const x of list) slide.notes = spell.splice(slide.notes, x); } }] : []),
  ]);

  /**
   * A PDF: the comments (notes and text boxes), the text typed into form fields, then the words printed on
   * each page. A correction becomes an edit of the comment, a new field value or a text edit of that run.
   */
  async function pdfTargets(doc) {
    const e = doc.editor;
    const id = e.doc.id;
    const ops = [];
    const targets = [];
    const spliced = (text, list) => { let s = text; for (const x of list) s = spell.splice(s, x); return s; };
    const annots = await e.ctx.core('pdf.annots', { id }).catch(() => []);
    for (const a of annots) {
      if (typeof a.contents !== 'string' || !a.contents.trim()) continue;
      targets.push({ text: a.contents, place: t('spelling.pdfComment', { n: a.page + 1 }), fix: (list) => { ops.push({ op: 'updateAnnot', annot: { ...a, contents: spliced(a.contents, list) } }); } });
    }
    const fields = e.doc.fields ? await e.ctx.core('pdf.fields', { id }).catch(() => []) : [];
    const values = {};
    for (const f of fields) {
      if (f.type !== 'text' || f.password || f.noSpell || typeof f.value !== 'string' || !f.value.trim()) continue;
      targets.push({ text: f.value, place: t('spelling.pdfField', { name: f.name }), fix: (list) => { values[f.name] = spliced(values[f.name] ?? f.value, list); } });
    }
    for (let page = 0; page < e.pageCount; page++) {
      const items = (await e.ctx.core('pdf.text', { id, page }).catch(() => ({ items: [] }))).items ?? [];
      for (const it of items) {
        if (!it.str?.trim()) continue;
        targets.push({ text: it.str, place: t('spelling.pdfPage', { n: page + 1 }), fix: (list) => { ops.push({ op: 'editText', page, old: it.str, new: spliced(it.str, list), x: it.x, y: it.y, w: it.w, h: it.h, size: it.size }); } });
      }
    }
    return {
      targets,
      write: async (fix) => {
        fix();
        if (Object.keys(values).length) ops.push({ op: 'setFields', values });
        if (ops.length) { e.texts?.clear?.(); await e.edit('spelling', ops); }
      },
    };
  }

  async function targetsOf(doc) {
    if (doc.type === 'pdf') return pdfTargets(doc);
    if (doc.view) return { targets: wordTargets(doc), write: (fix) => { app.edit('spelling', fix); for (const root of [doc.view.body, doc.view.notes]) root.normalize(); } };
    const e = doc.editor;
    if (doc.type === 'slide') {
      e.finishEditing?.();
      return { targets: slideTargets(doc), write: (fix) => { e.change('spelling', fix); } };
    }
    if (doc.type === 'diagram') {
      e.view.finishTextEdit();
      const targets = e.drawing.pages.flatMap((page) => page.shapes.filter((s) => String(s.text ?? '').trim()).map((s) => ({ text: s.text, place: page.name, fix: (list) => { for (const x of list) s.text = spell.splice(s.text, x); } })));
      return { targets, write: (fix) => { e.change('spelling', fix); } };
    }
    if (doc.type === 'markdown') {
      // Every line outside listings; addresses, code and marks are blanked, so that nothing moves.
      const lines = e.text.split('\n');
      const targets = lines.map((text, i) => ({ text: text.replace(/`[^`]*`|\]\([^)]*\)|<[^>]*>|https?:\S+|\$[^$]+\$|\[\^[^\]]+\]/g, (m) => ' '.repeat(m.length)), i })).filter(({ text, i }) => text.trim() && !e.states[i] && !/^\s*(`{3,}|~{3,})/.test(lines[i]))
        .map(({ text, i }) => ({ text, place: `${t('markdown.line')} ${i + 1}`, fix: (list) => { lines[i] = spliced(lines[i], list); } }));
      return { targets, write: async (fix) => { fix(); e.free(); e.swap(lines.join('\n')); await e.preview(); } };
    }
    if (doc.type === 'latex') {
      // The words of the text; commands, formulas and listings are blanked and stay where they are.
      const lines = e.text.split('\n');
      const targets = wordLines(e.text).map(({ text, i }) => ({ text, place: `${t('markdown.line')} ${i + 1}`, fix: (list) => { lines[i] = spliced(lines[i], list); } }));
      return { targets, write: (fix) => { fix(); e.restore(lines.join('\n')); } };
    }
    // The spreadsheet: the texts typed into cells, then the shapes of every sheet.
    e.commitEdit?.();
    const cells = await e.ctx.core('sheet.texts', { id: e.id });
    const ops = [];
    const targets = cells.map(({ sheet, r, c, text }) => ({ text, place: `${e.book.sheets[sheet]?.name ?? ''}!${cellName(r, c)}`, fix: (list) => { let s = text; for (const x of list) s = spell.splice(s, x); ops.push({ op: 'set', sheet, r, c, input: s }); } }));
    e.book.sheets.forEach((sheet, si) => {
      for (const shape of sheet.shapes ?? []) {
        const copy = JSON.parse(JSON.stringify(shape));
        for (const x of bodyTargets([copy], t('spelling.shapePlace', { sheet: sheet.name }))) {
          const { fix } = x;
          targets.push({ ...x, fix: (list) => { fix(list); if (!ops.some((op) => op.copy === copy)) ops.push({ op: 'shapes', sheet: si, set: [copy], copy }); } });
        }
      }
    });
    return { targets, write: async (fix) => { fix(); for (const op of ops) delete op.copy; if (ops.length) await e.apply('spelling', ops); } };
  }

  /** Review → Spelling…: goes through the document; `given` (macros, tests) answers instead of the dialog. */
  async function run(given = null) {
    const doc = app.activeDoc();
    if (!doc || (doc.type === 'pdf' && !doc.editor)) return 0;
    app.notify('info', t('spelling.loading'));
    const { targets, write } = await targetsOf(doc);
    const issues = await spell.collect(targets);
    if (!issues.length) { await alertDialog({ title: t('spelling.title'), message: t('spelling.clean'), icon: 'spelling' }); return 0; }
    const result = given ? await given(issues) : await openSpelling({ issues });
    if (!result) return 0;
    for (const word of result.ignore ?? []) spell.ignoreWord(word);
    if (result.add?.length) addWords(result.add);
    const changes = (result.changes ?? []).filter(({ index, to }) => to !== issues[index].word);
    if (changes.length) await write(() => { for (const [target, list] of spell.byTarget(issues, changes)) targets[target].fix(list); });
    app.notify(changes.length ? 'success' : 'info', changes.length ? t('spelling.applied', { n: changes.length }) : t('spelling.applied0'));
    app.refresh();
    // Readability statistics when the check is done (Settings → Typing).
    if (!given && app.settings().readabilityAfter && doc.type === 'word') await app.readability?.();
    return changes.length;
  }

  function addWords(words) { app.updateSettings({ userWords: spell.withWords(words) }, { quiet: true }); spell.changed(); }

  /**
   * The corrections for the marked word under the pointer, for the top of a context menu; [] when there is none.
   * putIn(range, text) puts the correction in (the word processor's way by default).
   */
  async function menuAt(event, putIn) {
    const hit = spell.marking() ? spell.issueAt(event.clientX, event.clientY) : null;
    if (!hit) return [];
    const { issue, range } = hit;
    const words = issue.write ?? await spell.suggest(issue.word).catch(() => []);
    const put = putIn ?? ((at, text) => app.edit('spelling', () => { write(at, text); }));
    return [
      ...(spell.isGrammar(issue) ? [{ label: t(`spelling.why.${issue.kind}`), icon: 'info', disabled: true }] : []),
      ...(words.length ? words.slice(0, 5).map((w) => ({ label: w, icon: 'spelling', run: () => put(range, w, issue) })) : [{ label: t('spelling.none'), icon: 'info', disabled: true }]),
      'sep',
      { label: t('spelling.ignoreWord', { word: issue.word }), icon: 'spellSkipAll', run: () => spell.ignoreWord(issue.word) },
      { label: t('spelling.addWord', { word: issue.word }), icon: 'spellAdd', run: () => addWords([issue.word]) },
      'sep',
    ];
  }

  return { run, attach, detach, menuAt, changed: spell.changed, systemChecks: () => spell.systemChecks(app.settings()) };
}
