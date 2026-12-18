// Insert → Symbol: a window of its own (desktop: an OS window; browser: a dialog) with every group of
// special characters and emoji, a search box, a large preview with the code point, the characters
// picked so far (a click adds one, a double click inserts it at once) and the history of inserted
// symbols (domain/symbolhistory.js, shared with the Insert tab). Resolves with the text to insert.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { SYMBOL_GROUPS, EMOJI_GROUPS, graphemes } from './insertpanel.js';
import { loadHistory, pushHistory, clearHistory } from '../domain/symbolhistory.js';

export const SYMBOL_SIZE = { width: 760, height: 600 };
const ALL = [...SYMBOL_GROUPS.map(([id, chars]) => ['symbols', id, chars]), ...EMOJI_GROUPS.map(([id, chars]) => ['emoji', id, chars])];

/** U+XXXX for each code point of a symbol. */
export const codeOf = (ch) => [...ch].filter((c) => c !== '‍' && c !== '️').map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

/** Opens the Symbol window; the text to insert, or null. */
export async function openSymbols() {
  const result = useWindows() ? await runInWindow('symbols', {}, { title: t('symbols.title'), ...SYMBOL_SIZE, fixed: true }) : await renderSymbols();
  return typeof result === 'string' && result ? result : null;
}

export async function renderSymbols() {
  let group = 'recent';
  let query = '';
  let picked = [];
  let current = '';
  let history = loadHistory();
  if (!history.length) group = 'symbols.common';
  let answer = null;

  const groupName = (kind, id) => t(`insert.${kind}.${id}`);
  const listOf = () => {
    const q = query.trim().toLowerCase();
    if (q) {
      const hits = [];
      for (const [kind, id, chars] of ALL) {
        const name = groupName(kind, id).toLowerCase();
        for (const ch of graphemes(chars)) if (ch === q || name.includes(q) || id.includes(q) || codeOf(ch).toLowerCase().includes(q)) hits.push(ch);
      }
      return [...new Set(hits)];
    }
    if (group === 'recent') return history;
    const [kind, id] = group.split('.');
    return graphemes(ALL.find(([k, g]) => k === kind && g === id)?.[2] ?? '');
  };
  const nav = () => `<button type="button" class="sym-group ${group === 'recent' ? 'on' : ''}" data-sym-group="recent">${icon('history')}<span>${escapeHtml(t('insert.recent'))}</span><small>${history.length}</small></button>
    <h4>${icon('symbol')}<span>${escapeHtml(t('insert.kind.symbols'))}</span></h4>
    ${SYMBOL_GROUPS.map(([id, chars]) => `<button type="button" class="sym-group ${group === `symbols.${id}` ? 'on' : ''}" data-sym-group="symbols.${id}"><span class="sym-sample">${escapeHtml(graphemes(chars)[0])}</span><span>${escapeHtml(groupName('symbols', id))}</span></button>`).join('')}
    <h4>${icon('emoji')}<span>${escapeHtml(t('insert.kind.emoji'))}</span></h4>
    ${EMOJI_GROUPS.map(([id, chars]) => `<button type="button" class="sym-group ${group === `emoji.${id}` ? 'on' : ''}" data-sym-group="emoji.${id}"><span class="sym-sample">${escapeHtml(graphemes(chars)[0])}</span><span>${escapeHtml(groupName('emoji', id))}</span></button>`).join('')}`;
  const grid = () => {
    const list = listOf();
    if (!list.length) return `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t(group === 'recent' && !query ? 'symbols.noHistory' : 'insert.none'))}</span></div>`;
    return `<div class="sym-grid">${list.map((ch) => `<button type="button" class="sym-cell ${ch === current ? 'on' : ''}" data-sym="${escapeHtml(ch)}" title="${escapeHtml(`${ch}  ${codeOf(ch)}`)}">${escapeHtml(ch)}</button>`).join('')}</div>`;
  };
  const preview = () => `<div class="sym-big">${escapeHtml(current || ' ')}</div><div class="sym-code">${escapeHtml(current ? codeOf(current) : t('symbols.pickOne'))}</div>`;
  const pickedHtml = () => `<span class="sym-picked-text" aria-live="polite">${picked.length ? escapeHtml(picked.join('')) : `<span class="muted">${escapeHtml(t('symbols.pickedEmpty'))}</span>`}</span>`;

  const draw = (box, parts = ['nav', 'grid', 'preview', 'picked']) => {
    if (parts.includes('nav')) box.querySelector('.sym-nav').innerHTML = nav();
    if (parts.includes('grid')) box.querySelector('.sym-main').innerHTML = grid();
    if (parts.includes('preview')) box.querySelector('.sym-preview').innerHTML = preview();
    if (parts.includes('picked')) {
      box.querySelector('.sym-picked').innerHTML = pickedHtml();
      box.querySelector('[data-dialog-button="insert"]').disabled = !picked.length && !current;
    }
  };
  const remember = (chars) => { history = pushHistory(chars); };

  const result = await openDialog({
    id: 'symbols', title: t('symbols.title'), icon: 'symbol', width: SYMBOL_SIZE.width, height: SYMBOL_SIZE.height, className: 'symbol-dialog',
    body: `<div class="sym-layout">
        <nav class="sym-nav" aria-label="${escapeHtml(t('symbols.groups'))}">${nav()}</nav>
        <section class="sym-center">
          <label class="sym-search nav-field">${icon('search')}<input type="search" data-sym-query placeholder="${escapeHtml(t('symbols.search'))}" aria-label="${escapeHtml(t('symbols.search'))}" spellcheck="false"/></label>
          <div class="sym-main">${grid()}</div>
        </section>
        <aside class="sym-side">
          <div class="sym-preview">${preview()}</div>
          <div class="sym-side-title">${icon('edit')}<span>${escapeHtml(t('symbols.picked'))}</span></div>
          <div class="sym-picked">${pickedHtml()}</div>
          <div class="sym-side-buttons">
            <button type="button" class="small-button" data-sym-action="back" title="${escapeHtml(t('symbols.backspace'))}">${icon('undo')}<span>${escapeHtml(t('symbols.backspace'))}</span></button>
            <button type="button" class="small-button" data-sym-action="clear" title="${escapeHtml(t('symbols.clear'))}">${icon('close')}<span>${escapeHtml(t('symbols.clear'))}</span></button>
          </div>
          <p class="sym-hint">${icon('info')}<span>${escapeHtml(t('symbols.hint'))}</span></p>
          <button type="button" class="small-button sym-forget" data-sym-action="forget" title="${escapeHtml(t('symbols.clearHistory'))}">${icon('trash')}<span>${escapeHtml(t('symbols.clearHistory'))}</span></button>
        </aside>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'insert', label: t('symbols.insert'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      draw(box, ['picked']);
      box.addEventListener('click', (event) => {
        const g = event.target.closest('[data-sym-group]');
        if (g) { group = g.dataset.symGroup; query = ''; box.querySelector('[data-sym-query]').value = ''; draw(box, ['nav', 'grid']); return; }
        const cell = event.target.closest('[data-sym]');
        if (cell) {
          current = cell.dataset.sym;
          picked.push(current);
          box.querySelectorAll('.sym-cell.on').forEach((el) => el.classList.remove('on'));
          cell.classList.add('on');
          draw(box, ['preview', 'picked']);
          return;
        }
        const action = event.target.closest('[data-sym-action]')?.dataset.symAction;
        if (action === 'back') { picked.pop(); draw(box, ['picked']); }
        else if (action === 'clear') { picked = []; draw(box, ['picked']); }
        else if (action === 'forget') { clearHistory(); history = []; draw(box, ['nav', 'grid']); }
      });
      // A double click inserts that symbol at once (its first click was added to the picked ones).
      box.addEventListener('dblclick', (event) => {
        const cell = event.target.closest('[data-sym]');
        if (!cell) return;
        // The two clicks before the double click each added the symbol: it goes in once.
        for (let i = 0; i < 2 && picked[picked.length - 1] === cell.dataset.sym; i++) picked.pop();
        const text = [...picked, cell.dataset.sym];
        remember(text);
        answer = text.join('');
        close('insert');
      });
      box.addEventListener('input', (event) => {
        if (!event.target.matches('[data-sym-query]')) return;
        query = event.target.value;
        draw(box, ['grid']);
      });
    },
    onButton: (id) => {
      if (id !== 'insert') return true;
      const text = picked.length ? picked : current ? [current] : [];
      if (!text.length) return false;
      remember(text);
      answer = text.join('');
      return true;
    },
  });
  return result === 'insert' ? answer : null;
}
