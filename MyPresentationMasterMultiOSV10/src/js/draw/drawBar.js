// The Draw bar (package draw): PowerPoint's Draw tab under the toolbar — Select, Lasso Select,
// Eraser (stroke / point / segment), the pen gallery (pens, pencil, highlighters; a second click
// on the active pen opens its thickness / colour / effect menu), Add Pen, Draw with Touch, Ruler,
// Ink to Shape, Ink to Text, Ink to Math, Ink Replay, Replay animation and the drawing options.
// The bar wraps onto a second row instead of ever being clipped.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { COMMANDS, run } from '../editor/commands.js';
import { openDialog } from '../editor/dialogs.js';
import { h, seg, range, check } from '../editor/controls.js';
import { draw, selectPen, updatePen, removePen, addPen, setEraser, PEN_WIDTHS, HIGHLIGHTER_WIDTHS, PEN_COLORS, HIGHLIGHT_COLORS, selectedInk, restyleSelectedInk } from './drawMode.js';
import { INK_EFFECTS } from './inkGeom.js';
import { EFFECT_STOPS } from '../render/ink.js';

/** A coloured pen icon for a preset (tool shape, colour or effect gradient, thickness bar). */
export function penIcon(pen, { big = false } = {}) {
  const fx = pen.effect && pen.effect !== 'none' ? EFFECT_STOPS[pen.effect] : null;
  const gid = `pg${Math.random().toString(36).slice(2, 7)}`;
  const paint = fx ? `url(#${gid})` : pen.color;
  const defs = fx ? `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">${fx.map(([p, c]) => `<stop offset="${p}" stop-color="${c}"/>`).join('')}</linearGradient></defs>` : '';
  const bw = Math.max(1.2, Math.min(5, (pen.width / (pen.tool === 'highlighter' ? 8 : 2)) * 1.4));
  let body;
  if (pen.tool === 'highlighter') body = `<path d="M8 3h8v8l-2 2v3h-4v-3l-2-2z" fill="#e5e7eb" stroke="#64748b" stroke-width=".9"/><path d="M10 16h4v5l-4-1.5z" fill="${paint}" stroke="#64748b" stroke-width=".7"/><rect x="8" y="5" width="8" height="3" fill="${paint}" opacity=".9"/>`;
  else if (pen.tool === 'pencil') body = `<path d="M9 2h6v13l-3 6-3-6z" fill="#fcd34d" stroke="#92400e" stroke-width=".9"/><path d="M9 15h6l-3 6z" fill="#fde7c4"/><path d="M11 19h2l-1 2z" fill="${paint}"/><rect x="9" y="2" width="6" height="2.5" fill="${paint}"/>`;
  else body = `<path d="M9 2h6v11l-1.5 4h-3L9 13z" fill="${paint}" stroke="#334155" stroke-width=".8"/><path d="M10.5 17h3L12 22z" fill="#334155"/><rect x="9" y="7" width="6" height="1.6" fill="#ffffff" opacity=".55"/>`;
  return `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"${big ? ' width="28" height="28"' : ''}>${defs}${body}<rect x="3" y="${23 - bw}" width="18" height="${bw}" rx="${bw / 2}" fill="${paint}" opacity="${pen.tool === 'highlighter' ? 0.6 : 1}"/></svg>`;
}
const swatch = (c) => `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4" fill="${c}" stroke="#64748b" stroke-width="1"/></svg>`;
const widthIcon = (w, hl) => `<svg viewBox="0 0 24 24"><path d="M3 12h18" stroke="${hl ? '#facc15' : '#334155'}" stroke-width="${Math.max(1, Math.min(14, hl ? w / 3 : w * 1.2))}" stroke-linecap="${hl ? 'butt' : 'round'}"/></svg>`;
const fxIcon = (fx) => { const s = EFFECT_STOPS[fx]; if (!s) return swatch('#ffffff'); const id = `fx${Math.random().toString(36).slice(2, 7)}`; return `<svg viewBox="0 0 24 24"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${s.map(([p, c]) => `<stop offset="${p}" stop-color="${c}"/>`).join('')}</linearGradient></defs><circle cx="12" cy="12" r="9" fill="url(#${id})" stroke="#64748b"/></svg>`; };

/** The menu of a pen preset: thickness, colours, effects, settings, remove. With ink selected the choice restyles it too. */
export function penMenu(pen) {
  const hl = pen.tool === 'highlighter';
  const apply = (props) => { updatePen(pen.id, props); if (selectedInk().length) restyleSelectedInk(props); };
  const colors = (hl ? HIGHLIGHT_COLORS : PEN_COLORS).map((c) => ({ label: c, icon: swatch(c), checked: pen.color === c && (!pen.effect || pen.effect === 'none'), action: () => apply({ color: c, effect: 'none' }) }));
  const widths = (hl ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS).map((w) => ({ label: `${w} px (${(w / 3.78).toFixed(2)} mm)`, icon: widthIcon(w, hl), checked: pen.width === w, action: () => apply({ width: w }) }));
  const items = [
    { label: t('draw.thickness'), icon: icon('drawWidth'), submenu: widths },
    { label: t('i.color'), icon: icon('drawColor'), submenu: [...colors, { separator: true }, { label: t('draw.moreColors'), icon: icon('drawColor'), action: () => penDialog(pen) }] },
  ];
  if (!hl) items.push({ label: t('draw.effect'), icon: icon('drawEffect'), submenu: INK_EFFECTS.map((fx) => ({ label: t(`draw.fx.${fx}`), icon: fxIcon(fx), checked: (pen.effect || 'none') === fx, action: () => apply({ effect: fx }) })) });
  items.push({ separator: true }, { label: t('draw.penSettings'), icon: icon('drawPenSettings'), action: () => penDialog(pen) }, { label: t('draw.removePen'), icon: icon('drawRemovePen'), action: () => removePen(pen.id) });
  return items;
}

/** Pen settings window: kind, colour, thickness, effect with a live sample stroke. Resolves the pen or null. */
export function penDialog(pen = null, { tool = 'pen' } = {}) {
  const cur = pen ? { ...pen } : { tool, color: tool === 'highlighter' ? '#ffff00' : '#000000', width: tool === 'highlighter' ? 15 : 2, effect: 'none' };
  const preview = h('div', { class: 'pen-preview', 'data-testid': 'pen-preview' });
  const colorGrid = h('div', { class: 'pen-colors' });
  const custom = h('input', { type: 'color', class: 'pen-custom', title: t('draw.moreColors') });
  const wLabel = h('span', { class: 'pen-wval' });
  const wRange = range(cur.width, { min: 0.5, max: 40, step: 0.5, onChange: (v) => { cur.width = v; paint(); } });
  const fxGrid = h('div', { class: 'pen-fx' });
  const paint = () => {
    preview.innerHTML = `<svg viewBox="0 0 240 60" width="240" height="60">${(() => { const fx = cur.effect !== 'none' && cur.tool !== 'highlighter' ? EFFECT_STOPS[cur.effect] : null; const st = fx ? 'url(#pdg)' : cur.color; return `${fx ? `<defs><linearGradient id="pdg" x1="0" x2="1">${fx.map(([p, c]) => `<stop offset="${p}" stop-color="${c}"/>`).join('')}</linearGradient></defs>` : ''}<path d="M12 40 C60 5 90 55 130 30 S200 10 228 32" fill="none" stroke="${st}" stroke-width="${cur.width}" stroke-linecap="${cur.tool === 'highlighter' ? 'square' : 'round'}" opacity="${cur.tool === 'highlighter' ? 0.5 : 1}"/>`; })()}</svg>`;
    wLabel.textContent = `${cur.width} px`;
    colorGrid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === cur.color && cur.effect === 'none'));
    fxGrid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.fx === cur.effect));
    custom.value = /^#[0-9a-f]{6}$/i.test(cur.color) ? cur.color : '#000000';
    fxGrid.hidden = cur.tool === 'highlighter';
  };
  const fillColors = () => {
    colorGrid.innerHTML = '';
    for (const c of cur.tool === 'highlighter' ? HIGHLIGHT_COLORS : PEN_COLORS) {
      const b = h('button', { type: 'button', class: 'pen-color', title: c, 'data-c': c, style: `background:${c}` });
      b.addEventListener('click', () => { cur.color = c; cur.effect = 'none'; paint(); });
      colorGrid.appendChild(b);
    }
  };
  for (const fx of INK_EFFECTS) {
    const b = h('button', { type: 'button', class: 'pen-fxb', title: t(`draw.fx.${fx}`), 'data-fx': fx, html: `${fxIcon(fx)}<span>${escapeHtml(t(`draw.fx.${fx}`))}</span>` });
    b.addEventListener('click', () => { cur.effect = fx; paint(); });
    fxGrid.appendChild(b);
  }
  custom.addEventListener('input', () => { cur.color = custom.value; cur.effect = 'none'; paint(); });
  const kind = seg([{ value: 'pen', icon: 'drawPen', title: t('draw.tool.pen') }, { value: 'pencil', icon: 'drawPencil', title: t('draw.tool.pencil') }, { value: 'highlighter', icon: 'drawHighlighter', title: t('draw.tool.highlighter') }], cur.tool, (v) => {
    cur.tool = v;
    if (v === 'highlighter') { cur.effect = 'none'; if (!HIGHLIGHT_COLORS.includes(cur.color)) cur.color = '#ffff00'; if (cur.width < 8) cur.width = 15; } else if (cur.width > 12) cur.width = 2;
    wRange.value = String(cur.width);
    fillColors(); paint();
  });
  fillColors();
  const L = (key, ...c) => h('div', { class: 'pen-row' }, h('label', { text: t(key) }), h('div', { class: 'pen-ctl' }, ...c));
  const body = h('div', { class: 'pen-dlg' }, preview, L('draw.penKind', kind), L('i.color', colorGrid, custom), L('draw.thickness', wRange, wLabel), L('draw.effect', fxGrid));
  paint();
  const ctx = openDialog({ id: 'pensettings', title: pen ? t('draw.penSettings') : t('draw.addPen'), icon: pen ? 'drawPenSettings' : 'drawAddPen', size: 'm', body, closeValue: null, buttons: [
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: pen ? t('btn.ok') : t('draw.addPen'), primary: true, icon: pen ? 'check' : 'drawAddPen', action: () => {
      const props = { tool: cur.tool, color: cur.color, width: cur.width, effect: cur.tool === 'highlighter' ? 'none' : cur.effect };
      if (pen) { updatePen(pen.id, props); if (selectedInk().length) restyleSelectedInk(props); return { ...pen, ...props }; }
      return addPen(cur.tool, props);
    } },
  ] });
  return ctx.result;
}

/** Drawing options: smoothing, pressure, eraser size, touch. */
export function drawOptionsDialog() {
  const sm = range(Math.round((draw.smoothing) * 100), { min: 0, max: 100, step: 10, onChange: (v) => { val.textContent = `${v}%`; cur.smoothing = v / 100; } });
  const cur = { smoothing: draw.smoothing, pressure: draw.usePressure, touch: draw.touch, eraser: draw.eraserSize };
  const val = h('span', { class: 'pen-wval', text: `${Math.round(draw.smoothing * 100)}%` });
  const er = range(cur.eraser, { min: 2, max: 60, step: 1, onChange: (v) => { ev.textContent = `${v} px`; cur.eraser = v; } });
  const ev = h('span', { class: 'pen-wval', text: `${cur.eraser} px` });
  const L = (key, ...c) => h('div', { class: 'pen-row' }, h('label', { text: t(key) }), h('div', { class: 'pen-ctl' }, ...c));
  const body = h('div', { class: 'pen-dlg' },
    L('draw.smoothing', sm, val), h('div', { class: 'dlg-hint', text: t('draw.smoothingHint') }),
    L('draw.pressure', check(t('draw.pressureUse'), cur.pressure, (v) => { cur.pressure = v; })),
    L('draw.touch', check(t('draw.touchUse'), cur.touch, (v) => { cur.touch = v; })),
    L('draw.eraserSize', er, ev));
  const ctx = openDialog({ id: 'drawoptions', title: t('draw.options'), icon: 'drawOptions', size: 'm', body, buttons: [
    { label: t('draw.resetPens'), icon: 'refresh', left: true, action: () => { import('./drawMode.js').then((m) => m.resetPens()); return false; } },
    { label: t('btn.cancel'), value: null, icon: 'close' },
    { label: t('btn.ok'), primary: true, icon: 'check', action: () => { settings.set('drawSmoothing', cur.smoothing); settings.set('drawPressure', cur.pressure); settings.set('drawTouch', cur.touch); settings.set('drawEraserSize', cur.eraser); draw.emit('change'); return true; } },
  ] });
  return ctx.result;
}

// ── the bar ──
let bar = null;
function dropdown(btn, items) {
  const r = btn.getBoundingClientRect();
  btn.classList.add('is-open');
  btn.addEventListener('click', (e) => e.stopPropagation(), { once: true });
  ContextMenu.show(r.left, r.bottom + 2, typeof items === 'function' ? items() : items, { onHide: () => btn.classList.remove('is-open') });
}
function cmdBtn(id, { label = false } = {}) {
  const c = COMMANDS[id];
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `toolbar-btn${label ? ' wide' : ''}`;
  b.dataset.cmd = id;
  b.id = `db-${id}`;
  b.innerHTML = `${icon(c.icon)}${label ? `<span class="tb-label">${escapeHtml(t(c.label))}</span>` : ''}`;
  b.title = t(c.label);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => run(id));
  return b;
}
const sep = () => Object.assign(document.createElement('div'), { className: 'toolbar-sep' });
const group = (...kids) => { const g = document.createElement('div'); g.className = 'tb-group'; g.append(...kids); return g; };

export function buildDrawBar() {
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'draw-bar';
    bar.className = 'draw-bar';
    bar.setAttribute('role', 'toolbar');
    bar.addEventListener('contextmenu', (e) => e.preventDefault());
    const center = document.getElementById('center');
    center.insertBefore(bar, document.getElementById('editor-area'));
  }
  bar.innerHTML = '';
  const title = document.createElement('span');
  title.className = 'draw-bar-title';
  title.innerHTML = `${icon('drawTab')}<span>${escapeHtml(t('draw.tab'))}</span>`;
  // eraser: main button + mode arrow
  const er = cmdBtn('drawEraser');
  er.classList.add('split-main');
  er.innerHTML = icon(draw.eraser === 'point' ? 'drawEraserPoint' : draw.eraser === 'segment' ? 'drawEraserSegment' : 'drawEraser');
  const erArrow = document.createElement('button');
  erArrow.type = 'button'; erArrow.className = 'toolbar-btn split-arrow'; erArrow.id = 'db-eraser-menu'; erArrow.innerHTML = icon('caret'); erArrow.title = t('draw.eraserKind');
  erArrow.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); dropdown(erArrow, () => ['drawEraserStroke', 'drawEraserPoint', 'drawEraserSegment'].map((id) => ({ label: t(COMMANDS[id].label), icon: icon(COMMANDS[id].icon), checked: COMMANDS[id].checked(), action: () => run(id) }))); });
  // pens
  const pens = document.createElement('div');
  pens.className = 'tb-group draw-pens';
  for (const p of draw.pens) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toolbar-btn draw-pen';
    b.dataset.pen = p.id;
    b.innerHTML = penIcon(p);
    b.title = `${t(`draw.tool.${p.tool}`)} · ${p.effect && p.effect !== 'none' ? t(`draw.fx.${p.effect}`) : p.color} · ${p.width} px`;
    b.classList.toggle('active', draw.tool === 'pen' && draw.penId === p.id);
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      // a second press on the active pen opens its menu (as in PowerPoint)
      if (draw.tool === 'pen' && draw.penId === p.id) { e.stopPropagation(); dropdown(b, () => penMenu(p)); }
    });
    b.addEventListener('click', () => { if (!(draw.tool === 'pen' && draw.penId === p.id) || !b.classList.contains('active')) selectPen(p.id); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); ContextMenu.show(e.clientX, e.clientY, penMenu(p)); });
    pens.appendChild(b);
  }
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'toolbar-btn'; add.id = 'db-add-pen'; add.innerHTML = icon('drawAddPen'); add.title = t('draw.addPen');
  add.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); dropdown(add, () => ['drawAddPen', 'drawAddPencil', 'drawAddHighlighter'].map((id) => ({ label: t(COMMANDS[id].label), icon: icon(COMMANDS[id].icon), action: () => run(id) }))); });
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'toolbar-btn draw-bar-close dlg-x'; close.innerHTML = icon('close'); close.title = t('draw.closeBar');
  close.addEventListener('click', () => run('drawTab'));
  bar.append(title,
    group(cmdBtn('drawSelect'), cmdBtn('drawLasso'), er, erArrow), sep(),
    pens, group(add), sep(),
    group(cmdBtn('drawTouch'), cmdBtn('drawRuler')), sep(),
    group(cmdBtn('drawInkToShape', { label: true }), cmdBtn('drawInkToText'), cmdBtn('drawInkToMath')), sep(),
    group(cmdBtn('drawReplay', { label: true }), cmdBtn('drawAddReplay'), cmdBtn('drawConvertShape'), cmdBtn('drawClearInk')), sep(),
    group(cmdBtn('drawOptions')),
    Object.assign(document.createElement('div'), { className: 'toolbar-spacer' }), close);
  updateDrawBar();
}

export function updateDrawBar() {
  document.body.classList.toggle('draw-open', !!draw.open && !!store.doc);
  if (!bar) { if (draw.open) buildDrawBar(); return; }
  bar.hidden = !draw.open || !store.doc;
  for (const b of bar.querySelectorAll('[data-cmd]')) {
    const c = COMMANDS[b.dataset.cmd];
    const ok = !c.when || c.when();
    b.classList.toggle('is-disabled', !ok);
    b.setAttribute('aria-disabled', ok ? 'false' : 'true');
    if (c.checked) b.classList.toggle('active', !!c.checked());
  }
  for (const b of bar.querySelectorAll('[data-pen]')) b.classList.toggle('active', draw.tool === 'pen' && draw.penId === b.dataset.pen);
}
