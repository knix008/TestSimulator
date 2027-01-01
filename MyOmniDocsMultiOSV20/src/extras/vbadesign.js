// The form designer of the macro editor: the toolbox on the left, the form with its controls in the
// middle (put, moved, sized and arranged with the mouse or the keys), and on the right the
// properties of what is selected. A double click goes to the code behind. The design is the JSON of
// crates/vbahost/src/forms/draft.rs; the core turns it into what vbaforms.js draws.
import { escapeHtml } from '../ui/dom.js';
import { formDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { FormDrawing } from './vbaforms.js';

const PX = 96 / 72;
const GRID = 6; // points between the dots of the grid
export const TOOLS = ['Label', 'TextBox', 'ComboBox', 'ListBox', 'CheckBox', 'OptionButton', 'ToggleButton', 'Frame', 'CommandButton', 'TabStrip', 'MultiPage', 'ScrollBar', 'SpinButton', 'Image'];
/** The event a double click makes a handler for. */
const FIRST = { TextBox: 'Change', ComboBox: 'Change', ScrollBar: 'Change', SpinButton: 'Change', MultiPage: 'Change', TabStrip: 'Change' };
const HOLDERS = ['UserForm', 'Frame', 'Page'];
const snap = (v) => Math.round(v / GRID) * GRID;
const tidy = (v) => Math.round(v * 100) / 100;
const bgr = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n & 255) << 16) | (n & 0xff00) | (n >> 16); };

export class FormDesigner {
  /** hooks: kinds, draw(name, design) → { controls }, changed(design), code(control, event), renamed(was, name), picture() → data URL, failed(error). */
  constructor(host, hooks) {
    Object.assign(this, { host, hooks, selected: [0], design: [], past: [], future: [], tool: '', clip: [] });
    const button = (act, pic, label) => `<button type="button" class="icon-button small" data-vd="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(pic)}</button>`;
    host.innerHTML = `<div class="vd-tools" role="toolbar" aria-label="${escapeHtml(t('macro.form.toolbox'))}">${button('tool:', 'vbaPointer', t('macro.form.pointer'))}${TOOLS.map((k) => button(`tool:${k}`, `vba${k}`, k)).join('')}</div>
      <div class="vd-canvas" tabindex="0" aria-label="${escapeHtml(t('macro.form.surface'))}"><div class="vd-window vba-form"><header class="popup-head"><h2>${icon('vbaForm')}<span class="vba-form-title"></span></h2></header><div class="vba-form-body"></div><div class="vd-marks"></div></div></div>
      <div class="vd-props"><select class="vd-which" aria-label="${escapeHtml(t('macro.form.control'))}"></select><div class="vd-grid"></div></div>`;
    this.canvas = host.querySelector('.vd-canvas');
    this.window = host.querySelector('.vd-window');
    this.body = host.querySelector('.vba-form-body');
    this.marks = host.querySelector('.vd-marks');
    this.drawing = new FormDrawing(this.body);
    this.wire();
  }

  // ───────────────────────── the design

  async show(name, design) {
    if (this.name !== name) { this.past = []; this.future = []; this.selected = [0]; }
    this.name = name;
    this.design = structuredClone(design);
    await this.draw();
  }
  one(id) { return this.design.find((c) => c.id === id); }
  get main() { return this.one(this.selected[0]) ?? this.design[0]; }
  kind(c) { return this.hooks.kinds[c.kind] ?? { size: [72, 18], props: [] }; }
  value(c, key) { return c.props[key] ?? this.kind(c).props.find((p) => p.key === key)?.default ?? 0; }
  under(id) { const out = [id]; for (const c of this.design) if (c.parent !== null && out.includes(c.parent)) out.push(c.id); return out; }
  /** The holder new controls go on when they are put at `id`. */
  holderOf(id) {
    let c = this.one(id);
    while (!HOLDERS.includes(c.kind)) c = c.kind === 'MultiPage' ? this.pages(c.id)[Number(c.props.value ?? 0)] ?? this.pages(c.id)[0] : this.one(c.parent);
    return c;
  }
  pages(id) { return this.design.filter((c) => c.parent === id); }

  async draw() {
    const version = (this.version = (this.version ?? 0) + 1);
    const { controls } = await this.hooks.draw(this.name, this.design);
    if (version !== this.version) return;
    this.window.querySelector('.vba-form-title').textContent = controls[0].caption ?? this.name;
    this.drawing.draw({ name: this.name, controls: controls.map((c) => ({ ...c, visible: true, enabled: true, scrollleft: 0, scrolltop: 0 })) });
    for (const f of this.body.querySelectorAll('[data-vba-field]')) f.tabIndex = -1;
    this.selected = this.selected.filter((id) => this.one(id));
    if (!this.selected.length) this.selected = [0];
    this.mark();
    this.grid();
  }

  /** A change of the design: one step of Undo. */
  async change(work) {
    const before = JSON.stringify(this.design);
    work();
    if (JSON.stringify(this.design) === before) return;
    try { await this.draw(); } catch (error) { this.design = JSON.parse(before); await this.draw(); this.hooks.failed?.(error); return; }
    this.past.push(before);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    this.hooks.changed(this.design);
  }
  async step(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(this.design));
    this.design = JSON.parse(from.pop());
    await this.draw();
    this.hooks.changed(this.design);
  }
  undo() { return this.step(this.past, this.future); }
  redo() { return this.step(this.future, this.past); }

  freeName(kind) { let n = 1; while (this.design.some((c) => c.name.toLowerCase() === `${kind}${n}`.toLowerCase())) n += 1; return `${kind}${n}`; }
  nextId() { return Math.max(...this.design.map((c) => c.id)) + 1; }

  /** Puts a new control of a kind on a holder. */
  add(kind, parent, box) {
    return this.change(() => {
      const [w, h] = this.hooks.kinds[kind].size;
      const name = this.freeName(kind);
      const c = { id: this.nextId(), name, kind, parent, props: { left: tidy(box.x), top: tidy(box.y), width: tidy(box.w || w), height: tidy(box.h || h), tabindex: this.pages(parent).length }, font: { ...this.design[0].font }, picture: null, tabs: [] };
      if (this.hooks.kinds[kind].props.some((p) => p.key === 'caption')) c.props.caption = name;
      if (kind === 'TabStrip') c.tabs = [['Tab1', 'Tab1'], ['Tab2', 'Tab2']];
      this.design.push(c);
      if (kind === 'MultiPage') for (const index of [0, 1]) this.addPage(c.id, index);
      this.selected = [c.id];
    });
  }
  addPage(parent, index) {
    const name = this.freeName('Page');
    this.design.push({ id: this.nextId(), name, kind: 'Page', parent, props: { caption: name, index }, font: { ...this.design[0].font }, picture: null, tabs: [] });
  }
  remove() {
    // (The last page stays: a set of pages without one is nothing.)
    const ids = this.selected.filter((id) => id && !(this.one(id).kind === 'Page' && this.pages(this.one(id).parent).length < 2)).flatMap((id) => this.under(id));
    return this.change(() => {
      this.design = this.design.filter((c) => !ids.includes(c.id));
      for (const m of this.design.filter((c) => c.kind === 'MultiPage')) this.pages(m.id).forEach((p, i, all) => { p.props.index = i; m.props.value = Math.min(m.props.value ?? 0, all.length - 1); });
      this.selected = [0];
    });
  }
  copy() {
    const tops = this.selected.filter((id) => id && !['Page', 'Control'].includes(this.one(id).kind));
    if (tops.length) this.clip = structuredClone(tops.flatMap((id) => this.under(id)).map((id) => this.one(id)));
    return tops.length > 0;
  }
  paste() {
    if (!this.clip.length) return null;
    const holder = this.holderOf(this.main.id);
    return this.change(() => {
      const ids = new Map();
      this.selected = [];
      for (const from of this.clip) {
        const c = structuredClone(from);
        c.id = this.nextId();
        ids.set(from.id, c.id);
        c.name = this.freeName(c.kind);
        if (ids.has(from.parent)) c.parent = ids.get(from.parent);
        else { c.parent = holder.id; c.props.left = tidy(Number(c.props.left ?? 0) + GRID); c.props.top = tidy(Number(c.props.top ?? 0) + GRID); this.selected.push(c.id); }
        this.design.push(c);
      }
    });
  }

  boxOf(c) { return { id: c.id, x: Number(this.value(c, 'left')), y: Number(this.value(c, 'top')), w: Number(this.value(c, 'width')), h: Number(this.value(c, 'height')) }; }
  /** Lines the selected ones up with the first, gives them its size, or changes what lies in front. */
  arrange(how) {
    const a = this.boxOf(this.main);
    return this.change(() => {
      for (const id of this.selected) {
        const c = this.one(id);
        if (!id || c.kind === 'Page') continue;
        const b = this.boxOf(c);
        if (how === 'front' || how === 'back') { this.design.splice(this.design.indexOf(c), 1); if (how === 'front') this.design.push(c); else this.design.splice(1, 0, c); continue; }
        if (how === 'left') c.props.left = a.x;
        if (how === 'center') c.props.left = tidy(a.x + (a.w - b.w) / 2);
        if (how === 'right') c.props.left = tidy(a.x + a.w - b.w);
        if (how === 'top') c.props.top = a.y;
        if (how === 'middle') c.props.top = tidy(a.y + (a.h - b.h) / 2);
        if (how === 'bottom') c.props.top = tidy(a.y + a.h - b.h);
        if (how === 'width' || how === 'size') c.props.width = a.w;
        if (how === 'height' || how === 'size') c.props.height = a.h;
        if (how === 'grid') Object.assign(c.props, { left: snap(b.x), top: snap(b.y), width: Math.max(GRID, snap(b.w)), height: Math.max(GRID, snap(b.h)) });
      }
    });
  }
  /** Moves or sizes the selected ones by so many points. */
  nudge(dx, dy, size) {
    return this.change(() => {
      for (const id of this.selected) {
        const c = this.one(id);
        if (c.kind === 'Page' || (!id && !size)) continue;
        const [a, b] = size ? ['width', 'height'] : ['left', 'top'];
        c.props[a] = tidy(Math.max(size ? 3 : -1000, Number(this.value(c, a)) + dx));
        c.props[b] = tidy(Math.max(size ? 3 : -1000, Number(this.value(c, b)) + dy));
      }
    });
  }

  // ───────────────────────── the surface

  select(id, more = false) {
    if (!more) this.selected = [id];
    else if (this.selected.includes(id)) this.selected = this.selected.length > 1 ? this.selected.filter((x) => x !== id) : [0];
    else this.selected = [...this.selected.filter((x) => x && this.one(x).parent === this.one(id).parent), id];
    this.mark();
    this.grid();
  }
  element(id) { return id ? this.drawing.controls.get(id)?.el : this.body; }

  /** The frames and handles around what is selected. */
  mark() {
    const r = this.window.getBoundingClientRect();
    const edge = this.window.clientLeft;
    this.marks.innerHTML = this.selected.map((id, i) => {
      const el = this.element(id);
      if (!el) return '';
      const b = el.getBoundingClientRect();
      const handles = !id ? ['e', 's', 'se'] : this.one(id).kind === 'Page' ? [] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
      return `<div class="vd-mark ${i ? '' : 'vd-first'}" style="left:${b.left - r.left - edge}px;top:${b.top - r.top - edge}px;width:${b.width}px;height:${b.height}px">${handles.map((h) => `<i data-vd-handle="${h}" data-id="${id}"></i>`).join('')}</div>`;
    }).join('');
    for (const b of this.host.querySelectorAll('[data-vd^="tool:"]')) b.setAttribute('aria-pressed', String(b.dataset.vd === `tool:${this.tool}`));
    this.canvas.classList.toggle('vd-put', Boolean(this.tool));
  }

  wire() {
    const tools = this.host.querySelector('.vd-tools');
    tools.addEventListener('click', (event) => {
      const b = event.target.closest('[data-vd]');
      if (!b) return;
      this.tool = b.dataset.vd.slice(5);
      this.mark();
      this.canvas.focus({ preventScroll: true });
    });
    // A double click on a tool puts the control at once.
    tools.addEventListener('dblclick', (event) => {
      const kind = event.target.closest('[data-vd]')?.dataset.vd.slice(5);
      if (kind) { this.tool = ''; const n = GRID * (2 + this.design.length % 8); this.add(kind, 0, { x: n, y: n }); }
    });
    this.canvas.addEventListener('pointerdown', (event) => this.down(event));
    this.canvas.addEventListener('dblclick', (event) => { const id = this.hit(event.target); if (id !== null && !this.tool) this.code(id); });
    this.canvas.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); const id = this.hit(event.target) ?? 0; if (!this.selected.includes(id)) this.select(id); this.menu({ left: event.clientX, top: event.clientY }); });
    this.canvas.addEventListener('keydown', (event) => this.key(event));
    this.host.querySelector('.vd-which').addEventListener('change', (event) => this.select(Number(event.target.value)));
    const grid = this.host.querySelector('.vd-grid');
    grid.addEventListener('change', (event) => this.entered(event.target));
    grid.addEventListener('click', (event) => { const act = event.target.closest('[data-vd-act]')?.dataset.vdAct; if (act) this.special(act); });
    new ResizeObserver(() => { if (this.host.offsetParent) this.mark(); }).observe(this.canvas);
  }
  hit(target) {
    if (!this.window.contains(target)) return null;
    const el = target.closest?.('[data-vba-control]');
    return el ? Number(el.dataset.vbaControl) : 0;
  }
  /** Where the pointer is on a holder, in points. */
  spot(event, holder) {
    const el = holder ? this.element(holder)?.querySelector(':scope > .vba-inside') ?? this.element(holder) : this.body;
    const r = el.getBoundingClientRect();
    return { x: (event.clientX - r.left) / PX, y: (event.clientY - r.top) / PX };
  }

  down(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    const handle = event.target.closest('[data-vd-handle]');
    if (handle) { this.drag(event, handle.dataset.vdHandle); return; }
    const id = this.hit(event.target);
    if (id === null) { this.select(0); return; }
    const tab = event.target.closest('[data-vba-tab]');
    if (tab && !this.tool) {
      // Another page comes to the front; its controls can be reached then.
      const c = this.one(id);
      const n = Number(tab.dataset.vbaTab);
      const page = c.kind === 'MultiPage' ? this.pages(id).sort((a, b) => a.props.index - b.props.index)[n].id : id;
      if (Number(c.props.value ?? 0) !== n) this.change(() => { this.selected = [page]; c.props.value = n; }); else this.select(page);
      return;
    }
    if (this.tool) { this.putNew(event, id); return; }
    if (event.ctrlKey || event.shiftKey) { if (id) this.select(id, true); return; }
    // Empty ground of the form or a page: a frame drawn around controls selects them.
    if (['UserForm', 'Page'].includes(this.one(id).kind)) { this.band(event, id); return; }
    if (!this.selected.includes(id)) this.select(id);
    else if (this.selected[0] !== id) { this.selected = [id, ...this.selected.filter((x) => x !== id)]; this.mark(); this.grid(); }
    this.drag(event, 'move');
  }
  track(event, move, up) {
    const id = event.pointerId;
    const onMove = (e) => { if (e.pointerId === id) move(e); };
    const onUp = (e) => { if (e.pointerId !== id) return; removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp); up(e); };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  }
  rubber(event) {
    const box = document.createElement('div');
    box.className = 'vd-band';
    this.window.appendChild(box);
    const r = this.window.getBoundingClientRect();
    const set = (e) => Object.assign(box.style, { left: `${Math.min(e.clientX, event.clientX) - r.left}px`, top: `${Math.min(e.clientY, event.clientY) - r.top}px`, width: `${Math.abs(e.clientX - event.clientX)}px`, height: `${Math.abs(e.clientY - event.clientY)}px` });
    set(event);
    return { box, set };
  }
  putNew(event, id) {
    const holder = this.holderOf(id);
    const kind = this.tool;
    const from = this.spot(event, holder.id);
    const { box, set } = this.rubber(event);
    this.track(event, set, (e) => {
      box.remove();
      const to = this.spot(e, holder.id);
      this.tool = '';
      const size = Math.abs(to.x - from.x) > 4 || Math.abs(to.y - from.y) > 4;
      this.add(kind, holder.id, { x: Math.max(0, snap(Math.min(from.x, to.x))), y: Math.max(0, snap(Math.min(from.y, to.y))), ...(size ? { w: Math.max(GRID, snap(Math.abs(to.x - from.x))), h: Math.max(GRID, snap(Math.abs(to.y - from.y))) } : {}) });
    });
  }
  band(event, id) {
    const { box, set } = this.rubber(event);
    this.track(event, set, () => {
      const r = box.getBoundingClientRect();
      box.remove();
      const hit = r.width < 4 && r.height < 4 ? [] : this.pages(id).filter((c) => { const b = this.element(c.id).getBoundingClientRect(); return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top; }).map((c) => c.id);
      this.selected = hit.length ? hit : [id];
      this.mark();
      this.grid();
    });
  }
  /** Moving and sizing: the elements follow the pointer, the design changes when it lets go. */
  drag(event, how) {
    const ids = how === 'move' ? this.selected.filter((id) => id && this.one(id).kind !== 'Page') : [Number(event.target.dataset.id)];
    const was = ids.map((id) => this.boxOf(this.one(id)));
    let now = null;
    this.track(event, (e) => {
      const round = e.altKey ? tidy : snap;
      const [dx, dy] = [(e.clientX - event.clientX) / PX, (e.clientY - event.clientY) / PX];
      if (!was.length || (!now && Math.hypot(dx, dy) < 2)) return;
      // All move by the same way, so the first one stands on the grid.
      const [mx, my] = [round(was[0].x + dx) - was[0].x, round(was[0].y + dy) - was[0].y];
      now = was.map((b) => {
        if (how === 'move') return { ...b, x: tidy(b.x + mx), y: tidy(b.y + my) };
        const n = { ...b };
        if (how.includes('e')) n.w = Math.max(3, round(b.x + b.w + dx) - b.x);
        if (how.includes('s')) n.h = Math.max(3, round(b.y + b.h + dy) - b.y);
        if (how.includes('w')) { n.x = Math.min(round(b.x + dx), b.x + b.w - 3); n.w = b.x + b.w - n.x; }
        if (how.includes('n')) { n.y = Math.min(round(b.y + dy), b.y + b.h - 3); n.h = b.y + b.h - n.y; }
        return n;
      });
      for (const n of now) Object.assign(this.element(n.id).style, { ...(n.id ? { left: `${n.x * PX}px`, top: `${n.y * PX}px` } : {}), width: `${n.w * PX}px`, height: `${n.h * PX}px` });
      this.mark();
    }, () => {
      if (now) this.change(() => { for (const n of now) Object.assign(this.one(n.id).props, { ...(n.id ? { left: tidy(n.x), top: tidy(n.y) } : {}), width: tidy(n.w), height: tidy(n.h) }); });
    });
  }

  all() {
    this.selected = this.pages(this.holderOf(this.main.id).id).map((c) => c.id);
    if (!this.selected.length) this.selected = [0];
    this.mark();
    this.grid();
  }
  key(event) {
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    let work = null;
    if (step) work = () => this.nudge(step[0] * (ctrl ? 1 : GRID), step[1] * (ctrl ? 1 : GRID), event.shiftKey);
    else if (key === 'Delete' || key === 'Backspace') work = () => this.remove();
    else if (key === 'Escape' && (this.tool || this.selected[0])) work = () => { if (this.tool) { this.tool = ''; this.mark(); } else this.select(this.main.parent ?? 0); };
    else if (key === 'Enter') work = () => this.code(this.main.id);
    else if (key === 'Tab') work = () => { const n = this.design.length; this.select(this.design[(this.design.indexOf(this.main) + (event.shiftKey ? n - 1 : 1)) % n].id); };
    else if (ctrl) work = { z: () => (event.shiftKey ? this.redo() : this.undo()), y: () => this.redo(), c: () => this.copy(), x: () => { if (this.copy()) this.remove(); }, v: () => this.paste(), d: () => { if (this.copy()) this.paste(); }, a: () => this.all() }[key];
    if (!work) return;
    event.preventDefault();
    event.stopPropagation();
    work();
  }
  menu(at) {
    const some = this.selected.some((id) => id && this.one(id).kind !== 'Page');
    const many = this.selected.length > 1;
    const item = (id, pic, run, disabled = false) => ({ id: `form.${id}`, label: t(`macro.form.${id}`), icon: pic, run, disabled });
    const set = this.main.kind === 'MultiPage' ? this.main : this.main.kind === 'Page' ? this.one(this.main.parent) : null;
    const group = (id, pic, list) => ({ id: `form.${id}`, label: t(`macro.form.${id}`), icon: pic, disabled: !many, items: list.map((k) => ({ id: `form.${k}`, label: t(`macro.form.${k}`), run: () => this.arrange(k) })) });
    showMenu([
      { bar: [item('cut', 'cut', () => { if (this.copy()) this.remove(); }, !some), item('copy', 'copy', () => this.copy(), !some), item('paste', 'paste', () => this.paste(), !this.clip.length), item('delete', 'trash', () => this.remove(), !this.main.id), item('undo', 'undo', () => this.undo(), !this.past.length), item('redo', 'redo', () => this.redo(), !this.future.length)] },
      { separator: true },
      item('viewCode', 'vbaProcedure', () => this.code(this.main.id)),
      ...(set ? [item('newPage', 'vbaMultiPage', () => this.change(() => this.addPage(set.id, this.pages(set.id).length)))] : []),
      { separator: true },
      item('front', 'bringFront', () => this.arrange('front'), !some),
      item('back', 'sendBack', () => this.arrange('back'), !some),
      group('align', 'alignLeft', ['left', 'center', 'right', 'top', 'middle', 'bottom']),
      group('sameSize', 'vbaFrame', ['width', 'height', 'size']),
      item('grid', 'table', () => this.arrange('grid'), !some),
    ], at);
  }
  code(id) {
    const c = this.one(id);
    this.hooks.code(id === 0 ? 'UserForm' : c.name, FIRST[c.kind] ?? 'Click');
  }

  // ───────────────────────── the properties

  grid() {
    const which = this.host.querySelector('.vd-which');
    which.innerHTML = this.design.map((c) => `<option value="${c.id}">${escapeHtml(`${c.name} — ${c.kind}`)}</option>`).join('');
    which.value = String(this.main.id);
    const many = this.selected.map((id) => this.one(id));
    const first = this.main;
    // Of several, the properties all of them have.
    const props = this.kind(first).props.filter((p) => many.every((c) => this.kind(c).props.some((q) => q.key === p.key && q.type === p.type)));
    const spec = this.drawing.specs?.get(first.id) ?? {};
    const options = (list, on) => list.map(([value, label]) => `<option value="${value}" ${value === on ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
    const cell = (p) => {
      const v = p.key in first.props ? first.props[p.key] : p.default;
      const at = `data-vp="${p.key}" aria-label="${p.name}"`;
      if (p.type === 'bool') return `<select ${at}>${options([...(v === null ? [['', '']] : []), ['1', 'True'], ['0', 'False']], v === null ? '' : v ? '1' : '0')}</select>`;
      if (p.type === 'choice') return `<select ${at}>${options(p.choices.map(([n, name]) => [n, `${n} - ${name}`]), Number(v))}</select>`;
      if (p.type === 'color') return `<input type="color" ${at} value="${/^#[0-9a-f]{6}$/i.test(spec[p.key] ?? '') ? spec[p.key] : '#000000'}"/>`;
      if (p.type === 'font') return `<button type="button" class="vd-cell" data-vd-act="font" aria-label="Font">${escapeHtml(`${first.font?.name ?? ''} ${first.font?.size ?? ''}`)}</button>`;
      if (p.type === 'picture') return `<button type="button" class="vd-cell" data-vd-act="picture" aria-label="Picture">${escapeHtml(t(first.picture ? 'macro.form.hasPicture' : 'macro.form.noPicture'))}</button>`;
      if (p.type === 'text') return `<input type="text" ${at} spellcheck="false" value="${escapeHtml(String(v ?? ''))}"/>`;
      return `<input type="number" step="any" ${at} value="${Number(v ?? 0)}"/>`;
    };
    const rows = props.map((p) => [p.name, cell(p)]);
    if (many.length === 1 && first.kind === 'TabStrip') rows.unshift(['Tabs', `<input type="text" data-vp="(tabs)" aria-label="Tabs" title="${escapeHtml(t('macro.form.tabsTip'))}" value="${escapeHtml(first.tabs.map((x) => x[1]).join('; '))}"/>`]);
    if (many.length === 1) rows.unshift(['(Name)', `<input type="text" data-vp="(name)" aria-label="(Name)" spellcheck="false" ${first.id ? '' : 'readonly'} value="${escapeHtml(first.name)}"/>`]);
    this.host.querySelector('.vd-grid').innerHTML = rows.map(([name, html]) => `<span title="${name}">${name}</span>${html}`).join('');
  }
  /** A property changed in the grid. */
  async entered(input) {
    const key = input.dataset.vp;
    const value = input.value;
    const main = this.main;
    if (key === '(name)') {
      if (!/^\p{L}[\p{L}\p{N}_]{0,39}$/u.test(value) || this.design.some((c) => c !== main && c.name.toLowerCase() === value.toLowerCase())) { this.hooks.failed?.(new Error(t('macro.form.badName', { name: value }))); this.grid(); return; }
      const was = main.name;
      await this.change(() => { main.name = value; });
      this.hooks.renamed?.(was, value);
      return;
    }
    if (key === '(tabs)') { await this.change(() => { const old = main.tabs; main.tabs = value.split(';').map((s) => s.trim()).filter(Boolean).map((s, i) => [old[i]?.[0] ?? `Tab${i + 1}`, s]); }); return; }
    if (!key) return;
    await this.change(() => {
      for (const id of this.selected) {
        const c = this.one(id);
        const p = this.kind(c).props.find((q) => q.key === key);
        const v = p.type === 'bool' ? value === '1' : p.type === 'color' ? bgr(value) : p.type === 'text' ? value : Number(value) || 0;
        c.props[key] = v;
        // A line around it and an effect exclude each other; one button of a form answers Enter, one Esc.
        if (key === 'borderstyle' && v && this.kind(c).props.some((q) => q.key === 'specialeffect')) c.props.specialeffect = 0;
        if (key === 'specialeffect' && v && 'borderstyle' in c.props) c.props.borderstyle = 0;
        if ((key === 'default' || key === 'cancel') && v) for (const o of this.design) if (o !== c && o.props[key]) o.props[key] = false;
      }
    });
  }
  async special(act) {
    const first = this.main;
    if (act === 'picture') {
      const r = first.picture ? await formDialog({ title: 'Picture', icon: 'vbaImage', fields: [{ id: 'what', label: t('macro.form.picture'), icon: 'vbaImage', type: 'select', value: 'new', options: [['new', t('macro.form.choosePicture')], ['none', t('macro.form.removePicture')]] }] }) : { what: 'new' };
      if (!r) return;
      const url = r.what === 'none' ? null : await this.hooks.picture();
      if (url || r.what === 'none') await this.change(() => { for (const id of this.selected) this.one(id).picture = url; });
      return;
    }
    const f = first.font ?? {};
    const v = await formDialog({ title: 'Font', icon: 'font', fields: [{ id: 'name', label: t('macro.form.fontName'), icon: 'font', type: 'text', value: f.name ?? 'Tahoma' }, { id: 'size', label: t('macro.form.fontSize'), icon: 'font', type: 'number', value: f.size ?? 8.25, min: 1, max: 400, step: 0.25 }, ...['bold', 'italic', 'underline', 'strike'].map((k) => ({ id: k, label: t(`macro.form.${k}`), icon: k, type: 'checkbox', value: Boolean(f[k]) }))] });
    if (v) await this.change(() => { for (const id of this.selected) this.one(id).font = { name: String(v.name || 'Tahoma'), size: Number(v.size) || 8.25, bold: Boolean(v.bold), italic: Boolean(v.italic), underline: Boolean(v.underline), strike: Boolean(v.strike) }; });
  }
}

/** The picture files forms know are JPEG, GIF and bitmaps: others are turned into one of them. */
export async function pictureForForm(file) {
  const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
  if (/^data:image\/(jpeg|gif|bmp);/.test(url)) return url;
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth || 200, height: img.naturalHeight || 200 });
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.95);
}
