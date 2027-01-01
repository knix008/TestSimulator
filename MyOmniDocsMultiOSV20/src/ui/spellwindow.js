// The Spelling dialog of the word processor, spreadsheet and presentation: one mistake after another with
// its sentence, why it is marked, what to write instead and the buttons Change, Change all, Ignore, Ignore
// all and Add to dictionary. It gives back every decision at once, so they are one step for Undo. In the
// browser a dialog in the page, on the desktop a window of its own.
import { openDialog } from './dialog.js';
import { escapeHtml as e } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { suggest } from './spell.js';

export const SPELL_SIZE = { width: 680, height: 500 };

/** { issues } (ui/spell.js collect) → { changes: [{ index, to }], add: [words], ignore: [words] }, or null. */
export async function openSpelling(params) {
  const result = useWindows() ? await runInWindow('spelling', params, { title: t('spelling.title'), ...SPELL_SIZE, fixed: true }) : await renderSpelling(params);
  return result && typeof result === 'object' ? result : null;
}

export async function renderSpelling({ issues }) {
  const changes = new Map();
  const add = new Set();
  const ignore = new Set();
  const past = new Set();
  const trail = [];
  let at = 0;
  let list = [];
  let picked = 0;
  let turn = 0;
  const now = () => issues[at];
  const open = (i) => !changes.has(i) && !past.has(i) && !add.has(issues[i].word) && !ignore.has(issues[i].word);
  const seek = () => { for (let n = 0; n < issues.length; n += 1) { const i = (at + n) % issues.length; if (open(i)) { at = i; return true; } } return false; };
  const action = (id, glyph) => `<button type="button" class="button" data-spell="${id}" title="${e(t(`spelling.${id}Tip`))}">${icon(glyph)}<span>${e(t(`spelling.${id}`))}</span></button>`;
  const result = await openDialog({
    id: 'spelling', title: t('spelling.title'), icon: 'spelling', width: SPELL_SIZE.width, height: SPELL_SIZE.height, className: 'spelling-dialog',
    body: `<div class="spell-layout">
        <section class="spell-main">
          <div class="spell-place">${icon('navigator')}<span></span><output></output></div>
          <p class="spell-context" lang="" aria-live="polite"></p>
          <p class="spell-why">${icon('info')}<span></span></p>
          <label class="spell-to">${icon('edit')}<span>${e(t('spelling.to'))}</span><input type="text" data-spell-to spellcheck="false" autocomplete="off"/></label>
          <div class="spell-list" role="listbox" aria-label="${e(t('spelling.suggestions'))}"></div>
        </section>
        <section class="spell-actions">
          ${action('change', 'check')}${action('changeAll', 'spellChangeAll')}${action('ignore', 'spellSkip')}${action('ignoreAll', 'spellSkipAll')}${action('add', 'spellAdd')}${action('back', 'undo')}
        </section></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('spelling.done'), icon: 'check', primary: true, tip: t('spelling.doneTip') }],
    onMount: (box, close) => {
      const $ = (q) => box.querySelector(q);
      const to = $('[data-spell-to]');
      const drawList = () => {
        $('.spell-list').innerHTML = list.length
          ? list.map((w, i) => `<button type="button" role="option" class="spell-word ${i === picked ? 'on' : ''}" aria-selected="${i === picked}" data-spell-word="${i}" title="${e(w)}">${e(w)}</button>`).join('')
          : `<p class="muted">${e(t('spelling.none'))}</p>`;
      };
      const draw = async () => {
        const x = now();
        const mine = (turn += 1);
        $('.spell-place > span').textContent = x.place || t('spelling.text');
        $('.spell-place > output').textContent = `${at + 1} / ${issues.length}`;
        $('.spell-context').innerHTML = `${e(x.before)}<mark>${e(x.word)}</mark>${e(x.after)}`;
        $('.spell-why > span').textContent = t(`spelling.why.${x.kind}`);
        $('[data-spell="back"]').disabled = !trail.length;
        list = x.write ?? [];
        picked = 0;
        to.value = list[0] ?? x.word;
        drawList();
        if (!x.write) {
          const found = await suggest(x.word).catch(() => []);
          if (mine !== turn) return;
          x.write = found;
          list = found;
          to.value = list[0] ?? x.word;
          drawList();
        }
        to.select();
      };
      const step = (kind, index, extra) => { trail.push({ kind, index, ...extra }); at = (index + 1) % issues.length; if (seek()) draw(); else finish(); };
      const finish = () => {
        // All done: the dialog closes with what was decided.
        box.dataset.done = '1';
        close('ok');
      };
      const act = (id) => {
        const x = now();
        const index = at;
        if (id === 'change' || id === 'changeAll') {
          const write = to.value;
          const all = id === 'change' ? [index] : issues.map((y, i) => i).filter((i) => open(i) && issues[i].word === x.word);
          for (const i of all) changes.set(i, write);
          step(id, index, { all });
        } else if (id === 'ignore') { past.add(index); step(id, index); }
        else if (id === 'ignoreAll') { ignore.add(x.word); step(id, index, { word: x.word }); }
        else if (id === 'add') { add.add(x.word); step(id, index, { word: x.word }); }
        else if (id === 'back' && trail.length) {
          const last = trail.pop();
          for (const i of last.all ?? []) changes.delete(i);
          if (last.kind === 'ignore') past.delete(last.index);
          if (last.word) { ignore.delete(last.word); add.delete(last.word); }
          at = last.index;
          draw();
        }
      };
      box.addEventListener('click', (event) => {
        const word = event.target.closest('[data-spell-word]');
        if (word) { picked = Number(word.dataset.spellWord); to.value = list[picked]; drawList(); if (event.detail >= 2) act('change'); return; }
        const button = event.target.closest('[data-spell]');
        if (button) act(button.dataset.spell);
      });
      to.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); act('change'); }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && list.length) { event.preventDefault(); picked = (picked + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length; to.value = list[picked]; drawList(); }
      });
      draw();
    },
  });
  return result === 'ok' ? { changes: [...changes].map(([index, write]) => ({ index, to: write })), add: [...add], ignore: [...ignore] } : null;
}
