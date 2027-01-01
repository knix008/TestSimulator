// Tools → Spelling…: the words of what is typed into the PDF (comments, text boxes and the like, and text
// form fields) checked with the program's dictionaries; each word found gets its corrections to choose
// from, and the chosen ones are changed together (one step to undo).
import * as spell from '../ui/spell.js';
import { formDialog } from './pdfdialog.js';
import { t } from '../i18n.js';

export function spellPart(app, { ed, C, has }) {
  /** The texts to check: [{ kind: 'annot' | 'field', page, of, text }]. */
  async function texts(e) {
    await e.loadAllAnnots();
    const out = [];
    for (const list of e.annots.values()) for (const a of list) if (typeof a.contents === 'string' && a.contents.trim()) out.push({ kind: 'annot', page: a.page, of: a, text: a.contents });
    for (const f of e.fields ?? []) if (f.type === 'text' && typeof f.value === 'string' && f.value.trim()) out.push({ kind: 'field', page: f.page ?? f.widgets?.[0]?.page ?? 0, of: f, text: f.value });
    return out;
  }

  /** values: { changes: [[index of the issue, word to write]] } (no window), or { quiet } for the issues alone. */
  async function spelling(values = null) {
    const e = ed();
    if (!e) return [];
    const list = await texts(e);
    if (!list.length) { if (!values) app.notify('info', t('pdf.spell.nothing')); return []; }
    let found;
    try { found = await spell.check(list.map((x) => x.text)); } catch { app.notify('error', t('pdf.spell.noDictionary')); return []; }
    const issues = [];
    found.forEach((hits, i) => hits.filter((h) => !spell.isGrammar(h)).forEach((h) => issues.push({ ...h, item: i })));
    if (values?.quiet) return issues;
    if (!issues.length) { if (!values) app.notify('success', t('pdf.spell.none')); return []; }
    let changes = values?.changes;
    if (!changes) {
      const shown = issues.slice(0, 30);
      const options = await Promise.all(shown.map((x) => (x.write ? Promise.resolve([x.write]) : spell.suggest(x.word).catch(() => []))));
      const answer = await formDialog({
        title: t('pdf.spell.title'), icon: 'spellcheck', width: 620, labelWidth: 260, ok: t('pdf.spell.change'),
        note: t('pdf.spell.note', { n: issues.length }),
        fields: shown.map((x, i) => {
          const where = list[x.item];
          return { id: `w${i}`, label: `${x.word} · ${t(where.kind === 'field' ? 'pdf.spell.inField' : 'pdf.spell.inNote', { page: where.page + 1 })}`, icon: 'spellcheck', type: 'select', value: '', options: [['', t('pdf.spell.keep')], ...options[i].slice(0, 6).map((s) => [s, s])] };
        }),
      });
      if (!answer) return issues;
      changes = shown.map((_, i) => [i, answer[`w${i}`]]).filter(([, w]) => w);
    }
    if (!changes.length) return issues;
    // Each text with its words changed from the end back, so the places before stay right.
    const by = new Map();
    for (const [i, word] of changes) { const x = issues[i]; if (!x) continue; if (!by.has(x.item)) by.set(x.item, []); by.get(x.item).push({ at: x.at, len: x.len, word }); }
    const ops = [];
    const fields = {};
    for (const [item, edits] of by) {
      const where = list[item];
      let text = where.text;
      for (const d of edits.sort((a, b) => b.at - a.at)) text = text.slice(0, d.at) + d.word + text.slice(d.at + d.len);
      if (where.kind === 'annot') ops.push({ op: 'updateAnnot', annot: { ...where.of, contents: text } });
      else fields[where.of.name] = text;
    }
    if (Object.keys(fields).length) ops.push({ op: 'setFields', values: fields });
    await e.edit('spelling', ops);
    app.notify('success', t('pdf.spell.changed', { n: changes.length }));
    return issues;
  }

  const commands = {
    'pdf.spelling': C('pdf.spelling', 'pdfSpelling', (anchor, given) => spelling(given?.values ?? given ?? null), { enabled: () => has() }),
  };
  return { commands };
}
