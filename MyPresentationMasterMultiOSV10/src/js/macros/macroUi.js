// package macros: the Developer menu's windows — Macros (list · Run · Step Into · Edit · Create ·
// Delete), the macro editor (code with syntax colours, breakpoints, Run / Stop / Step, Immediate
// window, Locals), Record Macro, Macro Settings (Trust Center), the message bar "Macros have been
// disabled · Enable Content", MsgBox / InputBox and the macro-enabled save prompt.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { openDialog, toast, alertBox } from '../editor/dialogs.js';
import { icon } from '../editor/uiIcons.js';
import { h } from '../editor/controls.js';
import * as H from './macroHost.js';
import { hasMacros, modulesOf, nextModuleName, macroTemplate, removeProcedure, MACRO_NAME, unencodable } from './macroModel.js';
import { listMacros } from './macroRuntime.js';
import { parseModule } from './basicParser.js';

const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));
const btn = (ic, label, onClick, attrs = {}) => {
  const b = h('button', { type: 'button', class: `ibtn mac-btn ${attrs.cls || ''}`, title: attrs.title || label, 'data-mac': attrs.id || '', html: `${icon(ic)}<span>${escapeHtml(label)}</span>` });
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', onClick);
  return b;
};
const stopKeys = (el) => el.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });

// ───────────── MsgBox / InputBox ─────────────
const MB_BUTTONS = {
  0: [['ok', 1]], 1: [['ok', 1], ['cancel', 2]], 2: [['abort', 3], ['retry', 4], ['ignore', 5]], 3: [['yes', 6], ['no', 7], ['cancel', 2]], 4: [['yes', 6], ['no', 7]], 5: [['retry', 4], ['cancel', 2]],
};
const MB_ICON = { 16: 'error', 32: 'help', 48: 'warning', 64: 'info' };
const BTN_ICON = { ok: 'check', cancel: 'close', yes: 'check', no: 'close', abort: 'stop', retry: 'redo', ignore: 'macroStepOver' };
/** BASIC MsgBox(prompt, buttons, title) → vbOK (1) … vbNo (7). */
export function msgBox(prompt, buttons = 0, title = '') {
  const set = MB_BUTTONS[buttons & 7] || MB_BUTTONS[0];
  const ic = MB_ICON[buttons & 0x70] || 'info';
  const def = (buttons & 0x300) >> 8;
  const cancel = set.find(([k]) => k === 'cancel' || k === 'no')?.[1] ?? set[0][1];
  const body = `<div class="dlg-msg-row"><span class="dlg-msg-icon">${icon(ic)}</span><div class="dlg-msg mac-msg">${escapeHtml(String(prompt)).replace(/\r\n|\r|\n/g, '<br>')}</div></div>`;
  return openDialog({
    id: 'mac-msgbox', title: title || 'MySpeechMaster', icon: ic, size: 's', body, closeValue: set.length === 1 ? set[0][1] : cancel,
    buttons: set.map(([k, v], i) => ({ label: t(`mac.btn.${k}`), value: v, primary: i === def, icon: BTN_ICON[k], id: `mac-mb-${k}` })),
  }).result.then((v) => v ?? cancel);
}
/** BASIC InputBox(prompt, title, default) → the text, '' when cancelled. */
export function inputBox(prompt, title = '', def = '') {
  const inp = h('input', { type: 'text', class: 'mac-input' });
  inp.value = def;
  stopKeys(inp);
  const body = form(h('div', { class: 'mac-msg', html: escapeHtml(String(prompt)).replace(/\r\n|\r|\n/g, '<br>') }), inp);
  return openDialog({ id: 'mac-inputbox', title: title || 'MySpeechMaster', icon: 'pen', size: 'm', body, focus: '.mac-input', closeValue: '',
    buttons: [{ label: t('btn.cancel'), value: '', icon: 'close' }, { label: t('btn.ok'), primary: true, icon: 'check', action: () => inp.value }] }).result.then((v) => (v == null ? '' : String(v)));
}

// ───────────── security bar ─────────────
export function syncSecurityBar() {
  const center = document.querySelector('#center');
  let bar = document.querySelector('#macro-bar');
  if (!H.needsBar()) { bar?.remove(); return; }
  if (!bar && center) {
    bar = document.createElement('div');
    bar.id = 'macro-bar';
    bar.className = 'macro-bar';
    bar.setAttribute('role', 'alert');
    const anchor = center.querySelector(':scope > #prot-banner') || center.querySelector(':scope > #doc-tabs-bar');
    if (anchor) anchor.after(bar); else center.prepend(bar);
  }
  if (!bar) return;
  bar.innerHTML = `<span class="macro-bar-ico">${icon('macroShield')}</span><b>${escapeHtml(t('mac.bar.title'))}</b><span class="macro-bar-text">${escapeHtml(t('mac.bar.text'))}</span>`;
  const en = btn('macroEnable', t('mac.bar.enable'), () => { H.enableContent(); syncSecurityBar(); toast(t('mac.enabled'), { kind: 'ok' }); }, { id: 'enable', cls: 'primary macro-bar-enable' });
  const close = h('button', { type: 'button', class: 'macro-bar-close', title: t('btn.close'), html: icon('close') });
  close.addEventListener('click', () => { H.dismissBar(); syncSecurityBar(); });
  bar.append(en, close);
}

let uiWired = false;
/** Wires the security bar and the recording indicator (called once at start-up). */
export function initMacroUi() {
  if (uiWired) return;
  uiWired = true;
  const sync = () => { H.noteDocument(); syncSecurityBar(); };
  store.on('doc', sync);
  store.on('slide', () => { if (!document.querySelector('#macro-bar') && H.needsBar()) sync(); });
  H.bus.on('security', sync);
  H.wireShow();
  settings.on?.('change', sync);
  sync();
}

// ───────────── Macros dialog ─────────────
export async function macrosDialog() {
  if (!store.doc) return null;
  let list = await listMacros(modulesOf(store.doc));
  const nameInp = h('input', { type: 'text', class: 'mac-name', placeholder: t('mac.namePh') });
  stopKeys(nameInp);
  const box = h('div', { class: 'mac-list', role: 'listbox', tabindex: '0' });
  const desc = h('div', { class: 'mac-desc' });
  let sel = null;
  const langSeg = h('div', { class: 'seg mac-lang' });
  let newLang = 'basic';
  for (const [v, label] of [['basic', 'BASIC'], ['js', 'JavaScript']]) {
    const b = h('button', { type: 'button', 'data-lang': v, html: `${icon(v === 'js' ? 'macroModuleJs' : 'macroModuleBasic')}<span>${label}</span>`, title: t(`mac.lang.${v}`) });
    b.addEventListener('click', () => { newLang = v; langSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    if (v === newLang) b.classList.add('on');
    langSeg.appendChild(b);
  }
  const full = (m) => `${m.module}.${m.name}`;
  const fill = () => {
    box.innerHTML = '';
    for (const m of list.filter((x) => x.runnable || x.kind === 'sub' || x.kind === 'function')) {
      const row = h('div', { class: `mac-row${sel && full(sel) === full(m) ? ' on' : ''}`, role: 'option', 'data-macro': full(m), html: `${icon(m.lang === 'js' ? 'macroModuleJs' : 'macroModuleBasic')}<span class="mac-row-name">${escapeHtml(m.name)}</span><span class="mac-row-mod">${escapeHtml(m.module)} · ${m.lang === 'js' ? 'JS' : 'BASIC'}</span>` });
      row.addEventListener('click', () => pick(m));
      row.addEventListener('dblclick', () => { pick(m); runSel(); });
      box.appendChild(row);
    }
    if (!box.childElementCount) box.appendChild(h('div', { class: 'mac-empty', text: t('mac.none') }));
  };
  const pick = (m) => {
    sel = m;
    nameInp.value = m ? m.name : nameInp.value;
    const mod = modulesOf(store.doc).find((x) => x.name === m?.module);
    const lines = mod ? String(mod.source).split(/\r?\n/).slice(m.line, m.line + 4) : [];
    const comment = lines.map((l) => (/^\s*('|\/\/)\s?(.*)$/.exec(l) || [])[2]).filter((x) => x !== undefined);
    desc.textContent = comment.join(' ') || (m ? t('mac.noDesc') : '');
    fill();
  };
  nameInp.addEventListener('input', () => { const v = nameInp.value.trim().toLowerCase(); sel = list.find((m) => m.name.toLowerCase() === v || full(m).toLowerCase() === v) || null; fill(); });
  const ctxRef = {};
  const runSel = async (debug) => {
    const m = sel || list.find((x) => x.name.toLowerCase() === nameInp.value.trim().toLowerCase());
    if (!m) { toast(t('mac.pickFirst'), { kind: 'warn' }); return; }
    if (!m.runnable) { toast(t('mac.needsArgs', { name: m.name }), { kind: 'warn' }); return; }
    ctxRef.ctx?.close(null);
    if (debug) { await editorDialog({ module: m.module, line: m.line, autoStep: full(m) }); return; }
    const r = await H.run(full(m));
    if (r.error && r.error.kind !== 'security') reportError(r.error);
  };
  const create = async () => {
    const name = nameInp.value.trim();
    if (!MACRO_NAME.test(name)) { toast(t('mac.badName'), { kind: 'warn' }); nameInp.focus(); return; }
    if (list.some((m) => m.name.toLowerCase() === name.toLowerCase())) { toast(t('mac.exists', { name }), { kind: 'warn' }); return; }
    const where = addMacro(newLang, name, '');
    ctxRef.ctx?.close(null);
    await editorDialog({ module: where.module, line: where.line + 1 });
  };
  const del = async () => {
    if (!sel) { toast(t('mac.pickFirst'), { kind: 'warn' }); return; }
    const { confirmBox } = await import('../editor/dialogs.js');
    if (!(await confirmBox(t('mac.deleteAsk', { name: sel.name }), { kind: 'warn', buttons: [{ label: t('btn.cancel'), value: false, icon: 'close' }, { label: t('mac.delete'), value: true, primary: true, icon: 'trash' }] }))) return;
    const target = sel;
    store.change(t('mac.delete'), (d) => { const m = d.macros.modules.find((x) => x.name === target.module); if (m) m.source = removeProcedure(m.source, m.lang, target.name); });
    list = await listMacros(modulesOf(store.doc));
    sel = null;
    fill();
  };
  const side = h('div', { class: 'mac-side' },
    btn('macroRun', t('mac.run'), () => runSel(false), { id: 'run', cls: 'primary' }),
    btn('macroStepInto', t('mac.stepInto'), () => runSel(true), { id: 'step' }),
    btn('macroEditor', t('mac.edit'), async () => { const m = sel; ctxRef.ctx?.close(null); await editorDialog(m ? { module: m.module, line: m.line } : {}); }, { id: 'edit' }),
    btn('macroCreate', t('mac.create'), create, { id: 'create' }),
    btn('trash', t('mac.delete'), del, { id: 'delete' }),
  );
  const body = h('div', { class: 'mac-dlg' },
    form(frow(t('mac.name'), nameInp), frow(t('mac.newLang'), langSeg)),
    h('div', { class: 'mac-dlg-main' }, box, side),
    form(frow(t('mac.in'), h('span', { class: 'mac-in', text: store.doc.title || t('untitled') })), frow(t('mac.description'), desc)),
  );
  fill();
  if (list[0]) pick(list.find((m) => m.runnable) || list[0]);
  const ctx = openDialog({ id: 'mac-macros', title: t('mac.macrosTitle'), icon: 'macros', size: 'l', body, focus: '.mac-name', buttons: [{ label: t('btn.close'), value: null, icon: 'close' }] });
  ctxRef.ctx = ctx;
  return ctx;
}

/** Adds an empty macro (Create / Record): to the first module of that language, or a new one. Returns { module, line }. */
export function addMacro(lang, name, description = '', body = null) {
  let where = null;
  store.change(t('mac.create'), (d) => {
    d.macros ||= { modules: [], vbaProject: null, projectName: 'VBAProject', codepage: 1252 };
    let m = d.macros.modules.find((x) => x.lang === lang && x.kind === 'standard');
    if (!m) { m = { name: nextModuleName(d, lang), lang, kind: 'standard', source: lang === 'basic' ? 'Option Explicit\n' : '// JavaScript macros: every top-level function is a macro (Developer › Macros)\n' }; d.macros.modules.push(m); }
    const text = body ?? macroTemplate(lang, name, description);
    const src = m.source.replace(/\s*$/, '');
    const line = src.split('\n').length + 2;
    m.source = `${src}\n\n${text}`;
    where = { module: m.name, line };
  });
  H.markOwn();
  return where;
}

export function reportError(e) {
  if (!e) return;
  alertBox(e.message, { kind: 'error', title: t('mac.errorTitle'), detail: e.line ? t('mac.errorAt', { module: e.module, line: e.line }) : '' });
}

// ───────────── code editor (textarea + colour overlay) ─────────────
const BASIC_KW = new Set('and as boolean byref byval call case const currency date debug declare dim do double each else elseif empty end enum eqv erase error exit explicit false for function get global gosub goto if imp in integer is let like long loop me mod new next not nothing null object on option optional or paramarray preserve private property public redim rem resume return select set single static step stop string sub then to true type typeof until variant wend while with xor'.split(' '));
const JS_KW = new Set('async await break case catch class const continue debugger default delete do else export extends false finally for function if in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield'.split(' '));

export function highlight(code, lang) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const re = lang === 'js'
    ? /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g
    : /('[^\n]*|\brem\b[^\n]*)|("(?:""|[^"\n])*")|(&H[0-9A-Fa-f]+|\b\d+(?:\.\d+)?\b|#[^#\n]+#)|([A-Za-z_][\w]*)/gi;
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    const [tok, com, str, numb, id] = m;
    if (com) out += `<span class="tk-c">${esc(tok)}</span>`;
    else if (str) out += `<span class="tk-s">${esc(tok)}</span>`;
    else if (numb) out += `<span class="tk-n">${esc(tok)}</span>`;
    else if (id) {
      const kw = lang === 'js' ? JS_KW.has(id) : BASIC_KW.has(id.toLowerCase());
      const obj = /^(Application|ActivePresentation|ActiveWindow|SlideShowWindows|Presentations|MsgBox|InputBox|Debug|RGB|console)$/.test(id);
      const k = /^(mso|pp|vb)[A-Z]/.test(id);
      out += kw ? `<span class="tk-k">${esc(tok)}</span>` : obj ? `<span class="tk-o">${esc(tok)}</span>` : k ? `<span class="tk-x">${esc(tok)}</span>` : esc(tok);
    } else out += esc(tok);
    last = re.lastIndex;
  }
  return `${out + esc(code.slice(last))}\n`;
}

function codeEditor({ value, lang, onChange, onGutter }) {
  const wrap = h('div', { class: 'mac-code' });
  const gutter = h('div', { class: 'mac-gutter' });
  const area = h('div', { class: 'mac-area' });
  const pre = h('pre', { class: 'mac-pre', 'aria-hidden': 'true' });
  const marks = h('div', { class: 'mac-marks', 'aria-hidden': 'true' });
  const ta = h('textarea', { class: 'mac-ta', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': t('mac.code') });
  ta.value = value;
  area.append(marks, pre, ta);
  wrap.append(gutter, area);
  const st = { lang, bps: new Set(), cur: 0, err: 0 };
  const lineH = 19;
  const render = () => {
    pre.innerHTML = highlight(ta.value, st.lang);
    const n = ta.value.split('\n').length;
    gutter.innerHTML = '';
    for (let i = 1; i <= n; i++) {
      const g = h('div', { class: `mac-ln${st.bps.has(i) ? ' bp' : ''}${st.cur === i ? ' cur' : ''}${st.err === i ? ' err' : ''}`, 'data-line': i, title: t('mac.toggleBp') }, String(i));
      gutter.appendChild(g);
    }
    marks.innerHTML = '';
    for (const [ln, cls] of [[st.cur, 'cur'], [st.err, 'err'], ...[...st.bps].map((l) => [l, 'bp'])]) if (ln) marks.appendChild(h('div', { class: `mac-mark ${cls}`, style: `top:${(ln - 1) * lineH + 6}px` }));
    sync();
  };
  const sync = () => { pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`; marks.style.transform = `translateY(${-ta.scrollTop}px)`; gutter.scrollTop = ta.scrollTop; };
  ta.addEventListener('scroll', sync);
  ta.addEventListener('input', () => { render(); onChange(ta.value); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return;
    e.stopPropagation();
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const ind = st.lang === 'js' ? '  ' : '    ';
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.setRangeText(ind, s, en, 'end');
      render(); onChange(ta.value);
    } else if (e.key === 'Enter' && !e.ctrlKey) {
      // keep the indentation of the line
      e.preventDefault();
      const s = ta.selectionStart;
      const lineStart = ta.value.lastIndexOf('\n', s - 1) + 1;
      const ind = /^[ \t]*/.exec(ta.value.slice(lineStart, s))[0];
      ta.setRangeText(`\n${ind}`, s, ta.selectionEnd, 'end');
      render(); onChange(ta.value);
    }
  });
  gutter.addEventListener('click', (e) => { const g = e.target.closest('.mac-ln'); if (g) onGutter(Number(g.dataset.line)); });
  render();
  return {
    el: wrap, ta,
    get value() { return ta.value; },
    set(v, lng) { ta.value = v; if (lng) st.lang = lng; render(); },
    setBps(s) { st.bps = new Set(s); render(); },
    setCur(l) { st.cur = l || 0; render(); if (l) this.reveal(l); },
    setErr(l) { st.err = l || 0; render(); if (l) this.reveal(l); },
    reveal(l) { const top = (l - 1) * lineH; if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - 2 * lineH) ta.scrollTop = Math.max(0, top - ta.clientHeight / 3); sync(); },
    caretLine() { return ta.value.slice(0, ta.selectionStart).split('\n').length; },
    gotoLine(l) { const lines = ta.value.split('\n'); const pos = lines.slice(0, Math.max(0, l - 1)).reduce((a, x) => a + x.length + 1, 0); ta.focus(); ta.setSelectionRange(pos, pos); this.reveal(l); },
  };
}

/** The procedure around a line: BASIC Sub / JavaScript top-level function. */
function procAt(mod, line, macros) {
  const own = macros.filter((m) => m.module === mod.name).sort((a, b) => a.line - b.line);
  let hit = null;
  for (const m of own) if (m.line <= line) hit = m;
  return hit;
}

// ───────────── macro editor ─────────────
let editorCtx = null;
export async function editorDialog({ module: modName = null, line = 0, autoStep = null } = {}) {
  if (!store.doc) return null;
  if (editorCtx) { editorCtx.close(null); editorCtx = null; }
  store.doc.macros ||= null;
  if (!modulesOf(store.doc).length) {
    store.change(t('mac.newModule'), (d) => { d.macros = { modules: [{ name: 'Module1', lang: 'basic', kind: 'standard', source: 'Option Explicit\n\nSub Macro1()\n    MsgBox "Hello from " & ActivePresentation.Name\nEnd Sub\n' }], vbaProject: null, projectName: 'VBAProject', codepage: 1252 }; });
    H.markOwn();
  }
  let cur = modulesOf(store.doc).find((m) => m.name === modName) || modulesOf(store.doc)[0];
  const modList = h('div', { class: 'mac-mods', role: 'listbox' });
  const out = h('div', { class: 'mac-out', role: 'log', 'aria-live': 'polite' });
  const immInp = h('input', { type: 'text', class: 'mac-imm-input', placeholder: t('mac.immPh') });
  stopKeys(immInp);
  const locals = h('div', { class: 'mac-locals' });
  const status = h('div', { class: 'mac-status' });
  const langTag = h('span', { class: 'mac-langtag' });
  let saveTimer = null;
  const ed = codeEditor({
    value: cur.source, lang: cur.lang,
    onChange: (v) => {
      clearTimeout(saveTimer);
      const name = cur.name;
      saveTimer = setTimeout(() => saveSource(name, v), 350);
      ed.setErr(0);
    },
    onGutter: (l) => { H.toggleBreakpoint(cur.name, l); ed.setBps(H.getBreakpoints(cur.name)); },
  });
  const saveSource = (name, v) => {
    const m = modulesOf(store.doc).find((x) => x.name === name);
    if (!m || m.source === v) return;
    store.change(t('mac.editSource'), (d) => { const x = d.macros.modules.find((y) => y.name === name); if (x) x.source = v; }, { mergeKey: `macroEdit:${name}` });
    H.markOwn();
  };
  const flush = () => { clearTimeout(saveTimer); saveSource(cur.name, ed.value); };
  const print = (text, cls = '', nl = true) => {
    let last = out.lastElementChild;
    if (!last || last.dataset.open !== '1' || cls) { last = h('div', { class: `mac-out-line ${cls}` }); out.appendChild(last); }
    last.textContent += text;
    last.dataset.open = nl ? '0' : '1';
    while (out.childElementCount > 500) out.firstElementChild.remove();
    out.scrollTop = out.scrollHeight;
  };
  const fillMods = () => {
    modList.innerHTML = '';
    for (const m of modulesOf(store.doc)) {
      const row = h('div', { class: `mac-mod${m.name === cur.name ? ' on' : ''}`, 'data-module': m.name, role: 'option', html: `${icon(m.lang === 'js' ? 'macroModuleJs' : m.kind === 'class' ? 'macroClass' : 'macroModuleBasic')}<span>${escapeHtml(m.name)}</span>` });
      row.title = `${m.name} · ${m.lang === 'js' ? 'JavaScript' : m.kind === 'class' ? t('mac.classModule') : 'BASIC'}`;
      row.addEventListener('click', () => openModule(m.name));
      modList.appendChild(row);
    }
  };
  const openModule = (name, l = 0) => {
    flush();
    cur = modulesOf(store.doc).find((m) => m.name === name) || cur;
    ed.set(cur.source, cur.lang);
    ed.setBps(H.getBreakpoints(cur.name));
    langTag.textContent = cur.lang === 'js' ? 'JavaScript' : 'BASIC';
    langTag.className = `mac-langtag ${cur.lang}`;
    const p = H.runState()?.paused;
    ed.setCur(p && p.module === cur.name ? p.line : 0);
    fillMods();
    if (l) ed.gotoLine(l);
    updateStatus();
  };
  const updateStatus = () => {
    const rs = H.runState();
    const stTxt = !rs ? t('mac.st.ready') : rs.state === 'paused' ? t('mac.st.paused', { module: rs.paused?.module || '', line: rs.paused?.line || 0 }) : rs.state === 'waiting' ? t('mac.st.waiting') : t('mac.st.running', { name: rs.entry || '' });
    status.textContent = `${cur.name} · ${t('mac.st.line', { line: ed.caretLine() })} · ${stTxt}`;
    tb.querySelector('[data-mac=stop]').disabled = !rs;
    for (const k of ['over', 'out']) tb.querySelector(`[data-mac=${k}]`).disabled = !(rs && rs.state === 'paused');
    tb.querySelector('[data-mac=run]').querySelector('span').textContent = rs && rs.state === 'paused' ? t('mac.continue') : t('mac.run');
  };
  const entryAtCaret = async () => {
    const macros = await listMacros(modulesOf(store.doc));
    const p = procAt(cur, ed.caretLine(), macros);
    if (p && p.runnable) return `${p.module}.${p.name}`;
    const any = macros.find((m) => m.module === cur.name && m.runnable) || macros.find((m) => m.runnable);
    return any ? `${any.module}.${any.name}` : null;
  };
  const start = async (debugMode, forced = null) => {
    flush();
    const rs = H.runState();
    if (rs?.state === 'paused') { H.debugAction(debugMode === 'step' ? 'step' : 'continue'); return; }
    if (rs) return;
    const entry = forced || await entryAtCaret();
    if (!entry) { print(t('mac.noRunnable'), 'warn'); return; }
    ed.setErr(0);
    print(`▶ ${entry}`, 'info');
    const r = await H.run(entry, { debug: debugMode || H.getBreakpoints(cur.name).size || [...modulesOf(store.doc)].some((m) => H.getBreakpoints(m.name).size) ? { mode: debugMode || 'run' } : null });
    ed.setCur(0);
    if (r.error) {
      print(`✖ ${r.error.message}${r.error.line ? ` (${r.error.module}, ${t('mac.st.line', { line: r.error.line })})` : ''}`, 'err');
      if (r.error.module && r.error.module !== cur.name && modulesOf(store.doc).some((m) => m.name === r.error.module)) openModule(r.error.module);
      if (r.error.line && r.error.module === cur.name) ed.setErr(r.error.line);
    } else if (r.stopped) print(t('mac.stopped'), 'warn');
    else if (r.ok) print(t('mac.done'), 'ok');
    locals.innerHTML = '';
    updateStatus();
  };
  const compile = () => {
    flush();
    if (cur.lang === 'js') {
      try { new (async () => {}).constructor(cur.source); print(t('mac.compileOk', { name: cur.name }), 'ok'); ed.setErr(0); } catch (e) { print(`✖ ${e.message}`, 'err'); }
      return;
    }
    try { parseModule(cur.source, cur.name); print(t('mac.compileOk', { name: cur.name }), 'ok'); ed.setErr(0); } catch (e) { print(`✖ ${e.message} (${t('mac.st.line', { line: e.line })})`, 'err'); ed.setErr(e.line); }
    const bad = unencodable(cur.source, store.doc.macros?.codepage || 1252);
    if (bad.length) print(t('mac.codepageWarn', { chars: bad.slice(0, 10).join(' '), cp: store.doc.macros?.codepage || 1252 }), 'warn');
  };
  const addModule = (lang, kind = 'standard') => {
    flush();
    let name;
    store.change(t('mac.newModule'), (d) => {
      d.macros ||= { modules: [], vbaProject: null, projectName: 'VBAProject', codepage: 1252 };
      name = nextModuleName(d, lang, kind);
      if (kind === 'class') { d.macros.modules.push({ name, lang: 'basic', kind: 'class', source: `Option Explicit

Private mValue As Variant

Private Sub Class_Initialize()
End Sub

Public Property Get Value() As Variant
    Value = mValue
End Property

Public Property Let Value(ByVal v As Variant)
    mValue = v
End Property
` }); return; }
      d.macros.modules.push({ name, lang, kind: 'standard', source: lang === 'js' ? `// ${name}: every top-level function is a macro\n\nasync function ${name}Macro() {\n  await MsgBox('Hello from ' + ActivePresentation.Name);\n}\n` : `Option Explicit\n\nSub ${name}Macro()\n    MsgBox "Hello from " & ActivePresentation.Name\nEnd Sub\n` });
    });
    H.markOwn();
    openModule(name);
  };
  const renameModule = async () => {
    const { promptBox } = await import('../editor/dialogs.js');
    const v = await promptBox(t('mac.moduleName'), cur.name, { title: t('mac.renameModule'), icon: 'macroRename' });
    if (!v || v === cur.name) return;
    if (!MACRO_NAME.test(v) || modulesOf(store.doc).some((m) => m.name.toLowerCase() === v.toLowerCase())) { toast(t('mac.badName'), { kind: 'warn' }); return; }
    flush();
    const old = cur.name;
    store.change(t('mac.renameModule'), (d) => { const m = d.macros.modules.find((x) => x.name === old); if (m) m.name = v; });
    openModule(v);
  };
  const deleteModule = async () => {
    const { confirmBox } = await import('../editor/dialogs.js');
    if (!(await confirmBox(t('mac.deleteModuleAsk', { name: cur.name }), { kind: 'warn', buttons: [{ label: t('btn.cancel'), value: false, icon: 'close' }, { label: t('mac.deleteModule'), value: true, primary: true, icon: 'trash' }] }))) return;
    const old = cur.name;
    store.change(t('mac.deleteModule'), (d) => { d.macros.modules = d.macros.modules.filter((x) => x.name !== old); });
    if (!modulesOf(store.doc).length) { ctx.close(null); return; }
    openModule(modulesOf(store.doc)[0].name);
  };
  const tb = h('div', { class: 'mac-toolbar', role: 'toolbar' },
    btn('macroRun', t('mac.run'), () => start(null), { id: 'run', title: `${t('mac.run')} (F5)` }),
    btn('macroStepInto', t('mac.stepInto'), () => start('step'), { id: 'step', title: `${t('mac.stepInto')} (F8)` }),
    btn('macroStepOver', t('mac.stepOver'), () => H.debugAction('over'), { id: 'over', title: `${t('mac.stepOver')} (Shift+F8)` }),
    btn('macroStepOut', t('mac.stepOut'), () => H.debugAction('out'), { id: 'out', title: `${t('mac.stepOut')} (Ctrl+Shift+F8)` }),
    btn('macroStop', t('mac.stop'), () => { if (H.runState()?.state === 'paused') H.debugAction('stop'); else H.stop(); }, { id: 'stop', title: t('mac.stop') }),
    h('span', { class: 'mac-sep' }),
    btn('macroBreakpoint', t('mac.toggleBp'), () => { H.toggleBreakpoint(cur.name, ed.caretLine()); ed.setBps(H.getBreakpoints(cur.name)); }, { id: 'bp', title: `${t('mac.toggleBp')} (F9)` }),
    btn('macroClearBp', t('mac.clearBp'), () => { H.clearBreakpoints(); ed.setBps([]); }, { id: 'clearbp' }),
    btn('macroCompile', t('mac.compile'), compile, { id: 'compile' }),
    h('span', { class: 'mac-sep' }),
    btn('macroModuleBasic', t('mac.addBasic'), () => addModule('basic'), { id: 'addbasic' }),
    btn('macroClass', t('mac.addClass'), () => addModule('basic', 'class'), { id: 'addclass' }),
    btn('macroModuleJs', t('mac.addJs'), () => addModule('js'), { id: 'addjs' }),
    btn('macroRename', t('mac.renameModule'), renameModule, { id: 'rename' }),
    btn('trash', t('mac.deleteModule'), deleteModule, { id: 'delmod' }),
  );
  const immTabs = h('div', { class: 'mac-btabs' }, h('span', { class: 'mac-btab on', html: `${icon('macroImmediate')}<span>${escapeHtml(t('mac.immediate'))}</span>` }), h('span', { class: 'mac-btab', html: `${icon('macroLocals')}<span>${escapeHtml(t('mac.locals'))}</span>` }));
  const bottom = h('div', { class: 'mac-bottom' },
    h('div', { class: 'mac-imm' }, h('div', { class: 'mac-pane-title', html: `${icon('macroImmediate')}<span>${escapeHtml(t('mac.immediate'))}</span>` }), out, immInp),
    h('div', { class: 'mac-loc' }, h('div', { class: 'mac-pane-title', html: `${icon('macroLocals')}<span>${escapeHtml(t('mac.locals'))}</span>` }), locals));
  void immTabs;
  const body = h('div', { class: 'mac-editor' }, tb, h('div', { class: 'mac-main' }, h('div', { class: 'mac-left' }, h('div', { class: 'mac-pane-title', html: `${icon('macroProject')}<span>${escapeHtml(store.doc.macros?.projectName || 'VBAProject')}</span>` }), modList), h('div', { class: 'mac-center' }, h('div', { class: 'mac-code-head' }, langTag), ed.el)), bottom, status);
  immInp.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const text = immInp.value.trim();
    if (!text) return;
    immInp.value = '';
    print(text, 'cmd');
    flush();
    if (H.runState()?.state === 'paused') { const r = await H.evalWhilePaused(text); if (r?.error) print(`✖ ${r.error}`, 'err'); return; }
    if (H.isRunning()) { print(t('mac.busy'), 'warn'); return; }
    const r = await H.run(null, { immediate: text, lang: cur.lang });
    if (r.error) print(`✖ ${r.error.message}`, 'err');
  });
  // keys of a BASIC editor
  body.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'F5') { e.preventDefault(); e.stopPropagation(); start(null); }
    else if (k === 'F8' && e.ctrlKey && e.shiftKey) { e.preventDefault(); e.stopPropagation(); H.debugAction('out'); }
    else if (k === 'F8' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); H.debugAction('over'); }
    else if (k === 'F8') { e.preventDefault(); e.stopPropagation(); start('step'); }
    else if (k === 'F9') { e.preventDefault(); e.stopPropagation(); H.toggleBreakpoint(cur.name, ed.caretLine()); ed.setBps(H.getBreakpoints(cur.name)); }
  }, true);
  ed.ta.addEventListener('keyup', () => updateStatus());
  ed.ta.addEventListener('click', () => updateStatus());
  const offs = [
    H.bus.on?.('print', (p) => print(p.text, '', p.nl !== false)),
    H.bus.on?.('paused', (p) => {
      if (p.module !== cur.name && modulesOf(store.doc).some((m) => m.name === p.module)) openModule(p.module);
      ed.setCur(p.line);
      locals.innerHTML = '';
      for (const v of p.locals || []) locals.appendChild(h('div', { class: 'mac-local' }, h('span', { class: 'mac-local-n', text: v.name }), h('span', { class: 'mac-local-v', text: v.value }), h('span', { class: 'mac-local-t', text: v.type })));
      if (!(p.locals || []).length) locals.appendChild(h('div', { class: 'mac-empty', text: t('mac.noLocals') }));
      updateStatus();
    }),
    H.bus.on?.('state', () => { if (!H.runState()?.paused) ed.setCur(0); updateStatus(); }),
  ];
  const ctx = openDialog({
    id: 'mac-editor', title: t('mac.editorTitle'), icon: 'macroEditor', size: 'xxl', className: 'mac-editor-box', body,
    buttons: [{ label: t('btn.close'), value: null, icon: 'close', primary: true }],
    onClose: () => { flush(); for (const o of offs) { try { if (typeof o === 'function') o(); } catch { /* */ } } editorCtx = null; },
    enterSubmits: false,
  });
  editorCtx = ctx;
  openModule(cur.name, line);
  if (autoStep) setTimeout(() => start('step', autoStep), 120);
  return ctx;
}

// ───────────── Macro Settings (Trust Center) ─────────────
export function securityDialog() {
  let level = H.securityLevel();
  const radios = h('div', { class: 'mac-sec-levels' });
  for (const lv of H.SECURITY_LEVELS) {
    const inp = h('input', { type: 'radio', name: 'mac-sec', value: lv });
    inp.checked = lv === level;
    inp.addEventListener('change', () => { if (inp.checked) level = lv; });
    radios.appendChild(h('label', { class: 'dlg-check mac-sec-level', 'data-level': lv }, inp, h('span', { html: `${icon(lv === 'enableAll' ? 'warning' : lv === 'disableAll' ? 'macroShield' : 'macroEnable')}<span>${escapeHtml(t(`mac.sec.${lv}`))}</span>` })));
  }
  const limit = h('input', { type: 'number', min: '1', max: '3600', step: '1', class: 'mac-limit' });
  limit.value = String(H.timeLimit());
  stopKeys(limit);
  const count = h('span', { class: 'mac-trusted-count', text: t('mac.sec.trustedCount', { n: H.trustedDocs().length }) });
  const clear = btn('trash', t('mac.sec.clearTrusted'), () => { H.clearTrusted(); count.textContent = t('mac.sec.trustedCount', { n: 0 }); }, { id: 'cleartrusted' });
  const trustNow = btn('macroEnable', t('mac.sec.trustThis'), () => { H.enableContent(); count.textContent = t('mac.sec.trustedCount', { n: H.trustedDocs().length }); syncSecurityBar(); }, { id: 'trustthis' });
  if (!store.doc || !hasMacros(store.doc)) trustNow.disabled = true;
  const body = form(
    frow(t('mac.sec.level'), radios),
    frow(t('mac.sec.limit'), limit, h('span', { class: 'mac-unit', text: t('mac.sec.seconds') })),
    frow(t('mac.sec.trusted'), count, clear),
    frow('', trustNow),
    frow(t('mac.sec.sandbox'), h('span', { class: 'mac-sandbox', text: t('mac.sec.sandboxText') })),
  );
  return openDialog({ id: 'mac-security', title: t('mac.sec.title'), icon: 'macroShield', size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('btn.ok'), primary: true, icon: 'check', action: () => {
      settings.set('macroSecurity', level);
      settings.set('macroTimeLimit', Math.max(1, Math.min(3600, Number(limit.value) || 30)));
      H.bus.emit('security');
    } },
  ] });
}

// ───────────── Record Macro ─────────────
export async function recordDialog() {
  if (!store.doc) return null;
  const rec = await import('./macroRecorder.js');
  if (rec.isRecording()) { rec.stopRecording(); return null; }
  const existing = await listMacros(modulesOf(store.doc));
  let n = 1;
  while (existing.some((m) => m.name.toLowerCase() === `macro${n}`)) n++;
  const name = h('input', { type: 'text', class: 'mac-rec-name' });
  name.value = `Macro${n}`;
  const descr = h('input', { type: 'text', class: 'mac-rec-desc' });
  for (const i of [name, descr]) stopKeys(i);
  let lang = 'basic';
  const seg = h('div', { class: 'seg mac-lang' });
  for (const [v, label] of [['basic', 'BASIC'], ['js', 'JavaScript']]) {
    const b = h('button', { type: 'button', 'data-lang': v, html: `${icon(v === 'js' ? 'macroModuleJs' : 'macroModuleBasic')}<span>${label}</span>` });
    if (v === lang) b.classList.add('on');
    b.addEventListener('click', () => { lang = v; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    seg.appendChild(b);
  }
  const body = form(frow(t('mac.name'), name), frow(t('mac.rec.lang'), seg), frow(t('mac.in'), h('span', { text: store.doc.title || t('untitled') })), frow(t('mac.description'), descr));
  return openDialog({ id: 'mac-record', title: t('mac.rec.title'), icon: 'macroRecord', size: 'm', body, focus: '.mac-rec-name', buttons: [
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('mac.rec.start'), primary: true, icon: 'macroRecord', action: () => {
      const v = name.value.trim();
      if (!MACRO_NAME.test(v) || existing.some((m) => m.name.toLowerCase() === v.toLowerCase())) { toast(t('mac.badName'), { kind: 'warn' }); return false; }
      rec.startRecording({ name: v, lang, description: descr.value.trim() });
      return true;
    } },
  ] });
}

// ───────────── save formats ─────────────
const MACRO_FREE = new Set(['pptx', 'ppsx', 'potx', 'odp', 'ppt']);
const MACRO_OF = { pptx: 'pptm', ppsx: 'ppsm', potx: 'potm', odp: 'pptm', ppt: 'pptm' };
/** The prompt when a deck with macros is saved in a macro-free format. Resolves the format to
 *  save (the macro-enabled one, or the same one without macros) or null (cancelled). */
export async function macroSaveCheck(format) {
  if (!MACRO_FREE.has(format) || !hasMacros(store.doc)) return format;
  const r = await openDialog({ id: 'mac-savecheck', title: 'MySpeechMaster', icon: 'warning', size: 'm',
    body: `<div class="dlg-msg-row"><span class="dlg-msg-icon">${icon('warning')}</span><div><div class="dlg-msg">${escapeHtml(t('mac.save.ask'))}</div><ul class="mac-save-list"><li>${escapeHtml(t('mac.save.project'))}</li></ul><div class="dlg-hint">${escapeHtml(t('mac.save.hint'))}</div></div></div>`,
    closeValue: null,
    buttons: [
      { label: t('btn.cancel'), value: null, icon: 'close', left: true },
      { label: t('mac.save.asMacro', { ext: MACRO_OF[format] }), value: 'macro', icon: 'fmtPptm', id: 'mac-save-macro' },
      { label: t('mac.save.without'), value: 'without', primary: true, icon: 'check', id: 'mac-save-without' },
    ] }).result;
  if (r === 'macro') return MACRO_OF[format];
  if (r === 'without') return format;
  return null;
}
