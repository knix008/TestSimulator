// Workbook extras: named cell styles, document themes, form controls, threaded comments, linked
// pictures, external data, the accessibility checker, the workbook inspector and document
// properties. The core (crates/sheetcore/src/misc) keeps them; this file shows and asks.

import { lookOf, paintFill, paintBar, paintBorders, paintCellText } from './celltext.js';
import { rangeName, parseRange, cellName } from './refs.js';
import { section, row, text, select, toggle, buttons, empty } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt, fontNames } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

// ───────────────────────── themes

/** The default theme (as the core's): lt1, dk1, lt2, dk2, accent1‥6, hlink, folHlink. */
export const DEFAULT_THEME = { name: 'Default', colors: ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#0563c1', '#954f72'], major: 'Arial', minor: 'Arial' };
const THEME_SLOTS = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const TINTS = [0, 0.8, 0.6, 0.4, -0.25, -0.5];

/** A tint (-1‥1) of "#rrggbb", as the core computes it. */
export function tint(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (!Number.isFinite(n) || !amount) return String(hex).toLowerCase();
  const ch = (shift) => { const c = (n >> shift) & 255; const v = amount < 0 ? c * (1 + amount) : c + (255 - c) * amount; return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'); };
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

const bookMisc = (e) => e?.book?.sheets?.[0]?.bookMisc ?? {};
export const themeOf = (e) => bookMisc(e).theme ?? DEFAULT_THEME;

/** Theme colour rows for the colour menus: { label, items: [{ label, color, ref }] }. */
export function themeSwatches(e) {
  const th = themeOf(e);
  const items = [];
  for (const amount of TINTS) {
    for (let i = 0; i < 10; i += 1) {
      const color = tint(th.colors[i], amount);
      const ref = amount ? `${i}:${amount}` : String(i);
      const name = t(`sheet.misc.slot.${THEME_SLOTS[i]}`);
      const shade = amount ? t(amount > 0 ? 'sheet.misc.lighter' : 'sheet.misc.darker', { n: Math.round(Math.abs(amount) * 100) }) : '';
      items.push({ label: shade ? `${name}, ${shade}` : name, color, ref });
    }
  }
  return { label: t('sheet.misc.themeColors'), items };
}

// ───────────────────────── names of the built-in styles

const STYLE_KEYS = {
  Normal: 'normal', Good: 'good', Bad: 'bad', Neutral: 'neutral', Calculation: 'calculation', 'Check Cell': 'checkCell', 'Explanatory Text': 'explanatory',
  Input: 'input', 'Linked Cell': 'linkedCell', Note: 'note', Output: 'output', 'Warning Text': 'warning', 'Heading 1': 'heading1', 'Heading 2': 'heading2',
  'Heading 3': 'heading3', 'Heading 4': 'heading4', Title: 'title', Total: 'total', Comma: 'comma', 'Comma [0]': 'comma0', Currency: 'currency', 'Currency [0]': 'currency0', Percent: 'percent',
};
/** A style's name to show (built-in names in the user's language). */
export function styleLabel(name) {
  if (STYLE_KEYS[name]) return t(`sheet.misc.style.${STYLE_KEYS[name]}`);
  const m = /^(20% - |40% - |60% - )?Accent(\d)$/.exec(name ?? '');
  if (m) return m[1] ? t('sheet.misc.style.accentTint', { p: m[1].slice(0, 3), n: m[2] }) : t('sheet.misc.style.accent', { n: m[2] });
  return name ?? '';
}
const CATEGORIES = ['good', 'data', 'titles', 'themed', 'number', 'custom'];
const PARTS = ['number', 'alignment', 'font', 'border', 'fill', 'protection'];

/** A style's look as inline CSS (for the gallery buttons). */
function styleCss(s) {
  const css = [];
  if (s.fill) css.push(`background:${s.fill}`);
  if (s.color) css.push(`color:${s.color}`);
  if (s.bold) css.push('font-weight:700');
  if (s.italic) css.push('font-style:italic');
  if (s.font) css.push(`font-family:'${String(s.font).replace(/'/g, '')}'`);
  if (s.size) css.push(`font-size:${Math.max(10, Math.min(18, s.size))}px`);
  const b = s.border ?? {};
  for (const side of ['top', 'right', 'bottom', 'left']) if (b[side]) css.push(`border-${side}:${b[side].style === 'double' ? '3px double' : b[side].style === 'thick' ? '2px solid' : '1px solid'} ${b[side].color ?? '#000'}`);
  return css.join(';');
}

// ───────────────────────── references

/** "Sheet1!$A$1:$B$2" / "A1" → { sheet, r1, c1, r2, c2 } (sheet = index) or null. */
export function resolveRef(e, textRef, home = e.sheetIndex) {
  if (!textRef) return null;
  let s = String(textRef).trim().replace(/^=/, '');
  let sheet = home;
  const bang = s.lastIndexOf('!');
  if (bang > 0) {
    const name = s.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'");
    sheet = e.book.sheets.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    if (sheet < 0) return null;
    s = s.slice(bang + 1);
  }
  const r = parseRange(s.replace(/\$/g, ''));
  return r ? { sheet, ...r } : null;
}
const absRef = (r) => rangeName(r).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');

// ───────────────────────── form controls on the sheet

const CONTROL_KINDS = { checkbox: 'shMiscCheckbox', option: 'shMiscOption', dropdown: 'shMiscDropdown', listbox: 'shMiscListbox', spin: 'shMiscSpin', scroll: 'shMiscScroll', button: 'shMiscButton', label: 'shMiscButton', group: 'shMiscOption' };

/** Kinds of control another part draws and wires (developer.js): { kind: { html(e, ctl), bind(e, ctl, body) } }. */
export const controlTypes = {};

function linkedValue(e, ctl) {
  const ref = resolveRef(e, ctl.link);
  if (!ref) return ctl.value ?? 0;
  const v = e.cell(ref.r1, ref.c1, ref.sheet)?.v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function listItems(e, ctl) {
  const ref = resolveRef(e, ctl.range);
  if (!ref) return [];
  const out = [];
  for (let r = ref.r1; r <= Math.min(ref.r2, ref.r1 + 500); r += 1) for (let c = ref.c1; c <= ref.c2; c += 1) out.push(e.cell(r, c, ref.sheet)?.d ?? '');
  return out;
}
/** The option buttons of a group, in sheet order. */
const groupOf = (e, ctl) => (e.sheet.controls ?? []).filter((x) => x.kind === 'option' && (x.group ?? '') === (ctl.group ?? ''));

/** The floating objects this module adds: controls and linked pictures. */
export const miscObjects = (sheet) => [...(sheet.controls ?? []).map((o) => ({ kind: 'control', obj: o })), ...(sheet.cameras ?? []).map((o) => ({ kind: 'camera', obj: o }))];
export const miscList = (sheet, kind) => (kind === 'control' ? sheet.controls ?? [] : kind === 'camera' ? sheet.cameras ?? [] : null);

/** What an object shows depends on: its linked cells / its source range. */
export function miscSig(e, kind, obj) {
  if (kind === 'control') {
    // The cell as it is too: a text (a list box's pick) counts as 0 for the number.
    const ref = resolveRef(e, obj.link);
    const raw = ref ? e.cell(ref.r1, ref.c1, ref.sheet)?.v ?? null : null;
    return JSON.stringify([linkedValue(e, obj), raw, listItems(e, obj)]);
  }
  const ref = resolveRef(e, obj.source);
  if (!ref) return '';
  const parts = [];
  for (let r = ref.r1; r <= Math.min(ref.r2, ref.r1 + 200); r += 1) for (let c = ref.c1; c <= Math.min(ref.c2, ref.c1 + 50); c += 1) { const cell = e.cell(r, c, ref.sheet); parts.push(cell ? `${cell.d ?? ''}\u0001${cell.s ?? 0}` : ''); }
  return `${e.book.styles.length}|${parts.join('\u0002')}`;
}

/** Writes a control's new state: the linked cell, or the control's own value. */
function setControl(e, ctl, value) {
  const ref = resolveRef(e, ctl.link);
  if (ref) {
    const input = ctl.kind === 'checkbox' ? (value ? 'TRUE' : 'FALSE') : String(value);
    return e.apply('controlValue', [{ op: 'set', sheet: ref.sheet, r: ref.r1, c: ref.c1, input }]);
  }
  return e.apply('controlValue', [{ op: 'control', sheet: e.sheetIndex, id: ctl.id, control: { ...ctl, value } }]);
}

export function controlHtml(e, ctl) {
  if (controlTypes[ctl.kind]) return controlTypes[ctl.kind].html(e, ctl);
  const v = linkedValue(e, ctl);
  const cap = escapeHtml(ctl.caption ?? '');
  switch (ctl.kind) {
    case 'checkbox': return `<label class="misc-ctl misc-check"><input type="checkbox" data-ctl="check" ${v ? 'checked' : ''}/><span>${cap}</span></label>`;
    case 'option': {
      const idx = groupOf(e, ctl).indexOf(ctl) + 1;
      const group = groupOf(e, ctl)[0];
      const on = (group?.link ? linkedValue(e, group) : v) === idx;
      return `<label class="misc-ctl misc-check"><input type="radio" data-ctl="option" ${on ? 'checked' : ''}/><span>${cap}</span></label>`;
    }
    case 'dropdown': return `<select class="misc-ctl" data-ctl="pick">${['', ...listItems(e, ctl)].map((x, i) => `<option value="${i}" ${i === v ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>`;
    case 'listbox': return `<select class="misc-ctl misc-list" data-ctl="pick" size="${Math.max(2, Math.min(12, listItems(e, ctl).length))}">${listItems(e, ctl).map((x, i) => `<option value="${i + 1}" ${i + 1 === v ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('')}</select>`;
    case 'spin': return `<span class="misc-ctl misc-spin"><output>${v}</output><button type="button" data-ctl="up" aria-label="+">▲</button><button type="button" data-ctl="down" aria-label="−">▼</button></span>`;
    case 'scroll': return `<input class="misc-ctl misc-scroll ${ctl.horizontal === false ? 'vertical' : ''}" type="range" data-ctl="range" min="${ctl.min ?? 0}" max="${ctl.max ?? 100}" step="${ctl.step ?? 1}" value="${v}"/>`;
    case 'label': return `<span class="misc-ctl misc-label">${cap}</span>`;
    case 'group': return `<fieldset class="misc-ctl misc-group"><legend>${cap}</legend></fieldset>`;
    default: return `<button type="button" class="misc-ctl misc-button" data-ctl="press">${cap || escapeHtml(t('sheet.misc.ctl.button'))}</button>`;
  }
}

/** Wires a control's inputs (after its HTML was put in `body`). */
export function bindControl(e, ctl, body, runMacro) {
  if (controlTypes[ctl.kind]) { controlTypes[ctl.kind].bind(e, ctl, body); return; }
  // A press on the control uses it; Ctrl+press (or the frame and handles) selects and moves it; in design mode any press does.
  body.querySelectorAll('.misc-ctl:not(.misc-label):not(.misc-group)').forEach((el) => el.addEventListener('pointerdown', (ev) => { if (!ev.ctrlKey && !ev.metaKey && !e.designMode) ev.stopPropagation(); }));
  const set = async (to, v) => { await setControl(e, to, v); if (ctl.macro) runMacro(ctl); };
  body.querySelectorAll('[data-ctl]').forEach((el) => {
    const kind = el.dataset.ctl;
    if (kind === 'check') el.addEventListener('change', () => set(ctl, el.checked ? 1 : 0));
    else if (kind === 'option') el.addEventListener('change', () => { const g = groupOf(e, ctl); const first = g[0] ?? ctl; set(first.link ? first : ctl, g.indexOf(ctl) + 1); });
    else if (kind === 'pick') el.addEventListener('change', () => set(ctl, Number(el.value)));
    else if (kind === 'range') el.addEventListener('change', () => set(ctl, Number(el.value)));
    else if (kind === 'up' || kind === 'down') {
      el.addEventListener('click', () => {
        const v = linkedValue(e, ctl); const step = ctl.step ?? 1;
        const next = Math.max(ctl.min ?? 0, Math.min(ctl.max ?? 100, v + (kind === 'up' ? step : -step)));
        set(ctl, next);
      });
    } else if (kind === 'press') el.addEventListener('click', () => runMacro(ctl));
  });
}

// ───────────────────────── linked pictures

/** Draws the source range of a linked picture into a canvas of w×h. */
export function drawCamera(e, cam, w, h, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const ref = resolveRef(e, cam.source);
  if (!ref) return canvas;
  const sh = e.book.sheets[ref.sheet];
  const cw = (c) => (sh.hiddenCols ?? []).includes(c) ? 0 : (sh.colWidths?.[c] ?? sh.defaultColWidth ?? 72);
  const rh = (r) => (sh.hiddenRows ?? []).includes(r) ? 0 : (sh.rowHeights?.[r] ?? sh.defaultRowHeight ?? 22);
  const r2 = Math.min(ref.r2, ref.r1 + 200); const c2 = Math.min(ref.c2, ref.c1 + 50);
  let tw = 0; for (let c = ref.c1; c <= c2; c += 1) tw += cw(c);
  let th = 0; for (let r = ref.r1; r <= r2; r += 1) th += rh(r);
  ctx.scale(canvas.width / Math.max(1, tw), canvas.height / Math.max(1, th));
  let y = 0;
  for (let r = ref.r1; r <= r2; r += 1) {
    const hh = rh(r);
    let x = 0;
    for (let c = ref.c1; c <= c2; c += 1) {
      const ww = cw(c);
      const cell = e.cell(r, c, ref.sheet);
      const st = e.style(cell);
      const look = cell ? lookOf(e.book, cell, st) : {};
      paintFill(ctx, look, x, y, ww, hh, cell?.cfFill ?? look.fill);
      if (cell?.bar) paintBar(ctx, cell.bar, x, y, ww, hh);
      if (sh.gridlines !== false) { ctx.strokeStyle = '#e1e1e1'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, ww, hh); }
      paintBorders(ctx, look.border, x + 1, y + 1, ww - 1, hh - 1);
      if (cell && ww > 0 && hh > 0) paintCellText(ctx, e.book, cell, r, c, x, y, ww, hh, { zoom: 1, sheet: sh, style: st, hideZeros: sh.view?.zeros === false });
      x += ww;
    }
    y += hh;
  }
  return canvas;
}

/** The linked pictures as PNG pictures for saving: { cameraPictures: [{ sheet, id, src }] }. */
export function cameraPictures(e) {
  const out = [];
  e.book.sheets.forEach((sh, sheet) => {
    for (const cam of sh.cameras ?? []) {
      try { out.push({ sheet, id: cam.id, src: drawCamera(e, cam, cam.w, cam.h, 2).toDataURL('image/png') }); } catch { /* left out */ }
    }
  });
  return out.length ? { cameraPictures: out } : {};
}

/** The HTML body of a control or linked picture (sheeteditor.placeObjects). */
export function miscObjectBody(e, kind, obj, body) {
  if (kind === 'control') {
    body.innerHTML = controlHtml(e, obj);
    body.title = obj.alt ?? '';
    bindControl(e, obj, body, (ctl) => macroRunner?.(ctl));
  } else {
    body.innerHTML = '';
    const canvas = drawCamera(e, obj, obj.w * e.zoom, obj.h * e.zoom, globalThis.devicePixelRatio || 1);
    canvas.style.width = '100%'; canvas.style.height = '100%';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', obj.alt || obj.source);
    body.append(canvas);
  }
}

// ───────────────────────── threaded comments on the grid

const threadAt = (e, r, c) => (e.sheet.threads ?? []).find((x) => x.r === r && x.c === c) ?? null;

/** Purple speech marks on cells with threaded comments (notes keep their red corner). */
export function paintThreadMarks(e, ctx, first, last, at) {
  const g = e.geo;
  for (const th of e.sheet.threads ?? []) {
    if (th.r < first.r || th.r > last.r || th.c < first.c || th.c > last.c) continue;
    const w = g.w(th.c); const h = g.h(th.r);
    if (!w || !h) continue;
    const p = at(g.x(th.c), g.y(th.r));
    const hasNote = Boolean(e.cell(th.r, th.c)?.note);
    const x = p.x + w - (hasNote ? 19 : 11); const y = p.y + 2;
    ctx.fillStyle = th.resolved ? '#9ca3af' : '#7c3aed';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 9, y); ctx.lineTo(x + 9, y + 6); ctx.lineTo(x + 4, y + 6); ctx.lineTo(x + 2, y + 8); ctx.lineTo(x + 2, y + 6); ctx.lineTo(x, y + 6); ctx.closePath(); ctx.fill();
  }
}

/** The pointer tip of a threaded comment (HTML) or ''. */
export function threadTip(e, r, c) {
  const th = threadAt(e, r, c);
  if (!th) return '';
  const msg = (m) => `<b>${escapeHtml(m.author || t('sheet.misc.th.anonymous'))}</b><span>${escapeHtml(m.text ?? '')}</span>`;
  return `<div class="misc-tip">${msg(th)}${(th.replies ?? []).map((x) => `<div class="misc-tip-reply">${msg(x)}</div>`).join('')}${th.resolved ? `<i>${escapeHtml(t('sheet.misc.th.resolved'))}</i>` : ''}</div>`;
}

const nowIso = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

// ───────────────────────── the part sheetui.js plugs in

let macroRunner = null;

export function miscPart({ app, ed, S, has, C, panelState }) {
  const sel = () => ed().sel.active;
  const selectedControl = () => { const o = ed()?.selectedObject; return o?.kind === 'control' ? (ed().sheet.controls ?? []).find((x) => x.id === o.id) : null; };
  const activeThread = () => { const e = ed(); return e ? threadAt(e, e.sel.active.r, e.sel.active.c) : null; };
  const openReview = (focus) => { panelState.right = 'review'; panelState.miscFocus = focus; app.showPanel('right'); app.renderPanels('right'); };
  const field = (box, key) => box.querySelector(`[data-mf="${key}"]`);
  const val = (box, key) => { const el = field(box, key); return el ? (el.type === 'checkbox' ? el.checked : el.value) : null; };

  // ── cell styles

  const styleList = async () => (await app.core('sheet.cellStyles', { id: ed().id })).styles ?? [];

  async function stylesGallery() {
    const e = ed();
    const list = await styleList();
    const current = e.activeStyle().styleName ?? 'Normal';
    const body = `<div class="misc-gallery">${CATEGORIES.map((cat) => {
      const items = list.filter((s) => (s.category ?? 'custom') === cat);
      if (!items.length) return '';
      return `<div class="misc-gallery-group"><h4>${escapeHtml(t(`sheet.misc.cat.${cat}`))}</h4><div class="misc-style-grid">${items.map((s) => `<button type="button" class="misc-style ${s.name === current ? 'active' : ''}" data-style-name="${escapeHtml(s.name)}" style="${escapeHtml(styleCss(s.style ?? {}))}" title="${escapeHtml(styleLabel(s.name))}${s.modified ? ` · ${escapeHtml(t('sheet.misc.modified'))}` : ''}">${escapeHtml(styleLabel(s.name))}</button>`).join('')}</div></div>`;
    }).join('')}</div>`;
    let chosen = current;
    const v = await bodyDialog({
      title: t('sheet.misc.cellStyles'), glyph: 'shMiscCellStyles', width: 720, body,
      onMount: (box) => box.querySelectorAll('[data-style-name]').forEach((b) => b.addEventListener('click', () => { chosen = b.dataset.styleName; box.querySelectorAll('.misc-style').forEach((x) => x.classList.toggle('active', x === b)); })),
      read: () => chosen,
    });
    if (v) await e.apply('cellStyle', [{ op: 'cellStyle', sheet: S(), ranges: e.usedRanges(), name: v }]);
  }

  const partsRows = (parts) => PARTS.map((p) => formRow('check', t(`sheet.misc.part.${p}`), `<input type="checkbox" data-mf="part:${p}" ${parts.includes(p) ? 'checked' : ''}/>`));
  const readParts = (box) => PARTS.filter((p) => val(box, `part:${p}`));
  const cellLook = (e) => { const { styleName, ...rest } = e.activeStyle(); void styleName; return rest; };

  async function newStyle() {
    const e = ed();
    const v = await bodyDialog({
      title: t('sheet.misc.newCellStyle'), glyph: 'shMiscStyleNew', width: 460,
      body: formRows([formRow('tag', t('sheet.misc.styleName'), `<input type="text" data-mf="name" value="${escapeHtml(t('sheet.misc.styleDefault'))}"/>`), `<div class="insp-note muted">${escapeHtml(t('sheet.misc.byExample'))}</div>`, ...partsRows(PARTS)]),
      read: (box) => { const name = String(val(box, 'name') ?? '').trim(); if (!name) return null; return { name, parts: readParts(box) }; },
    });
    if (!v) return;
    await e.apply('newCellStyle', [{ op: 'defineCellStyle', name: v.name, style: { name: v.name, style: cellLook(e), parts: v.parts } }, { op: 'cellStyle', sheet: S(), ranges: e.usedRanges(), name: v.name }]);
  }

  async function modifyStyle() {
    const e = ed();
    const list = (await styleList()).filter((s) => s.name !== 'Normal' || true);
    const first = e.activeStyle().styleName ?? list[0]?.name ?? 'Normal';
    const v = await bodyDialog({
      title: t('sheet.misc.modifyCellStyle'), glyph: 'shMiscStyleEdit', width: 480,
      body: formRows([
        formRow('shMiscCellStyles', t('sheet.misc.style'), `<select data-mf="style">${list.map((s) => opt(s.name, styleLabel(s.name), first)).join('')}</select>`),
        formRow('pageRename', t('sheet.misc.rename'), `<input type="text" data-mf="rename" value="" placeholder="${escapeHtml(t('sheet.misc.renameHint'))}"/>`),
        formRow('formatPainter', t('sheet.misc.fromCell'), `<input type="checkbox" data-mf="fromCell" checked/>`),
        ...partsRows((list.find((s) => s.name === first) ?? list[0])?.parts ?? PARTS),
      ]),
      onMount: (box) => field(box, 'style').addEventListener('change', () => { const s = list.find((x) => x.name === val(box, 'style')); for (const p of PARTS) field(box, `part:${p}`).checked = (s?.parts ?? []).includes(p); }),
      read: (box) => ({ name: val(box, 'style'), rename: String(val(box, 'rename') ?? '').trim(), fromCell: val(box, 'fromCell'), parts: readParts(box) }),
    });
    if (!v) return;
    const base = list.find((s) => s.name === v.name);
    if (!base) return;
    const { modified, category, builtin, ...plain } = base; void modified; void category; void builtin;
    const style = v.fromCell ? cellLook(e) : base.style;
    const name = v.rename || v.name;
    if (v.rename && base.builtin !== undefined && base.builtin !== null) { app.notify('warning', t('sheet.misc.noRenameBuiltin')); return; }
    await e.apply('modifyCellStyle', [{ op: 'defineCellStyle', name, ...(v.rename ? { rename: v.name } : {}), style: { ...plain, name, style, parts: v.parts } }]);
  }

  async function deleteStyle() {
    const e = ed();
    const list = (await styleList()).filter((s) => s.category === 'custom' || s.modified);
    if (!list.length) { app.notify('info', t('sheet.misc.noCustomStyles')); return; }
    const v = await bodyDialog({
      title: t('sheet.misc.deleteCellStyle'), glyph: 'shMiscStyleDelete', width: 420,
      body: formRows([formRow('shMiscCellStyles', t('sheet.misc.style'), `<select data-mf="style">${list.map((s) => opt(s.name, `${styleLabel(s.name)}${s.modified ? ` (${t('sheet.misc.resetModified')})` : ''}`, list[0].name)).join('')}</select>`)]),
      read: (box) => val(box, 'style'),
    });
    if (v) await e.apply('deleteCellStyle', [{ op: 'defineCellStyle', name: v, style: null }]);
  }

  // ── themes

  const themeCard = (th, active) => `<button type="button" class="misc-theme ${active ? 'active' : ''}" data-theme="${escapeHtml(th.name)}"><span class="misc-theme-swatches">${th.colors.slice(4, 10).concat(th.colors[3]).map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="misc-theme-name"><b style="font-family:'${escapeHtml(th.major)}'">Aa</b> ${escapeHtml(t(`sheet.misc.theme.${th.name}`, null, th.name))}</span></button>`;

  async function themesGallery() {
    const e = ed();
    const { themes, current } = await app.core('sheet.themes', { id: e.id });
    let chosen = null;
    const v = await bodyDialog({
      title: t('sheet.misc.themes'), glyph: 'shMiscTheme', width: 620,
      body: `<div class="misc-theme-grid">${themes.map((th) => themeCard(th, th.name === current.name && th.colors.join() === current.colors.join())).join('')}</div>`,
      onMount: (box) => box.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => { chosen = b.dataset.theme; box.querySelectorAll('.misc-theme').forEach((x) => x.classList.toggle('active', x === b)); })),
      read: () => chosen ?? current.name,
    });
    const th = themes.find((x) => x.name === v);
    if (th) await e.apply('theme', [{ op: 'theme', theme: th.name === 'Default' ? null : th }]);
  }

  async function themeColors() {
    const e = ed();
    const th = themeOf(e);
    const v = await bodyDialog({
      title: t('sheet.misc.themeColorsEdit'), glyph: 'shMiscThemeColors', width: 460,
      body: formRows([
        formRow('tag', t('sheet.misc.themeName'), `<input type="text" data-mf="name" value="${escapeHtml(th.name === 'Default' ? t('sheet.misc.customTheme') : th.name)}"/>`),
        ...THEME_SLOTS.map((slot, i) => formRow('palette', t(`sheet.misc.slot.${slot}`), `<input type="color" data-mf="c${i}" value="${escapeHtml(th.colors[i])}"/>`)),
      ], 170),
      read: (box) => ({ ...th, name: String(val(box, 'name') || th.name), colors: THEME_SLOTS.map((_, i) => String(val(box, `c${i}`)).toLowerCase()) }),
    });
    if (v) await e.apply('themeColors', [{ op: 'theme', theme: v }]);
  }

  async function themeFonts() {
    const e = ed();
    const th = themeOf(e);
    const fonts = [...new Set([th.major, th.minor, 'Arial', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Times New Roman', 'Courier New', ...fontNames(app)])];
    const v = await bodyDialog({
      title: t('sheet.misc.themeFonts'), glyph: 'shMiscThemeFonts', width: 440,
      body: formRows([
        formRow('heading', t('sheet.misc.majorFont'), `<select data-mf="major">${fonts.map((f) => opt(f, f, th.major)).join('')}</select>`),
        formRow('font', t('sheet.misc.minorFont'), `<select data-mf="minor">${fonts.map((f) => opt(f, f, th.minor)).join('')}</select>`),
      ]),
      read: (box) => ({ ...th, name: th.name === 'Default' ? t('sheet.misc.customTheme') : th.name, major: val(box, 'major'), minor: val(box, 'minor') }),
    });
    if (v) await e.apply('themeFonts', [{ op: 'theme', theme: v }]);
  }

  // ── form controls

  const CONTROL_SIZE = { checkbox: [110, 22], option: [110, 22], dropdown: [130, 24], listbox: [130, 88], spin: [56, 36], scroll: [140, 18], button: [96, 28] };
  async function insertControl(kind) {
    const e = ed();
    const { r, c } = sel();
    const g = e.geo;
    const [w, h] = CONTROL_SIZE[kind];
    const id = newId('k');
    const range = e.range;
    const many = range.r2 > range.r1 || range.c2 > range.c1;
    const link = kind === 'button' ? undefined : `$${cellName(r, c + (many ? range.c2 - range.c1 + 2 : 2)).replace(/(\d+)/, '$$$1')}`;
    const ctl = { id, kind, x: Math.round(g.x(c + (many ? range.c2 - range.c1 + 1 : 0)) / e.zoom) + 4, y: Math.round(g.y(r) / e.zoom) + 2, w, h, caption: ['checkbox', 'option', 'button'].includes(kind) ? t(`sheet.misc.ctl.${kind}`) : '' };
    if (link) ctl.link = link;
    if ((kind === 'dropdown' || kind === 'listbox') && many) ctl.range = absRef(range);
    if (kind === 'option') ctl.group = 'g1';
    if (kind === 'spin' || kind === 'scroll') Object.assign(ctl, { min: 0, max: 100, step: 1, ...(kind === 'scroll' ? { page: 10, horizontal: true } : {}) });
    if (kind === 'dropdown') ctl.lines = 8;
    await e.apply('insertControl', [{ op: 'control', sheet: S(), id, control: ctl }]);
    e.selectObject({ kind: 'control', id });
  }

  async function formatControl() {
    const e = ed();
    const ctl = selectedControl();
    if (!ctl) return;
    const k = ctl.kind;
    const rows = [
      formRow('textTool', t('sheet.misc.ctl.caption'), `<input type="text" data-mf="caption" value="${escapeHtml(ctl.caption ?? '')}"/>`),
      k !== 'button' ? formRow('link', t('sheet.misc.ctl.link'), `<input type="text" data-mf="link" value="${escapeHtml(ctl.link ?? '')}" placeholder="$B$2"/>`) : '',
      ['dropdown', 'listbox'].includes(k) ? formRow('table', t('sheet.misc.ctl.range'), `<input type="text" data-mf="range" value="${escapeHtml(ctl.range ?? '')}" placeholder="$D$1:$D$9"/>`) : '',
      k === 'dropdown' ? formRow('list', t('sheet.misc.ctl.lines'), `<input type="number" data-mf="lines" min="1" max="50" value="${ctl.lines ?? 8}"/>`) : '',
      k === 'option' ? formRow('tag', t('sheet.misc.ctl.group'), `<input type="text" data-mf="group" value="${escapeHtml(ctl.group ?? '')}"/>`) : '',
      ...(['spin', 'scroll'].includes(k) ? [['min', 0], ['max', 100], ['step', 1], ...(k === 'scroll' ? [['page', 10]] : [])].map(([key, d]) => formRow('shMiscSpin', t(`sheet.misc.ctl.${key}`), `<input type="number" data-mf="${key}" value="${ctl[key] ?? d}"/>`)) : []),
      k === 'scroll' ? formRow('rotateRight', t('sheet.misc.ctl.horizontal'), `<input type="checkbox" data-mf="horizontal" ${ctl.horizontal !== false ? 'checked' : ''}/>`) : '',
      formRow('shMiscButton', t('sheet.misc.ctl.macro'), `<input type="text" data-mf="macro" value="${escapeHtml(ctl.macro ?? '')}" placeholder="${escapeHtml(t('sheet.misc.ctl.macroHint'))}"/>`),
      formRow('picture', t('sheet.misc.altText'), `<input type="text" data-mf="alt" value="${escapeHtml(ctl.alt ?? '')}"/>`),
    ].filter(Boolean);
    const v = await bodyDialog({
      title: t('sheet.misc.formatControl'), glyph: 'shMiscFormatControl', width: 460, body: formRows(rows),
      read: (box) => {
        const next = { ...ctl, caption: String(val(box, 'caption') ?? '') };
        for (const key of ['link', 'range', 'group', 'macro', 'alt']) { if (field(box, key)) { const x = String(val(box, key)).trim(); if (x) next[key] = x; else delete next[key]; } }
        for (const key of ['min', 'max', 'step', 'page', 'lines']) if (field(box, key)) next[key] = Number(val(box, key));
        if (field(box, 'horizontal')) next.horizontal = Boolean(val(box, 'horizontal'));
        if (next.link && !resolveRef(e, next.link)) { app.notify('warning', t('sheet.misc.badRef', { ref: next.link })); return null; }
        if (next.range && !resolveRef(e, next.range)) { app.notify('warning', t('sheet.misc.badRef', { ref: next.range })); return null; }
        return next;
      },
    });
    if (v) await e.apply('formatControl', [{ op: 'control', sheet: S(), id: ctl.id, control: v }]);
  }

  macroRunner = (ctl) => runMacro(ctl);
  const runMacro = (ctl) => {
    if (!ctl.macro) { app.notify('info', t('sheet.misc.ctl.noMacro')); return; }
    const run = app.runMacro ?? globalThis.__myomnidocsRunMacro;
    if (run) run(ctl.macro, { sheet: S(), control: ctl.id });
    else app.notify('info', t('sheet.misc.ctl.macroLater', { name: ctl.macro }));
  };

  // ── threaded comments

  async function messageDialog(title, glyph, value = '') {
    return bodyDialog({
      title, glyph, width: 460,
      body: `<textarea class="misc-thread-text" data-mf="text" rows="5" spellcheck="false">${escapeHtml(value)}</textarea>`,
      onMount: (box) => setTimeout(() => field(box, 'text')?.focus(), 0),
      read: (box) => { const x = String(val(box, 'text') ?? '').trim(); return x || null; },
    });
  }
  const putThread = (label, th) => ed().apply(label, [{ op: 'thread', sheet: S(), id: th.id, thread: th }]);

  async function newThread() {
    const e = ed();
    const existing = activeThread();
    if (existing) { await reply(existing); return; }
    const textValue = await messageDialog(t('sheet.misc.newThread'), 'shMiscThreadNew');
    if (!textValue) return;
    const { r, c } = e.sel.active;
    await putThread('newThread', { id: newId('t'), r, c, author: app.author(), time: nowIso(), text: textValue, resolved: false, replies: [] });
  }
  async function reply(th = activeThread()) {
    if (!th) { app.notify('info', t('sheet.misc.th.none')); return; }
    const textValue = await messageDialog(t('sheet.misc.replyThread'), 'shMiscThreadReply');
    if (!textValue) return;
    await putThread('replyThread', { ...th, replies: [...(th.replies ?? []), { id: newId('r'), author: app.author(), time: nowIso(), text: textValue }] });
  }
  async function editThread(th = activeThread(), replyId = null) {
    if (!th) { app.notify('info', t('sheet.misc.th.none')); return; }
    const target = replyId ? th.replies.find((x) => x.id === replyId) : th;
    const textValue = await messageDialog(t('sheet.misc.editThread'), 'shMiscThreadEdit', target?.text ?? '');
    if (!textValue) return;
    await putThread('editThread', replyId ? { ...th, replies: th.replies.map((x) => (x.id === replyId ? { ...x, text: textValue } : x)) } : { ...th, text: textValue });
  }
  const resolve = (th = activeThread()) => th && putThread(th.resolved ? 'reopenThread' : 'resolveThread', { ...th, resolved: !th.resolved });
  const removeThread = (th = activeThread(), replyId = null) => {
    if (!th) return null;
    if (replyId) return putThread('deleteReply', { ...th, replies: th.replies.filter((x) => x.id !== replyId) });
    return ed().apply('deleteThread', [{ op: 'thread', sheet: S(), id: th.id, thread: null }]);
  };

  // ── linked pictures

  async function camera(range = ed().range, sheet = S(), at = null) {
    const e = ed();
    const src = e.book.sheets[sheet];
    if (range.r2 - range.r1 > 200 || range.c2 - range.c1 > 50) { app.notify('warning', t('sheet.misc.cameraTooBig')); return; }
    const cw = (c) => src.colWidths?.[c] ?? src.defaultColWidth ?? 72;
    const rh = (r) => src.rowHeights?.[r] ?? src.defaultRowHeight ?? 22;
    let w = 0; for (let c = range.c1; c <= range.c2; c += 1) w += cw(c);
    let h = 0; for (let r = range.r1; r <= range.r2; r += 1) h += rh(r);
    const g = e.geo;
    const pos = at ?? { r: range.r1, c: range.c2 + 2 };
    const id = newId('m');
    const cam = { id, source: `${e.quotedSheet(src.name)}!${rangeName(range)}`, x: Math.round(g.x(pos.c) / e.zoom), y: Math.round(g.y(pos.r) / e.zoom), w: Math.round(w), h: Math.round(h) };
    await e.apply('linkedPicture', [{ op: 'camera', sheet: S(), id, camera: cam }]);
    e.selectObject({ kind: 'camera', id });
  }
  function pasteLinked() {
    const e = ed();
    if (!e.clip) { app.notify('info', t('sheet.misc.copyFirst')); return null; }
    return camera(e.clip.range, e.clip.sheet, { ...e.sel.active });
  }

  async function altText() {
    const e = ed();
    const o = e.selectedObject;
    if (!o) { app.notify('info', t('sheet.misc.pickObject')); return; }
    const list = o.kind === 'chart' ? e.sheet.charts : o.kind === 'image' ? e.sheet.images : o.kind === 'control' ? e.sheet.controls : o.kind === 'camera' ? e.sheet.cameras : null;
    const obj = list?.find((x) => x.id === o.id);
    if (!obj) return;
    const v = await bodyDialog({
      title: t('sheet.misc.altText'), glyph: 'shMiscAltText', width: 460,
      body: `${formRows([formRow('picture', t('sheet.misc.altText'), `<input type="text" data-mf="alt" value="${escapeHtml(obj.alt ?? '')}"/>`)])}<div class="insp-note muted">${escapeHtml(t('sheet.misc.altHint'))}</div>`,
      read: (box) => ({ alt: String(val(box, 'alt') ?? '').trim() }),
    });
    if (!v) return;
    const { categories, series, ...plain } = obj; void categories; void series;
    const next = { ...plain };
    if (v.alt) next.alt = v.alt; else delete next.alt;
    await e.apply('altText', [{ op: o.kind, sheet: S(), id: o.id, [o.kind]: next }]);
  }

  // ── external data

  /** One file: { name, data (base64), path? } (checks hand files over in globalThis.__miscFiles). */
  const BOOK_FILES = ['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'fods', 'csv', 'tsv', 'json', 'xml', 'dif', 'slk', 'dbf', 'prn'];
  async function pickFile(extensions) {
    const queued = globalThis.__miscFiles?.shift?.();
    if (queued) return queued;
    const [file] = await native.chooseFiles([{ name: extensions.join(', ').toUpperCase(), extensions }], { multiple: false });
    if (!file) return null;
    return { name: native.baseName(file.path), path: native.desktop && !file.file ? file.path : null, data: await native.readBase64(file) };
  }
  /** The file of a query again (by path on the desktop, picked again in the browser). */
  async function sourceAgain(q, extensions) {
    const queued = globalThis.__miscFiles?.shift?.();
    if (queued) return queued;
    if (q.options?.path && native.desktop) return { name: q.source, path: q.options.path, data: await native.readBase64({ path: q.options.path }) };
    app.notify('info', t('sheet.misc.pickAgain', { name: q.source }));
    return pickFile(extensions);
  }
  async function fetchPage(url) {
    if (globalThis.__miscWeb) return native.toBase64(new TextEncoder().encode(globalThis.__miscWeb));
    if (native.desktop) return native.invokeCommand('fetch_web_page', { url });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    return native.toBase64(new Uint8Array(await res.arrayBuffer()));
  }

  /** Puts rows at the destination and keeps the query (one undo step; an old range is cleared first). */
  async function placeRows(label, rows, dest, query) {
    const e = ed();
    const ops = [];
    const old = (e.book.sheets[dest.sheet]?.queries ?? []).find((q) => q.id === query?.id);
    if (old && old.rows && old.cols) ops.push({ op: 'setMany', sheet: dest.sheet, r: old.r, c: old.c, rows: Array.from({ length: old.rows }, () => Array(old.cols).fill('')) });
    ops.push({ op: 'setMany', sheet: dest.sheet, r: dest.r, c: dest.c, rows });
    if (query) ops.push({ op: 'query', sheet: dest.sheet, id: query.id, query: { ...query, r: dest.r, c: dest.c, rows: rows.length, cols: Math.max(0, ...rows.map((x) => x.length)), refreshed: nowIso() } });
    await e.apply(label, ops);
  }
  const destOf = (box) => { const e = ed(); const r = resolveRef(e, val(box, 'dest')); return r ? { sheet: r.sheet, r: r.r1, c: r.c1 } : null; };
  const destRow = () => formRow('goTo', t('sheet.misc.dest'), `<input type="text" data-mf="dest" value="${escapeHtml(`${ed().quotedSheet()}!${cellName(sel().r, sel().c)}`)}"/>`);

  const DELIMS = [['tab', '\t'], ['comma', ','], ['semicolon', ';'], ['space', ' ']];
  const TYPES = ['general', 'text', 'date:YMD', 'date:DMY', 'date:MDY', 'skip'];
  function textOptions(box, types) {
    const delims = DELIMS.filter(([k]) => val(box, `d:${k}`)).map(([, ch]) => ch).join('') + String(val(box, 'other') ?? '');
    return {
      encoding: val(box, 'encoding'), mode: val(box, 'mode'), delimiters: delims || ',', qualifier: val(box, 'qualifier'), merge: Boolean(val(box, 'merge')),
      breaks: String(val(box, 'breaks') ?? '').split(/[\s,]+/).map(Number).filter((n) => n > 0), startRow: Math.max(1, Number(val(box, 'start')) || 1), types,
    };
  }
  async function importText() {
    const e = ed();
    const file = await pickFile(['csv', 'txt', 'tsv', 'prn', 'dat']);
    if (!file) return;
    let types = [];
    const body = `${formRows([
      formRow('textTool', t('sheet.misc.tx.encoding'), `<select data-mf="encoding">${['auto', 'utf-8', 'euc-kr', 'utf-16le', 'utf-16be', 'shift_jis', 'gbk', 'big5', 'windows-1252', 'iso-8859-1'].map((x) => opt(x, x === 'auto' ? t('sheet.misc.tx.auto') : x, 'auto')).join('')}</select>`),
      formRow('columns', t('sheet.misc.tx.mode'), `<select data-mf="mode">${opt('delimited', t('sheet.misc.tx.delimited'), 'delimited')}${opt('fixed', t('sheet.misc.tx.fixed'), 'delimited')}</select>`),
      formRow('shMiscImportText', t('sheet.misc.tx.delimiters'), `<span class="misc-checks">${DELIMS.map(([k]) => `<label><input type="checkbox" data-mf="d:${k}" ${/\.tsv$/i.test(file.name) ? (k === 'tab' ? 'checked' : '') : k === 'comma' ? 'checked' : ''}/>${escapeHtml(t(`sheet.misc.tx.${k}`))}</label>`).join('')}<input type="text" data-mf="other" maxlength="3" size="3" placeholder="${escapeHtml(t('sheet.misc.tx.other'))}"/></span>`),
      formRow('check', t('sheet.misc.tx.merge'), '<input type="checkbox" data-mf="merge"/>'),
      formRow('textTool', t('sheet.misc.tx.qualifier'), `<select data-mf="qualifier">${opt('"', '"', '"')}${opt("'", "'", '"')}${opt('', t('sheet.misc.tx.none'), '"')}</select>`),
      formRow('shColWidth', t('sheet.misc.tx.breaks'), '<input type="text" data-mf="breaks" placeholder="10, 25"/>'),
      formRow('rowBelow', t('sheet.misc.tx.start'), '<input type="number" data-mf="start" min="1" value="1"/>'),
      destRow(),
    ], 150)}<div class="misc-preview" data-mf-preview></div>`;
    let asked = 0;
    const preview = async (box) => {
      asked += 1;
      const mine = asked;
      const out = await app.core('sheet.parseText', { data: file.data, ...textOptions(box, []), limit: 12 }).catch((err) => ({ rows: [], error: String(err?.message ?? err) }));
      if (mine !== asked) return; // the options changed meanwhile: a later answer shows them
      const cols = out.columns ?? 0;
      types = Array.from({ length: cols }, (_, i) => types[i] ?? 'general');
      const host = box.querySelector('[data-mf-preview]');
      host.innerHTML = `<table class="misc-table"><thead><tr>${types.map((ty, i) => `<th><select data-mf-type="${i}">${TYPES.map((x) => opt(x, t(`sheet.misc.tx.type.${x.replace(':', '')}`), ty)).join('')}</select></th>`).join('')}</tr></thead><tbody>${(out.rows ?? []).map((r) => `<tr>${Array.from({ length: cols }, (_, i) => `<td>${escapeHtml(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      host.querySelectorAll('[data-mf-type]').forEach((s) => s.addEventListener('change', () => { types[Number(s.dataset.mfType)] = s.value; }));
    };
    const v = await bodyDialog({
      title: t('sheet.misc.importText'), glyph: 'shMiscImportText', width: 720, body,
      onMount: (box) => { preview(box); box.querySelectorAll('[data-mf]').forEach((el) => el.addEventListener('change', () => preview(box))); },
      read: (box) => { const dest = destOf(box); if (!dest) { app.notify('warning', t('sheet.misc.badRef', { ref: val(box, 'dest') })); return null; } return { options: textOptions(box, [...types]), dest }; },
    });
    if (!v) return;
    const out = await app.core('sheet.parseText', { data: file.data, ...v.options });
    await placeRows('importText', out.rows, v.dest, { id: newId('q'), name: file.name, kind: 'text', source: file.name, options: { ...v.options, path: file.path ?? undefined } });
  }

  async function importWorkbook() {
    const e = ed();
    const file = await pickFile(BOOK_FILES);
    if (!file) return;
    const peek = await app.core('sheet.peekWorkbook', { data: file.data, name: file.name });
    const v = await bodyDialog({
      title: t('sheet.misc.importWorkbook'), glyph: 'shMiscImportBook', width: 480,
      body: formRows([
        formRow('csvFile', t('sheet.misc.wb.file'), `<code>${escapeHtml(file.name)}</code>`),
        formRow('pagesPanel', t('sheet.misc.wb.sheet'), `<select data-mf="sheet">${peek.sheets.map((s, i) => opt(i, `${s.name} (${s.used || '—'})`, 0)).join('')}</select>`),
        formRow('table', t('sheet.misc.wb.range'), `<input type="text" data-mf="range" value="${escapeHtml(peek.sheets[0]?.used ?? '')}" placeholder="A1:D20"/>`),
        formRow('link', t('sheet.misc.wb.link'), '<input type="checkbox" data-mf="link"/>'),
        destRow(),
      ]),
      onMount: (box) => field(box, 'sheet').addEventListener('change', () => { field(box, 'range').value = peek.sheets[Number(val(box, 'sheet'))]?.used ?? ''; }),
      read: (box) => { const dest = destOf(box); if (!dest) return null; return { sheet: Number(val(box, 'sheet')), range: String(val(box, 'range') ?? '').trim(), link: Boolean(val(box, 'link')), dest }; },
    });
    if (!v) return;
    const out = await app.core('sheet.readRange', { data: file.data, name: file.name, sheet: v.sheet, range: v.range });
    const query = v.link ? { id: newId('q'), name: `${file.name} · ${out.sheet}!${out.range}`, kind: 'workbook', source: file.name, options: { sheet: out.sheet, range: out.range, path: file.path ?? undefined } } : null;
    await placeRows('importWorkbook', out.rows, v.dest, query);
  }

  async function pickFiles() {
    const queued = globalThis.__miscFiles?.splice?.(0);
    if (queued?.length) return queued;
    const chosen = await native.chooseFiles([{ name: BOOK_FILES.join(', ').toUpperCase(), extensions: BOOK_FILES }], { multiple: true });
    return Promise.all(chosen.map(async (f) => ({ name: native.baseName(f.path), path: native.desktop && !f.file ? f.path : null, data: await native.readBase64(f) })));
  }

  /** Several files under each other: rows of the same kind from every file (or every sheet of every file). */
  async function importFiles() {
    const files = await pickFiles();
    if (!files.length) return;
    const v = await bodyDialog({
      title: t('sheet.misc.importFiles'), glyph: 'shMiscImportFiles', width: 520,
      body: formRows([
        formRow('csvFile', t('sheet.misc.fl.files'), `<span class="misc-files">${escapeHtml(files.map((f) => f.name).join(', '))}</span>`),
        formRow('pagesPanel', t('sheet.misc.fl.sheets'), `<select data-mf="sheets">${opt('first', t('sheet.misc.fl.first'), 'first')}${opt('all', t('sheet.misc.fl.all'), 'first')}</select>`),
        formRow('tableHeader', t('sheet.misc.fl.headers'), '<input type="checkbox" data-mf="headers" checked/>'),
        formRow('columnLine', t('sheet.misc.fl.source'), '<input type="checkbox" data-mf="source" checked/>'),
        destRow(),
      ], 250),
      read: (box) => { const dest = destOf(box); return dest ? { all: val(box, 'sheets') === 'all', headers: Boolean(val(box, 'headers')), source: Boolean(val(box, 'source')), dest } : null; },
    });
    if (!v) return;
    const rows = await combine(files, v);
    if (!rows) return;
    const { all, headers, source } = v;
    const list = files.map((f) => f.name).join(', ');
    await placeRows('importFiles', rows, v.dest, { id: newId('q'), name: list, kind: 'files', source: list, options: { all, headers, source, files: files.map((f) => ({ name: f.name, path: f.path ?? undefined })) } });
  }

  /** The rows of the files, as the dialog's options say; null when there are none. */
  async function combine(files, v) {
    const names = [];
    const body = [];
    const failed = [];
    for (const f of files) {
      try {
        const peek = await app.core('sheet.peekWorkbook', { data: f.data, name: f.name });
        for (const [i, s] of peek.sheets.entries()) {
          if ((i && !v.all) || !s.used) continue;
          const { rows } = await app.core('sheet.readRange', { data: f.data, name: f.name, sheet: i, range: s.used });
          const from = v.all && peek.sheets.length > 1 ? `${f.name} · ${s.name}` : f.name;
          if (!v.headers) { for (const row of rows) body.push({ from, cells: row }); continue; }
          // Columns of the same name go under each other, wherever they stand in their file.
          const seen = new Map();
          const at = (rows[0] ?? []).map((h) => {
            const nth = (seen.get(h) ?? 0) + 1;
            seen.set(h, nth);
            const k = names.findIndex((n) => n.name === h && n.nth === nth);
            return k >= 0 ? k : names.push({ name: h, nth }) - 1;
          });
          for (const row of rows.slice(1)) { const cells = []; row.forEach((x, k) => { cells[at[k]] = x; }); body.push({ from, cells }); }
        }
      } catch (err) { failed.push(`${f.name}: ${String(err?.message ?? err)}`); }
    }
    if (failed.length) app.notify('warning', failed.join('\n'));
    if (!body.length) return null;
    const width = Math.max(names.length, ...body.map((b) => b.cells.length));
    const line = (from, cells) => [...(v.source ? [from] : []), ...Array.from({ length: width }, (_, k) => cells[k] ?? '')];
    return [...(v.headers ? [line(t('sheet.misc.fl.sourceName'), names.map((n) => n.name))] : []), ...body.map((b) => line(b.from, b.cells))];
  }

  async function importWeb() {
    const e = ed();
    let tables = [];
    let url = '';
    const load = async (box) => {
      url = String(val(box, 'url') ?? '').trim();
      const host = box.querySelector('[data-mf-tables]');
      host.innerHTML = `<div class="insp-note muted">${escapeHtml(t('sheet.misc.web.loading'))}</div>`;
      try {
        const data = await fetchPage(url);
        tables = (await app.core('sheet.htmlTables', { data })).tables ?? [];
        host.innerHTML = tables.length ? tables.map((tb, i) => `<label class="misc-web-table"><input type="radio" name="misc-web" data-mf="table:${i}" ${i === 0 ? 'checked' : ''}/><b>${escapeHtml(t('sheet.misc.web.table', { n: i + 1, rows: tb.size[0], cols: tb.size[1] }))}</b><span>${escapeHtml(tb.caption)}</span></label>`).join('') : empty('info', t('sheet.misc.web.noTables'));
      } catch (err) {
        host.innerHTML = empty('warning', t('sheet.misc.web.failed', { error: String(err?.message ?? err) }));
      }
    };
    const v = await bodyDialog({
      title: t('sheet.misc.importWeb'), glyph: 'shMiscImportWeb', width: 600,
      body: `${formRows([formRow('link', t('sheet.misc.web.url'), `<span class="misc-url"><input type="text" data-mf="url" value="https://" spellcheck="false"/><button type="button" class="dialog-button" data-mf-load>${escapeHtml(t('sheet.misc.web.load'))}</button></span>`), destRow()])}<div class="misc-web-tables" data-mf-tables></div>${native.desktop ? '' : `<div class="insp-note muted">${escapeHtml(t('sheet.misc.web.browserNote'))}</div>`}`,
      onMount: (box) => box.querySelector('[data-mf-load]').addEventListener('click', () => load(box)),
      read: (box) => {
        const i = tables.findIndex((_, k) => val(box, `table:${k}`));
        const dest = destOf(box);
        if (i < 0 || !dest) { app.notify('warning', t('sheet.misc.web.pick')); return null; }
        return { index: i, dest };
      },
    });
    if (!v) return;
    const data = await fetchPage(url);
    const rows = ((await app.core('sheet.htmlTables', { data, index: v.index })).tables ?? [])[0]?.rows ?? [];
    await placeRows('importWeb', rows, v.dest, { id: newId('q'), name: `${url} #${v.index + 1}`, kind: 'web', source: url, options: { index: v.index } });
  }

  /** The rows a query gives now. */
  async function queryRows(q) {
    // A formula of another program that does more than take a file or a page.
    if (q.kind === 'mashup') throw new Error(t('sheet.misc.formulaQuery'));
    if (q.kind === 'web') {
      const data = await fetchPage(q.source);
      return ((await app.core('sheet.htmlTables', { data, index: q.options?.index ?? 0 })).tables ?? [])[0]?.rows ?? [];
    }
    if (q.kind === 'files') {
      const known = q.options?.files ?? [];
      if (!native.desktop || globalThis.__miscFiles?.length || !known.length || known.some((x) => !x.path)) {
        app.notify('info', t('sheet.misc.pickAgain', { name: q.source }));
        const files = await pickFiles();
        return files.length ? combine(files, q.options) : null;
      }
      // A file that is gone is told about; the others are read all the same.
      const files = []; const gone = [];
      for (const x of known) { try { files.push({ ...x, data: await native.readBase64({ path: x.path }) }); } catch { gone.push(x.name); } }
      if (gone.length) app.notify('warning', t('sheet.misc.fl.gone', { list: gone.join(', ') }));
      return files.length ? combine(files, q.options) : null;
    }
    if (q.kind === 'workbook') {
      const file = await sourceAgain(q, BOOK_FILES);
      if (!file) return null;
      return (await app.core('sheet.readRange', { data: file.data, name: file.name, sheet: q.options?.sheet ?? 0, range: q.options?.range ?? '' })).rows;
    }
    const file = await sourceAgain(q, ['csv', 'txt', 'tsv', 'prn', 'dat']);
    if (!file) return null;
    const { path, ...opts } = q.options ?? {}; void path;
    return (await app.core('sheet.parseText', { data: file.data, ...opts })).rows;
  }
  async function refresh(list) {
    if (!list.length) { app.notify('info', t('sheet.misc.noQueries')); return; }
    let done = 0;
    for (const { q, sheet } of list) {
      const rows = await queryRows(q).catch((err) => { app.notify('warning', t('sheet.misc.refreshFailed', { name: q.name, error: String(err?.message ?? err) })); return null; });
      if (rows) { await placeRows('refreshData', rows, { sheet, r: q.r, c: q.c }, q); done += 1; }
    }
    // What went wrong stays on show.
    if (done === list.length) app.notify('success', t('sheet.misc.refreshed', { n: done }));
  }
  const queryHere = () => {
    const e = ed(); const { r, c } = e.sel.active;
    const qs = e.sheet.queries ?? [];
    const q = qs.find((x) => r >= x.r && r < x.r + Math.max(1, x.rows) && c >= x.c && c < x.c + Math.max(1, x.cols)) ?? qs[0];
    return q ? [{ q, sheet: S() }] : [];
  };
  const allQueries = () => ed().book.sheets.flatMap((s, sheet) => (s.queries ?? []).map((q) => ({ q, sheet })));

  // ── accessibility, inspection, properties

  async function checkAccessibility() {
    panelState.miscA11y = (await app.core('sheet.accessibility', { id: ed().id })).issues ?? [];
    openReview('a11y');
  }

  async function inspect() {
    const e = ed();
    const report = await app.core('sheet.inspect', { id: e.id });
    const v = await bodyDialog({
      title: t('sheet.misc.inspect'), glyph: 'shMiscInspect', width: 600,
      body: `<div class="misc-inspect">${report.sections.map((s) => `<div class="misc-inspect-row ${s.count ? 'found' : ''}"><label><input type="checkbox" data-mf="rm:${s.id}" ${s.count ? '' : 'disabled'}/><b>${escapeHtml(t(`sheet.misc.in.${s.id}`))}</b></label><span class="misc-inspect-count">${s.count ? escapeHtml(t('sheet.misc.in.found', { n: s.count })) : escapeHtml(t('sheet.misc.in.none'))}</span>${s.items.length ? `<div class="misc-inspect-items">${s.items.slice(0, 8).map((x) => `<code>${escapeHtml(x)}</code>`).join(' ')}</div>` : ''}</div>`).join('')}</div><div class="insp-note muted">${escapeHtml(t('sheet.misc.in.hint'))}</div>`,
      ok: t('sheet.misc.in.remove'),
      read: (box) => report.sections.filter((s) => val(box, `rm:${s.id}`)).map((s) => s.id),
    });
    if (v?.length) {
      await e.apply('inspectRemove', [{ op: 'inspectRemove', what: v }]);
      app.notify('success', t('sheet.misc.in.removed', { n: v.length }));
    }
  }

  const PROPS = ['title', 'author', 'subject', 'keywords', 'description', 'category', 'status', 'company', 'manager'];
  async function docProps() {
    const e = ed();
    const own = bookMisc(e).props ?? {};
    const cur = { ...own, title: e.book.props?.title ?? '', author: e.book.props?.author ?? '' };
    const v = await bodyDialog({
      title: t('sheet.misc.docProps'), glyph: 'shMiscDocProps', width: 480,
      body: formRows(PROPS.map((k) => formRow('docProps', t(`sheet.misc.prop.${k}`), k === 'description' ? `<textarea data-mf="p:${k}" rows="3">${escapeHtml(cur[k] ?? '')}</textarea>` : `<input type="text" data-mf="p:${k}" value="${escapeHtml(cur[k] ?? '')}"/>`))),
      read: (box) => Object.fromEntries(PROPS.map((k) => [k, String(val(box, `p:${k}`) ?? '').trim()])),
    });
    if (v) await e.apply('docProps', [{ op: 'bookProps', props: v }]);
  }

  // ── commands

  const hasObj = (kind) => () => has() && ed().selectedObject?.kind === kind;
  const commands = {
    'sh.cellStyles': C('sheet.misc.cellStyles', 'shMiscCellStyles', () => stylesGallery()),
    'sh.newCellStyle': C('sheet.misc.newCellStyle', 'shMiscStyleNew', () => newStyle()),
    'sh.modifyCellStyle': C('sheet.misc.modifyCellStyle', 'shMiscStyleEdit', () => modifyStyle()),
    'sh.deleteCellStyle': C('sheet.misc.deleteCellStyle', 'shMiscStyleDelete', () => deleteStyle()),
    'sh.themes': C('sheet.misc.themes', 'shMiscTheme', () => themesGallery()),
    'sh.themeColors': C('sheet.misc.themeColorsEdit', 'shMiscThemeColors', () => themeColors()),
    'sh.themeFonts': C('sheet.misc.themeFonts', 'shMiscThemeFonts', () => themeFonts()),
    'sh.ctlCheckbox': C('sheet.misc.ctlCheckbox', 'shMiscCheckbox', () => insertControl('checkbox')),
    'sh.ctlOption': C('sheet.misc.ctlOption', 'shMiscOption', () => insertControl('option')),
    'sh.ctlDropdown': C('sheet.misc.ctlDropdown', 'shMiscDropdown', () => insertControl('dropdown')),
    'sh.ctlListbox': C('sheet.misc.ctlListbox', 'shMiscListbox', () => insertControl('listbox')),
    'sh.ctlSpin': C('sheet.misc.ctlSpin', 'shMiscSpin', () => insertControl('spin')),
    'sh.ctlScroll': C('sheet.misc.ctlScroll', 'shMiscScroll', () => insertControl('scroll')),
    'sh.ctlButton': C('sheet.misc.ctlButton', 'shMiscButton', () => insertControl('button')),
    'sh.formatControl': C('sheet.misc.formatControl', 'shMiscFormatControl', () => formatControl(), { enabled: hasObj('control') }),
    'sh.newThread': C('sheet.misc.newThread', 'shMiscThreadNew', () => newThread(), { key: 'Ctrl+Alt+M' }),
    'sh.replyThread': C('sheet.misc.replyThread', 'shMiscThreadReply', () => reply(), { enabled: () => has() && Boolean(activeThread()) }),
    'sh.editThread': C('sheet.misc.editThread', 'shMiscThreadEdit', () => editThread(), { enabled: () => has() && Boolean(activeThread()) }),
    'sh.resolveThread': C('sheet.misc.resolveThread', 'shMiscThreadResolve', () => resolve(), { enabled: () => has() && Boolean(activeThread()), checked: () => has() && Boolean(activeThread()?.resolved) }),
    'sh.deleteThread': C('sheet.misc.deleteThread', 'shMiscThreadDelete', () => removeThread(), { enabled: () => has() && Boolean(activeThread()) }),
    'sh.showComments': C('sheet.misc.showComments', 'shMiscComments', () => openReview('comments')),
    'sh.notesToThreads': C('sheet.misc.notesToThreads', 'shMiscNotesConvert', async () => {
      const e = ed();
      if (!e.cells[S()] || ![...e.cells[S()].values()].some((c) => c.note)) { app.notify('info', t('sheet.misc.noNotes')); return; }
      await e.apply('notesToThreads', [{ op: 'notesToThreads', sheet: S(), time: nowIso() }]);
      openReview('comments');
    }),
    'sh.camera': C('sheet.misc.camera', 'shMiscCamera', () => camera()),
    'sh.pasteLinkedPicture': C('sheet.misc.pasteLinkedPicture', 'shMiscPasteLinked', () => pasteLinked()),
    'sh.importText': C('sheet.misc.importText', 'shMiscImportText', () => importText()),
    'sh.importWorkbook': C('sheet.misc.importWorkbook', 'shMiscImportBook', () => importWorkbook()),
    'sh.importFiles': C('sheet.misc.importFiles', 'shMiscImportFiles', () => importFiles()),
    'sh.importWeb': C('sheet.misc.importWeb', 'shMiscImportWeb', () => importWeb()),
    'sh.refreshData': C('sheet.misc.refreshData', 'shMiscRefresh', () => refresh(queryHere()), { enabled: () => has() && Boolean((ed().sheet.queries ?? []).length) }),
    'sh.refreshAllData': C('sheet.misc.refreshAllData', 'shMiscRefreshAll', () => refresh(allQueries()), { enabled: () => has() && ed().book.sheets.some((s) => (s.queries ?? []).length) }),
    'sh.queries': C('sheet.misc.queries', 'shMiscQueries', () => openReview('queries')),
    'sh.checkAccessibility': C('sheet.misc.checkAccessibility', 'shMiscA11y', () => checkAccessibility()),
    'sh.altText': C('sheet.misc.altText', 'shMiscAltText', () => altText(), { enabled: () => has() && Boolean(ed().selectedObject) }),
    'sh.inspect': C('sheet.misc.inspect', 'shMiscInspect', () => inspect()),
    'sh.docProps': C('sheet.misc.docProps', 'shMiscDocProps', () => docProps()),
  };

  // ── menus

  function extendMenus(m, menuItems) {
    const stylesMenu = { label: t('sheet.misc.cellStylesMenu'), icon: 'shMiscCellStyles', items: menuItems(['sh.cellStyles', 'sep', 'sh.newCellStyle', 'sh.modifyCellStyle', 'sh.deleteCellStyle']) };
    const themesMenu = { label: t('sheet.misc.themesMenu'), icon: 'shMiscTheme', items: menuItems(['sh.themes', 'sep', 'sh.themeColors', 'sh.themeFonts']) };
    const controlsMenu = { label: t('sheet.misc.controlsMenu'), icon: 'shMiscCheckbox', items: menuItems(['sh.ctlCheckbox', 'sh.ctlOption', 'sh.ctlDropdown', 'sh.ctlListbox', 'sh.ctlSpin', 'sh.ctlScroll', 'sh.ctlButton', 'sep', 'sh.formatControl', 'sh.assignMacro']) };
    const getData = { label: t('sheet.misc.getDataMenu'), icon: 'shMiscImportText', items: menuItems(['sh.importText', 'sh.importWorkbook', 'sh.importFiles', 'sh.importWeb', 'sep', 'sh.refreshData', 'sh.refreshAllData', 'sh.queries']) };
    const out = {};
    for (const [key, items] of Object.entries(m)) {
      if (key === 'view') {
        out.review = [
          ...menuItems(['spelling', 'sep', 'sh.newThread', 'sh.replyThread', 'sh.editThread', 'sh.resolveThread', 'sh.deleteThread', 'sep', 'sh.showComments', 'sh.notesToThreads', 'sep', 'sh.trackChanges', 'sh.changeList', 'sep', 'sh.checkAccessibility', 'sh.altText', 'sep', 'sh.inspect', 'sh.docProps']),
        ];
      }
      if (key === 'format') out[key] = [...items, 'sep', stylesMenu, themesMenu];
      else if (key === 'insert') out[key] = [...items, 'sep', controlsMenu, ...menuItems(['sh.camera', 'sh.pasteLinkedPicture'])];
      else if (key === 'data') out[key] = [getData, 'sep', ...items];
      else out[key] = items;
    }
    return out;
  }

  const cellMenuItems = () => {
    const items = ['sep', 'sh.newThread'];
    if (activeThread()) items.push('sh.replyThread', 'sh.resolveThread', 'sh.deleteThread');
    items.push('sh.cellStyles');
    // In a range that came from a file or a page.
    const { r, c } = ed().sel.active;
    if ((ed().sheet.queries ?? []).some((q) => r >= q.r && r < q.r + q.rows && c >= q.c && c < q.c + q.cols)) items.push('sh.refreshData');
    return app.menuItems(items);
  };
  const objectMenuItems = (e) => {
    const o = e.selectedObject;
    if (!o) return [];
    const items = [];
    if (o.kind === 'control') items.push('sh.formatControl');
    if (o.kind !== 'camera') items.push('sh.assignMacro');
    items.push('sh.altText');
    return [...app.menuItems(items), 'sep'];
  };

  // ── the Review panel tab and the object panel

  function objectPanel(e, obj) {
    if (obj?.kind === 'control') {
      const ctl = (e.sheet.controls ?? []).find((x) => x.id === obj.id);
      if (!ctl) return '';
      return section(CONTROL_KINDS[ctl.kind] ?? 'shMiscButton', t(`sheet.misc.kind.${ctl.kind}`, null, ctl.kind), [
        row('textTool', t('sheet.misc.ctl.caption'), text('mCtlCaption', ctl.caption ?? '')),
        ctl.kind !== 'button' ? row('link', t('sheet.misc.ctl.link'), text('mCtlLink', ctl.link ?? '', '$B$2')) : '',
        ['dropdown', 'listbox'].includes(ctl.kind) ? row('table', t('sheet.misc.ctl.range'), text('mCtlRange', ctl.range ?? '', '$D$1:$D$9')) : '',
        row('shMiscButton', t('sheet.misc.ctl.macro'), text('mCtlMacro', ctl.macro ?? '')),
        buttons([['sh.formatControl', 'shMiscFormatControl', t('sheet.misc.formatControl')], ['sh.altText', 'shMiscAltText', t('sheet.misc.altText')]]),
      ].join(''));
    }
    if (obj?.kind === 'camera') {
      const cam = (e.sheet.cameras ?? []).find((x) => x.id === obj.id);
      if (!cam) return '';
      return section('shMiscCamera', t('sheet.misc.camera'), [
        row('table', t('sheet.misc.source'), text('mCamSource', cam.source)),
        buttons([['sh.altText', 'shMiscAltText', t('sheet.misc.altText')]]),
      ].join(''));
    }
    return '';
  }

  function threadCard(th) {
    const msg = (m, replyId = '') => `<div class="misc-msg"><div class="misc-msg-head">${icon('user')}<b>${escapeHtml(m.author || t('sheet.misc.th.anonymous'))}</b><span>${escapeHtml((m.time ?? '').replace('T', ' ').slice(0, 16))}</span>
      <button type="button" class="icon-button" data-act="mThEdit:${th.id}${replyId ? `:${replyId}` : ''}" title="${escapeHtml(t('sheet.misc.editThread'))}" aria-label="${escapeHtml(t('sheet.misc.editThread'))}">${icon('shMiscThreadEdit')}</button>
      <button type="button" class="icon-button" data-act="mThDelete:${th.id}${replyId ? `:${replyId}` : ''}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div><div class="misc-msg-text">${escapeHtml(m.text ?? '')}</div></div>`;
    return `<div class="misc-thread ${th.resolved ? 'resolved' : ''}" data-thread="${escapeHtml(th.id)}">
      <div class="misc-thread-head"><button type="button" class="misc-link" data-act="mThGo:${th.id}">${icon('goTo')}<span>${cellName(th.r, th.c)}</span></button>${th.resolved ? `<span class="misc-badge">${escapeHtml(t('sheet.misc.th.resolved'))}</span>` : ''}</div>
      ${msg(th)}${(th.replies ?? []).map((x) => msg(x, x.id)).join('')}
      <div class="insp-buttons compact"><button type="button" class="insp-button" data-act="mThReply:${th.id}">${icon('shMiscThreadReply')}<span>${escapeHtml(t('sheet.misc.reply'))}</span></button><button type="button" class="insp-button" data-act="mThResolve:${th.id}">${icon('shMiscThreadResolve')}<span>${escapeHtml(t(th.resolved ? 'sheet.misc.reopen' : 'sheet.misc.resolve'))}</span></button></div>
    </div>`;
  }

  function panel(e) {
    const threads = e.sheet.threads ?? [];
    const issues = panelState.miscA11y;
    const queries = e.sheet.queries ?? [];
    const notes = [...(e.cells[e.sheetIndex]?.values() ?? [])].filter((c) => c.note).length;
    return [
      section('shMiscComments', `${t('sheet.misc.comments')} (${threads.length})`, [
        buttons([['sh.newThread', 'shMiscThreadNew', t('sheet.misc.newThread')], ...(notes ? [['sh.notesToThreads', 'shMiscNotesConvert', t('sheet.misc.notesToThreads')]] : [])]),
        threads.length ? threads.map(threadCard).join('') : `<div class="insp-note muted">${escapeHtml(t('sheet.misc.th.empty'))}</div>`,
        notes ? `<div class="insp-note muted">${escapeHtml(t('sheet.misc.notesCount', { n: notes }))}</div>` : '',
      ].join(''), panelState.miscFocus === 'comments' ? 'misc-focus' : ''),
      section('shMiscA11y', t('sheet.misc.a11y'), [
        buttons([['sh.checkAccessibility', 'shMiscA11y', t(issues ? 'sheet.misc.recheck' : 'sheet.misc.checkAccessibility')]]),
        !issues ? `<div class="insp-note muted">${escapeHtml(t('sheet.misc.a11yIntro'))}</div>`
          : issues.length ? `<ol class="misc-issues">${issues.map((x, i) => `<li><button type="button" class="misc-issue" data-act="mA11y:${i}">${icon(x.kind === 'contrast' ? 'shMiscContrast' : x.kind === 'altText' ? 'shMiscAltText' : 'warning')}<span><b>${escapeHtml(t(`sheet.misc.ax.${x.kind}`))}</b><span>${escapeHtml(x.sheetName)}${x.ref ? `!${escapeHtml(x.ref)}` : ''}${x.detail?.id ? ` · ${escapeHtml(x.detail.title || x.detail.id)}` : ''}</span><i>${escapeHtml(t(`sheet.misc.fix.${x.kind}`))}</i></span></button></li>`).join('')}</ol>`
            : `<div class="insp-note">${icon('check')} ${escapeHtml(t('sheet.misc.a11yClean'))}</div>`,
      ].join(''), panelState.miscFocus === 'a11y' ? 'misc-focus' : ''),
      section('shMiscQueries', t('sheet.misc.queries'), [
        buttons([['sh.importText', 'shMiscImportText', t('sheet.misc.fromText')], ['sh.importWorkbook', 'shMiscImportBook', t('sheet.misc.fromWorkbook')], ['sh.importWeb', 'shMiscImportWeb', t('sheet.misc.fromWeb')], ['sh.refreshAllData', 'shMiscRefreshAll', t('sheet.misc.refreshAllData')]]),
        queries.length ? queries.map((q) => `<div class="insp-list-row">${icon(q.kind === 'web' ? 'shMiscImportWeb' : q.kind === 'workbook' ? 'shMiscImportBook' : q.kind === 'files' ? 'shMiscImportFiles' : q.kind === 'mashup' ? 'shMiscQueries' : 'shMiscImportText')}<span title="${escapeHtml(q.source)}">${escapeHtml(q.name || q.source)} · ${cellName(q.r, q.c)}</span><button type="button" class="icon-button" data-act="mQRefresh:${q.id}" title="${escapeHtml(t('sheet.misc.refreshData'))}" aria-label="${escapeHtml(t('sheet.misc.refreshData'))}">${icon('shMiscRefresh')}</button><button type="button" class="icon-button" data-act="mQDelete:${q.id}" title="${escapeHtml(t('action.delete'))}" aria-label="${escapeHtml(t('action.delete'))}">${icon('trash')}</button></div>`).join('') : `<div class="insp-note muted">${escapeHtml(t('sheet.misc.noQueries'))}</div>`,
      ].join(''), panelState.miscFocus === 'queries' ? 'misc-focus' : ''),
      section('shMiscInspect', t('sheet.misc.checkBook'), buttons([['sh.inspect', 'shMiscInspect', t('sheet.misc.inspect')], ['sh.docProps', 'shMiscDocProps', t('sheet.misc.docProps')], ['sh.cellStyles', 'shMiscCellStyles', t('sheet.misc.cellStyles')], ['sh.themes', 'shMiscTheme', t('sheet.misc.themes')]])),
    ].join('');
  }

  function goToIssue(x) {
    const e = ed();
    if (x.sheet !== e.sheetIndex) e.showSheet(x.sheet);
    if (x.detail?.id && x.detail.object) { e.selectObject({ kind: x.detail.object, id: x.detail.id }); return; }
    if (x.ref) {
      const ref = /^\d+:\d+$/.test(x.ref) ? `A${x.ref.split(':')[0]}` : x.ref;
      e.goTo(ref);
    }
  }

  function onAct(kind, arg) {
    if (!kind.startsWith('m')) return false;
    const e = ed();
    if (!e) return false;
    const [id, replyId] = String(arg ?? '').split(':');
    const th = (e.sheet.threads ?? []).find((x) => x.id === id);
    switch (kind) {
      case 'mThGo': if (th) e.goTo(cellName(th.r, th.c)); return true;
      case 'mThReply': if (th) reply(th); return true;
      case 'mThResolve': if (th) resolve(th); return true;
      case 'mThEdit': if (th) editThread(th, replyId || null); return true;
      case 'mThDelete': if (th) removeThread(th, replyId || null); return true;
      case 'mA11y': { const x = panelState.miscA11y?.[Number(arg)]; if (x) goToIssue(x); return true; }
      case 'mQRefresh': { const q = (e.sheet.queries ?? []).find((x) => x.id === id); if (q) refresh([{ q, sheet: S() }]); return true; }
      case 'mQDelete': e.apply('deleteQuery', [{ op: 'query', sheet: S(), id, query: null }]); return true;
      default: return false;
    }
  }

  function onField(key, value) {
    if (!key.startsWith('mCtl') && !key.startsWith('mCam')) return false;
    const e = ed();
    const o = e?.selectedObject;
    if (!o) return true;
    if (key === 'mCamSource') {
      const cam = (e.sheet.cameras ?? []).find((x) => x.id === o.id);
      if (cam && resolveRef(e, value)) e.apply('linkedPicture', [{ op: 'camera', sheet: S(), id: cam.id, camera: { ...cam, source: String(value).trim() } }]);
      else app.notify('warning', t('sheet.misc.badRef', { ref: value }));
      return true;
    }
    const ctl = selectedControl();
    if (!ctl) return true;
    const map = { mCtlCaption: 'caption', mCtlLink: 'link', mCtlRange: 'range', mCtlMacro: 'macro' };
    const k = map[key];
    const v = String(value ?? '').trim();
    if ((k === 'link' || k === 'range') && v && !resolveRef(e, v)) { app.notify('warning', t('sheet.misc.badRef', { ref: v })); return true; }
    const next = { ...ctl };
    if (v || k === 'caption') next[k] = v; else delete next[k];
    e.apply('formatControl', [{ op: 'control', sheet: S(), id: ctl.id, control: next }]);
    return true;
  }

  return { commands, extendMenus, cellMenuItems, objectMenuItems, objectPanel, panel, onAct, onField, runMacro, themeSwatches: () => themeSwatches(ed()) };
}
