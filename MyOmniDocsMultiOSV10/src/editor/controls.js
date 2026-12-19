// Content controls in the editor (fields to fill in): <span class="ctl" data-ctl='{…}'>text</span>. What a
// control is (its kind, prompt, choices, locks) is the JSON of data-ctl, the core's model::Control.
// Here: their markup, how they answer clicks and typing, the way from one to the next, and filling in
// only (a document protected for forms).
//
// While nothing is filled in, the text is the prompt (data-empty). When the caret comes in, the prompt
// becomes a ghost drawn by the style sheet (data-active) and the text one zero-width space, so typing —
// also of Korean letters, composed one by one — starts in an empty field without a change under it.
import { showMenu } from '../ui/menu.js';
import { t, getLanguage } from '../i18n.js';

export const CONTROL_KINDS = ['text', 'rich', 'checkbox', 'dropdown', 'combo', 'date'];
const ZW = '\u200B';
const bare = (el) => el.textContent.replaceAll(ZW, '');

export const ctlOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('.ctl[data-ctl]') ?? null;
export function ctlData(el) { try { const v = JSON.parse(el?.dataset.ctl || 'null'); return v && typeof v === 'object' ? v : { id: '', kind: 'text' }; } catch { return { id: '', kind: 'text' }; } }

/** Changes what a control is (its attributes follow). */
export function setCtl(el, patch) {
  const c = { ...ctlData(el), ...patch };
  for (const [k, v] of Object.entries(c)) if (v === false || v === '' || v === undefined || Array.isArray(v) && !v.length) delete c[k];
  c.id ??= '';
  el.dataset.ctl = JSON.stringify(c);
  el.dataset.kind = c.kind;
  if (c.empty) el.dataset.empty = '1'; else { delete el.dataset.empty; delete el.dataset.active; delete el.dataset.prompt; }
  if (c.title) el.title = c.title; else el.removeAttribute('title');
  return c;
}

export const defaultPrompt = (kind) => t(`control.prompt.${kind}`);

/** An id no control in `root` has. */
export function freshId(root) {
  const used = new Set([...root.querySelectorAll('.ctl[data-ctl]')].map((el) => String(ctlData(el).id)));
  let n = 1;
  while (used.has(String(n))) n += 1;
  return String(n);
}

/** A new control's element. text: what is filled in ('' : empty, its prompt shows). */
export function makeControl(root, control, text = '') {
  const el = document.createElement('span');
  el.className = 'ctl';
  const c = { prompt: control.kind === 'checkbox' ? '' : defaultPrompt(control.kind), ...control, id: freshId(root) };
  if (c.kind === 'checkbox') el.textContent = c.checked ? '☒' : '☐';
  else { c.empty = !text; el.textContent = text || c.prompt; }
  setCtl(el, c);
  return el;
}

// ───────────────────────── dates

const WEEK = { ko: ['일', '월', '화', '수', '목', '금', '토'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };
/** A date ("2026-02-03") in a control's format (yyyy, yy, MM, M, MMM, dd, d, ddd). */
export function dateIn(iso, format = 'yyyy-MM-dd') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const when = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const ko = getLanguage() === 'ko';
  return format.replace(/yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d/g, (p) => ({
    yyyy: m[1], yy: m[1].slice(2), MM: m[2], M: String(Number(m[2])), dd: m[3], d: String(Number(m[3])),
    MMM: when.toLocaleString(ko ? 'ko-KR' : 'en-US', { month: 'short' }), MMMM: when.toLocaleString(ko ? 'ko-KR' : 'en-US', { month: 'long' }),
    ddd: WEEK[ko ? 'ko' : 'en'][when.getDay()], dddd: when.toLocaleString(ko ? 'ko-KR' : 'en-US', { weekday: 'long' }),
  })[p]);
}
export const DATE_PATTERNS = ['yyyy-MM-dd', 'yyyy년 M월 d일', 'yyyy년 M월 d일 ddd요일', 'yyyy.MM.dd', 'MM/dd/yyyy', 'd MMM yyyy', 'MMMM d, yyyy'];

// ───────────────────────── the prompt: text, or a ghost while the caret is in the field

/** The text of an empty control as files keep it: the prompt (also in copies of the page: cleanHtml). */
export function settlePrompts(root) {
  for (const el of root.querySelectorAll('.ctl[data-active]')) {
    const c = ctlData(el);
    delete el.dataset.active;
    delete el.dataset.prompt;
    if (bare(el)) { if (el.textContent.includes(ZW)) stripZero(el); } else el.textContent = c.prompt || defaultPrompt(c.kind);
  }
}
function stripZero(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.includes(ZW)) n.data = n.data.replaceAll(ZW, '');
}

/** The caret is in an empty control: its text gives way to the ghost. */
function enterEmpty(el) {
  const c = ctlData(el);
  el.dataset.prompt = c.prompt || defaultPrompt(c.kind);
  el.dataset.active = '1';
  el.dataset.empty = '1';
  el.textContent = ZW;
  getSelection().setBaseAndExtent(el.firstChild, 1, el.firstChild, 1);
}

// ───────────────────────── editable or not

const typed = (kind) => kind === 'text' || kind === 'rich' || kind === 'combo';
/** Says which controls take the caret. filling: the rest of the document is locked (mode 'forms'). */
export function prepareControls(root, filling = false) {
  for (const el of root.querySelectorAll('.ctl[data-ctl]')) {
    const c = ctlData(el);
    if (!typed(c.kind) || c.lockEdit) el.contentEditable = 'false';
    else if (filling) el.contentEditable = 'true';
    else el.removeAttribute('contenteditable');
    el.tabIndex = -1;
  }
}

/** Puts a value in a control: text, or for a check box true / false. */
export function fillControl(el, value) {
  const c = ctlData(el);
  if (c.kind === 'checkbox') { el.textContent = value ? '☒' : '☐'; setCtl(el, { checked: Boolean(value), empty: false }); return; }
  const text = String(value ?? '');
  el.textContent = text || c.prompt || defaultPrompt(c.kind);
  setCtl(el, { empty: !text });
}

/** Every control of the view that can be filled in, in order. */
export const controlsOf = (view) => [...view.body.querySelectorAll('.ctl[data-ctl]'), ...view.notes.querySelectorAll('.ctl[data-ctl]')];

/** Puts the caret in a control (all of its text chosen), or the focus mark on one that is not typed in. */
export function goToControl(view, el) {
  for (const other of view.flow.querySelectorAll('.ctl.ctl-focus')) other.classList.remove('ctl-focus');
  el.classList.add('ctl-focus');
  const c = ctlData(el);
  const host = el.closest('[contenteditable="true"]');
  host?.focus({ preventScroll: true });
  const range = document.createRange();
  if (typed(c.kind) && !c.lockEdit) range.selectNodeContents(el); else range.selectNode(el);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  if (c.empty && typed(c.kind) && !c.lockEdit) enterEmpty(el);
  const r = el.getBoundingClientRect();
  const box = view.el.getBoundingClientRect();
  if (r.top < box.top + 20 || r.bottom > box.bottom - 20) view.el.scrollTop += r.top - box.top - box.height / 3;
}

/** The next (or previous) control from the caret; null: there is none. */
export function nextControl(view, dir = 1) {
  const list = controlsOf(view).filter((el) => el.getClientRects().length && !ctlData(el).lockEdit);
  if (!list.length) return null;
  const now = view.flow.querySelector('.ctl.ctl-focus');
  const sel = getSelection();
  const at = list.indexOf(ctlOf(sel.focusNode) ?? now);
  if (at >= 0) return list[(at + dir + list.length) % list.length];
  if (!sel.rangeCount || !view.flow.contains(sel.focusNode)) return dir > 0 ? list[0] : list[list.length - 1];
  const after = list.findIndex((el) => sel.focusNode.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (dir > 0) return after < 0 ? list[0] : list[after];
  return list[((after < 0 ? list.length : after) - 1 + list.length) % list.length];
}

// ───────────────────────── clicks, keys and typing

/**
 * Wires a view's controls. ctx: edit(fn) (one undo step, allowed while filling in), changed(type) (typing),
 * askDate(el, control) → "2026-02-03" or null, locked() (notify), filling() and readOnly().
 */
export function wireControls(view, ctx) {
  const roots = [view.body, view.notes];
  const open = (el) => {
    const c = ctlData(el);
    if (c.lockEdit || ctx.readOnly()) return false;
    for (const other of view.flow.querySelectorAll('.ctl.ctl-focus')) other.classList.remove('ctl-focus');
    el.classList.add('ctl-focus');
    if (c.kind === 'checkbox') { ctx.edit(() => fillControl(el, !c.checked)); return true; }
    if (c.kind === 'dropdown' || c.kind === 'combo') {
      const value = c.empty ? '' : bare(el);
      const items = (c.items ?? []).map((item) => ({ label: item, icon: 'controlDrop', checked: item === value, run: () => ctx.edit(() => fillControl(el, item)) }));
      showMenu([...(items.length ? items : [{ label: t('control.noItems'), icon: 'info', disabled: true }]), 'sep', { label: t('control.clear'), icon: 'clearFormat', disabled: Boolean(c.empty), run: () => ctx.edit(() => fillControl(el, '')) }], el, { focus: false });
      return true;
    }
    if (c.kind === 'date') { ctx.askDate(el, c).then((iso) => { if (iso !== null && el.isConnected) ctx.edit(() => fillControl(el, iso ? dateIn(iso, c.format || 'yyyy-MM-dd') : '')); }); return true; }
    return false;
  };

  for (const root of roots) {
    root.addEventListener('click', (event) => {
      const el = ctlOf(event.target);
      if (!el || event.button) return;
      const c = ctlData(el);
      if (c.kind === 'combo') {
        // The arrow at its end opens the list; the rest is typed in.
        const r = el.getClientRects();
        if (r.length && event.clientX < r[r.length - 1].right - 14 * view.zoom) return;
      }
      if (open(el)) event.preventDefault();
    });
    root.addEventListener('beforeinput', (event) => {
      const type = event.inputType;
      if (/^history/.test(type)) return;
      const target = event.getTargetRanges?.()[0];
      const sel = getSelection();
      const [from, to] = target ? [target.startContainer, target.endContainer] : [sel.anchorNode, sel.focusNode];
      // A control that cannot be deleted: nothing that would take it away.
      if (target && !target.collapsed) {
        const range = document.createRange();
        range.setStart(target.startContainer, target.startOffset);
        range.setEnd(target.endContainer, target.endOffset);
        for (const el of root.querySelectorAll('.ctl[data-ctl*="lockDelete"], .ctl[data-ctl*="lockEdit"]')) {
          const c = ctlData(el);
          const inside = el.contains(from) && el.contains(to);
          if (!inside && (c.lockDelete || c.lockEdit) && range.intersectsNode(el)) { event.preventDefault(); ctx.locked(); return; }
        }
      }
      const el = ctlOf(from);
      if (!el || !el.contains(to)) return;
      const c = ctlData(el);
      if (type === 'insertParagraph') { event.preventDefault(); if (c.kind === 'rich') document.execCommand('insertLineBreak'); return; }
      if (type === 'insertLineBreak' && c.kind !== 'rich') { event.preventDefault(); return; }
      if (!/^delete/.test(type)) return;
      const text = bare(el);
      if (!text || el.dataset.active && c.empty) {
        // Nothing is in it: Backspace takes the control itself away.
        event.preventDefault();
        if (c.lockDelete || ctx.filling()) return;
        ctx.edit(() => { const next = document.createRange(); next.setStartBefore(el); next.collapse(true); el.remove(); sel.removeAllRanges(); sel.addRange(next); });
        return;
      }
      const gone = target ? (() => { const r = document.createRange(); r.setStart(target.startContainer, target.startOffset); r.setEnd(target.endContainer, target.endOffset); return r.toString().replaceAll(ZW, ''); })() : sel.toString();
      // The last letter goes: the field is empty again (the browser would drop the element).
      if (gone.length >= text.length) { event.preventDefault(); setCtl(el, { empty: true }); enterEmpty(el); ctx.changed('deleteContent'); }
    });
    root.addEventListener('input', () => {
      const el = ctlOf(getSelection().focusNode);
      if (!el?.dataset.active || !bare(el)) return;
      // (While a letter is being composed its text is left alone; the zero-width space goes on leaving.)
      const c = { ...ctlData(el), empty: undefined };
      delete c.empty;
      el.dataset.ctl = JSON.stringify(c);
      delete el.dataset.empty;
      delete el.dataset.prompt;
    });
    root.addEventListener('keydown', (event) => {
      const el = ctlOf(getSelection().focusNode) ?? null;
      if (!el || event.isComposing) return;
      if ((event.altKey && event.key === 'ArrowDown') || (event.key === ' ' && ctlData(el).kind === 'checkbox')) { if (open(el)) event.preventDefault(); return; }
      if (event.key === 'ArrowRight' && !event.shiftKey && !ctx.filling()) {
        // Out of a control at the very end of its paragraph: a space to go on typing after it.
        const sel = getSelection();
        const r = document.createRange();
        r.selectNodeContents(el);
        r.setStart(sel.focusNode, sel.focusOffset);
        if (r.toString().replaceAll(ZW, '') || el.nextSibling && el.nextSibling.textContent) return;
        event.preventDefault();
        const space = document.createTextNode('\u00A0');
        el.after(space);
        sel.setBaseAndExtent(space, 1, space, 1);
        ctx.changed('insertText');
      }
    });
  }

  // The caret comes into a control, or leaves it.
  const onSelection = () => {
    if (!view.el.isConnected) { document.removeEventListener('selectionchange', onSelection); return; }
    if (view.composing) return;
    const sel = getSelection();
    const inView = sel.rangeCount && view.flow.contains(sel.focusNode);
    const el = inView ? ctlOf(sel.focusNode) : null;
    for (const other of view.flow.querySelectorAll('.ctl[data-active]')) {
      if (other === el) continue;
      const holder = { querySelectorAll: () => [other] };
      settlePrompts(holder);
    }
    if (!inView) return;
    for (const other of view.flow.querySelectorAll('.ctl.ctl-focus')) if (other !== el && sel.isCollapsed) other.classList.remove('ctl-focus');
    if (!el || !sel.isCollapsed && !el.contains(sel.anchorNode)) return;
    const c = ctlData(el);
    if (el.isContentEditable && typed(c.kind)) {
      el.classList.add('ctl-focus');
      if (c.empty && !el.dataset.active) enterEmpty(el);
    }
  };
  document.addEventListener('selectionchange', onSelection);
  return { open };
}
