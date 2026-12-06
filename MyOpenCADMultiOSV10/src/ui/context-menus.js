// Context menus of the main window: every place a right click can land gets a menu that fits it (text boxes,
// document tabs, the model tree, properties, the report and console, the status bar, the toolbar, the start
// page tiles and cards, the spreadsheet / drawing / render / image / chart views …). Commands are listed by id;
// entries that are not commands come from menu-extras.js (each with its own picture).
//
// contextMenuFor(target, ctx) → { header, entries } or null (the 3D view has its own). `entries` are command ids,
// '-' separators, { sub } submenus of commands and { x: '<extra id>', run, disabled?, checked? } extras.
import { MENU_EXTRAS } from './menu-extras.js';

const TEXT_FIELD = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], [contenteditable=""]';

/** Undo … select all for a text box (or a read-only one: copy and select all). */
export function textEntries(field, ctx) {
  const ro = field.readOnly || field.disabled || field.matches?.('[contenteditable="false"]');
  const selected = selectedText(field);
  const value = 'value' in field ? field.value : field.textContent;
  const ed = (fn) => () => { field.focus(); return fn(); };
  return ro
    ? [{ x: 'text.copy', run: ed(() => ctx.copyText(selected || value)), disabled: !(selected || value) }, '-', { x: 'text.selectAll', run: ed(() => selectAllIn(field)) }]
    : [
      { x: 'text.undo', run: ed(() => document.execCommand('undo')) },
      { x: 'text.redo', run: ed(() => document.execCommand('redo')) },
      '-',
      { x: 'text.cut', run: ed(async () => { await ctx.copyText(selected); insertText(field, ''); }), disabled: !selected },
      { x: 'text.copy', run: ed(() => ctx.copyText(selected)), disabled: !selected },
      { x: 'text.paste', run: ed(async () => insertText(field, await ctx.readText())) },
      { x: 'text.delete', run: ed(() => insertText(field, '')), disabled: !selected },
      '-',
      { x: 'text.selectAll', run: ed(() => selectAllIn(field)), disabled: !value },
    ];
}

function selectedText(field) {
  if ('selectionStart' in field && field.selectionStart != null && typeof field.value === 'string') {
    try { return field.value.slice(field.selectionStart, field.selectionEnd); } catch { return ''; }
  }
  const sel = globalThis.getSelection?.();
  return sel && field.contains(sel.anchorNode) ? String(sel) : '';
}

function selectAllIn(field) {
  if (typeof field.select === 'function') return field.select();
  const range = document.createRange();
  range.selectNodeContents(field);
  const sel = globalThis.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  return undefined;
}

/** Replaces the selection of a text box (keeps its undo history where the browser can). */
function insertText(field, text) {
  if (document.execCommand('insertText', false, text) && text) return;
  if (!text && document.execCommand('delete')) return;
  if (typeof field.setRangeText === 'function') {
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

const dirname = (path) => String(path).replace(/[\\/][^\\/]*$/, '');

/** The menu for a right click on `target` (null: no menu of ours, e.g. the 3D canvas has its own). */
export function contextMenuFor(target, ctx) {
  const { tr, state } = ctx;
  const at = (selector) => target.closest(selector);

  // The 3D view opens its own menu (a pick decides it).
  if (at('#viewport-host canvas')) return null;

  // Text boxes: editing entries, then what fits the box.
  const field = at(TEXT_FIELD);
  if (field) {
    const entries = textEntries(field, ctx);
    if (field.matches('[data-console-input]')) entries.push('-', { x: 'console.clear', run: ctx.clearConsole }, 'tools.pythonConsole');
    else if (field.matches('[data-tree-search]')) entries.push('-', { x: 'tree.expandAll', run: ctx.expandAll }, { x: 'tree.collapseAll', run: ctx.collapseAll });
    else if (field.matches('[data-scad-text]')) entries.push('-', 'scad.find', 'scad.gotoLine', 'scad.toggleComment', '-', 'scad.preview', 'scad.render', 'scad.cheatSheet');
    else if (field.matches('[data-scope][data-obj][data-key]')) entries.push('-', ...propEntries(field.closest('.prop-row'), ctx));
    return { header: { icon: 'rename', title: tr('글자', 'Text') }, entries };
  }

  // Center views (spreadsheet, drawing page, render, image, chart, schedule, script editor).
  const view = ctx.centerView();
  if (view?.root?.contains?.(target) || view?.host?.contains?.(target)) {
    const entries = view.contextEntries?.(target, ctx);
    if (entries?.length) return { header: { icon: view.menuIcon ?? 'table', title: ctx.objectLabel(view.name) ?? '' }, entries: [...entries, '-', { x: 'view.back3d', run: ctx.back3d }, { x: 'view.closeView', run: () => ctx.closeView(view.name) }] };
  }

  // Window title area.
  if (at('.app-brand, [data-window-drag], .window-controls')) {
    return { header: { icon: 'cube', title: 'MyOpenCAD' }, entries: ctx.desktop
      ? [{ x: 'window.minimize', run: () => ctx.windowButton('minimize') }, { x: 'window.maximize', run: () => ctx.windowButton('maximize') }, '-', 'help.about', 'std.settings', '-', { x: 'window.close', run: () => ctx.windowButton('close') }]
      : ['help.about', 'std.settings', 'std.language', 'std.theme'] };
  }
  if (at('.title-panel-toggles')) return { header: { icon: 'panelLeft', title: tr('패널', 'Panels') }, entries: ['view.leftPanel', 'view.rightPanel', 'view.bottomPanel', 'view.statusBar'] };
  const menuButton = at('[data-menu]');
  if (menuButton) return { header: { icon: 'menu', title: menuButton.textContent.trim() }, entries: [{ x: 'startTile.run', run: () => ctx.openMenubarMenu(menuButton.dataset.menu) }, '-', 'std.workbench', 'tools.commandSearch', 'help.shortcuts', 'std.settings'] };

  // Toolbar: the command itself, then help to find others.
  const tool = at('#toolbar [data-command], #toolbar [data-flyout-open]');
  if (tool) {
    const id = tool.dataset.command ?? tool.closest('[data-flyout]')?.querySelector('[data-command]')?.dataset.command;
    const flyout = tool.closest('[data-flyout]')?.dataset.flyout;
    const entries = id ? [id] : [];
    if (flyout) entries.push(...ctx.flyoutEntries(flyout));
    entries.push('-', 'tools.commandSearch', 'macro.addButton', 'help.shortcuts');
    return { header: { icon: ctx.commandIcon(id) ?? 'menu', title: ctx.commandName(id) ?? '' }, entries };
  }
  if (at('#toolbar')) return { header: { icon: 'workbench', title: tr('도구 모음', 'Toolbar') }, entries: ['std.workbench', 'tools.commandSearch', 'macro.addButton', '-', 'view.leftPanel', 'view.rightPanel', 'view.bottomPanel', 'view.statusBar'] };

  // Document tabs.
  const docTab = at('[data-doc-tab]');
  if (docTab) {
    const tab = state.docs.find((d) => d.id === docTab.dataset.docTab);
    if (tab) {
      const index = state.docs.indexOf(tab);
      const run = (fn) => async () => { if (state.active !== tab.id) ctx.activate(tab.id); return fn(); };
      return {
        header: { icon: 'fileNew', title: ctx.docName(tab) },
        entries: [
          { x: 'startTile.run', run: run(() => undefined), disabled: state.active === tab.id && !state.showStart },
          '-', 'std.save', 'std.saveAs', 'std.saveCopy', 'std.revert',
          '-', { x: 'tab.rename', run: () => ctx.renameDoc(tab) }, { x: 'file.copyPath', run: () => ctx.copyText(tab.path), disabled: !tab.path }, { x: 'file.reveal', run: () => ctx.reveal(tab.path), disabled: !tab.path || !ctx.desktop },
          '-', { x: 'tab.closeOthers', run: () => ctx.closeTabs(state.docs.filter((d) => d !== tab)), disabled: state.docs.length < 2 },
          { x: 'tab.closeRight', run: () => ctx.closeTabs(state.docs.slice(index + 1)), disabled: index >= state.docs.length - 1 },
          'std.close', 'std.closeAll',
        ].map((e) => (typeof e === 'string' && e !== '-' ? { cmd: e, before: () => ctx.activate(tab.id) } : e)),
      };
    }
  }
  const viewTab = at('[data-view-tab]');
  if (viewTab) {
    const name = viewTab.dataset.viewTab;
    return { header: { icon: 'table', title: name ? ctx.objectLabel(name) ?? name : tr('3D 보기', '3D view') }, entries: name
      ? [{ x: 'startTile.run', run: () => viewTab.click() }, '-', { x: 'view.back3d', run: ctx.back3d }, { x: 'view.closeView', run: () => ctx.closeView(name) }]
      : [{ x: 'view.back3d', run: ctx.back3d }, 'view.fit', 'std.screenshot'] };
  }
  if (at('#tabs')) return { header: { icon: 'closeAll', title: tr('문서', 'Documents') }, entries: ['std.new', 'std.open', 'std.recent', '-', 'window.prev', 'window.next', '-', 'std.saveAll', 'std.closeAll', '-', 'view.startPage'] };

  // Model tree.
  const row = at('[data-tree-obj]');
  if (row) return ctx.objectMenu(row.dataset.treeObj);
  if (at('[data-tree-doc], .tree-scroll, #tree-host')) {
    return { header: { icon: 'tree', title: tr('모델', 'Model') }, entries: [
      'std.paste', 'std.selectAll', 'std.clearSelection', '-', { x: 'tree.expandAll', run: ctx.expandAll }, { x: 'tree.collapseAll', run: ctx.collapseAll },
      '-', 'std.recompute', 'std.forceRecompute', '-', 'tools.dependency', 'tools.listObjects', 'std.projectInfo'] };
  }

  // Sketch relations in the task panel.
  const con = at('.sk-con');
  if (con) {
    const edit = con.querySelector('[data-sk-con-edit]');
    const del = con.querySelector('[data-sk-con-del]');
    return { header: { icon: 'sketch', title: con.querySelector('.sk-con-type')?.textContent ?? '' }, entries: [
      { x: 'obj.task', run: () => edit?.click(), disabled: !edit }, { x: 'text.delete', run: () => del?.click(), disabled: !del }, '-', 'sketch.validate', 'sketch.leave'] };
  }

  // Properties.
  const propRow = at('.prop-row');
  if (propRow) return { header: { icon: 'properties', title: propRow.querySelector('.prop-name')?.textContent ?? '' }, entries: propEntries(propRow, ctx) };
  const group = at('[data-prop-group]');
  if (group) return { header: { icon: 'properties', title: group.textContent.trim() }, entries: [{ x: 'tree.expandAll', run: ctx.expandGroups }, { x: 'tree.collapseAll', run: ctx.collapseGroups }] };

  // Panel tabs and empty panel areas: hide the panel, the other panels.
  const panel = at('#left-panel, #right-panel, #bottom-panel');
  const reportRow = at('.report-row');
  if (at('#report-list, .report-list') || reportRow) {
    const consoleTab = state.bottomTab === 'console';
    const all = () => [...(at('#report-list, .report-list') ?? target).querySelectorAll('.report-row')].map((r) => r.textContent.trim()).join('\n');
    const line = reportRow ? [...reportRow.children].map((c) => c.textContent).join('  ') : '';
    return { header: { icon: consoleTab ? 'console' : 'report', title: consoleTab ? tr('콘솔', 'Console') : tr('보고서', 'Report view') }, entries: [
      { x: 'report.copyLine', run: () => ctx.copyText(line), disabled: !reportRow }, { x: 'report.copyAll', run: () => ctx.copyText(all()), disabled: !state.report.length },
      { x: 'report.save', run: () => ctx.saveLog(all()), disabled: !state.report.length },
      '-', consoleTab ? { x: 'console.clear', run: ctx.clearConsole } : { x: 'report.clear', run: ctx.clearReport },
      '-', consoleTab ? 'tools.pythonConsole' : 'tools.console', { x: 'panel.hide', run: () => ctx.run('view.bottomPanel') }] };
  }
  if (at('#statusbar')) {
    return { header: { icon: 'statusBar', title: tr('상태 표시줄', 'Status bar') }, entries: [
      'tools.units', 'std.workbench', 'std.theme', 'std.language', '-', 'std.clearSelection', 'view.fitSelection', '-', 'std.settings', { x: 'panel.hide', run: () => ctx.run('view.statusBar') }] };
  }
  const panelTab = at('[data-left-tab], [data-prop-tab], [data-bottom-tab]');
  if (panelTab || panel) {
    const side = at('[data-left-tab], #left-panel') ? 'left' : at('[data-bottom-tab], #bottom-panel') ? 'bottom' : 'right';
    const toggle = { left: 'view.leftPanel', right: 'view.rightPanel', bottom: 'view.bottomPanel' }[side];
    return { header: { icon: { left: 'panelLeft', right: 'panelRight', bottom: 'panelBottom' }[side], title: tr('패널', 'Panel') }, entries: [
      ...(panelTab ? [{ x: 'startTile.run', run: () => panelTab.click() }, '-'] : []),
      { x: 'panel.hide', run: () => ctx.run(toggle) }, '-', 'view.leftPanel', 'view.rightPanel', 'view.bottomPanel', 'view.statusBar'] };
  }

  // Start page.
  const start = at('#start-page [data-start]');
  if (start) return startTileMenu(start, ctx);
  if (at('#start-page')) {
    return { header: { icon: 'home', title: tr('시작 화면', 'Start page') }, entries: [
      'std.new', 'std.open', { x: 'startTile.chooseImage', run: () => ctx.startAction('background-image') }, { x: 'startTile.shuffle', run: () => ctx.startAction('shuffle') },
      '-', { x: 'startTile.arrange', run: () => ctx.startAction('arrange') }, { x: 'startTile.settings', run: () => ctx.startAction('start-settings') }, { x: 'startTile.themeSettings', run: () => ctx.startAction('theme-settings') },
      '-', 'view.startPage'] };
  }

  // Anywhere else.
  return { header: { icon: 'cube', title: 'MyOpenCAD' }, entries: ['std.undo', 'std.redo', '-', 'tools.commandSearch', 'std.settings', 'help.guide'] };
}

function propEntries(row, ctx) {
  const name = row?.querySelector('.prop-name')?.textContent?.trim() ?? '';
  const input = row?.querySelector('input, select, textarea');
  const value = input ? (input.type === 'checkbox' ? String(input.checked) : input.value) : row?.querySelector('.prop-value')?.textContent?.trim() ?? '';
  return [
    { x: 'prop.copyValue', run: () => ctx.copyText(value), disabled: !value },
    { x: 'prop.copyName', run: () => ctx.copyText(name), disabled: !name },
    '-', 'std.expression', 'std.placement', 'std.rename',
    '-', { x: 'tree.expandAll', run: ctx.expandGroups }, { x: 'tree.collapseAll', run: ctx.collapseGroups },
  ];
}

function startTileMenu(tile, ctx) {
  const { tr } = ctx;
  const kind = tile.dataset.start;
  const value = tile.dataset.value ?? '';
  const title = tile.querySelector('b')?.textContent ?? tile.title ?? '';
  const act = (k, v = value) => () => ctx.startAction(k, v);
  const card = [ '-', { x: 'startTile.arrange', run: act('arrange') }, { x: 'startTile.settings', run: act('start-settings') }];
  const header = { icon: tile.querySelector('svg')?.dataset.icon ?? 'home', title };
  switch (kind) {
    case 'new-wb':
      return { header, entries: [{ x: 'startTile.newIn', run: act('new-wb') }, '-', 'std.new', 'std.open', ...card] };
    case 'sample':
      return { header, entries: [{ x: 'startTile.openSample', run: act('sample') }, '-', 'help.tutorial', 'help.tutorialDoc', ...card] };
    case 'open-recent':
    case 'remove-recent':
      return { header, entries: [{ x: 'startTile.openRecent', run: act('open-recent') }, '-', { x: 'file.copyPath', run: () => ctx.copyText(value) }, { x: 'file.reveal', run: () => ctx.reveal(value), disabled: !ctx.desktop },
        '-', { x: 'startTile.removeRecent', run: act('remove-recent') }, { x: 'startTile.clearRecent', run: act('clear-recent') }] };
    case 'open-folder':
    case 'remove-folder':
      return { header, entries: [{ x: 'startTile.openFolder', run: act('open-folder') }, '-', { x: 'file.copyPath', run: () => ctx.copyText(value) }, { x: 'file.reveal', run: () => ctx.openFolder(value), disabled: !ctx.desktop },
        '-', { x: 'startTile.removeRecent', run: act('remove-folder') }, { x: 'startTile.clearRecent', run: act('clear-folders') }] };
    case 'animation':
      return { header, entries: [{ x: 'startTile.applyBackground', run: act('animation') }, { x: 'startTile.shuffle', run: act('shuffle') }, { x: 'startTile.chooseImage', run: act('background-image') }, ...card, { x: 'startTile.themeSettings', run: act('theme-settings') }] };
    default:
      return { header, entries: [{ x: 'startTile.run', run: () => tile.click() }, ...card] };
  }
}

/** Turns entries into the menu popup's items and handlers (command ids through `menuItems`). */
export function buildMenu(entries, ctx) {
  const items = [];
  const handlers = {};
  let n = 0;
  for (const e of entries) {
    if (!e) continue;
    if (e === '-') { items.push({ separator: true }); continue; }
    if (typeof e === 'string' || e.sub) { items.push(...ctx.menuItems([e])); continue; }
    if (e.cmd) {
      const [item] = ctx.menuItems([e.cmd]);
      if (!item) continue;
      const id = `custom:cmd:${n++}:${e.cmd}`;
      handlers[id] = async () => { await e.before?.(); return ctx.run(e.cmd); };
      items.push({ ...item, id });
      continue;
    }
    const x = MENU_EXTRAS[e.x];
    if (!x) continue;
    const id = `custom:${e.x}:${n++}`;
    handlers[id] = e.run;
    items.push({ id, label: ctx.L() === 'ko' ? x.ko : x.en, icon: x.icon, disabled: Boolean(e.disabled), checked: e.checked });
  }
  // No separator at the ends or twice in a row.
  const tidy = items.filter((item, i) => !item.separator || (i > 0 && i < items.length - 1 && !items[i + 1].separator));
  return { items: tidy, handlers };
}

export { dirname };
