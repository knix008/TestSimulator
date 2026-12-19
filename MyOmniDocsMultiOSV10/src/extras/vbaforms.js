// User forms of VBA macros on the screen. The macro host (crates/vbahost/src/forms) says which forms
// are shown and what their controls look like; this draws them as windows over the document and tells
// what the user does: { state: { control: {text, value, listindex, picked, selstart, sellength} },
// events: [{ control, event, args }], focus, close }.
//
// One window a form; a control's element stays the same while the form is open and takes only what
// changed, so the caret in a text box is not lost. Sizes come in points.
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

const PX = 96 / 72;
const px = (points) => `${Math.round(Number(points ?? 0) * PX * 10) / 10}px`;
const TYPED = new Set(['TextBox', 'ComboBox']);

const open = new Map(); // form id → window

/** The form windows on the screen (tests). */
export const formWindows = () => [...open.values()];

/**
 * Draws the forms of `list`, takes away the others. act(id, what): the user did something; the runner
 * keeps it until the macro can hear it.
 */
export function showForms(list, act) {
  const ids = new Set(list.map((f) => f.id));
  for (const [id, w] of open) if (!ids.has(id)) { w.close(); open.delete(id); }
  for (const form of list) {
    let w = open.get(form.id);
    if (!w) { w = new FormWindow(form, act); open.set(form.id, w); } else w.act = act;
    w.take(form);
  }
}

export const closeForms = () => showForms([], null);

/** The macro waits for this form: it comes to the front. */
export function waitFor(id) {
  for (const w of open.values()) w.el.classList.toggle('vba-form-front', w.id === id);
}

const shift = (event) => (event.shiftKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.altKey ? 4 : 0);

/** Draws the controls of a form into `body`: the windows here, and the form designer (vbadesign.js). */
export class FormDrawing {
  constructor(body) {
    this.body = body;
    this.controls = new Map(); // id → { el, spec }
    this.dirty = {};
  }

  /** The form itself and its controls; → the controls in the order of the Tab key, holders first. */
  draw(form) {
    this.form = form;
    this.specs = new Map(form.controls.map((c) => [c.id, c]));
    const main = form.controls[0];
    Object.assign(this.body.style, { width: px(main.width), height: px(main.height), background: main.backcolor ?? '', color: main.forecolor ?? '' });
    if (main.picture) this.body.style.background = `${main.backcolor ?? ''} url("${main.picture}") 0 0 / ${['auto', '100% 100%', '', 'contain'][main.picturesizemode ?? 0] || 'auto'} no-repeat`;
    for (const [id, c] of this.controls) if (!this.specs.has(id)) { c.el.remove(); this.controls.delete(id); }
    // Containers before what lies in them; then in the order of the Tab key.
    const order = form.controls.slice(1).sort((a, b) => this.depth(a) - this.depth(b) || (a.tabindex ?? 0) - (b.tabindex ?? 0));
    for (const c of order) this.put(c);
    // What comes later in the form's list lies in front (ZOrder changes that list).
    form.controls.forEach((c, i) => { const el = this.controls.get(c.id)?.el; if (el) el.style.zIndex = String(i); });
    this.bars(main, this.body);
    return order;
  }

  /** The scroll bars of a form, a frame or a page: how far it goes and where it stands. */
  bars(c, box) {
    const bars = Number(c.scrollbars ?? 0);
    box.style.overflowX = bars & 1 ? (c.keepscrollbarsvisible ? 'scroll' : 'auto') : 'hidden';
    box.style.overflowY = bars & 2 ? (c.keepscrollbarsvisible ? 'scroll' : 'auto') : 'hidden';
    let end = box.querySelector(':scope > .vba-extent');
    const far = [Number(c.scrollwidth ?? 0), Number(c.scrollheight ?? 0)];
    if (bars && (far[0] > 0 || far[1] > 0)) {
      if (!end) { end = document.createElement('div'); end.className = 'vba-extent'; box.prepend(end); }
      Object.assign(end.style, { width: px(far[0]), height: px(far[1]) });
    } else end?.remove();
    const at = [Number(c.scrollleft ?? 0) * PX, Number(c.scrolltop ?? 0) * PX];
    if (Math.abs(box.scrollLeft - at[0]) > 1) box.scrollLeft = at[0];
    if (Math.abs(box.scrollTop - at[1]) > 1) box.scrollTop = at[1];
  }

  depth(c) { let n = 0; for (let p = c.parent; p; p = this.specs.get(p)?.parent) n += 1; return n; }

  /** The element that takes the keys of a control. */
  field(id) { return this.controls.get(id)?.el.querySelector('[data-vba-field]') ?? null; }

  /** Makes or changes a control's element. */
  put(c) {
    let have = this.controls.get(c.id);
    if (!have) {
      const el = document.createElement('div');
      el.className = `vba-control vba-${c.kind.toLowerCase()}`;
      el.dataset.vbaControl = String(c.id);
      el.dataset.name = c.name;
      have = { el, spec: null };
      this.controls.set(c.id, have);
      el.innerHTML = this.inner(c);
    }
    const { el } = have;
    const same = have.spec && JSON.stringify(have.spec) === JSON.stringify(c);
    const holder = (c.parent ? this.controls.get(c.parent)?.el.querySelector(':scope > .vba-inside') : null) ?? this.body;
    if (el.parentElement !== holder) holder.appendChild(el);
    if (same) return;
    have.spec = c;
    const page = c.kind === 'Page';
    const parent = this.specs.get(c.parent);
    const font = c.font ?? {};
    Object.assign(el.style, page ? { inset: '0' } : { left: px(c.left), top: px(c.top), width: px(c.width), height: px(c.height) });
    Object.assign(el.style, {
      color: c.forecolor ?? '',
      background: c.backstyle === 0 ? 'transparent' : /Button$/.test(c.kind) && c.kind !== 'OptionButton' ? '' : c.backcolor ?? '',
      font: `${font.italic ? 'italic ' : ''}${font.bold ? '700 ' : ''}${(font.size || 8.25) * PX}px ${font.name ? `"${font.name}", ` : ''}system-ui, sans-serif`,
      textDecoration: [font.underline && 'underline', font.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
      textAlign: ['', 'left', 'center', 'right'][c.textalign ?? 0] || '',
      border: c.borderstyle === 1 ? `1px solid ${c.bordercolor ?? 'currentColor'}` : '',
    });
    el.hidden = c.visible === false || (page && parent?.kind === 'MultiPage' && this.pagesOf(parent.id).findIndex((p) => p.id === c.id) !== Number(parent.value ?? 0));
    el.title = c.controltiptext ?? '';
    el.classList.toggle('vba-flat', c.specialeffect === 0);
    const field = this.field(c.id);
    const inside = c.kind === 'Frame' || page || c.kind === 'MultiPage';
    if (field && !inside) {
      field.disabled = c.enabled === false;
      field.tabIndex = c.tabstop === false ? -1 : 0;
    }
    el.classList.toggle('vba-off', c.enabled === false);
    if (c.kind === 'CommandButton' || c.kind === 'ToggleButton') field.style.background = c.backstyle === 0 ? 'transparent' : c.backcolor ?? '';
    this.fill(c, el, field);
  }

  pagesOf(id) { return this.form.controls.filter((x) => x.parent === id && x.kind === 'Page').sort((a, b) => (a.index ?? 0) - (b.index ?? 0)); }

  /** A caption with its Alt letter underlined. */
  caption(c) {
    const text = String(c.caption ?? '');
    const at = c.accelerator ? text.toLowerCase().indexOf(String(c.accelerator)[0].toLowerCase()) : -1;
    return at < 0 ? escapeHtml(text) : `${escapeHtml(text.slice(0, at))}<u>${escapeHtml(text[at])}</u>${escapeHtml(text.slice(at + 1))}`;
  }

  inner(c) {
    const label = (key) => `title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}"`;
    switch (c.kind) {
      case 'TextBox': return c.multiline ? '<textarea data-vba-field spellcheck="false"></textarea>' : `<input type="${c.passwordchar ? 'password' : 'text'}" data-vba-field spellcheck="false" autocomplete="off"/>`;
      case 'CommandButton': return '<button type="button" class="button" data-vba-field><span class="vba-text"></span></button>';
      case 'ToggleButton': return '<button type="button" class="button" data-vba-field aria-pressed="false"><span class="vba-text"></span></button>';
      case 'CheckBox': case 'OptionButton': return `<label><input type="${c.kind === 'CheckBox' ? 'checkbox' : 'radio'}" data-vba-field/><span class="vba-text"></span></label>`;
      case 'ListBox': return '<div class="vba-rows" data-vba-field role="listbox" tabindex="0"></div>';
      case 'ComboBox': return `<input type="text" data-vba-field spellcheck="false" autocomplete="off" role="combobox"/><button type="button" class="vba-drop" tabindex="-1" ${label('macro.vba.openList')}>${icon('chevronDown')}</button><div class="vba-rows vba-list" role="listbox" hidden></div>`;
      case 'Frame': return '<span class="vba-legend"></span><div class="vba-inside"></div>';
      case 'MultiPage': return '<div class="vba-tabs" role="tablist" data-vba-field tabindex="0"></div><div class="vba-inside vba-pages"></div>';
      case 'TabStrip': return '<div class="vba-tabs" role="tablist" data-vba-field tabindex="0"></div>';
      case 'Page': return '<div class="vba-inside"></div>';
      case 'ScrollBar': return '<input type="range" data-vba-field/>';
      case 'SpinButton': return `<button type="button" data-spin="1" data-vba-field ${label('macro.vba.up')}>${icon('chevronUp')}</button><button type="button" data-spin="-1" tabindex="-1" ${label('macro.vba.down')}>${icon('chevronDown')}</button>`;
      case 'Label': return '<span class="vba-text"></span>';
      case 'Image': return '';
      default: return `<span class="vba-text">${escapeHtml(c.name)}</span>`;
    }
  }

  fill(c, el, field) {
    const text = el.querySelector(':scope > .vba-text, :scope > * > .vba-text');
    if (text && 'caption' in c) text.innerHTML = `${c.picture ? `<img src="${escapeHtml(c.picture)}" alt=""/>` : ''}${this.caption(c)}`;
    el.classList.toggle('vba-nowrap', c.wordwrap === false);
    const busy = this.dirty[c.id] !== undefined; // typed on in the meantime: the user's text counts
    switch (c.kind) {
      case 'TextBox': case 'ComboBox': {
        if (!busy && field.value !== (c.text ?? '')) {
          field.value = c.text ?? '';
          if (document.activeElement === field && c.selstart !== undefined) field.setSelectionRange(c.selstart, c.selstart + (c.sellength ?? 0));
        }
        field.readOnly = Boolean(c.locked) || (c.kind === 'ComboBox' && c.style === 2);
        if (c.maxlength > 0) field.maxLength = c.maxlength; else field.removeAttribute('maxlength');
        field.style.textAlign = el.style.textAlign;
        if (c.multiline) field.style.whiteSpace = c.wordwrap === false ? 'pre' : 'pre-wrap';
        if (c.kind === 'ComboBox') this.rows(c, el.querySelector('.vba-rows'));
        break;
      }
      case 'ListBox': this.rows(c, field); break;
      case 'CheckBox': case 'OptionButton':
        field.checked = c.value === true;
        field.indeterminate = c.value === null && Boolean(c.triplestate);
        el.classList.toggle('vba-left-text', c.alignment === 0);
        break;
      case 'ToggleButton': field.setAttribute('aria-pressed', String(c.value === true)); break;
      case 'Frame': el.querySelector('.vba-legend').innerHTML = this.caption(c); this.bars(c, el.querySelector(':scope > .vba-inside')); break;
      case 'Page': this.bars(c, el.querySelector(':scope > .vba-inside')); break;
      case 'MultiPage': case 'TabStrip': {
        const tabs = c.kind === 'TabStrip' ? (c.tabs ?? []).map((name) => escapeHtml(name)) : this.pagesOf(c.id).map((p) => this.caption(p));
        field.innerHTML = tabs.map((name, i) => `<button type="button" role="tab" tabindex="-1" data-vba-tab="${i}" aria-selected="${i === Number(c.value ?? 0)}">${name}</button>`).join('');
        field.hidden = c.style === 2;
        break;
      }
      case 'ScrollBar': {
        const [min, max] = [Number(c.min ?? 0), Number(c.max ?? 100)];
        Object.assign(field, { min: String(Math.min(min, max)), max: String(Math.max(min, max)), step: String(c.smallchange || 1) });
        field.value = String(c.value ?? 0);
        field.classList.toggle('vba-upright', c.orientation === 0 || (c.orientation !== 1 && Number(c.height) > Number(c.width)));
        field.style.direction = max < min ? 'rtl' : '';
        break;
      }
      case 'SpinButton': el.classList.toggle('vba-flat-spin', c.orientation === 1 || (c.orientation !== 0 && Number(c.width) > Number(c.height))); break;
      case 'Image': Object.assign(el.style, { backgroundImage: c.picture ? `url("${c.picture}")` : '', backgroundSize: ['auto', '100% 100%', '', 'contain'][c.picturesizemode ?? 0] || 'auto', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }); break;
      default:
    }
  }

  /** The rows of a list, its columns as wide as they are set. */
  rows(c, box) {
    const widths = String(c.columnwidths ?? '').split(';').map((w) => w.trim()).map((w) => (w === '' ? null : parseFloat(w)));
    const cols = Math.max(1, Number(c.columncount ?? 1));
    const cells = (row) => Array.from({ length: cols }, (_, i) => (widths[i] === 0 ? '' : `<span style="${widths[i] ? `flex:none;width:${px(widths[i])}` : 'flex:1'}">${escapeHtml(String(row[i] ?? ''))}</span>`)).join('');
    const html = (c.rows ?? []).map((row, i) => `<div role="option" data-row="${i}" aria-selected="${c.kind === 'ListBox' && c.multiselect ? Boolean(c.picked?.[i]) : i === c.listindex}">${cells(row)}</div>`).join('');
    if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
    if (!box.hidden) box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
}

class FormWindow extends FormDrawing {
  constructor(form, act) {
    super(null);
    this.id = form.id;
    this.act = act;
    this.done = 0; // the last deed done here
    this.entered = null;
    this.edited = new Set(); // changed since the focus came
    this.el = document.createElement('section');
    this.el.className = 'popup vba-form';
    this.el.dataset.vbaForm = form.name;
    this.el.setAttribute('role', 'dialog');
    this.el.innerHTML = `<header class="popup-head"><h2>${icon('macroVba')}<span class="vba-form-title"></span></h2><button type="button" class="window-button" data-vba-close title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">${icon('winClose')}</button></header><div class="vba-form-body"></div>`;
    document.body.appendChild(this.el);
    this.body = this.el.querySelector('.vba-form-body');
    this.wire();
  }

  close() { this.el.remove(); }

  /** A new picture of the form from the host. */
  take(form) {
    if (this.version === form.version) return;
    const first = this.version === undefined;
    this.version = form.version;
    this.heard = new Set(form.handlers ?? []);
    const main = form.controls[0];
    this.el.querySelector('.vba-form-title').textContent = main.caption ?? form.name;
    this.el.setAttribute('aria-label', main.caption || form.name);
    const order = this.draw(form);
    if (first) this.place(main);
    const takesFocus = (c) => c.visible !== false && c.enabled !== false && c.tabstop !== false && !['Label', 'Image', 'Frame', 'Page'].includes(c.kind);
    const focus = form.focus ?? (first ? order.find(takesFocus)?.id : null);
    if (focus !== null && focus !== undefined && (first || form.focus !== this.entered)) {
      this.quiet = true;
      this.field(focus)?.focus({ preventScroll: true });
      this.quiet = false;
      this.entered = focus;
    }
    for (const d of form.deeds ?? []) if (d.n > this.done) { this.done = d.n; this.deed(d); }
  }

  /** Where the window stands: in the middle, or where the form wants to be. */
  place(main) {
    const r = this.el.getBoundingClientRect();
    const at = main.startupposition === 0 ? [Number(main.left) * PX, Number(main.top) * PX] : [(innerWidth - r.width) / 2, (innerHeight - r.height) / 2.4];
    this.move(at[0], at[1]);
  }

  move(x, y) {
    this.el.style.left = `${Math.max(0, Math.min(innerWidth - 80, x))}px`;
    this.el.style.top = `${Math.max(0, Math.min(innerHeight - 40, y))}px`;
  }

  // ───────────────────────── what the user does

  /** Tells the macro; `state` of every control changed since the last time goes along. */
  tell(events, more = {}) {
    const state = this.dirty;
    this.dirty = {};
    this.act?.(this.id, { state, events, focus: this.entered ?? undefined, ...more });
  }
  event(id, name, ...args) { return { control: id, event: name, ...(args.length ? { args } : {}) }; }
  hears(id, name) { return this.heard.has(`${id ? this.specs.get(id)?.name.toLowerCase() : 'userform'}_${name}`); }
  now(id) { return this.controls.get(id)?.spec; }
  /** Keeps what the user changed: for the macro, and as what is on the screen. */
  keep(id, patch) {
    this.dirty[id] = { ...(this.dirty[id] ?? {}), ...patch };
    const c = this.controls.get(id);
    if (c?.spec) c.spec = { ...c.spec, ...patch };
    this.edited.add(id);
  }
  redraw(id) { const c = this.controls.get(id); this.fill(c.spec, c.el, this.field(id)); }
  idOf(target) { const el = target.closest?.('[data-vba-control]'); return el && this.body.contains(el) ? Number(el.dataset.vbaControl) : 0; }

  /** A text box's text, with the place of the caret. */
  text(id, field) { this.keep(id, { text: field.value, selstart: field.selectionStart ?? 0, sellength: (field.selectionEnd ?? 0) - (field.selectionStart ?? 0) }); }

  /** Leaving a control: its value counts now. */
  leave(id) {
    const names = this.edited.delete(id) ? ['beforeupdate', 'afterupdate', 'exit'] : ['exit'];
    return names.filter((n) => this.hears(id, n)).map((n) => this.event(id, n));
  }

  choose(id, row, { toggle = false, extend = false } = {}) {
    const c = this.now(id);
    if (!c || c.locked || row < 0 || row >= (c.rows?.length ?? 0)) return;
    if (c.kind === 'ListBox' && c.multiselect) {
      let picked = c.rows.map((_, i) => Boolean(c.picked?.[i]));
      if (extend) { const from = Math.max(0, c.listindex ?? 0); picked = picked.map((_, i) => i >= Math.min(from, row) && i <= Math.max(from, row)); } else if (toggle || c.multiselect === 1) picked[row] = !picked[row];
      else picked = picked.map((_, i) => i === row);
      this.keep(id, { picked, listindex: extend ? c.listindex : row });
    } else {
      if (c.listindex === row) { this.tell([this.event(id, 'click')]); return; }
      this.keep(id, { listindex: row, ...(c.kind === 'ListBox' ? { picked: c.rows.map((_, i) => i === row) } : { text: String(c.shown?.[row] ?? c.rows[row]?.[0] ?? '') }) });
    }
    if (c.kind === 'ComboBox') this.field(id).value = this.now(id).text;
    this.redraw(id);
    this.tell([this.event(id, 'change'), this.event(id, 'click')]);
  }

  press(id) {
    const c = this.now(id);
    if (!c || c.enabled === false || c.locked) return;
    if (c.kind === 'CommandButton') { this.tell([this.event(id, 'click')]); return; }
    let value = c.value !== true;
    if (c.triplestate && c.value === true) value = null; else if (c.triplestate && c.value === null) value = false;
    const events = [];
    if (c.kind === 'OptionButton') {
      if (c.value === true) return;
      value = true;
      for (const other of this.form.controls) {
        const spec = this.now(other.id);
        const group = spec?.groupname || '';
        if (spec?.kind === 'OptionButton' && other.id !== id && spec.value === true && group === (c.groupname || '') && (group || spec.parent === c.parent)) {
          this.keep(other.id, { value: false });
          this.redraw(other.id);
          events.push(this.event(other.id, 'change'));
        }
      }
    }
    this.keep(id, { value });
    this.redraw(id);
    const updates = ['beforeupdate', 'afterupdate'].filter((n) => this.hears(id, n)).map((n) => this.event(id, n));
    this.edited.delete(id);
    this.tell([...events, this.event(id, 'change'), ...updates, this.event(id, 'click')]);
  }

  turn(id, index) {
    const c = this.now(id);
    const n = c.kind === 'TabStrip' ? (c.tabs ?? []).length : this.pagesOf(id).length;
    if (index < 0 || index >= n || index === Number(c.value ?? 0)) return;
    this.keep(id, { value: index });
    this.redraw(id);
    if (c.kind === 'MultiPage') this.pagesOf(id).forEach((p, i) => { const el = this.controls.get(p.id)?.el; if (el) el.hidden = i !== index; });
    this.tell([this.event(id, 'change'), this.event(id, 'click', index)]);
  }

  list(id, show) {
    const c = this.controls.get(id);
    const box = c?.el.querySelector('.vba-list');
    if (!box || box.hidden !== show) return;
    if (show && (c.spec.enabled === false || c.spec.locked)) return;
    box.hidden = !show;
    c.el.classList.toggle('vba-open', show);
    if (!show) return;
    box.style.width = Number.parseFloat(c.spec.listwidth) > 0 ? px(Number.parseFloat(c.spec.listwidth)) : '';
    box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    if (this.hears(id, 'dropbuttonclick')) this.tell([this.event(id, 'dropbuttonclick')]);
  }

  spin(id, way) {
    const c = this.now(id);
    if (!c || c.enabled === false) return;
    const [min, max] = [Number(c.min ?? 0), Number(c.max ?? 100)];
    const step = way * (max < min ? -1 : 1) * (Number(c.smallchange) || 1);
    const value = Math.min(Math.max(min, max), Math.max(Math.min(min, max), Number(c.value ?? 0) + step));
    const events = [this.event(id, way > 0 ? 'spinup' : 'spindown')].filter((e) => this.hears(id, e.event));
    if (value !== Number(c.value ?? 0)) { this.keep(id, { value }); events.unshift(this.event(id, 'change')); }
    if (events.length) this.tell(events);
  }

  // ───────────────────────── what the macro has the page do on a control

  deed(d) {
    const field = this.field(d.control) ?? document.activeElement;
    if (d.do === 'key') { this.typeKey(d); return; }
    if (d.do === 'dropdown') { this.list(d.control, true); return; }
    field?.focus({ preventScroll: true });
    if (d.do === 'paste') { navigator.clipboard?.readText().then((s) => { if (s) document.execCommand('insertText', false, s); }).catch(() => {}); return; }
    if (d.do === 'copy' || d.do === 'cut') { if (d.text) native.clipboardWrite(d.text).catch(() => {}); return; }
    document.execCommand(d.do); // undo, redo
  }

  /** A key that was held back for the macro's KeyDown: what it does, with the code the macro left. */
  typeKey({ control, code, was, shift: mods, key }) {
    if (!code) return; // the macro took it away
    const field = this.field(control);
    const c = this.now(control);
    const letter = code === was ? (key.length === 1 ? key : '') : code >= 96 && code <= 105 ? String(code - 96) : code >= 48 && code <= 90 ? (mods & 1 ? String.fromCharCode(code) : String.fromCharCode(code).toLowerCase()) : code === 32 ? ' ' : '';
    const named = { 8: 'Backspace', 9: 'Tab', 13: 'Enter', 27: 'Escape', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 46: 'Delete' }[code] ?? '';
    if (TYPED.has(c?.kind) && document.activeElement === field && !field.readOnly) {
      if (letter) {
        if (this.hears(control, 'keypress')) { this.text(control, field); this.tell([this.event(control, 'keypress', letter.charCodeAt(0))]); } else document.execCommand('insertText', false, letter);
        return;
      }
      const move = { ArrowLeft: ['backward', 'character'], ArrowRight: ['forward', 'character'], Home: ['backward', 'lineboundary'], End: ['forward', 'lineboundary'], ...(c.kind === 'TextBox' && c.multiline ? { ArrowUp: ['backward', 'line'], ArrowDown: ['forward', 'line'] } : {}) }[named];
      if (named === 'Backspace' || named === 'Delete') { document.execCommand(named === 'Delete' ? 'forwardDelete' : 'delete'); return; }
      if (named === 'Enter' && c.multiline) { document.execCommand('insertText', false, '\n'); return; }
      if (move) { getSelection().modify(mods & 1 ? 'extend' : 'move', move[0], move[1]); return; }
    }
    if (letter === ' ' && ['CommandButton', 'CheckBox', 'OptionButton', 'ToggleButton'].includes(c?.kind)) { this.press(control); return; }
    if (named) this.command({ key: named, shiftKey: Boolean(mods & 1), altKey: false, ctrlKey: false, preventDefault() {} }, control, c);
  }

  wire() {
    const { el, body } = this;
    body.addEventListener('scroll', (event) => {
      const id = this.idOf(event.target);
      const c = id ? this.now(id) : this.form.controls[0];
      if (!c) return;
      const at = { scrollleft: Math.round(event.target.scrollLeft / PX * 100) / 100, scrolltop: Math.round(event.target.scrollTop / PX * 100) / 100 };
      const by = [at.scrollleft - Number(c.scrollleft ?? 0), at.scrolltop - Number(c.scrolltop ?? 0)];
      if (!by.some((v) => Math.abs(v) > 0.7)) return; // set by the macro
      this.dirty[id] = { ...(this.dirty[id] ?? {}), ...at };
      Object.assign(c, at);
      if (this.hears(id, 'scroll')) this.tell([this.event(id, 'scroll', by[0] ? 8 : 0, by[1] ? 8 : 0, by[0], by[1])]);
    }, true);
    el.querySelector('[data-vba-close]').addEventListener('click', () => this.tell([], { close: true }));
    el.querySelector('.popup-head').addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      const r = el.getBoundingClientRect();
      const [dx, dy] = [event.clientX - r.left, event.clientY - r.top];
      const move = (e) => this.move(e.clientX - dx, e.clientY - dy);
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
    body.addEventListener('focusin', (event) => {
      const id = this.idOf(event.target);
      if (this.quiet || !id || id === this.entered) return;
      const events = this.entered ? this.leave(this.entered) : [];
      this.entered = id;
      if (this.hears(id, 'enter')) events.push(this.event(id, 'enter'));
      if (events.length || Object.keys(this.dirty).length) this.tell(events);
      const c = this.now(id);
      if (TYPED.has(c?.kind) && !c.enterfieldbehavior && event.target.matches('input')) event.target.select();
    });
    body.addEventListener('input', (event) => {
      const id = this.idOf(event.target);
      const c = this.now(id);
      if (!c) return;
      if (TYPED.has(c.kind)) {
        this.text(id, event.target);
        if (c.kind === 'ComboBox') this.keep(id, { listindex: (c.shown ?? []).findIndex((s) => String(s).toLowerCase() === event.target.value.toLowerCase()) });
        this.tell([this.event(id, 'change')]);
      } else if (c.kind === 'ScrollBar') {
        this.keep(id, { value: Number(event.target.value) });
        this.tell([...(this.hears(id, 'scroll') ? [this.event(id, 'scroll')] : []), this.event(id, 'change')]);
      }
    });
    body.addEventListener('click', (event) => {
      const id = this.idOf(event.target);
      const c = this.now(id);
      if (!c) { if (this.hears(0, 'click')) this.tell([this.event(0, 'click')]); return; }
      if (['CheckBox', 'OptionButton'].includes(c.kind)) {
        // The browser has ticked it already: the box shows what the macro knows until press() says it.
        if (event.target.matches('input')) setTimeout(() => { this.redraw(id); this.press(id); });
        return;
      }
      if (['CommandButton', 'ToggleButton'].includes(c.kind)) { if (event.target.closest('button')) this.press(id); return; }
      if (event.target.closest('.vba-drop')) { this.list(id, this.controls.get(id).el.querySelector('.vba-list').hidden); this.field(id).focus(); return; }
      const tab = event.target.closest('[data-vba-tab]');
      if (tab && ['MultiPage', 'TabStrip'].includes(c.kind)) { this.turn(id, Number(tab.dataset.vbaTab)); return; }
      const row = event.target.closest('[data-row]');
      if (row) { this.choose(id, Number(row.dataset.row), { toggle: event.ctrlKey || event.metaKey, extend: event.shiftKey }); this.list(id, false); return; }
      const spin = event.target.closest('[data-spin]');
      if (spin) { this.spin(id, Number(spin.dataset.spin)); return; }
      if (c.kind === 'ComboBox' && c.style === 2) { this.list(id, true); return; }
      if (['Label', 'Image', 'Frame', 'Page'].includes(c.kind) && c.enabled !== false && this.hears(id, 'click')) this.tell([this.event(id, 'click')]);
    });
    body.addEventListener('dblclick', (event) => {
      const id = this.idOf(event.target);
      if (this.hears(id, 'dblclick')) this.tell([this.event(id, 'dblclick')]);
    });
    for (const [dom, name] of [['pointerdown', 'mousedown'], ['pointerup', 'mouseup'], ['pointermove', 'mousemove']]) {
      body.addEventListener(dom, (event) => {
        const id = this.idOf(event.target);
        if (dom === 'pointerdown') for (const c of this.controls.values()) if (c.spec?.kind === 'ComboBox' && c.spec.id !== id) this.list(c.spec.id, false);
        if (!this.hears(id, name)) return;
        const r = (id ? this.controls.get(id).el : body).getBoundingClientRect();
        const button = dom === 'pointermove' ? (event.buttons & 1) | (event.buttons & 2) : event.button === 2 ? 2 : 1;
        this.tell([this.event(id, name, button, shift(event), (event.clientX - r.left) / PX, (event.clientY - r.top) / PX)]);
      });
    }
    el.addEventListener('keydown', (event) => this.onKey(event));
    el.addEventListener('keyup', (event) => { const id = this.entered ?? 0; if (this.hears(id, 'keyup')) this.tell([this.event(id, 'keyup', event.keyCode, shift(event))]); });
    body.addEventListener('beforeinput', (event) => {
      const id = this.idOf(event.target);
      // The macro decides what the key types (in a form it waits for).
      if (event.inputType !== 'insertText' || event.data?.length !== 1 || !this.hears(id, 'keypress') || event.target.readOnly) return;
      event.preventDefault();
      this.text(id, event.target);
      this.tell([this.event(id, 'keypress', event.data.charCodeAt(0))]);
    });
  }

  onKey(event) {
    event.stopPropagation(); // the document under the form does not hear the keys
    if (event.isComposing) return;
    const id = this.idOf(event.target);
    const c = this.now(id);
    if (this.hears(id, 'keydown')) {
      // The macro may take the key away or make another one of it: it is held back until then. Keys
      // with Ctrl or Alt, and what an input method puts together, do their work at once.
      const held = !event.ctrlKey && !event.metaKey && !event.altKey && event.keyCode !== 229 && !/^(Shift|Control|Alt|Meta|CapsLock|F\d+)$/.test(event.key);
      if (held) event.preventDefault();
      if (held && TYPED.has(c?.kind)) this.text(id, event.target);
      this.tell([this.event(id, 'keydown', event.keyCode, shift(event), ...(held ? [event.key] : []))]);
      if (held) return;
    }
    this.command(event, id, c);
  }

  /** What a key does in a form. */
  command(event, id, c) {
    const usable = (x) => x && x.enabled !== false && x.visible !== false;
    const all = [...this.controls.values()].map((x) => x.spec).filter(usable);
    const button = (what) => all.find((x) => x.kind === 'CommandButton' && x[what])?.id;
    if (event.altKey && event.key.length === 1) {
      const hit = all.find((x) => x.accelerator && String(x.accelerator)[0].toLowerCase() === event.key.toLowerCase());
      if (!hit) return;
      event.preventDefault();
      this.field(hit.id)?.focus();
      if (['CommandButton', 'CheckBox', 'OptionButton', 'ToggleButton'].includes(hit.kind)) this.press(hit.id);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (c?.kind === 'ComboBox') this.list(id, false);
      const b = button('cancel');
      if (b) this.press(b);
      return;
    }
    if (event.key === 'Enter' && c?.kind !== 'CommandButton' && !(c?.kind === 'TextBox' && c.multiline && (c.enterkeybehavior || event.ctrlKey))) {
      event.preventDefault();
      if (c?.kind === 'ComboBox') this.list(id, false);
      const b = button('default');
      if (b) this.press(b);
      return;
    }
    if (event.key === 'Tab') {
      // The Tab key stays in the form.
      const fields = [...this.body.querySelectorAll('[data-vba-field]')].filter((f) => !f.disabled && f.tabIndex >= 0 && f.offsetParent);
      if (!fields.length) return;
      event.preventDefault();
      fields[(fields.indexOf(document.activeElement) + (event.shiftKey ? fields.length - 1 : 1)) % fields.length].focus();
      return;
    }
    if (!c) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (['ListBox', 'ComboBox'].includes(c.kind) && (step || (c.kind === 'ListBox' && ['Home', 'End'].includes(event.key)))) {
      event.preventDefault();
      if (event.altKey && c.kind === 'ComboBox') { this.list(id, true); return; }
      const n = c.rows?.length ?? 0;
      this.choose(id, event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, (c.listindex ?? -1) + step)));
    } else if (['MultiPage', 'TabStrip'].includes(c.kind) && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      this.turn(id, Number(c.value ?? 0) + (event.key === 'ArrowRight' ? 1 : -1));
    } else if (c.kind === 'SpinButton' && step) {
      event.preventDefault();
      this.spin(id, -Math.sign(step));
    }
  }
}

/** A picture of a form as it stands (PrintForm): { svg, widthMm, heightMm }. */
export function pictureOfForm(id) {
  const w = open.get(id);
  if (!w) return null;
  const r = w.el.getBoundingClientRect();
  const copy = w.el.cloneNode(true);
  const from = [w.el, ...w.el.querySelectorAll('*')];
  [copy, ...copy.querySelectorAll('*')].forEach((el, i) => {
    const look = getComputedStyle(from[i]);
    el.setAttribute('style', [...look].map((k) => `${k}:${look.getPropertyValue(k)}`).join(';'));
    if (from[i].matches('input, textarea')) { el.setAttribute('value', from[i].value); if (from[i].matches('textarea')) el.textContent = from[i].value; if (from[i].checked) el.setAttribute('checked', ''); }
  });
  Object.assign(copy.style, { position: 'static', left: '0', top: '0', boxShadow: 'none' });
  const html = new XMLSerializer().serializeToString(copy);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r.width} ${r.height}" width="${r.width}" height="${r.height}"><foreignObject width="${r.width}" height="${r.height}">${html}</foreignObject></svg>`, widthMm: r.width * 25.4 / 96, heightMm: r.height * 25.4 / 96 };
}
