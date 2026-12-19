// The arguments of a function in a form: a field for each, what it comes to beside it, and the result below.
// For a function just picked from the list, and for the one at the caret (or the first one) of a formula.
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { bodyDialog } from '../office/common.js';
import { pickCells } from './cellpick.js';

const MOST = 127;

/** The arguments a syntax names: { name, optional } each, and how many at the end repeat. */
export function argumentsOf(syntax = '') {
  const body = syntax.slice(syntax.indexOf('(') + 1, syntax.lastIndexOf(')'));
  const args = [];
  let open = false;
  let repeat = 0;
  for (const raw of body.split(',')) {
    let name = raw.trim();
    if (!name) continue;
    if (name.startsWith('[')) open = true;
    const optional = open;
    if (name.endsWith(']')) open = false;
    name = name.replace(/[[\]]/g, '').trim();
    if (/^(\.\.\.|…)$/.test(name)) {
      const n = /(\d*)$/.exec(args.at(-1)?.name ?? '')[1];
      repeat = 1;
      while (n && args.at(-1 - repeat)?.name.endsWith(n)) repeat += 1;
    } else args.push({ name, optional });
  }
  return { args, repeat };
}

/** The call around (or right after) `pos` in a formula: { name, start, end, args: [text] }; end is past its ")". */
export function callAt(text, pos = null) {
  const calls = [];
  const stack = [];
  let quote = '';
  for (let i = 1; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if ('({['.includes(ch)) {
      const m = ch === '(' ? /([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, i)) : null;
      const call = { name: m ? m[1].toUpperCase() : '', start: m ? i - m[1].length : i, from: i + 1, cuts: [], end: text.length, closed: false };
      stack.push(call);
      if (call.name) calls.push(call);
    } else if (')}]'.includes(ch)) {
      const call = stack.pop();
      if (call) { call.end = i + 1; call.closed = true; }
    } else if (ch === ',' && stack.length) stack.at(-1).cuts.push(i);
  }
  const at = pos === null ? calls[0] : calls.filter((c) => pos >= c.start && pos <= c.end).at(-1) ?? null;
  if (!at) return null;
  const edges = [at.from - 1, ...at.cuts, at.closed ? at.end - 1 : at.end];
  const args = edges.slice(1).map((to, i) => text.slice(edges[i] + 1, to).trim());
  return { name: at.name, start: at.start, end: at.end, args: args.length === 1 && !args[0] ? [] : args };
}

/** Asks for the arguments of `info` (an entry of sheet.functions); gives "NAME(…)" or null. */
export function argumentForm({ app, e, info, values = [] }) {
  const { args, repeat } = argumentsOf(info.syntax ?? `${info.name}()`);
  const filled = [...values];
  const nameOf = (i) => {
    if (i < args.length) return args[i];
    if (!repeat) return { name: `${i + 1}`, optional: true };
    const base = args[args.length - repeat + ((i - args.length) % repeat)].name;
    const first = Number(/\d+$/.exec(base)?.[0] ?? 1);
    return { name: `${base.replace(/\d+$/, '')}${first + 1 + Math.floor((i - args.length) / repeat)}`, optional: true };
  };
  // The sheet the formula is on, whatever sheet is on show while pointing.
  const home = e.editSheet ?? e.sheetIndex;
  let rows = Math.max(args.length, filled.length);
  const formula = () => {
    const list = Array.from({ length: rows }, (_, i) => (filled[i] ?? '').trim());
    while (list.length && !list.at(-1)) list.pop();
    return `${info.name}(${list.join(',')})`;
  };
  const value = async (text) => (text ? app.core('sheet.evaluate', { id: e.id, sheet: home, formula: `=${text}` }).catch((error) => ({ d: String(error?.message ?? error), bad: true })) : { d: '' });
  const rowHtml = (i) => {
    const { name, optional } = nameOf(i);
    return `<label class="fa-name${optional ? '' : ' needed'}" for="fa-${i}" title="${escapeHtml(name)}">${escapeHtml(name)}</label><input type="text" id="fa-${i}" data-fa="${i}" value="${escapeHtml(filled[i] ?? '')}" spellcheck="false" autocomplete="off" ${i === 0 ? 'autofocus' : ''}/><button type="button" class="icon-button fa-pick" data-fa-pick="${i}" title="${escapeHtml(t('sheet.m.pickCells'))}" aria-label="${escapeHtml(t('sheet.m.pickCells'))}">${icon('shPickCells')}</button><output data-fa-value="${i}"></output>`;
  };
  // The window leaves the sheet free: a press or a drag there writes the cells into the field with the focus.
  let field = null;
  let done = null;
  const value0 = bodyDialog({
    modeless: true,
    title: `${t('sheet.m.functionArgs')} — ${info.name}`, glyph: 'shFunctionArgs', width: 640,
    body: `<div class="fa-dialog"><p class="fa-about">${escapeHtml(info.description ?? '')}</p><code class="fa-syntax">${escapeHtml(info.syntax ?? info.name)}</code>
      <div class="fa-rows">${args.length ? Array.from({ length: rows }, (_, i) => rowHtml(i)).join('') : `<p class="muted">${escapeHtml(t('sheet.m.noArguments'))}</p>`}</div>
      <div class="fa-result">${icon('shFunction')}<code data-fa="formula"></code><output data-fa="result"></output></div></div>`,
    onMount: (box) => {
      const grid = box.querySelector('.fa-rows');
      let turn = 0;
      const dialog = box.closest('.popup') ?? box;
      field = grid.querySelector('input');
      if (field) done = pickCells(e, () => (field?.isConnected ? field : null));
      e.onClose = () => dialog.querySelector('[data-dialog-button="cancel"]')?.click();
      grid.addEventListener('focusin', (event) => { if (event.target.matches('input')) { field = event.target; e.draw(); } });
      // The button folds the window to its one field, and opens it again.
      grid.addEventListener('click', (event) => {
        const b = event.target.closest('[data-fa-pick]');
        if (!b) return;
        const only = dialog.classList.toggle('fa-folded');
        for (const el of grid.children) el.classList.toggle('fa-only', only && [el.dataset.fa, el.dataset.faPick, el.dataset.faValue, el.getAttribute('for')?.slice(3)].includes(b.dataset.faPick));
        field = grid.querySelector(`input[data-fa="${b.dataset.faPick}"]`);
        field.focus();
      });
      const show = async (i) => {
        const out = grid.querySelector(`[data-fa-value="${i}"]`);
        if (!out) return null;
        const v = await value((filled[i] ?? '').trim());
        out.textContent = v.d ? `= ${v.d}` : '';
        out.title = v.d ?? '';
        return v;
      };
      const total = async () => {
        const mine = (turn += 1);
        const text = formula();
        box.querySelector('[data-fa="formula"]').textContent = `=${text}`;
        const ready = args.every((a, i) => a.optional || (filled[i] ?? '').trim());
        const v = ready ? await value(text) : { d: '' };
        if (mine === turn) box.querySelector('[data-fa="result"]').textContent = v.d ? `= ${v.d}` : '';
      };
      grid.addEventListener('input', (event) => {
        const i = Number(event.target.dataset.fa);
        filled[i] = event.target.value;
        // The last of the repeated ones is in use: room for the next.
        if (repeat && i >= rows - repeat && event.target.value && rows + repeat <= MOST) {
          for (let k = 0; k < repeat; k += 1) grid.insertAdjacentHTML('beforeend', rowHtml(rows + k));
          rows += repeat;
        }
        show(i);
        total();
      });
      grid.addEventListener('change', async (event) => {
        const i = Number(event.target.dataset.fa);
        const text = (filled[i] ?? '').trim();
        // A word that is no name is a text: it gets its quotes.
        if (!text || /["()=<>&!:{}[\]]/.test(text) || /^[\d.+-]/.test(text)) return;
        if ((await value(text)).d !== '#NAME?') return;
        filled[i] = `"${text}"`;
        event.target.value = filled[i];
        show(i);
        total();
      });
      for (let i = 0; i < rows; i += 1) if (filled[i]) show(i);
      total();
    },
    read: (box) => {
      // Enter in the folded window opens it again; the next one takes the formula.
      const folded = box.closest('.fa-folded')?.querySelector('.fa-pick.fa-only');
      if (folded) { folded.click(); return null; }
      return formula();
    },
  });
  return value0.finally(() => { done?.(); e.onClose = null; });
}

/** The form for the function at the caret of the formula being typed, or the first one of the cell's formula. */
export async function functionArguments({ app, e, pick }) {
  if (e.picker) return; // its window is open
  const typing = e.mode !== 'ready';
  const field = typing ? e.rich.where().field : null;
  const { r, c } = e.sel.active;
  const text = typing ? e.input.value : e.cellInput(r, c);
  const pos = typing ? e.rich.where().end : null;
  const call = text.startsWith('=') ? callAt(text, pos) ?? callAt(text) : null;
  if (!call) { await pick(); return; }
  const info = e.functions.find((f) => f.name === call.name) ?? { name: call.name, syntax: `${call.name}(${call.args.map((_, i) => i + 1).join(',')})` };
  const said = await argumentForm({ app, e, info, values: call.args });
  if (!said) return;
  const next = text.slice(0, call.start) + said + text.slice(call.end);
  if (!typing) { e.beginEdit('edit', next); await e.commitEdit(0, 0, { stay: true }); return; }
  e.input.value = next;
  e.bar.value = next;
  field.focus();
  field.setSelectionRange(call.start + said.length, call.start + said.length);
  e.rich.follow();
  e.placeInput();
  e.updateEditAids(field);
  e.draw();
}
