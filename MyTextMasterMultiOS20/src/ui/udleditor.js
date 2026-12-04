// Tools › Language › Define your language…: the user-defined languages in one window — the list on the
// left (new, delete), the chosen one's definition on the right (name, extensions, four keyword groups,
// comments, strings, operators, numbers, ignore case) with a highlighted sample below. Saved at once.
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { syntaxHighlighting, StreamLanguage } from '@codemirror/language';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { openDialog } from './dialog.js';
import { loadLanguages, normalizeLanguage, storeLanguages, tokenizer } from '../editor/udl.js';
import { highlightStyle } from '../editor/cm.js';

const SAMPLE = `// A sample of the language
function greet(name) {
  /* block comment */
  if (count > 10) return "Hello, " + name;
  let total = 3.14 * 2;
}`;

const blank = () => normalizeLanguage({ name: t('udl.newName'), extensions: '', keywords: ['if else for while return function', 'int float string bool', 'print len', 'true false null'], lineComment: '//', blockComment: ['/*', '*/'], strings: '" \'' });

/** Answers 'changed' when a language was added, changed or deleted. */
export async function renderLanguageEditor() {
  let list = loadLanguages();
  let index = 0;
  let changed = false;
  let sample = null;
  const field = (id, label, glyph, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
  const input = (id, value, placeholder = '') => `<input type="text" data-udl="${id}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" spellcheck="false"/>`;
  const form = (def) => def ? `
      ${field('name', t('udl.name'), 'syntax', input('name', def.name))}
      ${field('extensions', t('udl.extensions'), 'file', input('extensions', def.extensions.join(' '), 'abc def'))}
      ${[0, 1, 2, 3].map((i) => field(`k${i}`, t('udl.keywords', { n: i + 1 }), 'syntax', `<textarea data-udl="k${i}" rows="2" spellcheck="false" class="udl-k${i}">${escapeHtml(def.keywords[i].join(' '))}</textarea>`)).join('')}
      ${field('lineComment', t('udl.lineComment'), 'toggleComment', input('lineComment', def.lineComment.join(' '), '// #'))}
      ${field('block', t('udl.blockComment'), 'toggleComment', `${input('blockOpen', def.blockComment[0], '/*')}${input('blockClose', def.blockComment[1], '*/')}`)}
      ${field('strings', t('udl.strings'), 'quote', `${input('strings', def.strings.join(' '), '" \'')}${input('escape', def.escape, '\\')}`)}
      ${field('operators', t('udl.operators'), 'plus', input('operators', def.operators))}
      ${field('flags', t('udl.options'), 'gear', `<label class="udl-flag"><input type="checkbox" data-udl="ignoreCase" ${def.ignoreCase ? 'checked' : ''}/>${escapeHtml(t('udl.ignoreCase'))}</label><label class="udl-flag"><input type="checkbox" data-udl="numbers" ${def.numbers ? 'checked' : ''}/>${escapeHtml(t('udl.numbers'))}</label>`)}
      <div class="udl-sample-label muted">${icon('eye')}<span>${escapeHtml(t('udl.sample'))}</span></div><div class="udl-sample"></div>`
    : `<p class="panel-hint">${icon('info')}<span>${escapeHtml(t('udl.none'))}</span></p>`;
  const side = () => `<div class="udl-list">${list.map((def, i) => `<button class="udl-item ${i === index ? 'active' : ''}" data-udl-pick="${i}">${icon('syntax')}<span>${escapeHtml(def.name)}</span><small>${escapeHtml(def.extensions.map((e) => `.${e}`).join(' '))}</small></button>`).join('')}</div>`;

  const readForm = (box) => {
    const v = (id) => box.querySelector(`[data-udl="${id}"]`);
    if (!v('name')) return null;
    return normalizeLanguage({
      name: v('name').value, extensions: v('extensions').value, ignoreCase: v('ignoreCase').checked, numbers: v('numbers').checked,
      keywords: [0, 1, 2, 3].map((i) => v(`k${i}`).value), lineComment: v('lineComment').value, blockComment: [v('blockOpen').value.trim(), v('blockClose').value.trim()],
      strings: v('strings').value, escape: v('escape').value, operators: v('operators').value,
    });
  };
  const showSample = (box) => {
    const host = box.querySelector('.udl-sample');
    if (!host || !list[index]) return;
    sample?.destroy();
    sample = new EditorView({ parent: host, state: EditorState.create({ doc: SAMPLE, extensions: [lineNumbers(), StreamLanguage.define(tokenizer(list[index])), syntaxHighlighting(highlightStyle), EditorState.readOnly.of(true)] }) });
  };
  const draw = (box) => {
    box.querySelector('.udl-side').innerHTML = side();
    box.querySelector('.udl-form').innerHTML = form(list[index]);
    showSample(box);
  };
  const save = (box) => {
    const def = readForm(box);
    if (!def || !list[index]) return;
    if (!def.name) return;
    list[index] = def;
    storeLanguages(list);
    changed = true;
    box.querySelector('.udl-side').innerHTML = side();
    showSample(box);
  };

  await openDialog({
    id: 'udl', title: t('udl.title'), icon: 'syntax', width: 900, height: 640, className: 'udl-dialog',
    body: `<div class="udl-layout"><aside class="udl-side">${side()}</aside><section class="udl-form form-rows" style="--label-col: 150px">${form(list[index])}</section></div>`,
    buttons: [
      { id: 'new', label: t('udl.new'), icon: 'plus' },
      { id: 'delete', label: t('udl.delete'), icon: 'trash', danger: true },
      { id: 'close', label: t('action.close'), icon: 'check', primary: true },
    ],
    onMount: (box) => {
      showSample(box);
      // Every change is kept at once (no separate Save).
      box.addEventListener('input', (event) => { if (event.target.dataset.udl) save(box); });
      box.addEventListener('change', (event) => { if (event.target.dataset.udl) save(box); });
      box.addEventListener('click', (event) => {
        const pick = event.target.closest('[data-udl-pick]');
        if (pick) { index = Number(pick.dataset.udlPick); draw(box); }
      });
    },
    onButton: (id, box) => {
      if (id === 'new') {
        let def = blank();
        let n = 2;
        while (list.some((l) => l.name === def.name)) def = { ...def, name: `${t('udl.newName')} ${n++}` };
        list = [...list, def];
        index = list.length - 1;
        storeLanguages(list);
        changed = true;
        draw(box);
        box.querySelector('[data-udl="name"]')?.select();
        return false;
      }
      if (id === 'delete') {
        if (!list[index]) return false;
        list = list.filter((_, i) => i !== index);
        index = Math.max(0, index - 1);
        storeLanguages(list);
        changed = true;
        draw(box);
        return false;
      }
      return true;
    },
  });
  sample?.destroy();
  return changed ? 'changed' : 'cancel';
}
