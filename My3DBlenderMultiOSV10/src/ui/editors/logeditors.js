// The Console, where lines are run and answered, and the Info editor: what was done, as a list to pick from, copy and do again.
import { LANGUAGES, consoleOf, promptOf } from '../../core/consoleops.js';
import { executeLine } from '../../core/scriptops.js';
import { wordBefore } from '../../core/textbuffer.js';
import { reportText } from '../../core/windowops.js';
import { h } from '../dom.js';
import { headMenus, opRow } from '../headmenus.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { openMenu } from '../menus.js';
import { select } from '../widgets.js';

const LINE_CLASS = { INPUT: 'input', OUTPUT: 'info', INFO: 'report', ERROR: 'error' };

export function createConsole(app, el) {
  const { ctx } = app;
  const c = consoleOf(ctx);
  const log = h('div', { className: 'console-log', dataset: { testid: 'console-log' } });
  const mark = h('span', { className: 'console-prompt' });
  const input = h('input', { spellcheck: false, dataset: { testid: 'console-input' } });
  const root = h('div', { className: 'console', dataset: { testid: 'console' } }, log, h('div', { className: 'console-input' }, mark, input));
  el.append(root);
  let first = null;
  let shown = 0;
  let languagePick = null;
  const sync = () => {
    // Lines only come at the end, unless the list was cleared or is full.
    if (c.lines[0] !== first || c.lines.length < shown) { log.replaceChildren(); shown = 0; }
    if (c.lines.length > shown) { log.append(...c.lines.slice(shown).map((l) => h('div', { className: `log-line ${LINE_CLASS[l.type]}` }, l.text || ' '))); log.scrollTop = log.scrollHeight; }
    first = c.lines[0]; shown = c.lines.length;
    mark.textContent = promptOf(c).trim();
    input.placeholder = c.lines.length > 4 ? '' : c.language === 'PYTHON' ? 'len(bpy.data.objects)' : 'bpy.data.objects.length';
    if (input.value !== c.body) input.value = c.body;
    const [a, b] = [Math.min(c.anchor, c.caret), Math.max(c.anchor, c.caret)];
    if (root.ownerDocument.activeElement === input && (input.selectionStart !== a || input.selectionEnd !== b)) input.setSelectionRange(a, b, c.caret < c.anchor ? 'backward' : 'forward');
    if (languagePick && languagePick.value !== c.language) languagePick.value = c.language;
  };
  const take = () => { c.body = input.value; [c.anchor, c.caret] = input.selectionDirection === 'backward' ? [input.selectionEnd, input.selectionStart] : [input.selectionStart, input.selectionEnd]; const held = root.ownerDocument.getSelection(); c.picked = held && !held.isCollapsed && log.contains(held.anchorNode) ? held.toString() : ''; };
  ctx.runConsoleLine = () => { executeLine(ctx); ctx.history?.push(app.doc, 'Console'); app.updateTitle(); app.invalidate(); };
  const run = (id, props = {}) => { take(); app.op(id, props); c.picked = ''; sync(); input.focus(); };
  const execute = () => { take(); ctx.runConsoleLine(); sync(); };
  if (!c.lines.length && !c.welcomed) { c.welcomed = true; app.op('console.banner'); }
  input.addEventListener('input', () => { take(); c.index = -1; });
  root.ownerDocument.addEventListener('selectionchange', take);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const stop = () => e.preventDefault();
    if (e.key === 'Enter') { stop(); if (e.shiftKey) run('console.clear_line'); else execute(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { stop(); run('console.history_cycle', { reverse: e.key === 'ArrowUp' }); } else if (e.key === 'Tab') { stop(); if (e.shiftKey) run('console.unindent'); else if (!input.value.trim()) run('console.indent'); else run('console.indent_or_autocomplete'); } else if (ctrl && e.key === ' ') { stop(); run('console.autocomplete'); } else if (ctrl && e.shiftKey && e.code === 'KeyC') { stop(); run('console.copy_as_script'); } else if (ctrl && e.code === 'KeyC' && c.picked) { stop(); run('console.copy'); } else if (ctrl && e.code === 'KeyL') { stop(); run('console.clear', { scrollback: true, history: false }); } else if (ctrl && e.code === 'KeyZ') { stop(); if (e.shiftKey) app.redo(); else app.undo(); } else if (e.key === 'F3') { stop(); app.openSearch(); }
  });
  input.addEventListener('paste', (e) => { const s = e.clipboardData?.getData('text') ?? ''; if (!s.includes('\n')) return; e.preventDefault(); take(); const lines = s.replace(/\r/g, '').split('\n'); lines.forEach((line, i) => { c.body = c.body.slice(0, Math.min(c.anchor, c.caret)) + line + c.body.slice(Math.max(c.anchor, c.caret)); c.anchor = c.caret = c.body.length; if (i < lines.length - 1) ctx.runConsoleLine(); }); sync(); });
  log.addEventListener('click', () => { const s = root.ownerDocument.getSelection(); if (!s || s.isCollapsed) input.focus(); });
  const item = (id, props, more = {}) => ({ ...opRow(app, id, props, { run, ...more }), ...(more.testid ? { testid: more.testid } : {}) });
  const menu = () => { take(); const some = c.picked || c.anchor !== c.caret; return [...(some ? [item('console.copy')] : []), item('console.paste'), ...(c.lines.length ? [item('console.copy_as_script')] : []), ...(wordBefore(c.body, c.caret).word ? [item('console.autocomplete')] : []), null, ...(c.lines.length ? [item('console.clear', { scrollback: true, history: false })] : []), ...(c.history.length ? [item('console.clear', { scrollback: false, history: true }, { label: t('Clear History', '명령 기록 지우기'), testid: 'console-clear-history' })] : []), ...(c.body ? [item('console.clear_line')] : [])]; };
  root.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); openMenu(menu(), e.clientX, e.clientY); });
  sync();
  let watch = null;
  return {
    update: sync,
    header(hdr) {
      languagePick = select({ value: c.language, options: [['PYTHON', 'Python'], ['JAVASCRIPT', 'JavaScript']], testid: 'console-language', onChange: (language) => run('console.language', { language }) });
      const head = headMenus('console', [
        ['view', t('View', '보기'), () => [{ label: t('Zoom In', '크게'), icon: 'add', onClick: () => zoom(1) }, { label: t('Zoom Out', '작게'), icon: 'remove', onClick: () => zoom(-1) }, null, item('console.move', { type: 'LINE_BEGIN' }, { label: t('To Line Begin', '줄 처음으로'), icon: 'first', shortcut: 'Home' }), item('console.move', { type: 'LINE_END' }, { label: t('To Line End', '줄 끝으로'), icon: 'last', shortcut: 'End', testid: 'console-line-end' })], 'eye'],
        ['console', t('Console', '콘솔'), () => [item('console.clear', { scrollback: true, history: false }, { shortcut: 'Ctrl+L' }), item('console.clear', { scrollback: false, history: true }, { label: t('Clear History', '명령 기록 지우기'), testid: 'console-clear-history' }), item('console.clear_line'), null, item('console.copy', {}, { shortcut: 'Ctrl+C' }), item('console.copy_as_script', {}, { shortcut: 'Ctrl+Shift+C' }), item('console.paste', {}, { shortcut: 'Ctrl+V' }), null, item('console.history_cycle', { reverse: true }, { label: t('Earlier Command', '이전 명령'), shortcut: '↑', icon: 'up' }), item('console.history_cycle', { reverse: false }, { label: t('Later Command', '다음 명령'), shortcut: '↓', icon: 'down', testid: 'console-later' }), null, item('console.indent'), item('console.unindent'), item('console.autocomplete', {}, { shortcut: 'Tab' }), null, item('console.execute', {}, { run: execute, shortcut: 'Enter' }), item('console.banner')], 'ed-console'],
      ]);
      hdr.append(...head.els, h('span', { className: 'hdr-fill' }), languagePick);
      watch = head.watch(hdr);
    },
    dispose() { take(); watch?.stop(); root.ownerDocument.removeEventListener('selectionchange', take); root.remove(); },
    api: { console: c, languages: LANGUAGES },
  };
  function zoom(d) { const size = Math.max(8, Math.min(24, (app.settings.consoleSize ?? 11) + d)); app.settings.consoleSize = size; app.saveSettings(); root.style.setProperty('--log-size', `${size}px`); }
}

// ─────────────── Info
const KINDS = [['op', 'Operators', '작업', 'tool'], ['info', 'Messages', '알림', 'ed-info'], ['report', 'Reports', '보고', 'ed-text'], ['warning', 'Warnings', '경고', 'shield'], ['error', 'Errors', '오류', 'close']];
const kindOf = (r) => (r.op ? 'op' : KINDS.some(([k]) => k === r.kind) ? r.kind : 'info');
const MAX_SHOWN = 500;

export function createInfo(app, el, area) {
  const state = area.state ??= {};
  state.hidden ??= [];
  const { ctx } = app;
  const root = h('div', { className: 'scroll-y info-log', tabIndex: 0, dataset: { testid: 'info-log' } });
  el.append(root);
  let rows = []; // [{ r, sel, at: its place in the list, el }]
  const update = () => {
    const list = app.logLines;
    const want = [];
    for (let i = list.length - 1; i >= 0 && want.length < MAX_SHOWN; i--) if (!state.hidden.includes(kindOf(list[i]))) want.unshift(i);
    if (want.length === rows.length && want.every((at, k) => rows[k].r === list[at] && rows[k].sel === Boolean(list[at].sel))) { want.forEach((at, k) => { rows[k].at = at; }); return; }
    const low = root.scrollHeight - root.scrollTop - root.clientHeight < 30;
    const held = new Map(rows.map((x) => [x.r, x]));
    rows = want.map((at) => {
      const r = list[at];
      const one = held.get(r) ?? { r, el: h('div', { className: `log-line ${r.op ? 'op' : r.kind}` }, reportText(r)) };
      one.at = at; one.sel = Boolean(r.sel);
      one.el.classList.toggle('sel', one.sel);
      return one;
    });
    root.replaceChildren(...rows.map((x) => x.el));
    if (low) root.scrollTop = root.scrollHeight;
  };
  const rowAt = (y) => rows.find((x) => { const b = x.el.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
  ctx.reportRows = (ymin, ymax) => { const top = root.getBoundingClientRect().top; return rows.filter((x) => { const b = x.el.getBoundingClientRect(); return b.bottom - top > ymin && b.top - top < ymax; }).map((x) => x.at); };
  const run = (id, props = {}) => { app.op(id, props); update(); };
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.offsetX > root.clientWidth) return;
    const hit = rowAt(e.clientY);
    const top = root.getBoundingClientRect().top;
    const from = e.clientY - top;
    let box = null;
    const win = root.ownerDocument.defaultView;
    const move = (m) => {
      const to = m.clientY - top;
      if (!box && Math.abs(to - from) < 5) return;
      box ??= root.appendChild(h('div', { className: 'info-box' }));
      const [a, b] = [Math.min(from, to), Math.max(from, to)];
      box.style.top = `${a + root.scrollTop}px`; box.style.height = `${b - a}px`;
      box.range = [a, b];
    };
    const up = (u) => {
      win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up);
      if (box) { const [ymin, ymax] = box.range; box.remove(); run('info.select_box', { ymin, ymax, mode: u.ctrlKey ? 'SUB' : u.shiftKey ? 'ADD' : 'SET' }); } else if (hit) run('info.select_pick', { report_index: hit.at, extend: u.shiftKey || u.ctrlKey }); else run('info.select_all', { action: 'DESELECT' });
    };
    win.addEventListener('pointermove', move); win.addEventListener('pointerup', up);
  });
  const item = (id, props, more = {}) => ({ ...opRow(app, id, props, { run, ...more }), ...(more.testid ? { testid: more.testid } : {}) });
  const shows = () => KINDS.map(([k, en, ko, name]) => ({ label: t(en, ko), icon: name, checked: !state.hidden.includes(k), testid: `info-show-${k}`, onClick: () => { state.hidden = state.hidden.includes(k) ? state.hidden.filter((x) => x !== k) : [...state.hidden, k]; update(); } }));
  const some = () => app.logLines.some((r) => r.sel);
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    const hit = rowAt(e.clientY);
    if (hit && !hit.r.sel) run('info.select_pick', { report_index: hit.at });
    openMenu([...(some() ? [item('info.report_copy', {}, { shortcut: 'Ctrl+C' }), ...(app.canRun('info.report_replay') ? [item('info.report_replay', {}, { shortcut: 'R' })] : []), item('info.report_delete', {}, { shortcut: 'X' }), null] : []), item('info.select_all', { action: 'SELECT' }, { shortcut: 'A' })], e.clientX, e.clientY);
  });
  update();
  let watch = null;
  return {
    update,
    onKey(e) {
      const ctrl = e.ctrlKey || e.metaKey;
      const id = ctrl ? { KeyC: ['info.report_copy'], KeyI: ['info.select_all', { action: 'INVERT' }] }[e.code] : e.altKey ? { KeyA: ['info.select_all', { action: 'DESELECT' }] }[e.code] : { KeyA: ['info.select_all', { action: 'SELECT' }], KeyX: ['info.report_delete'], Delete: ['info.report_delete'], KeyR: ['info.report_replay'] }[e.code];
      if (!id || !app.canRun(id[0])) return false;
      run(...id);
      return true;
    },
    header(hdr) {
      const head = headMenus('info', [
        ['view', t('View', '보기'), shows, 'eye'],
        ['info', t('Info', '정보'), () => [item('info.select_all', { action: 'SELECT' }, { shortcut: 'A' }), item('info.select_all', { action: 'DESELECT' }, { label: t('Select None', '선택 해제'), icon: 'select-none', shortcut: 'Alt+A', testid: 'info-select-none' }), item('info.select_all', { action: 'INVERT' }, { label: t('Invert Selection', '선택 반전'), icon: 'select-invert', shortcut: 'Ctrl+I', testid: 'info-select-invert' }), null, item('info.report_replay', {}, { shortcut: 'R' }), item('info.report_copy', {}, { shortcut: 'Ctrl+C' }), item('info.report_delete', {}, { shortcut: 'X' })], 'ed-info'],
      ]);
      hdr.append(...head.els, h('span', { className: 'hdr-fill' }), h('button', { type: 'button', className: 'hdr-btn', title: t('Do the picked operators again', '고른 작업을 다시 실행'), dataset: { testid: 'info-replay' }, onClick: () => run('info.report_replay') }, icon('run', 13)));
      watch = head.watch(hdr);
    },
    dispose() { watch?.stop(); root.remove(); },
  };
}
