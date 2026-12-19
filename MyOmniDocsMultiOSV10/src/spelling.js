// Review → Spelling… and the wavy lines in the word processor, the presentation and the spreadsheet: what
// is checked in each, how a correction is written back, and the corrections in the context menu. The
// checker and the marks are in ui/spell.js, the dialog in ui/spellwindow.js.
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

  async function targetsOf(doc) {
    if (doc.view) return { targets: wordTargets(doc), write: (fix) => { app.edit('spelling', fix); for (const root of [doc.view.body, doc.view.notes]) root.normalize(); } };
    const e = doc.editor;
    if (doc.type === 'slide') {
      e.finishEditing?.();
      return { targets: slideTargets(doc), write: (fix) => { e.change('spelling', fix); } };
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
    if (!doc || doc.type === 'pdf') return 0;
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
      ...(words.length ? words.slice(0, 5).map((w) => ({ label: w, icon: 'spelling', run: () => put(range, w, issue) })) : [{ label: t('spelling.none'), icon: 'info', disabled: true }]),
      'sep',
      { label: t('spelling.ignoreWord', { word: issue.word }), icon: 'spellSkipAll', run: () => spell.ignoreWord(issue.word) },
      { label: t('spelling.addWord', { word: issue.word }), icon: 'spellAdd', run: () => addWords([issue.word]) },
      'sep',
    ];
  }

  return { run, attach, detach, menuAt, changed: spell.changed, systemChecks: () => spell.systemChecks(app.settings()) };
}
