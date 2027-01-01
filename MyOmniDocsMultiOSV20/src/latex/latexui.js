// LaTeX as a kind of document of the program: its commands, menus, bars and panels, and the files it reads and writes.
import { makeDesk } from './desk.js';
import { LatexEditor } from './latexeditor.js';
import { headName, usable } from './commands.js';
import { renderLatexWindow, useHost } from './windows.js';
import { ENGINE } from './settings.js';
import { stepText } from './desk.js';
import { HEADS } from './inserts.js';
import { ask } from './engine.js';
import * as native from './native.js';
import { T } from './i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as esc } from '../ui/dom.js';
import { LATEX_EXT } from '../office/common.js';

export { renderLatexWindow };
/** What a LaTeX document can be saved as: its own kind of text, and what is made of it. */
const TEXTS = [['tex', 'LaTeX', ['tex']], ['ltx', 'LaTeX (ltx)', ['ltx']], ['bib', 'BibTeX', ['bib']], ['sty', 'LaTeX package', ['sty']], ['cls', 'LaTeX class', ['cls']]];
const MADE = [['pdf', 'PDF'], ['docx', 'Word'], ['html', 'HTML'], ['md', 'Markdown'], ['txt', 'Text'], ['zip', 'ZIP']];
const FORMATS = [...TEXTS.map(([id, name, extensions]) => ({ id, name, key: `format.${id}`, extensions })), ...MADE.map(([id, name]) => ({ id, name, key: `format.latex.${id}`, extensions: [id] }))];

const MODS = ['Ctrl', 'Shift', 'Alt'];
/** A key as the program names it: Ctrl, Shift, Alt in this order. */
const keyName = (cmd) => { const first = (cmd.key ?? '').split(' | ')[0].trim(); if (!first) return undefined; const parts = first.split('+'); const mods = MODS.filter((m) => parts.includes(m)); return [...mods, first.slice(parts.filter((p) => MODS.includes(p)).join('+').length + (mods.length ? 1 : 0))].join('+'); };

export function latexKind(office) {
  const desk = makeDesk(office); const tex = () => desk.mode === 'tex';
  const commands = Object.fromEntries(Object.values(desk.commands).map((cmd) => [`tex.${cmd.id}`, { get label() { return cmd.label; }, icon: cmd.icon, key: keyName(cmd), enabled: () => usable(desk, cmd), ...(cmd.checked ? { checked: () => usable(desk, cmd) && Boolean(cmd.checked()) } : {}), run: (anchor) => desk.act(cmd.id, anchor) }]));
  useHost({
    settings: () => desk.settings, update: (patch) => desk.set(patch), notify: (text, kind) => desk.notice(text, kind), formula: (answer) => desk.putFormula(answer),
    engine: async (method, args = {}, bytes = null) => ask(method, args, bytes),
  });

  const menus = () => Object.fromEntries(Object.entries(desk.menus.bar).map(([name, make]) => [name, make()]));
  const p = (list) => list.map((id) => `tex.${id}`);
  const toolbar = [['new', 'open', 'save', 'print'], ['undo', 'redo'], ['cut', 'copy', 'paste', 'find'], p(['build', 'buildStop', 'syncForward', 'preview', 'previewFull', 'previewWindow']), p(['editFormula', 'tidy']), ['zoom']];
  function renderFormatbar(host, h) {
    const sep = '<span class="tool-sep" aria-hidden="true"></span>'; const name = esc(T('제목 단계', 'Heading'));
    host.innerHTML = `<div class="toolbar-inner"><div class="toolbar-left">
      <div class="tool-group format-fields"><select id="tex-head" class="fb-style" data-icon="heading" title="${name}" aria-label="${name}"><option value="">${esc(T('본문', 'Text'))}</option>${HEADS.map((x) => `<option value="${x}">${esc(headName(x))}</option>`).join('')}</select></div>
      ${sep}<div class="tool-group">${h.group(p(['i_bold', 'i_italic', 'i_underline', 'i_mono'])).replace(/^<div[^>]*>|<\/div>$/g, '')}${h.split('tex.colors', false, 'tex.i_color')}</div>
      ${sep}${h.group(p(['i_itemize', 'i_enumerate', 'i_center']))}${sep}${h.group(p(['i_inline', 'i_display', 'i_equation', 'i_align']))}${sep}${h.group(p(['i_frac', 'i_sqrt', 'i_pow', 'i_low', 'i_sum', 'i_int', 'i_pmatrix']))}${sep}${h.group(p(['greek', 'relations', 'arrows']))}
      ${sep}<div class="tool-group">${h.group(p(['i_picture'])).replace(/^<div[^>]*>|<\/div>$/g, '')}${h.split('tex.tableGrid', false, 'tex.i_table')}</div>${sep}${h.group(p(['i_cite', 'i_ref', 'i_label', 'i_footnote', 'i_link', 'i_comment']))}
    </div></div>`;
  }
  const headNow = () => (desk.view ? /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/.exec(desk.view.caret().text)?.[1] ?? '' : '');
  function formatbarState(host) { const el = host.querySelector('#tex-head'); if (!el) return; el.disabled = !tex(); office.setSelect(el, headNow()); }
  function formatbarChange(el) { if (el.id !== 'tex-head' || !tex()) return false; desk.view.heading(el.value); desk.view.focus(); return true; }

  function status() {
    const d = desk.doc; if (!d) return ''; const c = d.view.caret(); const pr = d.project; const list = desk.problems(pr); const errors = list.filter((x) => x.level === 'error').length; const warnings = list.filter((x) => x.level === 'warning').length;
    const item = (glyph, text, title, cmd = '', cls = '') => (cmd ? `<button class="status-item ${cls}" data-command="tex.${cmd}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></button>` : `<span class="status-item ${cls}" title="${esc(title)}">${icon(glyph)}<span>${esc(text)}</span></span>`);
    const main = pr.main(d.path);
    return [
      item('position', T(`${c.line}줄 ${c.column}칸`, `Line ${c.line}, column ${c.column}`), T('줄과 칸 (눌러서 찾아가기)', 'Line and column (press to go to one)'), 'goTo'),
      item(errors ? 'error' : warnings ? 'warning' : 'check', errors || warnings ? `${errors} / ${warnings}` : T('문제 없음', 'No problems'), T(`오류 ${errors}개, 경고 ${warnings}개 — 눌러서 다음 문제로`, `${errors} errors, ${warnings} warnings — press for the next`), 'problemNext', errors ? 'error' : ''),
      pr.busy ? item('hourglass', stepText(pr.step), T('누르면 멈춥니다', 'Press to stop'), 'buildStop', 'modified working') : pr.report && native.desktop ? item('speed', `${ENGINE[pr.report.engine] ?? pr.report.engine} · ${pr.report.seconds.toFixed(1)} s`, T('마지막 조판', 'The last run'), 'showLog') : '',
      main && main !== d.path ? item('star', main, T('이 파일을 조판합니다', 'This file is typeset')) : '',
    ].join('');
  }

  return {
    type: 'latex', desk, commands,
    menuIcons: { edit: 'edit', insert: 'iconInsert', formula: 'equation', table: 'table', typeset: 'typeset', view: 'eye', tools: 'toolsMenu' },
    menus, toolbar, renderFormatbar, formatbarState, formatbarChange,
    renderLeft: desk.panels.draw.left, renderRight: desk.panels.draw.right, renderBottom: desk.panels.draw.bottom,
    onAct: () => {}, onSeg: () => {}, onField: (key, value, el) => desk.panels.field(el),
    status,
    /** Finding is a tab of the left panel. */
    finder: (replace) => desk.find(replace),
    find: async (query, { caseSensitive = false, wholeWord = false, regex = false } = {}) => { desk.finding = { text: query, with: '', case: caseSensitive, word: wholeWord, regex, all: false }; desk.panel('left', 'find'); return desk.panels.search(); },
    replaceAll: (query, words, { caseSensitive = false, wholeWord = false } = {}) => { desk.finding = { text: query, with: words, case: caseSensitive, word: wholeWord, regex: false, all: false }; const list = desk.panels.search(); if (list.length) desk.view.edits(list.map((x) => ({ from: x.from, to: x.to, insert: words }))); return list.length; },
    formats: FORMATS, ownFormats: LATEX_EXT, defaultFormat: 'tex',
    exportCommands: p(['exportPs', 'exportEps', 'exportPng']), fileCommands: ['sep', ...p(['new', 'newFile', 'openFolder', 'openZip'])],
    printPlan: () => desk.printPlan(),
    open: (name, data, path) => desk.open(name, native.fromBase64(data), path),
    saving: (editor, target, how) => desk.saving(editor.doc, target, how),
    ensure: () => desk.ready(),
    hooks: {},
    create: (host, ctx, model) => new LatexEditor(host, ctx, model, desk),
    /** What the windows of the LaTeX editor ask for (dialogwindow.js). */
    called: (what, ...args) => ({ update: () => desk.set(args[0]), formula: () => desk.putFormula(args[0]) })[what]?.(),
  };
}
