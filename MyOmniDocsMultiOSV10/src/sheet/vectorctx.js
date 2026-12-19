// A drawing context with the calls of a canvas's that writes SVG: the printed pages draw their cells with the same code
// as the screen and stay sharp text and lines. It has what the painters of cells use, not the whole canvas interface.

import { escapeHtml } from '../ui/dom.js';

let serial = 0;
const measure = () => (measure.ctx ??= document.createElement('canvas').getContext('2d'));
const n = (v) => String(Math.round(v * 100) / 100);
const IDENTITY = [1, 0, 0, 1, 0, 0];
const times = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

export class VectorContext {
  constructor() {
    this.out = [];
    this.defs = [];
    this.stack = [];
    this.state = { fill: '#000000', stroke: '#000000', width: 1, font: '10px sans-serif', dash: [], direction: 'ltr', cap: 'butt', join: 'miter', alpha: 1, matrix: IDENTITY, groups: 0 };
    this.path = [];
  }

  // ── state
  get fillStyle() { return this.state.fill; }
  set fillStyle(v) { this.state.fill = v; }
  get strokeStyle() { return this.state.stroke; }
  set strokeStyle(v) { this.state.stroke = v; }
  get lineWidth() { return this.state.width; }
  set lineWidth(v) { this.state.width = v; }
  get font() { return this.state.font; }
  set font(v) { this.state.font = v; }
  get direction() { return this.state.direction; }
  set direction(v) { this.state.direction = v; }
  get lineCap() { return this.state.cap; }
  set lineCap(v) { this.state.cap = v; }
  get lineJoin() { return this.state.join; }
  set lineJoin(v) { this.state.join = v; }
  get globalAlpha() { return this.state.alpha; }
  set globalAlpha(v) { this.state.alpha = v; }
  setLineDash(list) { this.state.dash = [...list]; }
  save() { this.stack.push(this.state); this.state = { ...this.state, groups: 0 }; }
  restore() {
    if (!this.stack.length) return;
    for (let i = 0; i < this.state.groups; i += 1) this.out.push('</g>');
    this.state = this.stack.pop();
  }
  translate(x, y) { this.state.matrix = times(this.state.matrix, [1, 0, 0, 1, x, y]); }
  rotate(a) { this.state.matrix = times(this.state.matrix, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); }
  scale(x, y) { this.state.matrix = times(this.state.matrix, [x, 0, 0, y, 0, 0]); }

  // ── paths (kept in the coordinates they were given in; nothing here changes the matrix inside a path)
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push(`M${n(x)} ${n(y)}`); }
  lineTo(x, y) { this.path.push(`${this.path.length ? 'L' : 'M'}${n(x)} ${n(y)}`); }
  closePath() { this.path.push('Z'); }
  rect(x, y, w, h) { this.path.push(`M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`); }
  roundRect(x, y, w, h, r = 0) {
    const k = Math.min(Array.isArray(r) ? r[0] : r, w / 2, h / 2);
    this.path.push(`M${n(x + k)} ${n(y)}h${n(w - 2 * k)}a${n(k)} ${n(k)} 0 0 1 ${n(k)} ${n(k)}v${n(h - 2 * k)}a${n(k)} ${n(k)} 0 0 1 ${n(-k)} ${n(k)}h${n(2 * k - w)}a${n(k)} ${n(k)} 0 0 1 ${n(-k)} ${n(-k)}v${n(2 * k - h)}a${n(k)} ${n(k)} 0 0 1 ${n(k)} ${n(-k)}Z`);
  }
  arc(x, y, r, a0, a1) {
    const at = (a) => `${n(x + Math.cos(a) * r)} ${n(y + Math.sin(a) * r)}`;
    const turn = Math.abs(a1 - a0);
    this.path.push(`${this.path.length && this.path[this.path.length - 1] !== 'Z' ? 'L' : 'M'}${at(a0)}`);
    if (turn >= Math.PI * 2 - 1e-6) { const mid = a0 + Math.PI; this.path.push(`A${n(r)} ${n(r)} 0 1 1 ${at(mid)}A${n(r)} ${n(r)} 0 1 1 ${at(a0)}`); } else if (turn > 1e-6) this.path.push(`A${n(r)} ${n(r)} 0 ${turn > Math.PI ? 1 : 0} ${a1 > a0 ? 1 : 0} ${at(a1)}`);
  }
  clip() {
    const id = `vc${(serial += 1)}`;
    this.defs.push(`<clipPath id="${id}"><path d="${this.path.join('')}"${this.turned()}/></clipPath>`);
    this.out.push(`<g clip-path="url(#${id})">`);
    this.state.groups += 1;
  }

  // ── painting
  turned() { const m = this.state.matrix; return m === IDENTITY ? '' : ` transform="matrix(${m.map((v) => Math.round(v * 1e5) / 1e5).join(' ')})"`; }
  paint(v) { return typeof v === 'string' ? escapeHtml(v) : v?.ref?.() ?? 'none'; }
  seen() { return this.state.alpha === 1 ? '' : ` opacity="${this.state.alpha}"`; }
  line() { const s = this.state; return `stroke="${this.paint(s.stroke)}" stroke-width="${n(s.width)}"${s.dash.length ? ` stroke-dasharray="${s.dash.join(' ')}"` : ''}${s.cap !== 'butt' ? ` stroke-linecap="${s.cap}"` : ''}${s.join !== 'miter' ? ` stroke-linejoin="${s.join}"` : ''}`; }
  fill() { if (this.path.length) this.out.push(`<path d="${this.path.join('')}" fill="${this.paint(this.state.fill)}"${this.seen()}${this.turned()}/>`); }
  stroke() { if (this.path.length) this.out.push(`<path d="${this.path.join('')}" fill="none" ${this.line()}${this.seen()}${this.turned()}/>`); }
  fillRect(x, y, w, h) { this.out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}" fill="${this.paint(this.state.fill)}"${this.seen()}${this.turned()}/>`); }
  strokeRect(x, y, w, h) { this.out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}" fill="none" ${this.line()}${this.seen()}${this.turned()}/>`); }
  measureText(text) { const m = measure(); m.font = this.state.font; m.direction = this.state.direction; return m.measureText(text); }
  fillText(text, x, y) {
    if (!String(text).trim()) return;
    const rtl = this.state.direction === 'rtl';
    // The width the layout counted with, so that another machine's font breaks nothing.
    const w = this.measureText(text).width;
    this.out.push(`<text x="${n(rtl ? x + w : x)}" y="${n(y)}" style="font:${escapeHtml(this.state.font)};white-space:pre" fill="${this.paint(this.state.fill)}"${rtl ? ' direction="rtl"' : ''} xml:space="preserve"${this.seen()}${this.turned()}>${escapeHtml(text)}</text>`);
  }
  drawImage(image, x, y, w, h) { this.out.push(`<image href="${escapeHtml(image.currentSrc || image.src)}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none"${this.turned()}${image.alt ? ` aria-label="${escapeHtml(image.alt)}"` : ''}/>`); }
  createLinearGradient(x1, y1, x2, y2) {
    const stops = [];
    let id = null;
    return {
      addColorStop: (at, color) => stops.push([at, color]),
      ref: () => {
        if (!id) {
          id = `vc${(serial += 1)}`;
          this.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}">${stops.map(([at, c]) => `<stop offset="${at}" stop-color="${escapeHtml(c)}"/>`).join('')}</linearGradient>`);
        }
        return `url(#${id})`;
      },
    };
  }
  createPattern(tile) {
    return {
      ref: () => {
        const id = `vc${(serial += 1)}`;
        this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${tile.width}" height="${tile.height}"><image href="${tile.toDataURL()}" width="${tile.width}" height="${tile.height}" style="image-rendering:pixelated"/></pattern>`);
        return `url(#${id})`;
      },
    };
  }

  /** The drawing as an SVG element of a size in px. */
  svg(w, h, style = '') {
    while (this.stack.length) this.restore();
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}" style="${style}">${this.defs.length ? `<defs>${this.defs.join('')}</defs>` : ''}${this.out.join('')}</svg>`;
  }
}
