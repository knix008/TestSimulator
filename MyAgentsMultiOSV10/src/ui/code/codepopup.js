// The `code` popup: a node's JavaScript in an editor window (core/nodes/nodecode.js).
//
//   const result = await popups.open('code', {
//     at, title, nodeName, nodeType, typeLabel, code, defaultCode, on, canToggle, ports: ['out', …],
//   });
//   → { code, on } or null (cancelled)
//
// The editor is a text box over a coloured copy of the text (editing.js), with line numbers, Tab / Shift+Tab,
// Enter that keeps the indentation, Ctrl+/ comments, Ctrl+S or Ctrl+Enter applies, and a syntax check as you type.
import { codeSyntaxError } from '../../../core/nodes/nodecode.js';
import { highlight, position, indent, newline, toggleComment, tidy, insert } from './editing.js';
import './texts.js';
import './code.css';

const HELP = [
  ['input', 'code.name.input', 'input'],
  ['config', 'code.name.config', 'config.'],
  ['builtin()', 'code.name.builtin', 'await builtin()'],
  ['render()', 'code.name.render', 'render("{{ input.text }}")'],
  ['port()', 'code.name.port', 'port("out");'],
  ['vars', 'code.name.vars', 'vars.'],
  ['nodes', 'code.name.nodes', 'nodes['],
  ['trigger', 'code.name.trigger', 'trigger'],
  ['console.log()', 'code.name.log', 'console.log()'],
];
const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20];
const FONT_KEY = 'myagents.code.fontSize';

let code = null; // { at, text, on, error, start, end, scroll }
let bound = false;

export function resetCodePopup() { code = null; }

export function renderCodePopup(api) {
  const { root, P, t, icon, escapeHtml, frame, button, ready } = api;
  const p = P();
  if (!code || code.at !== p.at) code = { at: p.at, text: String(p.code ?? ''), on: p.on !== false, error: null, start: 0, end: 0, scroll: 0, checked: false };
  code.error = codeSyntaxError(code.text);
  const size = fontSize();
  const ports = Array.isArray(p.ports) ? p.ports : [];
  const help = HELP.filter(([name]) => name !== 'port()' || ports.length > 1)
    .map(([name, key, snippet]) => `<button type="button" class="code-chip" data-code-insert="${escapeHtml(snippet)}" title="${escapeHtml(`${t(key)} — ${t('code.helpTip')}`)}"><b>${escapeHtml(name)}</b><span>${escapeHtml(t(key))}</span></button>`).join('');
  const toggle = p.canToggle !== false
    ? `<label class="switch-wrap code-on" title="${escapeHtml(t('code.onTip'))}"><input type="checkbox" data-code-on ${code.on ? 'checked' : ''} aria-label="${escapeHtml(t('code.on'))}" /><span class="switch" aria-hidden="true"></span><span>${escapeHtml(t('code.on'))}</span></label>`
    : '';
  root.innerHTML = frame({
    glyph: 'code', title: t('code.title', { name: p.nodeName ?? '' }),
    body: `<div class="code-window">
      <div class="code-bar">
        <span class="code-type" title="${escapeHtml(p.nodeType ?? '')}">${icon(p.nodeIcon ?? 'code')}<span>${escapeHtml(p.typeLabel ?? p.nodeType ?? '')}</span></span>
        ${toggle}
        <span class="grow"></span>
        <button type="button" class="small-button" data-code-action="reset" title="${escapeHtml(t('code.resetTip'))}">${icon('refresh')}<span>${escapeHtml(t('code.reset'))}</span></button>
        <button type="button" class="small-button" data-code-action="tidy" title="${escapeHtml(t('code.format'))}">${icon('list')}<span>${escapeHtml(t('code.format'))}</span></button>
        <button type="button" class="small-button" data-code-action="check" title="${escapeHtml(t('code.check'))}">${icon('check')}<span>${escapeHtml(t('code.check'))}</span></button>
        <span class="code-size" title="${escapeHtml(t('code.fontSize'))}">
          <button type="button" class="icon-button" data-code-action="smaller" aria-label="${escapeHtml(t('code.fontSize'))} −" ${size <= FONT_SIZES[0] ? 'disabled' : ''}>${icon('minus')}</button>
          <span class="code-size-value">${size}</span>
          <button type="button" class="icon-button" data-code-action="bigger" aria-label="${escapeHtml(t('code.fontSize'))} +" ${size >= FONT_SIZES.at(-1) ? 'disabled' : ''}>${icon('plus')}</button>
        </span>
      </div>
      <div class="code-edit ${code.on || p.canToggle === false ? '' : 'off'}" style="--code-size:${size}px">
        <pre class="code-gutter" aria-hidden="true"></pre>
        <div class="code-area">
          <pre class="code-colour" aria-hidden="true"></pre>
          <textarea class="code-text" data-code-text spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" aria-label="${escapeHtml(t('code.title', { name: p.nodeName ?? '' }))}"></textarea>
        </div>
      </div>
      <div class="code-help"><span class="code-help-label">${icon('plus')}<span>${escapeHtml(t('code.help'))}</span></span>${help}</div>
    </div>`,
    foot: `<span class="code-status" data-code-status></span><span class="code-pos muted" data-code-pos></span><span class="grow"></span>${button('close', t('common.cancel'), 'close')}${button('code-apply', t('code.apply'), 'check', 'primary')}`,
  });
  const area = root.querySelector('[data-code-text]');
  area.value = code.text;
  paint(api);
  if (!bound) { bind(api); bound = true; }
  area.focus();
  area.setSelectionRange(code.start, code.end);
  area.scrollTop = code.scroll;
  syncScroll(root);
  ready();
}

function fontSize() {
  const n = Number(globalThis.localStorage?.getItem(FONT_KEY));
  return FONT_SIZES.includes(n) ? n : 13;
}

/** Redraws the coloured copy, the line numbers and the status (not the text box: the caret stays). */
function paint(api) {
  const { root, t, icon, escapeHtml } = api;
  const area = root.querySelector('[data-code-text]');
  if (!area) return;
  code.text = area.value;
  code.error = codeSyntaxError(code.text);
  root.querySelector('.code-colour').innerHTML = highlight(code.text);
  const pos = position(code.text, area.selectionStart);
  root.querySelector('.code-gutter').textContent = Array.from({ length: pos.lines }, (_, i) => i + 1).join('\n');
  root.querySelector('[data-code-pos]').textContent = t('code.position', pos);
  const status = root.querySelector('[data-code-status]');
  status.className = `code-status ${code.error ? 'danger-text' : 'ok'}`;
  status.innerHTML = code.error ? `${icon('error')}<span title="${escapeHtml(code.error)}">${escapeHtml(t('code.error', { message: code.error }))}</span>` : `${icon('check')}<span>${escapeHtml(t('code.ok'))}</span>`;
  root.querySelector('[data-action="code-apply"]')?.toggleAttribute('disabled', Boolean(code.error) && code.on);
}

function syncScroll(root) {
  const area = root.querySelector('[data-code-text]');
  if (!area) return;
  const colour = root.querySelector('.code-colour');
  colour.style.transform = `translate(${-area.scrollLeft}px, ${-area.scrollTop}px)`;
  root.querySelector('.code-gutter').style.transform = `translateY(${-area.scrollTop}px)`;
  code.scroll = area.scrollTop;
}

function applyEdit(api, area, edit) {
  area.value = edit.text;
  area.setSelectionRange(edit.start, edit.end);
  paint(api);
  syncScroll(api.root);
}

function bind(api) {
  const { root, close, render } = api;
  const area = () => root.querySelector('[data-code-text]');
  const remember = () => { const a = area(); if (a) { code.text = a.value; code.start = a.selectionStart; code.end = a.selectionEnd; code.scroll = a.scrollTop; } };
  const apply = () => {
    remember();
    if (code.error && code.on) { area()?.focus(); return; }
    close({ code: code.text, on: code.on });
  };
  root.addEventListener('input', (event) => { if (event.target.matches('[data-code-text]')) { paint(api); syncScroll(root); } });
  root.addEventListener('scroll', (event) => { if (event.target.matches?.('[data-code-text]')) syncScroll(root); }, true);
  const caret = (event) => { if (event.target.matches?.('[data-code-text]')) { const pos = position(event.target.value, event.target.selectionStart); root.querySelector('[data-code-pos]').textContent = api.t('code.position', pos); } };
  root.addEventListener('keyup', caret);
  root.addEventListener('mouseup', caret);
  root.addEventListener('change', (event) => {
    if (event.target.matches('[data-code-on]')) { remember(); code.on = event.target.checked; render(); }
  });
  root.addEventListener('click', (event) => {
    const el = event.target.closest('[data-code-action], [data-code-insert], [data-action="code-apply"]');
    if (!el || el.disabled) return;
    const a = area();
    if (el.dataset.action === 'code-apply') { apply(); return; }
    if (el.dataset.codeInsert !== undefined) { applyEdit(api, a, insert(a.value, a.selectionStart, a.selectionEnd, el.dataset.codeInsert)); a.focus(); return; }
    const what = el.dataset.codeAction;
    if (what === 'reset') { applyEdit(api, a, { text: String(api.P().defaultCode ?? ''), start: 0, end: 0 }); a.scrollTop = 0; syncScroll(root); a.focus(); }
    if (what === 'tidy') { const pos = a.selectionStart; const text = tidy(a.value); applyEdit(api, a, { text, start: Math.min(pos, text.length), end: Math.min(pos, text.length) }); a.focus(); }
    if (what === 'check') { paint(api); a.focus(); }
    if (what === 'smaller' || what === 'bigger') {
      const i = FONT_SIZES.indexOf(fontSize());
      const next = FONT_SIZES[Math.max(0, Math.min(FONT_SIZES.length - 1, (i < 0 ? 2 : i) + (what === 'bigger' ? 1 : -1)))];
      globalThis.localStorage?.setItem(FONT_KEY, String(next));
      remember();
      render();
    }
  });
  root.addEventListener('keydown', (event) => {
    const a = event.target;
    if (!a.matches?.('[data-code-text]')) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && (event.key === 's' || event.key === 'S' || event.key === 'Enter')) { event.preventDefault(); apply(); return; }
    if (ctrl && event.key === '/') { event.preventDefault(); applyEdit(api, a, toggleComment(a.value, a.selectionStart, a.selectionEnd)); return; }
    if (event.key === 'Tab' && !ctrl && !event.altKey) { event.preventDefault(); applyEdit(api, a, indent(a.value, a.selectionStart, a.selectionEnd, event.shiftKey)); return; }
    if (event.key === 'Enter' && !ctrl && !event.shiftKey && !event.altKey && !event.isComposing) { event.preventDefault(); applyEdit(api, a, newline(a.value, a.selectionStart, a.selectionEnd)); }
  });
}
