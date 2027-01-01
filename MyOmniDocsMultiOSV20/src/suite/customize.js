// The user's own shortcut keys and the buttons the user puts on the tool bar. Both are settings
// ({ shortcuts: { command: key or '' }, quickAccess: [commands] }); their windows ask the main window
// (bridge.js) for the list and tell it each change, which works at once.
import { H, desktop } from '../extras/host.js';
import { call, handle } from '../extras/bridge.js';
import { t } from '../i18n.js';
import { escapeHtml, keyLabel } from '../ui/dom.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';
import { usableKey } from './keys.js';

export const MAX_BUTTONS = 12;
const OWN = { sh: 'sheet', sl: 'slide', pdf: 'pdf', dia: 'diagram', md: 'markdown', tex: 'latex' };
/** Where a command belongs: all, word, sheet, slide, pdf, diagram, markdown, latex. */
const placeOf = (id) => OWN[id.split('.')[0]] ?? (WORD_ONLY.has(id) ? 'word' : 'all');
const WORD_ONLY = new Set();
const clash = (a, b) => a === 'all' || b === 'all' || a === b;

/** The keys the commands were made with, and the user's in their place. */
export function applyShortcuts() {
  const own = H.settings().shortcuts ?? {};
  for (const [id, c] of Object.entries(H.commands)) {
    if (c.usualKey === undefined) c.usualKey = c.key ?? '';
    const key = Object.hasOwn(own, id) ? own[id] : c.usualKey;
    if (key) c.key = key; else delete c.key;
  }
  H.shortcutsChanged();
}

const label = (c) => t(c.label).replace(/…$/, '');
function rows() {
  const seen = new Set();
  return Object.entries(H.commands).filter(([, c]) => !c.sameAs && c.icon).map(([id, c]) => ({ id, label: label(c), icon: c.icon, key: c.key ?? '', usual: c.usualKey ?? '', place: placeOf(id) }))
    .filter((r) => { const mark = `${r.label}|${r.icon}|${r.place}`; if (seen.has(mark)) return false; seen.add(mark); return true; })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Gives `key` to a command; another one of the same editor that had it loses it. → the list again */
export function setShortcut(id, key) {
  const own = { ...(H.settings().shortcuts ?? {}) };
  const set = (cid, k) => { if (k === (H.commands[cid].usualKey ?? '')) delete own[cid]; else own[cid] = k; };
  if (!H.commands[id]) return rows();
  if (key) for (const [cid, c] of Object.entries(H.commands)) if (cid !== id && c.key === key && clash(placeOf(cid), placeOf(id))) set(cid, '');
  set(id, key);
  H.updateSettings({ shortcuts: own }, { quiet: true });
  applyShortcuts();
  H.renderAll();
  return rows();
}

export function resetShortcuts() {
  H.updateSettings({ shortcuts: {} }, { quiet: true });
  applyShortcuts();
  H.renderAll();
  return rows();
}

/** The user's buttons, left of the theme button. */
export function quickAccessHtml() {
  const ids = (H.settings().quickAccess ?? []).filter((id) => H.commands[id]);
  if (!ids.length) return '';
  const button = (id) => { const c = H.commands[id]; const name = label(c); return `<button class="tool-button" data-command="${escapeHtml(id)}" title="${escapeHtml(c.key ? `${name} (${keyLabel(c.key)})` : name)}" aria-label="${escapeHtml(name)}">${icon(c.icon)}</button>`; };
  return `<div class="tool-group own-group" role="group" aria-label="${escapeHtml(t('custom.ownButtons'))}">${ids.map(button).join('')}</div><span class="tool-sep" aria-hidden="true"></span>`;
}

export function setButtons(ids) {
  const list = [...new Set(ids)].filter((id) => H.commands[id]).slice(0, MAX_BUTTONS);
  H.updateSettings({ quickAccess: list }, { quiet: true });
  H.renderToolbar();
  H.renderToolbarState();
  return list;
}

export function serve() {
  handle('keys.list', () => rows());
  handle('keys.set', (id, key) => setShortcut(id, key));
  handle('keys.reset', () => resetShortcuts());
  handle('bar.get', () => ({ rows: rows(), chosen: (H.settings().quickAccess ?? []).filter((id) => H.commands[id]) }));
  handle('bar.set', (ids) => setButtons(ids));
}

const SIZE = { width: 780, height: 600 };
export function openKeys() {
  return useWindows() ? runInWindow('customize', { view: 'keys' }, { title: t('cmd.app.keys').replace('…', ''), ...SIZE, fixed: true }) : renderKeys();
}
export function openBar() {
  return useWindows() ? runInWindow('customize', { view: 'bar' }, { title: t('cmd.app.bar').replace('…', ''), ...SIZE, fixed: true }) : renderBar();
}
export const renderCustomize = ({ view }) => (view === 'bar' ? renderBar() : renderKeys());
export const inWindow = desktop;

const PLACE_ICONS = { all: 'layers', word: 'wordFile', sheet: 'sheetFile', slide: 'slideFile', pdf: 'pdfFile', diagram: 'diagramFile', markdown: 'mdFile', latex: 'texFile' };
const match = (r, query) => { const q = query.toLowerCase().replace(/\s+/g, ''); return !q || `${r.label} ${r.id} ${r.key}`.toLowerCase().replace(/\s+/g, '').includes(q); };

export async function renderKeys() {
  let list = await call('keys.list');
  let chosen = null;
  let query = '';
  let caught = '';
  await openDialog({
    id: 'keys', title: t('cmd.app.keys'), icon: 'keysEdit', ...SIZE, className: 'customize-dialog',
    body: `<div class="customize">
      <label class="cmd-search-field">${icon('search')}<input type="text" data-keys-find placeholder="${escapeHtml(t('custom.find'))}" aria-label="${escapeHtml(t('custom.find'))}" autofocus/></label>
      <div class="customize-list" role="listbox" tabindex="0" aria-label="${escapeHtml(t('cmd.app.keys'))}"></div>
      <div class="customize-edit">
        <label>${icon('keyboard')}<span>${escapeHtml(t('custom.newKey'))}</span><input type="text" data-keys-catch readonly placeholder="${escapeHtml(t('custom.press'))}" aria-label="${escapeHtml(t('custom.newKey'))}"/></label>
        <button type="button" class="button primary" data-keys="set">${icon('check')}<span>${escapeHtml(t('custom.assign'))}</span></button>
        <button type="button" class="button" data-keys="none">${icon('clear')}<span>${escapeHtml(t('custom.remove'))}</span></button>
        <button type="button" class="button" data-keys="usual">${icon('undo')}<span>${escapeHtml(t('custom.usual'))}</span></button>
      </div>
      <p class="muted customize-note" role="status" data-keys-note>${escapeHtml(t('custom.keysNote'))}</p></div>`,
    buttons: [{ id: 'reset', label: t('custom.allUsual'), icon: 'refresh', danger: true }, { id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const host = box.querySelector('.customize-list');
      const field = box.querySelector('[data-keys-catch]');
      const note = box.querySelector('[data-keys-note]');
      const draw = () => {
        const shown = list.filter((r) => match(r, query));
        host.innerHTML = shown.map((r) => `<button type="button" role="option" tabindex="-1" aria-selected="${r.id === chosen}" class="customize-row ${r.id === chosen ? 'active' : ''}" data-row="${escapeHtml(r.id)}">${icon(r.icon)}<span class="customize-name">${escapeHtml(r.label)}</span><span class="customize-place">${icon(PLACE_ICONS[r.place], 'icon tiny')}${escapeHtml(t(`custom.place.${r.place}`))}</span><span class="customize-key">${r.key ? `<kbd>${escapeHtml(keyLabel(r.key))}</kbd>` : ''}${r.key !== r.usual ? icon('edit', 'icon tiny') : ''}</span></button>`).join('') || `<p class="muted">${escapeHtml(t('search.none'))}</p>`;
      };
      const say = (text) => { note.textContent = text; };
      const pick = (id) => { chosen = id; draw(); host.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); };
      const apply = async (key) => {
        if (!chosen) { say(t('custom.pickFirst')); return; }
        const had = key ? list.find((r) => r.key === key && r.id !== chosen && clash(r.place, list.find((x) => x.id === chosen).place)) : null;
        list = await call('keys.set', chosen, key);
        caught = ''; field.value = '';
        draw();
        say(had ? t('custom.taken', { name: had.label, key: keyLabel(key) }) : t('custom.done'));
      };
      box.addEventListener('keys-reset', async () => { list = await call('keys.reset'); draw(); say(t('custom.done')); });
      box.querySelector('[data-keys-find]').addEventListener('input', (event) => { query = event.target.value; draw(); });
      host.addEventListener('click', (event) => { const row = event.target.closest('[data-row]'); if (row) { pick(row.dataset.row); field.focus(); } });
      host.addEventListener('keydown', (event) => {
        const shown = list.filter((r) => match(r, query));
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step || !shown.length) return;
        event.preventDefault();
        pick(shown[Math.max(0, Math.min(shown.length - 1, shown.findIndex((r) => r.id === chosen) + step))].id);
      });
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Tab' || event.key === 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        const key = usableKey(event);
        if (key) { caught = key; field.value = keyLabel(key); const used = list.filter((r) => r.key === key && r.id !== chosen); say(used.length ? t('custom.used', { name: used.map((r) => r.label).join(', ') }) : t('custom.free')); }
        else if (event.key === 'Enter' && caught) apply(caught);
        else if (!['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) say(t('custom.needsModifier'));
      });
      box.querySelector('.customize-edit').addEventListener('click', (event) => {
        const act = event.target.closest('[data-keys]')?.dataset.keys;
        if (act === 'set') { if (caught) apply(caught); else say(t('custom.press')); }
        if (act === 'none') apply('');
        if (act === 'usual' && chosen) apply(list.find((r) => r.id === chosen).usual);
      });
      draw();
    },
    onButton: (id, box) => { if (id !== 'reset') return true; box.dispatchEvent(new CustomEvent('keys-reset')); return false; },
  });
}

export async function renderBar() {
  const { rows: list, chosen: first } = await call('bar.get');
  let chosen = [...first];
  let query = '';
  let left = null;
  let right = null;
  const byId = new Map(list.map((r) => [r.id, r]));
  await openDialog({
    id: 'bar', title: t('cmd.app.bar'), icon: 'barEdit', ...SIZE, className: 'customize-dialog',
    body: `<div class="customize customize-two">
      <label class="cmd-search-field">${icon('search')}<input type="text" data-bar-find placeholder="${escapeHtml(t('custom.find'))}" aria-label="${escapeHtml(t('custom.find'))}" autofocus/></label>
      <span class="customize-title">${icon('toolsMenu')}<span>${escapeHtml(t('custom.ownButtons'))}</span><small data-bar-count></small></span>
      <div class="customize-list" data-list="all" role="listbox" aria-label="${escapeHtml(t('custom.allCommands'))}"></div>
      <div class="customize-list" data-list="own" role="listbox" aria-label="${escapeHtml(t('custom.ownButtons'))}"></div>
      <div class="customize-edit"><button type="button" class="button primary" data-bar="add">${icon('plus')}<span>${escapeHtml(t('custom.add'))}</span></button></div>
      <div class="customize-edit"><button type="button" class="button" data-bar="up">${icon('moveUp')}<span>${escapeHtml(t('custom.up'))}</span></button><button type="button" class="button" data-bar="down">${icon('moveDown')}<span>${escapeHtml(t('custom.down'))}</span></button><button type="button" class="button" data-bar="remove">${icon('trash')}<span>${escapeHtml(t('custom.takeOut'))}</span></button></div>
      <p class="muted customize-note" role="status" data-bar-note>${escapeHtml(t('custom.barNote', { n: MAX_BUTTONS }))}</p></div>`,
    buttons: [{ id: 'reset', label: t('custom.barEmpty'), icon: 'refresh', danger: true }, { id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const row = (r, active) => `<button type="button" role="option" aria-selected="${active}" class="customize-row ${active ? 'active' : ''}" data-row="${escapeHtml(r.id)}">${icon(r.icon)}<span class="customize-name">${escapeHtml(r.label)}</span><span class="customize-place">${icon(PLACE_ICONS[r.place], 'icon tiny')}${escapeHtml(t(`custom.place.${r.place}`))}</span></button>`;
      const draw = () => {
        box.querySelector('[data-list="all"]').innerHTML = list.filter((r) => match(r, query) && !chosen.includes(r.id)).map((r) => row(r, r.id === left)).join('');
        box.querySelector('[data-list="own"]').innerHTML = chosen.map((id) => row(byId.get(id), id === right)).join('') || `<p class="muted customize-none">${escapeHtml(t('custom.noButtons'))}</p>`;
        box.querySelector('[data-bar-count]').textContent = `${chosen.length} / ${MAX_BUTTONS}`;
        box.querySelector('[data-bar="add"]').disabled = !left || chosen.length >= MAX_BUTTONS;
        for (const act of ['up', 'down', 'remove']) box.querySelector(`[data-bar="${act}"]`).disabled = !right;
      };
      const save = async () => { chosen = await call('bar.set', chosen); draw(); };
      const add = () => { if (left && chosen.length < MAX_BUTTONS) { chosen.push(left); right = left; left = null; save(); } };
      box.querySelector('[data-bar-find]').addEventListener('input', (event) => { query = event.target.value; draw(); });
      box.addEventListener('bar-reset', () => { chosen = []; right = null; save(); });
      box.querySelector('[data-list="all"]').addEventListener('click', (event) => { const r = event.target.closest('[data-row]'); if (r) { left = r.dataset.row; draw(); } });
      box.querySelector('[data-list="all"]').addEventListener('dblclick', add);
      box.querySelector('[data-list="own"]').addEventListener('click', (event) => { const r = event.target.closest('[data-row]'); if (r) { right = r.dataset.row; draw(); } });
      box.querySelector('.customize').addEventListener('click', (event) => {
        const act = event.target.closest('[data-bar]')?.dataset.bar;
        if (!act) return;
        if (act === 'add') { add(); return; }
        const i = chosen.indexOf(right);
        if (i < 0) return;
        if (act === 'remove') { chosen.splice(i, 1); right = chosen[Math.min(i, chosen.length - 1)] ?? null; }
        const to = act === 'up' ? i - 1 : act === 'down' ? i + 1 : -1;
        if (to >= 0 && to < chosen.length) [chosen[i], chosen[to]] = [chosen[to], chosen[i]];
        save();
      });
      draw();
    },
    onButton: (id, box) => { if (id !== 'reset') return true; box.dispatchEvent(new CustomEvent('bar-reset')); return false; },
  });
}

/** Which commands are the word processor's alone: those of its tables that need a text document. */
export function learnPlaces() {
  const shared = new Set(['new', 'open', 'save', 'saveAs', 'saveAll', 'print', 'exportPdf', 'undo', 'redo', 'cut', 'copy', 'paste', 'pasteText', 'selectAll', 'find', 'replace', 'zoomIn', 'zoomOut', 'zoom100', 'fitWidth', 'fitPage', 'closeTab', 'closeAll', 'home', 'exit', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'theme', 'themeMenu', 'language', 'settings', 'userGuide', 'tutorial', 'shortcuts', 'about', 'newWord', 'newSheet', 'newSlide', 'newPdf', 'newMenu', 'pasteNew', 'recoverDocs', 'focusMode', 'spelling', 'spellcheck', 'findNext', 'findPrev', 'goToPage']);
  for (const id of Object.keys(H.commands)) if (!shared.has(id) && !/^(sh|sl|pdf|dia|diagram|app|ai|macro|collab|cloud|share|dictation)(\.|$)/.test(id)) WORD_ONLY.add(id);
}
