// Rulers, the scale bar and the steps of the grid: the same on the drawings and over the 3D view.
import { L } from './i18n.js';
import { SCROLL } from './scrollbars.js';

/** How wide the rulers are, and the lengths of a foot and a metre. */
export const RULER = 22;
/** How tall the scale bar is (styles.css has the same). */
const TALL = 48;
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

/** A bar of a round length for a view of `k` pixels a unit: its pixels, and the numbers at its start, middle and end. */
export function lengthBar(unit, k) {
  const least = 90 / k;
  const ten = 10 ** Math.floor(Math.log10(least));
  const size = +(ten * [1, 2, 5, 10].find((f) => f * ten >= least * 0.999999)).toPrecision(6);
  const [by, name] = unit === 'mm' && size >= 1000 ? [1000, 'm'] : [1, unit === 'none' ? '' : unit === 'um' ? 'µm' : unit];
  const word = (v) => { const n = +(v / by).toPrecision(6); return Math.abs(n) >= 1e6 ? n.toExponential(0) : String(n); };
  return { px: size * k, size, words: ['0', word(size / 2), `${word(size)}${name ? ` ${name}` : ''}`] };
}
const ratio = (n) => (n < 1 ? `${+(1 / n).toPrecision(6)} : 1` : `1 : ${+n.toPrecision(6)}`);

/** The scale over a drawing: that of its paper, and a bar that shows how long things are at this
 *  zoom. The mouse moves it; its place is kept as a share of what is free, so that it stays in the
 *  picture when the window changes. */
export class ScaleBar {
  constructor(view) {
    this.view = view;
    this.el = document.createElement('div');
    this.el.className = 'scalebar';
    this.el.hidden = true;
    view.host.append(this.el);
    this.wire();
  }
  /** What is free: from, and how much. */
  room() { const { w, h, app } = this.view; const least = app.s.rulers ? RULER : 0; const most = app.s.scrollBars ? SCROLL : 0; return [least, Math.max(0, w - this.wide - least - most), Math.max(0, h - TALL - least - most)]; }
  show() {
    const { view, el } = this;
    el.hidden = !view.app.s.scaleBar;
    if (el.hidden) return;
    const { px, words } = lengthBar(view.app.state.unit, view.at.k);
    this.wide = Math.round(px) + 56;
    const title = `${L('축척', 'Scale')} ${ratio(view.scene.paper?.scale ?? 1)}`;
    const tip = L('끌어서 옮기기', 'Drag to move');
    const key = [title, tip, this.wide, ...words].join('|');
    if (key !== this.key) {
      this.key = key;
      el.title = tip;
      el.style.width = `${this.wide}px`;
      el.innerHTML = `<b>${title}</b><i></i><span>${words.map((t) => `<small>${t}</small>`).join('')}</span>`;
    }
    this.place();
  }
  place() {
    const [least, across, down] = this.room();
    const [u, v] = this.at ?? this.view.app.s.scaleAt ?? [0.015, 0.975];
    this.el.style.transform = `translate(${Math.round(least + across * u)}px, ${Math.round(least + down * v)}px)`;
  }
  wire() {
    const { el, view } = this;
    let from = null;
    const pass = (e) => { e.preventDefault(); view.canvas.dispatchEvent(new e.constructor(e.type, e)); };
    el.addEventListener('pointerdown', (e) => {
      // The other buttons and the wheel do here what they do beside the bar.
      if (e.button) { pass(e); return; }
      e.preventDefault();
      const [a, b] = [el.getBoundingClientRect(), view.host.getBoundingClientRect()];
      from = [e.clientX - a.left + b.left, e.clientY - a.top + b.top];
      el.setPointerCapture(e.pointerId);
      el.classList.add('held');
    });
    el.addEventListener('pointermove', (e) => {
      if (!from) return;
      const [least, across, down] = this.room();
      const share = (v, room) => Math.min(1, Math.max(0, (v - least) / Math.max(1, room)));
      this.at = [share(e.clientX - from[0], across), share(e.clientY - from[1], down)];
      this.place();
    });
    const end = (keep) => { if (!from) return; from = null; el.classList.remove('held'); const { at } = this; this.at = null; if (keep && at) view.app.keep({ scaleAt: at }); this.place(); };
    el.addEventListener('pointerup', () => end(true));
    el.addEventListener('pointercancel', () => end(false));
    el.addEventListener('wheel', pass, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
