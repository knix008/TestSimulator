// Colour popup and More Colors dialog (package fillline) — PowerPoint's colour menu (theme
// colours with five tint / shade rows, standard colours, recent colours, transparency, More
// Colors, Eyedropper, No Color) and Keynote's colour window (colour wheel, crayons, palettes).
// Theme picks keep their reference: 'theme:accent1;lumMod=0.75' (core/colorModel.js).
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { resolveColor, THEME_COLOR_KEYS } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { parseColor, formatColor, tintRows, hexToRgba, rgbaToHex, rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb, adjustColor, transparencyOf } from '../core/colorModel.js';
import { icon } from './uiIcons.js';
import { popover, openDialog } from './dialogs.js';
import { ensureFlStyles, flStyleNode } from './flStyles.js';

export const STANDARD_COLORS = ['#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0'];
export const CRAYONS = [
  ['Cayenne', '#941100'], ['Mocha', '#945200'], ['Asparagus', '#929000'], ['Fern', '#4f8f00'], ['Clover', '#008f00'], ['Moss', '#009051'], ['Teal', '#009193'], ['Ocean', '#005493'],
  ['Midnight', '#011993'], ['Eggplant', '#531b93'], ['Plum', '#942193'], ['Maroon', '#941751'], ['Maraschino', '#ff2600'], ['Tangerine', '#ff9300'], ['Lemon', '#fffb00'], ['Lime', '#8efa00'],
  ['Spring', '#00f900'], ['Sea Foam', '#00fa92'], ['Turquoise', '#00fdff'], ['Aqua', '#0096ff'], ['Blueberry', '#0433ff'], ['Grape', '#9437ff'], ['Magenta', '#ff40ff'], ['Strawberry', '#ff2f92'],
  ['Salmon', '#ff7e79'], ['Cantaloupe', '#ffd479'], ['Banana', '#fffc79'], ['Honeydew', '#d4fb79'], ['Flora', '#73fa79'], ['Spindrift', '#73fcd6'], ['Ice', '#73fdff'], ['Sky', '#76d6ff'],
  ['Orchid', '#7a81ff'], ['Lavender', '#d783ff'], ['Bubblegum', '#ff85ff'], ['Carnation', '#ff8ad8'], ['Snow', '#ffffff'], ['Mercury', '#ebebeb'], ['Silver', '#d6d6d6'], ['Magnesium', '#c0c0c0'],
  ['Aluminum', '#a9a9a9'], ['Nickel', '#929292'], ['Tin', '#7f7f7f'], ['Steel', '#666666'], ['Iron', '#5e5e5e'], ['Tungsten', '#424242'], ['Lead', '#212121'], ['Licorice', '#000000'],
];
const websafe = () => { const v = ['00', '33', '66', '99', 'cc', 'ff'], out = []; for (const r of v) for (const g of v) for (const b of v) out.push(`#${r}${g}${b}`); return out; };
export const PALETTES = [
  { id: 'office', ko: 'Office', en: 'Office', colors: ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', ...STANDARD_COLORS] },
  { id: 'apple', ko: 'Apple', en: 'Apple', colors: ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#30b0c7', '#32ade6', '#007aff', '#5856d6', '#af52de', '#ff2d55', '#a2845e', '#8e8e93', '#000000', '#ffffff'] },
  { id: 'crayons', ko: '크레용', en: 'Crayons', colors: CRAYONS.map((c) => c[1]) },
  { id: 'websafe', ko: '웹 안전 색', en: 'Web Safe Colors', colors: websafe() },
  { id: 'gray', ko: '회색조', en: 'Grayscale', colors: Array.from({ length: 16 }, (_, i) => rgbaToHex({ r: i * 17, g: i * 17, b: i * 17 })) },
  { id: 'pastel', ko: '파스텔', en: 'Pastel', colors: ['#fde2e4', '#fad2e1', '#e2ece9', '#bee1e6', '#f0efeb', '#dfe7fd', '#cddafd', '#fff1e6', '#eae4e9', '#fff1c1', '#d8f3dc', '#cdb4db', '#ffc8dd', '#ffafcc', '#bde0fe', '#a2d2ff'] },
  { id: 'earth', ko: '흙색', en: 'Earth Tones', colors: ['#3d2b1f', '#5c4033', '#6f4e37', '#8b5a2b', '#a0522d', '#c19a6b', '#d2b48c', '#e1c699', '#556b2f', '#6b8e23', '#808000', '#8f9779', '#704214', '#b5651d', '#cc7722', '#e2725b'] },
];

const THEME_NAMES = { bg: ['배경', 'Background'], text: ['텍스트', 'Text'], title: ['제목', 'Title'], accent1: ['강조 1', 'Accent 1'], accent2: ['강조 2', 'Accent 2'], accent3: ['강조 3', 'Accent 3'], accent4: ['강조 4', 'Accent 4'], accent5: ['강조 5', 'Accent 5'], accent6: ['강조 6', 'Accent 6'], link: ['하이퍼링크', 'Hyperlink'] };
const themeName = (k) => { const p = THEME_NAMES[k]; return p ? (document.documentElement.lang === 'en' ? p[1] : p[0]) : k; };

/** Readable name of a model colour ("Accent 1, Darker 25%", "#FF0000", "50% transparent"). */
export function colorLabel(c, theme = store.doc?.theme) {
  if (!c) return t('i.none');
  const { base, mods } = parseColor(c);
  let s;
  if (base.startsWith('theme:')) {
    s = themeName(base.slice(6));
    const lm = mods.find((m) => m[0] === 'lumMod')?.[1], lo = mods.find((m) => m[0] === 'lumOff')?.[1];
    if (lo > 0) s += `, ${t('fl.lighter', { n: Math.round(lo * 100) })}`;
    else if (lm !== undefined && lm < 1) s += `, ${t('fl.darker', { n: Math.round((1 - lm) * 100) })}`;
  } else s = (resolveColor(base, theme) || '').slice(0, 7).toUpperCase();
  const tr = transparencyOf(c);
  if (tr > 0.001) s += ` · ${Math.round(tr * 100)}%`;
  return s;
}

/** Swatch CSS (checkerboard behind translucent colours). */
export const swatchCss = (hex) => `background:linear-gradient(${hex},${hex}),repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/8px 8px`;

function recentColors() { try { return JSON.parse(localStorage.getItem('msm.recentColors') || '[]').filter((c) => typeof c === 'string'); } catch { return []; } }
export function rememberColor(c) {
  if (!c || c.startsWith('theme:')) return;
  const l = [c, ...recentColors().filter((x) => x !== c)].slice(0, 10);
  try { localStorage.setItem('msm.recentColors', JSON.stringify(l)); } catch { /* storage off */ }
}

/**
 * The colour popup under `anchor`. opts: { value, onPick(color|null), onLive?(color), allowNone, allowTheme, title }.
 * Returns the popover handle.
 */
export function colorPopup(anchor, opts = {}) {
  const doc = anchor.ownerDocument;
  ensureFlStyles(doc);
  const theme = store.doc?.theme;
  const el = (tag, cls, html) => { const x = doc.createElement(tag); if (cls) x.className = cls; if (html != null) x.innerHTML = html; return x; };
  const pop = el('div', 'fl-cpop color-pop');
  pop.dataset.testid = 'fl-color-popup';
  let tr = opts.value ? transparencyOf(opts.value) : 0;
  const pick = (c, keepOpen = false) => {
    const v = c && tr > 0 ? adjustColor(c, { transparency: tr }) : c;
    if (v) rememberColor(parseColor(v).base.startsWith('#') ? v : null);
    opts.onPick?.(v);
    if (!keepOpen) h.close();
  };
  const cell = (c, title, val = c) => {
    const b = el('button', 'fl-cell');
    b.type = 'button';
    b.title = title;
    b.style.cssText = swatchCss(resolveColor(c, theme));
    b.dataset.color = val;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => pick(val));
    return b;
  };
  if (opts.allowTheme !== false && theme) {
    pop.appendChild(el('div', 'fl-head', escapeHtml(t('i.themeColors'))));
    const g = el('div', 'fl-grid fl-theme');
    for (const k of THEME_COLOR_KEYS) g.appendChild(cell(`theme:${k}`, themeName(k)));
    pop.appendChild(g);
    const tg = el('div', 'fl-grid fl-tints');
    for (let row = 0; row < 5; row++) {
      for (const k of THEME_COLOR_KEYS) {
        const [kind, n, mods] = tintRows(theme.colors[k])[row];
        const v = formatColor(`theme:${k}`, mods);
        tg.appendChild(cell(v, `${themeName(k)}, ${t(kind === 'lighter' ? 'fl.lighter' : 'fl.darker', { n })}`));
      }
    }
    pop.appendChild(tg);
  }
  pop.appendChild(el('div', 'fl-head', escapeHtml(t('fl.standardColors'))));
  const sg = el('div', 'fl-grid');
  for (const c of STANDARD_COLORS) sg.appendChild(cell(c, c.toUpperCase()));
  pop.appendChild(sg);
  const rec = recentColors();
  if (rec.length) {
    pop.appendChild(el('div', 'fl-head', escapeHtml(t('fl.recentColors'))));
    const rg = el('div', 'fl-grid fl-recent');
    for (const c of rec) rg.appendChild(cell(c, colorLabel(c)));
    pop.appendChild(rg);
  }
  // transparency (applies to the current colour at once, and to the next pick)
  const trRow = el('div', 'fl-tr');
  trRow.innerHTML = `<span class="fl-tr-l">${icon('flTransparency')}<span>${escapeHtml(t('fl.transparency'))}</span></span>`;
  const rng = doc.createElement('input');
  rng.type = 'range'; rng.min = '0'; rng.max = '100'; rng.value = String(Math.round(tr * 100));
  rng.dataset.testid = 'fl-transparency';
  const num = el('span', 'fl-tr-n', `${Math.round(tr * 100)}%`);
  const applyTr = (live) => {
    tr = Number(rng.value) / 100; num.textContent = `${rng.value}%`;
    if (!opts.value) return;
    const v = adjustColor(opts.value, { transparency: tr });
    if (live) opts.onLive?.(v); else opts.onPick?.(v);
  };
  rng.addEventListener('input', () => applyTr(true));
  rng.addEventListener('change', () => applyTr(false));
  trRow.append(rng, num);
  pop.appendChild(trRow);
  const btns = el('div', 'fl-btns');
  const mk = (ic, label, fn, testid) => { const b = el('button', 'ibtn fl-btn', `${icon(ic)}<span>${escapeHtml(label)}</span>`); b.type = 'button'; b.title = label; if (testid) b.dataset.testid = testid; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', fn); return b; };
  if (opts.allowNone !== false) btns.appendChild(mk('flNoColor', t('fl.noColor'), () => { opts.onPick?.(null); h.close(); }, 'fl-no-color'));
  btns.appendChild(mk('flMoreColors', t('fl.moreColors'), async () => {
    h.close();
    const c = await moreColorsDialog(opts.value || '#4472c4', { tab: 'custom' });
    if (c) { rememberColor(c); opts.onPick?.(c); }
  }, 'fl-more-colors'));
  btns.appendChild(mk('flWheel', t('fl.colorWheel'), async () => {
    h.close();
    const c = await moreColorsDialog(opts.value || '#4472c4', { tab: 'wheel' });
    if (c) { rememberColor(c); opts.onPick?.(c); }
  }, 'fl-color-wheel'));
  btns.appendChild(mk('eyedropper', t('tx.eyedropper'), async () => {
    h.close();
    const { pickScreenColor } = await import('./colorTools.js');
    const c = await pickScreenColor(doc.defaultView);
    if (c) { const v = tr > 0 ? adjustColor(c, { transparency: tr }) : c; rememberColor(v); opts.onPick?.(v); }
  }, 'fl-eyedropper'));
  pop.appendChild(btns);
  const h = popover(anchor, pop, { onClose: opts.onClose });
  return h;
}

// ───────────────────────────── More Colors ─────────────────────────────

/** Hexagonal "Standard" colour honeycomb (PowerPoint's More Colors › Standard): [{ x, y, color }]. */
export function honeycomb() {
  const out = [];
  const R = 6;
  for (let q = -R; q <= R; q++) {
    for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) {
      const x = q + r / 2, y = r * 0.866;
      const dist = Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r)) / R;
      const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360 + 90) % 360;
      const c = hslToRgb(hue, dist === 0 ? 0 : 1, 1 - dist * 0.5);
      out.push({ x, y, color: rgbaToHex(c) });
    }
  }
  return out;
}

/** The More Colors dialog. Resolves to a colour string ('#rrggbb' / '#rrggbbaa') or null. */
export function moreColorsDialog(value, { tab = 'custom' } = {}) {
  const theme = store.doc?.theme;
  const cur = hexToRgba(resolveColor(value || '#000000', theme)) || { r: 0, g: 0, b: 0, a: 1 };
  const st = { r: cur.r, g: cur.g, b: cur.b, a: cur.a };
  const body = document.createElement('div');
  body.className = 'fl-more';
  ensureFlStyles(document);
  const tabs = [['standard', 'fl.tabStandard', 'flHoney'], ['custom', 'fl.tabCustom', 'flSliders'], ['wheel', 'fl.tabWheel', 'flWheel'], ['crayons', 'fl.tabCrayons', 'flCrayon'], ['palettes', 'fl.tabPalettes', 'flPalette']];
  const strip = document.createElement('div');
  strip.className = 'fl-tabs';
  const pane = document.createElement('div');
  pane.className = 'fl-pane';
  const preview = document.createElement('div');
  preview.className = 'fl-preview';
  preview.innerHTML = `<div class="fl-pv-l">${escapeHtml(t('fl.new'))}</div><div class="fl-pv new"></div><div class="fl-pv old" style="${swatchCss(rgbaToHex(cur))}"></div><div class="fl-pv-l">${escapeHtml(t('fl.current'))}</div>`;
  const hexOut = () => rgbaToHex(st);
  const listeners = [];
  const changed = (from) => {
    preview.querySelector('.new').style.cssText = swatchCss(hexOut());
    for (const f of listeners) f(from);
  };
  const show = (id) => {
    strip.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
    listeners.length = 0;
    pane.innerHTML = '';
    pane.appendChild(PANES[id]());
    changed('tab');
  };
  for (const [id, key, ic] of tabs) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.tab = id; b.dataset.testid = `fl-tab-${id}`;
    b.innerHTML = `${icon(ic)}<span>${escapeHtml(t(key))}</span>`;
    b.title = t(key);
    b.addEventListener('click', () => show(id));
    strip.appendChild(b);
  }
  const swatchGrid = (colors, cols, cls = '') => {
    const g = document.createElement('div');
    g.className = `fl-grid ${cls}`;
    g.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    for (const [name, c] of colors) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fl-cell'; b.title = name; b.style.cssText = swatchCss(c); b.dataset.color = c;
      b.addEventListener('click', () => { Object.assign(st, { ...hexToRgba(c), a: st.a }); g.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); b.classList.add('on'); changed('grid'); });
      g.appendChild(b);
    }
    return g;
  };
  const alphaRow = () => {
    const row = document.createElement('div');
    row.className = 'fl-row';
    row.innerHTML = `<label>${escapeHtml(t('fl.transparency'))}</label>`;
    const r = document.createElement('input');
    r.type = 'range'; r.min = '0'; r.max = '100'; r.value = String(Math.round((1 - st.a) * 100)); r.dataset.testid = 'fl-more-transparency';
    const n = document.createElement('span'); n.className = 'fl-tr-n'; n.textContent = `${r.value}%`;
    r.addEventListener('input', () => { st.a = 1 - Number(r.value) / 100; n.textContent = `${r.value}%`; changed('alpha'); });
    row.append(r, n);
    return row;
  };
  const PANES = {
    standard() {
      const wrap = document.createElement('div');
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '-7.5 -6.6 15 13.2'); svg.setAttribute('class', 'fl-honey');
      const hex = (x, y) => { const p = []; for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i + Math.PI / 6; p.push(`${(x + 0.577 * Math.cos(a)).toFixed(3)},${(y + 0.577 * Math.sin(a)).toFixed(3)}`); } return p.join(' '); };
      for (const c of honeycomb()) {
        const pg = document.createElementNS(svgNS, 'polygon');
        pg.setAttribute('points', hex(c.x, c.y)); pg.setAttribute('fill', c.color); pg.setAttribute('stroke', '#0003'); pg.setAttribute('stroke-width', '0.04');
        pg.dataset.color = c.color;
        pg.addEventListener('click', () => { Object.assign(st, { ...hexToRgba(c.color), a: st.a }); svg.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); pg.classList.add('on'); changed('grid'); });
        svg.appendChild(pg);
      }
      wrap.appendChild(svg);
      wrap.appendChild(swatchGrid(Array.from({ length: 15 }, (_, i) => { const v = Math.round((i / 14) * 255); const c = rgbaToHex({ r: v, g: v, b: v }); return [c, c]; }), 15));
      wrap.appendChild(alphaRow());
      return wrap;
    },
    custom() {
      const wrap = document.createElement('div');
      // hue × saturation square + luminance bar (PowerPoint's Custom tab)
      const sq = document.createElement('canvas'); sq.width = 240; sq.height = 150; sq.className = 'fl-sq'; sq.dataset.testid = 'fl-hs-square';
      const lum = document.createElement('canvas'); lum.width = 18; lum.height = 150; lum.className = 'fl-lum'; lum.dataset.testid = 'fl-lum-bar';
      const g = sq.getContext('2d');
      for (let x = 0; x < 240; x++) for (let y = 0; y < 150; y += 3) { const c = hslToRgb((x / 240) * 360, 1 - y / 150, 0.5); g.fillStyle = rgbaToHex(c); g.fillRect(x, y, 1, 3); }
      const marks = document.createElement('div'); marks.className = 'fl-sqwrap'; marks.append(sq, lum);
      const dot = document.createElement('i'); dot.className = 'fl-dot'; marks.appendChild(dot);
      const tick = document.createElement('i'); tick.className = 'fl-tick'; marks.appendChild(tick);
      const drawLum = () => {
        const { h, s } = rgbToHsl(st.r, st.g, st.b);
        const lg = lum.getContext('2d');
        for (let y = 0; y < 150; y++) { lg.fillStyle = rgbaToHex(hslToRgb(h, s, 1 - y / 150)); lg.fillRect(0, y, 18, 1); }
        const { l } = rgbToHsl(st.r, st.g, st.b);
        dot.style.left = `${(h / 360) * 240}px`; dot.style.top = `${(1 - s) * 150}px`;
        tick.style.top = `${(1 - l) * 150}px`;
      };
      const drag = (elm, fn) => elm.addEventListener('pointerdown', (e) => {
        elm.setPointerCapture?.(e.pointerId);
        const mv = (ev) => { const r = elm.getBoundingClientRect(); fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))); };
        mv(e);
        const up = () => { elm.removeEventListener('pointermove', mv); elm.removeEventListener('pointerup', up); };
        elm.addEventListener('pointermove', mv); elm.addEventListener('pointerup', up);
      });
      drag(sq, (u, v) => { const { l } = rgbToHsl(st.r, st.g, st.b); Object.assign(st, hslToRgb(u * 360, 1 - v, l < 0.02 || l > 0.98 ? 0.5 : l)); changed('square'); });
      drag(lum, (u, v) => { const { h, s } = rgbToHsl(st.r, st.g, st.b); Object.assign(st, hslToRgb(h, s, 1 - v)); changed('lum'); });
      wrap.appendChild(marks);
      // fields: RGB, HSL, Hex
      const fields = document.createElement('div'); fields.className = 'fl-fields';
      const numIn = (label, testid, get, set, max) => {
        const row = document.createElement('label'); row.className = 'fl-f';
        row.innerHTML = `<span>${escapeHtml(label)}</span>`;
        const i = document.createElement('input'); i.type = 'number'; i.min = '0'; i.max = String(max); i.dataset.testid = testid;
        i.addEventListener('keydown', (e) => e.stopPropagation());
        i.addEventListener('change', () => { set(Math.min(max, Math.max(0, Number(i.value) || 0))); changed(testid); });
        listeners.push((from) => { if (from !== testid) i.value = String(Math.round(get())); });
        row.appendChild(i);
        return row;
      };
      const hsl = () => rgbToHsl(st.r, st.g, st.b);
      fields.append(
        numIn(t('fl.red'), 'fl-r', () => st.r, (v) => { st.r = v; }, 255),
        numIn(t('fl.green'), 'fl-g', () => st.g, (v) => { st.g = v; }, 255),
        numIn(t('fl.blue'), 'fl-b', () => st.b, (v) => { st.b = v; }, 255),
        numIn(t('fl.hue'), 'fl-h', () => hsl().h, (v) => { const x = hsl(); Object.assign(st, hslToRgb(v, x.s, x.l)); }, 360),
        numIn(t('fl.sat'), 'fl-s', () => hsl().s * 255, (v) => { const x = hsl(); Object.assign(st, hslToRgb(x.h, v / 255, x.l)); }, 255),
        numIn(t('fl.lum'), 'fl-l', () => hsl().l * 255, (v) => { const x = hsl(); Object.assign(st, hslToRgb(x.h, x.s, v / 255)); }, 255),
      );
      const hexRow = document.createElement('label'); hexRow.className = 'fl-f fl-hex';
      hexRow.innerHTML = `<span>${escapeHtml(t('fl.hex'))}</span>`;
      const hexIn = document.createElement('input'); hexIn.type = 'text'; hexIn.maxLength = 7; hexIn.dataset.testid = 'fl-hex';
      hexIn.addEventListener('keydown', (e) => e.stopPropagation());
      hexIn.addEventListener('change', () => { const c = hexToRgba(hexIn.value.trim().startsWith('#') ? hexIn.value.trim() : `#${hexIn.value.trim()}`); if (c) { Object.assign(st, { r: c.r, g: c.g, b: c.b }); changed('hex'); } });
      listeners.push((from) => { if (from !== 'hex') hexIn.value = rgbaToHex({ ...st, a: 1 }).toUpperCase(); });
      hexRow.appendChild(hexIn);
      fields.appendChild(hexRow);
      wrap.appendChild(fields);
      wrap.appendChild(alphaRow());
      listeners.push(drawLum);
      return wrap;
    },
    wheel() {
      const wrap = document.createElement('div');
      const cv = document.createElement('canvas'); cv.width = 180; cv.height = 180; cv.className = 'fl-wheel'; cv.dataset.testid = 'fl-wheel';
      const g = cv.getContext('2d');
      const img = g.createImageData(180, 180);
      for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) {
        const dx = x - 90, dy = y - 90, r = Math.hypot(dx, dy) / 90, i = (y * 180 + x) * 4;
        if (r > 1) { img.data[i + 3] = 0; continue; }
        const c = hsvToRgb(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, r, 1);
        img.data[i] = c.r; img.data[i + 1] = c.g; img.data[i + 2] = c.b; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      const holder = document.createElement('div'); holder.className = 'fl-wheelwrap';
      const dot = document.createElement('i'); dot.className = 'fl-dot';
      holder.append(cv, dot);
      const bright = document.createElement('input'); bright.type = 'range'; bright.min = '0'; bright.max = '100'; bright.dataset.testid = 'fl-brightness';
      const sync = () => { const v = rgbToHsv(st.r, st.g, st.b); bright.value = String(Math.round(v.v * 100)); const a = (v.h * Math.PI) / 180; dot.style.left = `${90 + Math.cos(a) * v.s * 90}px`; dot.style.top = `${90 + Math.sin(a) * v.s * 90}px`; };
      cv.addEventListener('pointerdown', (e) => {
        cv.setPointerCapture?.(e.pointerId);
        const mv = (ev) => {
          const r = cv.getBoundingClientRect();
          const dx = ((ev.clientX - r.left) / r.width) * 180 - 90, dy = ((ev.clientY - r.top) / r.height) * 180 - 90;
          const s = Math.min(1, Math.hypot(dx, dy) / 90), h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
          const v = Number(bright.value) / 100 || 1;
          Object.assign(st, hsvToRgb(h, s, v)); changed('wheel');
        };
        mv(e);
        const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); };
        cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up);
      });
      bright.addEventListener('input', () => { const v = rgbToHsv(st.r, st.g, st.b); Object.assign(st, hsvToRgb(v.h, v.s, Number(bright.value) / 100)); changed('bright'); });
      const row = document.createElement('div'); row.className = 'fl-row';
      row.innerHTML = `<label>${escapeHtml(t('fl.brightness'))}</label>`;
      row.appendChild(bright);
      wrap.append(holder, row, alphaRow());
      listeners.push(sync);
      return wrap;
    },
    crayons() {
      const wrap = document.createElement('div');
      wrap.appendChild(swatchGrid(CRAYONS, 8, 'fl-crayons'));
      wrap.appendChild(alphaRow());
      return wrap;
    },
    palettes() {
      const wrap = document.createElement('div');
      const sel = document.createElement('select'); sel.dataset.testid = 'fl-palette';
      for (const p of PALETTES) { const o = document.createElement('option'); o.value = p.id; o.textContent = document.documentElement.lang === 'en' ? p.en : p.ko; sel.appendChild(o); }
      const host = document.createElement('div');
      const draw = () => { const p = PALETTES.find((x) => x.id === sel.value); host.innerHTML = ''; host.appendChild(swatchGrid(p.colors.map((c) => [c.toUpperCase(), c]), p.colors.length > 60 ? 18 : 8)); };
      sel.addEventListener('change', draw);
      draw();
      wrap.append(sel, host, alphaRow());
      return wrap;
    },
  };
  const right = document.createElement('div'); right.className = 'fl-right'; right.append(preview);
  const main = document.createElement('div'); main.className = 'fl-main'; main.append(pane, right);
  body.append(flStyleNode(), strip, main);
  show(tab);
  const ctx = openDialog({ id: 'fl-colors', title: t('fl.colors'), icon: 'flMoreColors', size: 'm', className: 'fl-colors-box', body, buttons: [{ label: t('btn.cancel'), value: null, icon: 'close' }, { label: t('btn.ok'), primary: true, icon: 'check', action: () => hexOut() }] });
  return ctx.result;
}
