// Draws what a cell shows: fills (patterns, gradients), data bars, the icons of icon sets, borders, and text with
// parts of their own look, turned, stacked, shrunk, justified or repeated. The editor (sheeteditor.js), the
// linked pictures (misc.js) and the previews of dialogs use it.
import { tableTextAt } from './tables.js';
import { readsRtl } from './mirror.js';

const PT = 4 / 3;
const DEFAULT_FONT = 'Malgun Gothic';
const cssFont = (look, size) => `${look.italic ? 'italic ' : ''}${look.bold ? '700 ' : ''}${size.toFixed(1)}px "${look.font || DEFAULT_FONT}", "Segoe UI", sans-serif`;

/** The style of a cell with its conditional formats over it (an earlier rule wins). */
export function lookOf(book, cell, base) {
  if (cell?.cf === undefined) return base;
  const list = Array.isArray(cell.cf) ? cell.cf : [cell.cf];
  const out = { ...base };
  const marks = {};
  for (const id of [...list].reverse()) {
    const { border, ...rest } = book.styles[id] ?? {};
    Object.assign(out, rest);
    Object.assign(marks, rest);
    if (border) out.border = { ...out.border, ...border };
  }
  // A plain fill of a rule hides a pattern or gradient under it.
  if (marks.fill && !marks.pattern) delete out.pattern;
  if (marks.fill && !marks.gradient) delete out.gradient;
  out.ruled = marks;
  return out;
}

// ───────────────────────── fills

const TILES = {
  darkGray: ['x.xx', 'xxx.', 'x.xx', 'xxx.'],
  mediumGray: ['x.', '.x'],
  lightGray: ['x...', '..x.'],
  gray125: ['x...', '....', '..x.', '....'],
  gray0625: ['x.......', '........', '....x...', '........'],
  darkHorizontal: ['x', 'x', '.', '.'],
  lightHorizontal: ['x', '.', '.', '.'],
  darkVertical: ['xx..'],
  lightVertical: ['x...'],
  darkDown: ['xx..', '.xx.', '..xx', 'x..x'],
  lightDown: ['x...', '.x..', '..x.', '...x'],
  darkUp: ['..xx', '.xx.', 'xx..', 'x..x'],
  lightUp: ['...x', '..x.', '.x..', 'x...'],
  darkGrid: ['xx..', 'xx..', '..xx', '..xx'],
  lightGrid: ['xxxx', 'x...', 'x...', 'x...'],
  darkTrellis: ['xxxx', 'x..x', 'xxxx', '.xx.'],
  lightTrellis: ['x...', '.x.x', '..x.', '.x.x'],
};
export const PATTERN_KINDS = Object.keys(TILES);
const tiles = new Map();

function tile(kind, color) {
  const key = `${kind}|${color}`;
  if (!tiles.has(key)) {
    const rows = TILES[kind];
    const c = document.createElement('canvas');
    c.width = rows[0].length; c.height = rows.length;
    const g = c.getContext('2d');
    g.fillStyle = color;
    rows.forEach((row, y) => [...row].forEach((p, x) => { if (p === 'x') g.fillRect(x, y, 1, 1); }));
    tiles.set(key, c);
  }
  return tiles.get(key);
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(String(hex).slice(i, i + 2), 16) || 0);
export const mix = (a, b, k) => { const x = rgb(a); const y = rgb(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`; };
function stopAt(stops, k) {
  let before = stops[0];
  for (const s of stops) { if (s[0] >= k) return s[0] === before[0] ? s[1] : mix(before[1], s[1], (k - before[0]) / (s[0] - before[0])); before = s; }
  return before[1];
}

/** The fill of a style; false when it has none. */
export function paintFill(ctx, look, x, y, w, h, fill = look.fill) {
  const g = fill === look.fill ? look.gradient : null;
  const pattern = fill === look.fill && look.pattern && TILES[look.pattern.kind] ? look.pattern : null;
  if (!fill && !g && !pattern) return false;
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
  if (g?.stops?.length) {
    const stops = [...g.stops].sort((a, b) => a[0] - b[0]);
    if (g.kind === 'path') {
      // Outwards from the inner box to the edges of the cell.
      const n = Math.max(2, Math.min(40, Math.round(Math.max(w, h) / 2)));
      for (let i = n; i >= 0; i -= 1) {
        const k = i / n;
        const l = g.left * (1 - k); const r = g.right * (1 - k); const t = g.top * (1 - k); const b = g.bottom * (1 - k);
        ctx.fillStyle = stopAt(stops, k);
        ctx.fillRect(x + w * l, y + h * t, Math.max(1, w * (1 - l - r)), Math.max(1, h * (1 - t - b)));
      }
    } else {
      const a = ((g.angle ?? 0) * Math.PI) / 180;
      const half = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) / 2;
      const cx = x + w / 2; const cy = y + h / 2;
      const line = ctx.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
      for (const [at, color] of stops) line.addColorStop(Math.min(1, Math.max(0, at)), color);
      ctx.fillStyle = line;
      ctx.fillRect(x, y, w, h);
    }
  }
  if (pattern) {
    ctx.fillStyle = ctx.createPattern(tile(pattern.kind, pattern.color || '#000000'), 'repeat');
    ctx.fillRect(x, y, w, h);
  }
  return true;
}

/** A data bar: from and to are parts of the cell's width. */
export function paintBar(ctx, bar, x, y, w, h) {
  const at = (k) => x + 2 + (w - 4) * Math.min(1, Math.max(0, k));
  const x1 = Math.min(at(bar.from), at(bar.to)); const bw = Math.abs(at(bar.to) - at(bar.from));
  if (bw > 0.5) {
    if (bar.solid) ctx.fillStyle = bar.color;
    else {
      const g = ctx.createLinearGradient(x1, 0, x1 + bw, 0);
      g.addColorStop(bar.left ? 1 : 0, bar.color);
      g.addColorStop(bar.left ? 0 : 1, mix(bar.color, '#ffffff', 0.85));
      ctx.fillStyle = g;
    }
    ctx.fillRect(x1, y + 2, bw, h - 4);
    if (bar.border) { ctx.strokeStyle = bar.border; ctx.lineWidth = 1; ctx.strokeRect(x1 + 0.5, y + 2.5, Math.max(0, bw - 1), h - 5); }
  }
  if (bar.axis !== undefined) {
    ctx.strokeStyle = bar.axisColor || '#000000';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    const ax = Math.round(at(bar.axis)) + 0.5;
    ctx.moveTo(ax, y); ctx.lineTo(ax, y + h);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

// ───────────────────────── icon sets

export const ICON_SETS = ['3Arrows', '3ArrowsGray', '3Triangles', '4Arrows', '4ArrowsGray', '5Arrows', '5ArrowsGray', '3TrafficLights1', '3TrafficLights2', '3Signs', '4TrafficLights', '4RedToBlack', '3Symbols', '3Symbols2', '3Flags', '3Stars', '4Rating', '5Quarters', '5Rating', '5Boxes'];
const RED = '#d64545'; const AMBER = '#e8b931'; const GREEN = '#3aa757'; const GRAY = '#7f7f7f'; const INK = '#3b3b3b';

/** One icon of a set (0: for the lowest values) in a square of `s` pixels. */
export function paintIcon(ctx, set, i, x, y, s) {
  const n = Number(set[0]);
  const kind = set.slice(1).replace(/\d$/, '');
  const c = s / 2;
  const poly = (color, list) => { ctx.fillStyle = color; ctx.beginPath(); list.forEach(([a, b], k) => (k ? ctx.lineTo(a * s, b * s) : ctx.moveTo(a * s, b * s))); ctx.closePath(); ctx.fill(); };
  const disc = (color, r = 0.44) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(c, c, r * s, 0, Math.PI * 2); ctx.fill(); };
  const strokes = (color, width, ...lines) => { ctx.strokeStyle = color; ctx.lineWidth = width * s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); for (const l of lines) l.forEach(([a, b], k) => (k ? ctx.lineTo(a * s, b * s) : ctx.moveTo(a * s, b * s))); ctx.stroke(); };
  const traffic = n === 4 ? [INK, RED, AMBER, GREEN] : [RED, AMBER, GREEN];
  const mark = (color, r) => {
    const k = (v) => 0.5 + (v - 0.5) * r;
    if (i === 0) strokes(color, 0.13, [[k(0.25), k(0.25)], [k(0.75), k(0.75)]], [[k(0.75), k(0.25)], [k(0.25), k(0.75)]]);
    else if (i === 1) { strokes(color, 0.14, [[0.5, k(0.18)], [0.5, k(0.58)]]); strokes(color, 0.15, [[0.5, k(0.83)], [0.5, k(0.84)]]); } else strokes(color, 0.13, [[k(0.2), k(0.55)], [k(0.42), k(0.78)], [k(0.82), k(0.25)]]);
  };
  ctx.save();
  ctx.translate(x, y);
  if (kind === 'Arrows' || kind === 'ArrowsGray') {
    const turn = (n === 3 ? [180, 90, 0] : n === 4 ? [180, 135, 45, 0] : [180, 135, 90, 45, 0])[i] ?? 0;
    ctx.translate(c, c); ctx.rotate((turn * Math.PI) / 180); ctx.translate(-c, -c);
    poly(kind === 'ArrowsGray' ? GRAY : turn === 180 ? RED : turn === 0 ? GREEN : AMBER, [[0.5, 0.06], [0.92, 0.5], [0.66, 0.5], [0.66, 0.94], [0.34, 0.94], [0.34, 0.5], [0.08, 0.5]]);
  } else if (kind === 'Triangles') {
    if (i === 0) poly(RED, [[0.1, 0.25], [0.9, 0.25], [0.5, 0.8]]); else if (i === 1) poly(AMBER, [[0.1, 0.4], [0.9, 0.4], [0.9, 0.6], [0.1, 0.6]]); else poly(GREEN, [[0.1, 0.75], [0.9, 0.75], [0.5, 0.2]]);
  } else if (kind === 'TrafficLights') {
    if (set === '3TrafficLights2') { ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(0.02 * s, 0.02 * s, 0.96 * s, 0.96 * s, 0.18 * s); ctx.fill(); disc(traffic[i], 0.36); } else disc(traffic[i]);
  } else if (kind === 'Signs') {
    if (i === 0) poly(RED, [[0.5, 0.02], [0.98, 0.5], [0.5, 0.98], [0.02, 0.5]]); else if (i === 1) poly(AMBER, [[0.5, 0.06], [0.97, 0.92], [0.03, 0.92]]); else disc(GREEN);
  } else if (kind === 'RedToBlack') disc([INK, '#a6a6a6', '#f2a5a5', RED][i]);
  else if (kind === 'Symbols') {
    if (set === '3Symbols') { disc(traffic[i], 0.48); mark('#ffffff', 0.72); } else mark(traffic[i], 1);
  } else if (kind === 'Flags') {
    strokes(INK, 0.08, [[0.22, 0.08], [0.22, 0.94]]);
    poly(traffic[i], [[0.28, 0.1], [0.92, 0.34], [0.28, 0.58]]);
  } else if (kind === 'Stars') {
    const star = () => { ctx.beginPath(); for (let k = 0; k < 10; k += 1) { const a = (k * Math.PI) / 5 - Math.PI / 2; const r = (k % 2 ? 0.2 : 0.47) * s; ctx.lineTo(c + Math.cos(a) * r, c + 0.03 * s + Math.sin(a) * r); } ctx.closePath(); };
    ctx.fillStyle = '#ffffff'; star(); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, (s * i) / 2, s); ctx.clip(); ctx.fillStyle = AMBER; star(); ctx.fill(); ctx.restore();
    ctx.strokeStyle = '#b8891c'; ctx.lineWidth = Math.max(0.7, 0.06 * s); star(); ctx.stroke();
  } else if (kind === 'Rating') {
    const on = n === 4 ? i + 1 : i;
    for (let k = 0; k < 4; k += 1) { ctx.fillStyle = k < on ? '#2f7fd8' : '#c9d3de'; const top = 0.7 - k * 0.2; ctx.fillRect((0.06 + k * 0.235) * s, top * s, 0.17 * s, (0.94 - top) * s); }
  } else if (kind === 'Quarters') {
    disc('#ffffff', 0.44);
    ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, 0.44 * s, -Math.PI / 2, -Math.PI / 2 + (Math.PI / 2) * i); ctx.closePath(); if (i) ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.7, 0.06 * s); ctx.beginPath(); ctx.arc(c, c, 0.44 * s, 0, Math.PI * 2); ctx.stroke();
  } else if (kind === 'Boxes') {
    for (let k = 0; k < 4; k += 1) { ctx.fillStyle = [2, 3, 0, 1].indexOf(k) < i ? '#2f7fd8' : '#c9d3de'; ctx.fillRect((k % 2 ? 0.53 : 0.07) * s, (k > 1 ? 0.53 : 0.07) * s, 0.4 * s, 0.4 * s); }
  }
  ctx.restore();
}

const pictures = new Map();
/** The icon as an <img>, for menus and dialogs. */
export function iconImage(set, i, size = 16) {
  const key = `${set}|${i}|${size}`;
  if (!pictures.has(key)) {
    const c = document.createElement('canvas');
    c.width = c.height = size * 2;
    paintIcon(c.getContext('2d'), set, i, 0, 0, size * 2);
    pictures.set(key, c.toDataURL());
  }
  return `<img class="cf-icon" src="${pictures.get(key)}" width="${size}" height="${size}" alt=""/>`;
}

// ───────────────────────── borders

const DASH = { dashed: [4, 2], dotted: [1, 2], hair: [1, 1], mediumDashed: [6, 3], dashDot: [5, 2, 1, 2], mediumDashDot: [7, 3, 2, 3], slantDashDot: [7, 2, 3, 2], dashDotDot: [5, 2, 1, 2, 1, 2], mediumDashDotDot: [7, 2, 2, 2, 2, 2] };
export const LINE_STYLES = ['thin', 'medium', 'thick', 'double', 'dashed', 'dotted', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];

export function paintBorder(ctx, spec, x1, y1, x2, y2) {
  if (!spec || spec.style === 'none') return;
  ctx.strokeStyle = spec.color || '#000';
  ctx.lineWidth = spec.style === 'thick' ? 3 : /^(medium|slant)/.test(spec.style ?? '') ? 2 : 1;
  ctx.setLineDash(DASH[spec.style] ?? []);
  ctx.beginPath();
  if (spec.style === 'double') {
    const dx = y1 === y2 ? 0 : 1.5; const dy = y1 === y2 ? 1.5 : 0;
    ctx.moveTo(x1 - dx, y1 - dy); ctx.lineTo(x2 - dx, y2 - dy); ctx.moveTo(x1 + dx, y1 + dy); ctx.lineTo(x2 + dx, y2 + dy);
  } else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.stroke();
  ctx.setLineDash([]);
}

export function paintBorders(ctx, border, x, y, w, h) {
  if (!border) return;
  const x0 = Math.round(x) - 0.5; const y0 = Math.round(y) - 0.5;
  paintBorder(ctx, border.top, x0, y0, x0 + w, y0);
  paintBorder(ctx, border.bottom, x0, y0 + h, x0 + w, y0 + h);
  paintBorder(ctx, border.left, x0, y0, x0, y0 + h);
  paintBorder(ctx, border.right, x0 + w, y0, x0 + w, y0 + h);
  paintBorder(ctx, border.diagDown, x0, y0, x0 + w, y0 + h);
  paintBorder(ctx, border.diagUp, x0, y0 + h, x0 + w, y0);
}

// ───────────────────────── text

/** The parts of a text: [{ text, look }]; `runs` ([{ at, … }]) say where a part with its own look begins. */
export function partsOf(text, base, runs) {
  if (!runs?.length) return [{ text, look: base }];
  const out = runs[0].at > 0 ? [{ text: text.slice(0, runs[0].at), look: base }] : [];
  runs.forEach((run, i) => {
    const { at, ...own } = run;
    const part = text.slice(at, runs[i + 1]?.at ?? text.length);
    if (part) out.push({ text: part, look: { ...base, ...own } });
  });
  return out;
}

/** Breaks parts into lines: [{ items: [{ text, look, w }], w, size, end }] (`end`: the last line of its paragraph). */
function layout(ctx, parts, width, scale) {
  const lines = [];
  const open = () => ({ items: [], w: 0, size: 0, end: false });
  let line = open();
  const sizeOf = (look) => (look.size ?? 11) * PT * scale;
  const set = (look) => { ctx.font = cssFont(look, sizeOf(look) * (look.vert === 'super' || look.vert === 'sub' ? 0.65 : 1)); };
  const add = (text, look) => {
    set(look);
    const w = ctx.measureText(text).width;
    const last = line.items[line.items.length - 1];
    if (last && last.look === look) { last.text += text; last.w = ctx.measureText(last.text).width; } else line.items.push({ text, look, w });
    line.w = line.items.reduce((sum, it) => sum + it.w, 0);
    line.size = Math.max(line.size, sizeOf(look));
  };
  const close = (end) => {
    line.end = end;
    if (!line.size) line.size = sizeOf(parts[0]?.look ?? {});
    if (!end) {
      const last = line.items[line.items.length - 1];
      if (last) { last.text = last.text.trimEnd(); set(last.look); last.w = ctx.measureText(last.text).width; line.w = line.items.reduce((sum, it) => sum + it.w, 0); }
    }
    lines.push(line);
    line = open();
  };
  for (const { text, look } of parts) {
    text.split('\n').forEach((para, i) => {
      if (i) close(true);
      if (width === null) { if (para) add(para, look); return; }
      // Words, and single characters of scripts that break anywhere.
      for (const word of para.match(/\s+|[\u3000-\u9fff\uf900-\ufaff]|[^\s\u3000-\u9fff\uf900-\ufaff]+/g) ?? []) {
        set(look);
        const w = ctx.measureText(word).width;
        if (line.w + w <= width || /^\s/.test(word)) { add(word, look); continue; }
        if (line.items.length) close(false);
        let rest = word;
        while (rest.length > 1 && ctx.measureText(rest).width > width) {
          let cut = rest.length - 1;
          while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > width) cut -= 1;
          add(rest.slice(0, cut), look);
          close(false);
          set(look);
          rest = rest.slice(cut);
        }
        add(rest, look);
      }
    });
  }
  close(true);
  return lines;
}

const lineHeight = (line) => line.size * 1.25;

/** A line of parts from (x, base): decorations included; `gap` is put between words. */
function drawLine(ctx, line, x, base, opts) {
  let at = x;
  for (const it of line.items) {
    const { look } = it;
    const size = (look.size ?? 11) * PT * opts.scale;
    const small = look.vert === 'super' || look.vert === 'sub';
    ctx.font = cssFont(look, size * (small ? 0.65 : 1));
    ctx.fillStyle = opts.color(look);
    const y = base + (look.vert === 'super' ? -size * 0.35 : look.vert === 'sub' ? size * 0.12 : 0);
    let w = it.w;
    if (opts.gap) {
      w = 0;
      for (const bit of it.text.match(opts.letters ? /[\s\S]/gu : /\s+|\S+/g) ?? []) {
        ctx.fillText(bit, at + w, y);
        w += ctx.measureText(bit).width + (opts.letters || /^\s/.test(bit) ? opts.gap : 0);
      }
    } else ctx.fillText(it.text, at, y);
    const thick = Math.max(1, size / 14);
    if (look.underline || opts.link) {
      const kind = look.underlineKind ?? '';
      // Accounting lines: under the whole cell for numbers, lower.
      const wide = /ccounting/.test(kind) && opts.cell;
      const uy = base + (wide ? size * 0.22 : 2);
      const ux = wide ? opts.cell.x : at; const uw = wide ? opts.cell.w : w;
      ctx.fillRect(ux, uy, uw, thick);
      if (/ouble/.test(kind)) ctx.fillRect(ux, uy + thick + 1, uw, thick);
    }
    if (look.strike) ctx.fillRect(at, y - size * (small ? 0.2 : 0.3), w, thick);
    at += w;
  }
}

/** A number in the General format with as many digits as fit; null when not even one does. */
function fitted(ctx, v, room) {
  for (let p = 10; p >= 1; p -= 1) {
    const t = Math.abs(v) >= 1e11 || (v !== 0 && Math.abs(v) < 1e-4) ? v.toExponential(Math.max(0, p - 1)).replace(/\.?0+e/, 'e').replace('e', 'E') : String(Number(v.toPrecision(p)));
    // Digits before the decimal point are never left out.
    if (Math.abs(v) < 1e11 && Math.abs(Number(t) - v) >= 1) return null;
    if (ctx.measureText(t).width <= room) return t;
  }
  return null;
}

/**
 * The text of a cell in its box. `o`: { zoom, sheet, style, formula, pad, next(c): the width a text may run into on that
 * side or 0, rtl: the sheet runs from right to left, across: the width of "centre across selection", repaint }.
 */
export function paintCellText(ctx, book, cell, r, c, x, y, w, h, o) {
  const shown = o.formula ?? cell.d ?? (cell.v !== undefined && cell.v !== null ? String(typeof cell.v === 'object' ? cell.v.e : cell.v) : '');
  let pad = 3 * o.zoom + (o.pad ?? 0);
  const look = lookOf(book, cell, o.style);
  if (cell.icon) {
    const s = Math.max(6, Math.min(h - 2, (look.size ?? 11) * PT * 0.95 * o.zoom));
    const ix = cell.cfHide ? (look.hAlign === 'center' ? x + (w - s) / 2 : look.hAlign === 'right' ? x + w - pad - s : x + pad) : x + pad;
    paintIcon(ctx, cell.icon[0], cell.icon[1], ix, y + (h - s) / 2, s);
    pad += s + 3 * o.zoom;
  }
  if (!shown || (cell.cfHide && !o.formula)) return;
  const number = cell.k === 'n' && !o.formula;
  if (number && o.hideZeros && cell.v === 0) return;
  const tl = o.sheet.tables?.length ? tableTextAt(o.sheet, r, c) : null;
  const base = { ...look, bold: look.bold ?? tl?.bold, italic: look.italic ?? (tl?.italic || undefined) };
  const ruled = look.ruled?.color;
  const color = (part) => ruled ?? (part.color !== undefined && part.color !== base.color ? part.color : cell.dColor ?? cell.color ?? part.color ?? tl?.color ?? (cell.k === 'e' ? '#c00000' : cell.link ? '#0563c1' : '#1f1f1f'));
  let align = base.hAlign;
  // On a sheet that runs from right to left numbers stand at the left, and a text where its own script begins.
  const rtl = base.readOrder ? base.readOrder === 'rtl' : Boolean(o.rtl) && !number && readsRtl(shown);
  if (!align || align === 'general') align = number ? (o.rtl ? 'left' : 'right') : cell.k === 'b' || cell.k === 'e' ? 'center' : rtl ? 'right' : 'left';
  const indent = (base.indent ?? 0) * 9 * o.zoom;
  const padL = pad + (align === 'left' || align === 'distributed' || align === 'justify' ? indent : 0);
  const padR = 3 * o.zoom + (align === 'right' || align === 'distributed' ? indent : 0);
  const room = Math.max(1, w - padL - padR);
  const turn = base.rotate === 255 ? 255 : Number(base.rotate) || 0;
  let parts = partsOf(String(shown), base, o.formula || shown !== cell.v ? null : cell.rich);
  ctx.save();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textBaseline = 'alphabetic';
  const opts = { scale: o.zoom, color, link: cell.link && !base.underline, gap: 0, cell: number || align === 'distributed' ? { x: x + padL, w: room } : null };
  if (turn) { paintTurned(ctx, parts, turn, { x, y, w, h, align, padL, padR, vAlign: base.vAlign ?? 'bottom', wrap: base.wrap, ...opts }); ctx.restore(); return; }
  // The part of a number format that fills the width ("* ").
  if (cell.dFill && !o.formula) {
    const [at, ch] = cell.dFill;
    ctx.font = cssFont(base, (base.size ?? 11) * PT * o.zoom);
    const left = room - ctx.measureText(shown).width;
    const n = Math.max(0, Math.floor(left / Math.max(1, ctx.measureText(ch).width)));
    parts = [{ text: shown.slice(0, at) + ch.repeat(n) + shown.slice(at), look: base }];
  }
  const wraps = !number && (base.wrap || ['justify', 'distributed'].includes(align) || ['justify', 'distributed'].includes(base.vAlign));
  let scale = o.zoom;
  let lines = layout(ctx, parts, wraps ? room : null, scale);
  const widest = () => Math.max(...lines.map((l) => l.w));
  if (base.shrink && !wraps && widest() > room) {
    scale = Math.max(o.zoom * 0.15, scale * (room / widest()));
    lines = layout(ctx, parts, null, scale);
    opts.scale = scale;
  }
  // A number that does not fit: fewer decimals in the General format, else ###.
  if (number && !wraps && !base.shrink && widest() > room + 0.5) {
    ctx.font = cssFont(base, (base.size ?? 11) * PT * scale);
    const general = !base.numFmt || base.numFmt === 'General';
    const t = (general && typeof cell.v === 'number' ? fitted(ctx, cell.v, room) : null) ?? '#'.repeat(Math.max(1, Math.floor(room / ctx.measureText('#').width)));
    lines = layout(ctx, [{ text: t, look: base }], null, scale);
  } else if (align === 'fill') {
    const n = Math.floor(room / Math.max(1, widest()));
    if (n > 1) lines = layout(ctx, Array.from({ length: n }, () => parts).flat(), null, scale);
    align = 'left';
  }
  // Text that does not wrap runs into empty cells beside it, "centre across" over the cells that say so too.
  let left = x; let wide = w;
  if (align === 'centerAcross') { wide = o.across?.() ?? w; align = 'center'; } else if (!wraps && !number && cell.k !== 'b' && cell.k !== 'e' && o.next) {
    const need = widest() + padL + padR;
    if (need > w) {
      const more = need - w;
      const before = align === 'right' ? o.next(-1, more) : align === 'center' ? o.next(-1, more / 2) : 0;
      const after = align === 'left' ? o.next(1, more) : align === 'center' ? o.next(1, more / 2) : 0;
      left -= before; wide += before + after;
    }
  }
  ctx.beginPath();
  ctx.rect(left + 1, y + 1, wide - 2, h - 2);
  ctx.clip();
  const total = lines.reduce((sum, l) => sum + lineHeight(l), 0);
  const v = base.vAlign ?? 'bottom';
  const spread = ['justify', 'distributed'].includes(v) && lines.length > 1 ? Math.max(0, h - 4 - total) / (lines.length - 1) : 0;
  let top = v === 'top' || spread || v === 'justify' ? y + 2 : v === 'middle' || v === 'distributed' ? y + (h - total) / 2 : y + h - total - 2;
  for (const line of lines) {
    const free = room - line.w;
    let tx = align === 'right' ? x + w - padR - line.w : align === 'center' ? x + (align === 'center' && wide !== w && o.across && base.hAlign === 'centerAcross' ? wide : w) / 2 - line.w / 2 + (padL - padR) / 2 : x + padL;
    const words = line.items.reduce((sum, it) => sum + (it.text.trim().match(/\s+/g)?.length ?? 0), 0);
    let gap = 0; let letters = false;
    if (align === 'distributed' && free > 0) {
      if (words) gap = free / words; else { const n = line.items.reduce((sum, it) => sum + [...it.text].length, 0); if (n > 1) { gap = free / (n - 1); letters = true; } else tx = x + padL + free / 2; }
    } else if (align === 'justify' && !line.end && words && free > 0) gap = free / words;
    drawLine(ctx, line, tx, top + lineHeight(line) * 0.8, { ...opts, gap, letters });
    top += lineHeight(line) + spread;
  }
  ctx.restore();
}

/** Turned text (degrees, up is positive) and stacked text (255). */
function paintTurned(ctx, parts, turn, o) {
  ctx.beginPath();
  ctx.rect(o.x + 1, o.y + 1, o.w - 2, o.h - 2);
  ctx.clip();
  if (turn === 255) {
    // One character under the other; a line break begins a new column.
    const cols = [[]];
    for (const { text, look } of parts) for (const ch of text) { if (ch === '\n') cols.push([]); else cols[cols.length - 1].push({ ch, look }); }
    const size = (l) => (l.size ?? 11) * PT * o.scale;
    const wide = Math.max(...parts.map((p) => size(p.look))) * 1.15;
    const all = wide * cols.length;
    let cx = (o.align === 'left' ? o.x + o.padL : o.align === 'right' ? o.x + o.w - o.padR - all : o.x + (o.w - all) / 2) + wide / 2;
    for (const col of cols) {
      const tall = col.reduce((sum, it) => sum + size(it.look) * 1.15, 0);
      let cy = o.vAlign === 'top' ? o.y + 2 : o.vAlign === 'middle' ? o.y + (o.h - tall) / 2 : o.y + o.h - 2 - tall;
      for (const { ch, look } of col) {
        ctx.font = cssFont(look, size(look));
        ctx.fillStyle = o.color(look);
        const cw = ctx.measureText(ch).width;
        ctx.fillText(ch, cx - cw / 2, cy + size(look) * 0.95);
        if (look.underline) ctx.fillRect(cx - cw / 2, cy + size(look) * 1.08, cw, 1);
        cy += size(look) * 1.15;
      }
      cx += wide;
    }
    return;
  }
  const a = (-turn * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a)); const sin = Math.abs(Math.sin(a));
  const lines = layout(ctx, parts, o.wrap && sin > 0.05 ? Math.max(8, (o.h - 4) / sin) : null, o.scale);
  const tw = Math.max(...lines.map((l) => l.w));
  const th = lines.reduce((sum, l) => sum + lineHeight(l), 0);
  const bw = tw * cos + th * sin; const bh = tw * sin + th * cos;
  // A general or left text stands at the left when it goes down and at the right edge of its box when it goes up.
  const left = o.align === 'right' ? o.x + o.w - o.padR - bw : o.align === 'center' || o.align === 'centerAcross' ? o.x + (o.w - bw) / 2 : o.x + o.padL;
  const top = o.vAlign === 'top' ? o.y + 2 : o.vAlign === 'middle' ? o.y + (o.h - bh) / 2 : o.y + o.h - 2 - bh;
  ctx.translate(left + bw / 2, top + bh / 2);
  ctx.rotate(a);
  let y = -th / 2;
  for (const line of lines) {
    const x = o.align === 'center' ? -line.w / 2 : o.align === 'right' ? tw / 2 - line.w : -tw / 2;
    drawLine(ctx, line, x, y + lineHeight(line) * 0.8, { scale: o.scale, color: o.color, link: o.link, gap: 0, cell: null });
    y += lineHeight(line);
  }
}
