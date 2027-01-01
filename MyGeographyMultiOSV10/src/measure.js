// Rulers, the scale and the steps of the grid: the same on the map and in 3D. Lengths are metres.
import { L, unitNow } from './i18n.js';

export const RULER = 22;
/** A pixel of a page is 1/96 inch. */
const PIXEL = 0.0254 / 96;
export const ratioOf = (scale) => 1 / (scale * PIXEL);
export const scaleOf = (ratio) => 1 / (ratio * PIXEL);

/** The colours of the page, for what is drawn over a picture. */
export function inks() {
  const css = getComputedStyle(document.documentElement);
  const color = (n) => css.getPropertyValue(n).trim();
  return { text: color('--text'), line: color('--border'), band: color('--panel'), accent: color('--accent'), font: getComputedStyle(document.body).fontFamily };
}
const foot = () => unitNow() === 'ft';
/** Metres of the unit that suits a step: m and km, or ft and mi. */
export function unitFor(step) { return foot() ? (step >= 1609 ? [1609.344, 'mi'] : [0.3048, 'ft']) : step >= 1000 ? [1000, 'km'] : [1, 'm']; }
/** A round step of at least `least` metres: 1, 2, 5, 10 … of the unit. */
export function round(least) {
  const base = foot() ? (least >= 1000 ? 1609.344 : 0.3048) : 1;
  const p = 10 ** Math.floor(Math.log10(least / base));
  return [1, 2, 5, 10].map((k) => k * p).find((v) => v >= least / base * 0.999) * base;
}
/** The fine and the bold squares of the grid. `scale` is pixels a metre. */
export function gridOf(scale) { if (!(scale > 0 && scale < Infinity)) return [1, 5]; const big = round(90 / scale); return [big / 5, big]; }

/** Rulers at the top and, unless `left` is false, at the left of a picture w × h. A red line in them
 *  shows the mouse. `zero` is where 0 lies. Without a scale they are empty but keep their place. */
export function rulers(g, w, h, ink, { scale, zero, mouse, left = true }) {
  const known = scale > 0 && scale < Infinity;
  const big = known ? round(80 / scale) : 1;
  const [unit, name] = unitFor(big);
  const word = (v) => String(Math.round((v / unit) * 1000) / 1000).replace('-', '−');
  const band = (long, from, turn) => {
    g.save();
    // The left ruler is the upper one turned upright: its numbers read from the right, north up.
    if (turn) { g.translate(0, long); g.rotate(-Math.PI / 2); }
    g.fillStyle = ink.band; g.fillRect(0, 0, long, RULER);
    g.beginPath(); g.moveTo(0, RULER - 0.5); g.lineTo(long, RULER - 0.5);
    g.fillStyle = ink.text; g.font = `10px ${ink.font}`; g.textAlign = 'left'; g.textBaseline = 'top';
    if (known) for (let i = Math.ceil(-from / scale / (big / 10)); ; i++) {
      const x = from + i * (big / 10) * scale;
      if (x > long) break;
      const k = i % 10 === 0 ? 4 : i % 5 === 0 ? RULER - 9 : RULER - 5;
      g.moveTo(Math.round(x) + 0.5, k); g.lineTo(Math.round(x) + 0.5, RULER);
      if (i % 10 === 0) g.fillText(word(i * big / 10), Math.round(x) + 4, 3);
    }
    g.globalAlpha = 0.6; g.strokeStyle = ink.text; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
    const at = mouse ? (turn ? long - mouse[1] : mouse[0]) : -1;
    if (at >= 0) { g.strokeStyle = '#e0261b'; g.lineWidth = 2; g.beginPath(); g.moveTo(at, 0); g.lineTo(at, RULER); g.stroke(); }
    g.restore();
  };
  g.setLineDash([]);
  if (left) band(h, h - zero[1], true);
  band(w, zero[0], false);
  g.fillStyle = ink.band; g.fillRect(0, 0, RULER, RULER);
  g.fillStyle = ink.text; g.font = `9px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; if (known) g.fillText(name, RULER / 2, RULER / 2);
}

/** How much smaller than life the picture is, and a bar of a round length. `at`: its place as a
 *  share of what is free. Answers with the box it takes. */
/** Below it stands whose maps these are. */
const FOOT = 18;
export function scaleBar(g, w, h, ink, { scale, at, rulers: ruled, note = '', still = false }) {
  if (!(scale > 0 && scale < Infinity)) return null;
  const size = round(90 / scale);
  const [unit, name] = unitFor(size);
  const px = size * scale;
  const [bw, bh] = [Math.max(px + 52, 150), 46];
  const least = ruled ? RULER : 0;
  const [u, v] = at ?? [0.02, 0.98];
  const [x, y] = [Math.round(least + (w - bw - least) * u), Math.round(least + (h - FOOT - bh - least) * v)];
  const ratio = ratioOf(scale);
  const near = 10 ** Math.max(0, Math.floor(Math.log10(ratio)) - 2);
  g.save(); g.setLineDash([]);
  g.globalAlpha = 0.9; g.fillStyle = ink.band; g.strokeStyle = ink.line; g.lineWidth = 1;
  g.beginPath(); g.roundRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 6); g.fill(); g.stroke();
  g.globalAlpha = 1; g.fillStyle = ink.text; g.strokeStyle = ink.text;
  g.font = `600 11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'top';
  // A ratio is true on the screen only: in a picture, whose size on paper nobody knows, the bar speaks alone.
  g.fillText(`${note || L('축척', 'Scale')}${still ? '' : ` 1:${(Math.round(ratio / near) * near).toLocaleString('en')}`}`, x + bw / 2, y + 5);
  const [bx, by] = [Math.round(x + (bw - px) / 2), y + 20];
  for (let i = 0; i < 4; i += 2) g.fillRect(bx + (px / 4) * i, by, px / 4, 6);
  g.strokeRect(bx + 0.5, by + 0.5, px - 1, 5);
  g.font = `10px ${ink.font}`;
  for (const k of [0, 0.5, 1]) g.fillText(`${Math.round(size * k / unit * 1000) / 1000}${k === 1 ? ` ${name}` : ''}`, bx + px * k, y + 30);
  g.restore();
  return [x, y, bw, bh];
}
/** The place of a dragged bar as a share of what is free, so that it stays when the window changes. */
export function barAt(ruled, [, , bw, bh], w, h, x, y) { const least = ruled ? RULER : 0; const share = (v, room) => Math.min(1, Math.max(0, (v - least) / Math.max(1, room))); return [share(x, w - bw - least), share(y, h - FOOT - bh - least)]; }
export const inBar = (bar, x, y) => Boolean(bar) && x >= bar[0] && x <= bar[0] + bar[2] && y >= bar[1] && y <= bar[1] + bar[3];

/** North, for a view turned by `angle` degrees. */
export function compass(g, x, y, r, angle, ink) {
  g.save(); g.translate(x, y);
  g.globalAlpha = 0.9; g.fillStyle = ink.band; g.strokeStyle = ink.line; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke(); g.globalAlpha = 1;
  g.rotate(-angle * Math.PI / 180);
  const k = r * 0.52;
  g.fillStyle = '#d5342a'; g.beginPath(); g.moveTo(0, -k); g.lineTo(k * 0.36, 0); g.lineTo(-k * 0.36, 0); g.fill();
  g.fillStyle = '#8a95a5'; g.beginPath(); g.moveTo(0, k); g.lineTo(k * 0.36, 0); g.lineTo(-k * 0.36, 0); g.fill();
  g.font = `700 ${Math.round(r * 0.36)}px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink.text;
  for (const [i, n] of [[0, 'N'], [1, 'E'], [2, 'S'], [3, 'W']]) { const a = i * Math.PI / 2; g.save(); g.translate(Math.sin(a) * r * 0.78, -Math.cos(a) * r * 0.78); g.rotate(angle * Math.PI / 180); g.fillStyle = i ? ink.text : '#d5342a'; g.fillText(n, 0, 0); g.restore(); }
  g.restore();
}
