// Ink to math: handwritten mathematics read as TeX, and the pad it is written on (in the equation window).
//
//   const tex = await inkToLatex(strokes, read);   strokes: as in ink.js; read(strokes) → the text they say
//   (readStrokes: the handwriting reader of the core, pdf.inkText)
//   const pad = mathPad(host, { onRead(tex) });    a writing pad with Read, Undo and Clear; reads by itself too
//
// How a formula is read: a long flat stroke with writing above and below it (and room between) is a fraction
// bar; the rest is cut into symbols where their strokes overlap across; a symbol much smaller than the one
// before it and raised is a superscript, lowered a subscript. Minus, equals and plus are known by their
// strokes; everything else on one level is read as a line of text and turned into TeX (×, ÷, ±, ≤, π, … become
// their commands).
import { inkSurface, drawInk, inkState, INK_COLORS } from './ink.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

const boxOf = (strokes) => strokes.flatMap((s) => s.points).reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);
const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Letters and signs as TeX. */
const TEX = { '×': '\\times ', '÷': '\\div ', '±': '\\pm ', '∓': '\\mp ', '≤': '\\le ', '≥': '\\ge ', '≠': '\\ne ', '≈': '\\approx ', '∞': '\\infty ', 'π': '\\pi ', 'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'δ': '\\delta ', 'θ': '\\theta ', 'λ': '\\lambda ', 'μ': '\\mu ', 'σ': '\\sigma ', 'φ': '\\phi ', 'ω': '\\omega ', 'Σ': '\\sum ', '∑': '\\sum ', '∏': '\\prod ', '√': '\\sqrt ', '∫': '\\int ', '→': '\\to ', '·': '\\cdot ', '∂': '\\partial ', 'Δ': '\\Delta ', '−': '-', '–': '-' };
/** Text read from handwriting as TeX. */
export const texOf = (text) => [...String(text ?? '').replace(/\s+/g, ' ').trim()].map((c) => TEX[c] ?? (/[{}\\#$%&_^]/.test(c) ? `\\${c}` : c)).join('').replace(/ {2,}/g, ' ').replace(/ +$/, '');

const flat = (b) => b[2] - b[0] > 3 * Math.max(1, b[3] - b[1]);
const upright = (b) => b[3] - b[1] > 3 * Math.max(1, b[2] - b[0]);

/** A sign known by its strokes alone: '-', '=', '+', or null. */
export function signOf(strokes) {
  const boxes = strokes.map((s) => boxOf([s]));
  if (strokes.length === 1 && flat(boxes[0])) return '-';
  if (strokes.length === 2 && boxes.every(flat)) {
    const [a, b] = boxes;
    const overlap = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    if (overlap > 0.5 * Math.min(a[2] - a[0], b[2] - b[0])) return '=';
  }
  if (strokes.length === 2) {
    const h = boxes.findIndex(flat);
    const v = boxes.findIndex(upright);
    if (h >= 0 && v >= 0 && h !== v) {
      const [hx, hy] = mid(boxes[h]); const [vx, vy] = mid(boxes[v]);
      const [hw, vh] = [boxes[h][2] - boxes[h][0], boxes[v][3] - boxes[v][1]];
      if (Math.abs(hx - vx) < hw * 0.25 && Math.abs(hy - vy) < vh * 0.25) return '+';
    }
  }
  return null;
}

/** The strokes cut into symbols: strokes that overlap across belong together; left to right. */
export function symbolsOf(strokes) {
  const items = strokes.map((s) => ({ strokes: [s], box: boxOf([s]) })).sort((a, b) => a.box[0] - b.box[0]);
  const out = [];
  for (const it of items) {
    const last = out[out.length - 1];
    const overlap = last ? Math.min(last.box[2], it.box[2]) - Math.max(last.box[0], it.box[0]) : -1;
    if (last && overlap > 0.35 * Math.min(last.box[2] - last.box[0], it.box[2] - it.box[0]) + 0.01) {
      last.strokes.push(...it.strokes);
      last.box = boxOf(last.strokes);
    } else out.push({ ...it });
  }
  return out;
}

/** A fraction bar: a long flat stroke with writing above and below it and some room between. → its parts or null. */
export function fractionOf(strokes) {
  const bars = strokes.map((s) => ({ s, b: boxOf([s]) })).filter(({ b }) => flat(b)).sort((a, b) => (b.b[2] - b.b[0]) - (a.b[2] - a.b[0]));
  for (const { s, b } of bars) {
    const w = b[2] - b[0];
    const y = (b[1] + b[3]) / 2;
    const over = []; const under = []; const left = []; const right = [];
    let crossed = false;
    for (const o of strokes) {
      if (o === s) continue;
      const ob = boxOf([o]);
      const [cx] = mid(ob);
      if (cx < b[0]) { left.push(o); continue; }
      if (cx > b[2]) { right.push(o); continue; }
      if (ob[1] < y && ob[3] > y) crossed = true;
      (ob[3] <= y ? over : under).push(o);
    }
    if (crossed || !over.length || !under.length) continue;
    const top = boxOf(over); const bottom = boxOf(under);
    const room = w * 0.05;
    if (y - top[3] < room || bottom[1] - y < room) continue;
    if (top[2] - top[0] > w * 1.15 || bottom[2] - bottom[0] > w * 1.15) continue;
    return { over, under, left, right };
  }
  return null;
}

/** Reads strokes as TeX. read(strokes) → Promise of the text (see the top of this file). */
export async function inkToLatex(strokes, read) {
  const list = (strokes ?? []).filter((s) => s.points?.length);
  if (!list.length) return '';
  const frac = fractionOf(list);
  if (frac) return `${await inkToLatex(frac.left, read)}\\frac{${await inkToLatex(frac.over, read)}}{${await inkToLatex(frac.under, read)}}${await inkToLatex(frac.right, read)}`;
  const symbols = symbolsOf(list);
  // Each symbol's level: 0 on the line, 1 raised (superscript), -1 lowered (subscript), against the last on the line.
  let base = null;
  for (const sym of symbols) {
    sym.sign = signOf(sym.strokes);
    const h = sym.box[3] - sym.box[1];
    sym.level = 0;
    if (base && !sym.sign) {
      const bh = base.box[3] - base.box[1];
      const cy = (sym.box[1] + sym.box[3]) / 2;
      if (h < bh * 0.75 && cy < base.box[1] + bh * 0.3) sym.level = 1;
      else if (h < bh * 0.75 && cy > base.box[1] + bh * 0.8) sym.level = -1;
    }
    if (!sym.level && !sym.sign) base = sym;
  }
  // Runs on one level are read together (the reader knows a line better than a letter).
  const runs = [];
  for (const sym of symbols) {
    const last = runs[runs.length - 1];
    if (last && last.level === sym.level && !sym.sign && !last.sign) last.strokes.push(...sym.strokes);
    else runs.push({ level: sym.level, sign: sym.sign, strokes: [...sym.strokes] });
  }
  let out = '';
  for (const run of runs) {
    const text = run.sign ?? texOf(await read(run.strokes));
    if (!text) continue;
    out += run.level > 0 ? `^{${text}}` : run.level < 0 ? `_{${text}}` : text;
  }
  return out;
}

/** The core's handwriting reader: strokes → the text they say. */
export async function readStrokes(strokes, lang = 'auto') {
  const { lines } = await native.core('pdf.inkText', { strokes: strokes.map((s) => s.points.map((p) => [p.x, p.y])), lang });
  return (lines ?? []).map((l) => l.text).join(' ');
}

/**
 * A writing pad in `host`: the strokes stay on it; a moment after the last stroke (or with Read) they are read
 * and onRead(tex) gets the result. → { strokes, read(), clear(), undo(), add(stroke), close() }
 */
export function mathPad(host, { onRead, read = readStrokes, wait = 900 } = {}) {
  const el = document.createElement('div');
  el.className = 'ink-math-pad';
  const b = (act, glyph, label) => `<button type="button" class="small-button" data-pad="${act}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;
  el.innerHTML = `<div class="ink-math-head">${icon('inkgapMath')}<span class="grow">${escapeHtml(t('inkgap.padHint'))}</span>${b('read', 'inkgapRead', t('inkgap.padRead'))}${b('undo', 'undo', t('inkgap.padUndo'))}${b('clear', 'trash', t('inkgap.padClear'))}</div><div class="ink-math-area"><canvas class="ink-math-ink"></canvas></div>`;
  host.appendChild(el);
  const area = el.querySelector('.ink-math-area');
  const kept = el.querySelector('.ink-math-ink');
  const strokes = [];
  const state = { ...inkState(), color: INK_COLORS[0], width: 2.5 };
  const ratio = globalThis.devicePixelRatio || 1;
  const redraw = () => {
    const [w, h] = [area.clientWidth, area.clientHeight];
    kept.width = Math.max(1, Math.round(w * ratio)); kept.height = Math.max(1, Math.round(h * ratio));
    Object.assign(kept.style, { width: `${w}px`, height: `${h}px` });
    const g = kept.getContext('2d');
    g.scale(ratio, ratio);
    for (const s of strokes) drawInk(g, s);
  };
  let timer = 0;
  let reading = Promise.resolve('');
  const readNow = () => {
    clearTimeout(timer);
    const list = strokes.slice();
    reading = (list.length ? inkToLatex(list, read) : Promise.resolve('')).then((tex) => { if (list.length === strokes.length) onRead?.(tex); return tex; });
    return reading;
  };
  const add = (stroke) => { strokes.push(stroke); redraw(); clearTimeout(timer); timer = setTimeout(readNow, wait); };
  const surface = inkSurface(area, {
    tool: () => state,
    toPoint: (event) => { const r = area.getBoundingClientRect(); return { x: event.clientX - r.left, y: event.clientY - r.top }; },
    toScreen: (p) => ({ x: p.x, y: p.y }),
    onStroke: add,
  });
  const clear = () => { strokes.length = 0; redraw(); onRead?.(''); };
  const undo = () => { strokes.pop(); redraw(); readNow(); };
  el.querySelector('.ink-math-head').addEventListener('click', (event) => {
    const act = event.target.closest('[data-pad]')?.dataset.pad;
    if (act === 'read') readNow();
    if (act === 'clear') clear();
    if (act === 'undo') undo();
  });
  const sizes = new ResizeObserver(redraw);
  sizes.observe(area);
  const api = { el, strokes, add, read: readNow, reading: () => reading, clear, undo, close() { clearTimeout(timer); sizes.disconnect(); surface.close(); el.remove(); } };
  el.pad = api;
  return api;
}
