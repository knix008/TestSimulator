// Rulers, the scale bar and the steps of the grid: the same on the drawings and over the 3D view.
import { L } from './i18n.js';

/** How wide the rulers are, and the lengths of a foot and a metre. */
export const RULER = 22;
const UNITS = { mm: 1, m: 1000, ft: 304.8 };

/** The colours of the page, for what is drawn over a picture. */
export function inks() {
  const css = getComputedStyle(document.documentElement);
  const color = (n) => css.getPropertyValue(n).trim();
  return { text: color('--text'), line: color('--border'), band: color('--panel'), font: getComputedStyle(document.body).fontFamily };
}

/** The large square of the grid and the numbered step of the rulers: 5 or 10, 50, 100 … of the unit. `scale` is pixels a millimetre. */
export function stepOf(o, scale) {
  const unit = UNITS[o.unit] ?? 1;
  // A view that is just being hidden has no size: nothing would ever be wide enough.
  if (!(scale > 0 && scale < Infinity)) return unit;
  for (let n = -3; ; n++) for (const s of [5, 10]) { const step = s * 10 ** n * unit; if (step * scale >= 50) return step; }
}

/** Rulers at the top and at the left of a picture w × h, with the place of the mouse in red. `zero`
 *  is where 0 lies on the screen; `way` is −1 where the numbers grow to the left or downwards. */
export function rulers(g, w, h, ink, { o, scale, zero, mouse, way = [1, 1] }) {
  const unit = UNITS[o.unit] ?? 1;
  const step = stepOf(o, scale);
  const small = step / 5;
  // A number every so many large squares, so that there is air between them.
  const every = 5 * [1, 2, 4, 5, 10].find((n) => n * step * scale >= 130 || n === 10);
  const word = (v) => String(Math.round((v / unit) * 1000) / 1000);
  const band = (length, from, turn, sign) => {
    g.save();
    // The left ruler is the upper one turned upright: its numbers read from the right.
    if (turn) { g.translate(0, length); g.rotate(-Math.PI / 2); }
    g.fillStyle = ink.band; g.fillRect(0, 0, length, RULER);
    g.beginPath(); g.moveTo(0, RULER - 0.5); g.lineTo(length, RULER - 0.5);
    const first = Math.ceil((-from / scale) / small);
    g.fillStyle = ink.text; g.font = `10px ${ink.font}`; g.textAlign = 'left'; g.textBaseline = 'top';
    for (let i = first; ; i++) {
      const x = from + i * small * scale;
      if (x > length) break;
      const large = i % 5 === 0;
      const named = i % every === 0;
      g.moveTo(Math.round(x) + 0.5, named ? 4 : large ? RULER - 9 : RULER - 5); g.lineTo(Math.round(x) + 0.5, RULER);
      if (named) g.fillText(word(i * small * sign), Math.round(x) + 4, 3);
    }
    g.globalAlpha = 0.6; g.strokeStyle = ink.text; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
    const at = mouse && (turn ? length - mouse[1] : mouse[0]);
    if (at !== null && at >= 0) {
      g.strokeStyle = g.fillStyle = '#e0261b'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(at, 0); g.lineTo(at, RULER); g.stroke();
      g.beginPath(); g.moveTo(at - 5, RULER - 7); g.lineTo(at + 5, RULER - 7); g.lineTo(at, RULER); g.closePath(); g.fill();
    }
    g.restore();
  };
  g.setLineDash([]);
  band(w, zero[0], false, way[0]);
  band(h, h - zero[1], true, way[1]);
  g.fillStyle = ink.band; g.fillRect(0, 0, RULER, RULER);
  g.fillStyle = ink.text; g.font = `9px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(o.unit, RULER / 2, RULER / 2);
}

/** The scale: how much smaller than life the picture is on the screen, and a bar of a round length.
 *  `at` is its place as a share of what is free. Answers with the box it takes. */
export function scaleBar(g, w, h, ink, { o, scale, at }) {
  const foot = o.unit === 'ft' || o.unit === 'in';
  const long = foot ? UNITS.ft : 1000;
  let size = 0;
  for (let n = -3; !size; n++) for (const s of [1, 2, 5]) if (!size && s * 10 ** n * long * scale >= 90) size = s * 10 ** n;
  const px = size * long * scale;
  const word = (v) => { const u = foot ? 'ft' : size < 1 ? 'mm' : 'm'; return `${Math.round((u === 'mm' ? v * 1000 : v) * 1000) / 1000}${v === size ? ` ${u}` : ''}`; };
  const [bw, bh] = [px + 52, 46];
  const least = o.rulers ? RULER : 0;
  const [u, v] = at ?? [0.02, 0.98];
  const [x, y] = [Math.round(least + (w - bw - least) * u), Math.round(least + (h - bh - least) * v)];
  // A pixel of a page is 1/96 inch.
  const ratio = 96 / 25.4 / scale;
  const round = 10 ** Math.max(0, Math.floor(Math.log10(ratio)) - 1);
  g.save();
  g.setLineDash([]);
  g.globalAlpha = 0.9; g.fillStyle = ink.band; g.strokeStyle = ink.line; g.lineWidth = 1;
  g.beginPath(); g.roundRect(x + 0.5, y + 0.5, bw - 1, bh - 1, 6); g.fill(); g.stroke();
  g.globalAlpha = 1; g.fillStyle = ink.text; g.strokeStyle = ink.text;
  g.font = `600 11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'top';
  g.fillText(`${L('축척', 'Scale')} 1:${(Math.round(ratio / round) * round).toLocaleString('en')}`, x + bw / 2, y + 5);
  const [bx, by] = [x + 18, y + 20];
  for (let i = 0; i < 4; i++) { if (i % 2 === 0) g.fillRect(bx + (px / 4) * i, by, px / 4, 6); }
  g.strokeRect(bx, by, px, 6);
  g.font = `10px ${ink.font}`;
  for (const k of [0, 0.5, 1]) g.fillText(word(size * k), bx + px * k, y + 30);
  g.restore();
  return [x, y, bw, bh];
}

/** The place of a dragged bar as a share of what is free, so that it stays in the picture when the window changes. */
export function barAt(o, [, , bw, bh], w, h, x, y) {
  const least = o.rulers ? RULER : 0;
  const share = (v, room) => Math.min(1, Math.max(0, (v - least) / Math.max(1, room)));
  return [share(x, w - bw - least), share(y, h - bh - least)];
}
export const inBar = (bar, x, y) => Boolean(bar) && x >= bar[0] && x <= bar[0] + bar[2] && y >= bar[1] && y <= bar[1] + bar[3];
