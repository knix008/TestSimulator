// Drawings of the stencils and input tools (domain: stencils.js): shapes filled with the colour
// scheme's tones, emoji, callouts, sticky notes, headings, lists, tables, code blocks, badges,
// quotes, dividers, progress bars and ratings. Merged into SHAPES (shapes.js); same entry format:
//   size(ctx, view, element, style) → { w, h }, draw(ctx, view, element, box, style) → SVG, clip
// (clip may be a function of the view). Pure: text is measured by ctx.measure.
import { esc, fontFamily, n, stackHeight, stackWidth, textLine, textStack } from './text.js';
import { accentTones, cleanEmoji, shapeTones, stencilShape, tint, TINT_HUES } from '../domain/stencils.js';
import { hslToHex } from '../themes.js';

const lw = (st) => st.lineWidth ?? 1;
const strokeAttr = (st, color = st.line) => `stroke="${esc(color)}" stroke-width="${n(lw(st))}"`;
const shadowAttr = (st) => (st.shadow ? ' filter="url(#uml-shadow)"' : '');
const base = (st) => ({ face: st.face, size: st.size, color: st.color });
const isDark = (ctx) => Boolean(ctx.palette?.dark);
const textOf = (v) => String(v.text ?? '');
const linesOf = (v, align = 'center', extra = {}) => textOf(v).split('\n').map((text) => ({ text, align, wrap: true, ...extra }));
const finite = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const inset = (b, f) => ({ x: b.x + b.w * f[0], y: b.y + b.h * f[1], w: b.w * f[2], h: b.h * f[3] });
const MONO = "Consolas, 'Cascadia Mono', Menlo, 'DejaVu Sans Mono', 'Courier New', monospace";
const EMOJI_FONT = "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'Twemoji Mozilla', sans-serif";

/** Lines centred (both ways) in a box. */
function centred(ctx, b, st, lines, padX = 4) {
  if (!lines.some((line) => line.text)) return '';
  const h = stackHeight(lines, b.w, base(st), ctx.measure, { padX });
  return textStack(lines, b.x, b.y + (b.h - h) / 2, b.w, base(st), ctx.measure, { padX }).svg;
}
/** The size that fits the lines plus padding, at least min. */
function fitLines(ctx, st, lines, { padX = 10, padY = 8, minW = 40, minH = 24 } = {}) {
  const shown = lines.filter((line) => line.text !== undefined).map((line) => ({ ...line, wrap: false }));
  return { w: Math.max(minW, Math.ceil(stackWidth(shown, base(st), ctx.measure) + padX * 2)), h: Math.max(minH, Math.ceil(stackHeight(shown, 9999, base(st), ctx.measure) + padY * 2)) };
}

/** A sticky note's or badge's colour: the scheme's (theme) or a hue, soft (paper) or strong (ink). */
export function tintColor(name, st, dark, strong = false) {
  const hue = TINT_HUES[name];
  if (hue === undefined) return strong ? st.line : st.fill;
  const saturation = name === 'gray' ? 12 : strong ? 70 : 85;
  return hslToHex(hue, saturation, strong ? (dark ? 62 : 42) : dark ? 26 : 86);
}

/** The style with the shape tinted by the scheme's accent (unless the Style panel set the fill or line). */
function schemeStyle(ctx, v, st) {
  const accent = st.userFill ? null : ctx.palette?.accent;
  if (!accent) return st;
  const tones = accentTones(st.fill, accent, st.line, isDark(ctx));
  return { ...st, fill: tones.main, line: v.lineColor ? st.line : tones.line };
}

// ───────────────────────── callouts

/** Where a callout's tail meets the body and where it points, for a tail side. */
function calloutGeometry(b, tail) {
  const tv = Math.min(b.h * 0.24, 30);
  const th = Math.min(b.w * 0.18, 30);
  let body = b;
  if (tail.startsWith('bottom')) body = { ...b, h: b.h - tv };
  else if (tail === 'top') body = { ...b, y: b.y + tv, h: b.h - tv };
  else if (tail === 'left') body = { ...b, x: b.x + th, w: b.w - th };
  else if (tail === 'right') body = { ...b, w: b.w - th };
  const at = (fx, fy) => ({ x: body.x + body.w * fx, y: body.y + body.h * fy });
  const tails = {
    bottomLeft: [at(0.16, 1), at(0.32, 1), { x: b.x + b.w * 0.08, y: b.y + b.h }],
    bottom: [at(0.42, 1), at(0.58, 1), { x: b.x + b.w / 2, y: b.y + b.h }],
    bottomRight: [at(0.68, 1), at(0.84, 1), { x: b.x + b.w * 0.92, y: b.y + b.h }],
    top: [at(0.16, 0), at(0.32, 0), { x: b.x + b.w * 0.08, y: b.y }],
    left: [at(0, 0.55), at(0, 0.78), { x: b.x, y: body.y + body.h * 0.95 }],
    right: [at(1, 0.55), at(1, 0.78), { x: b.x + b.w, y: body.y + body.h * 0.95 }],
  };
  return { body, tail: tails[tail] ?? null };
}
/** The tail's base points pulled into an oval or cloud body, so the body covers the seam. */
const pullIn = (points, body) => points.map((p, i) => (i < 2 ? { x: p.x + (body.x + body.w / 2 - p.x) * 0.22, y: p.y + (body.y + body.h / 2 - p.y) * 0.22 } : p));
const cloudPath = (b) => {
  const P = (fx, fy) => `${n(b.x + b.w * fx)} ${n(b.y + b.h * fy)}`;
  return `M${P(0.25, 0.88)}C${P(0.04, 0.88)} ${P(-0.02, 0.6)} ${P(0.15, 0.52)}C${P(0.05, 0.3)} ${P(0.25, 0.14)} ${P(0.4, 0.25)}C${P(0.46, 0.04)} ${P(0.76, 0.04)} ${P(0.79, 0.26)}C${P(0.96, 0.22)} ${P(1.03, 0.46)} ${P(0.91, 0.56)}C${P(1.03, 0.76)} ${P(0.86, 0.92)} ${P(0.71, 0.88)}Z`;
};

function drawCallout(ctx, v, b, st) {
  const style = ['rect', 'round', 'oval', 'cloud', 'line', 'pill', 'cut', 'shout'].includes(v.calloutStyle) ? v.calloutStyle : 'round';
  const { body, tail } = calloutGeometry(b, v.pointer ?? 'bottomLeft');
  const fill = `fill="${esc(st.fill)}" ${strokeAttr(st)}`;
  let svg = '';
  const text = centred(ctx, style === 'oval' || style === 'cloud' ? inset(body, [0.14, 0.18, 0.72, 0.64]) : inset(body, [0.04, 0.06, 0.92, 0.88]), st, linesOf(v));
  if (style === 'cloud') {
    if (tail) {
      const [p, q, tip] = tail;
      const from = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const r = Math.max(3, Math.min(body.w, body.h) * 0.07);
      for (const [k, scale] of [[0.3, 1], [0.62, 0.7], [0.9, 0.45]]) svg += `<ellipse cx="${n(from.x + (tip.x - from.x) * k)}" cy="${n(from.y + (tip.y - from.y) * k)}" rx="${n(r * scale)}" ry="${n(r * scale * 0.8)}" ${fill}/>`;
    }
    return `<path d="${cloudPath(body)}" ${fill}${shadowAttr(st)}/>${svg}${text}`;
  }
  if (style === 'line') {
    // A box with a leader line from the middle of the pointer's base to a dot at its tip.
    if (tail) {
      const [p, q, tip] = tail;
      const from = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      svg += `<path d="M${n(from.x)} ${n(from.y)}L${n(tip.x)} ${n(tip.y)}" fill="none" ${strokeAttr(st)}/><circle cx="${n(tip.x)}" cy="${n(tip.y)}" r="${n(Math.max(2.5, lw(st) * 1.6))}" fill="${esc(st.line)}"/>`;
    }
    return `${svg}<rect x="${n(body.x)}" y="${n(body.y)}" width="${n(body.w)}" height="${n(body.h)}" rx="2" ${fill}${shadowAttr(st)}/>${text}`;
  }
  if (style === 'shout') {
    // A spiky burst round the text; the tail is one more, longer spike.
    const cx = body.x + body.w / 2;
    const cy = body.y + body.h / 2;
    const pts = Array.from({ length: 24 }, (_, i) => { const t = -Math.PI / 2 + (i * Math.PI) / 12; const r = i % 2 ? 0.8 : 1; return `${n(cx + (body.w / 2) * r * Math.cos(t))} ${n(cy + (body.h / 2) * r * Math.sin(t))}`; });
    if (tail) { const [p, q, tip] = pullIn(tail, body); svg += `<path d="M${n(p.x)} ${n(p.y)}L${n(tip.x)} ${n(tip.y)}L${n(q.x)} ${n(q.y)}Z" ${fill}/>`; }
    const inner = inset(body, [0.2, 0.24, 0.6, 0.52]);
    return `${svg}<path d="M${pts.join('L')}Z" ${fill}${shadowAttr(st)}/>${centred(ctx, inner, st, linesOf(v))}`;
  }
  if (style === 'cut') {
    const c = Math.min(14, body.w / 5, body.h / 4);
    if (tail) { const [p, q, tip] = tail; svg += `<path d="M${n(p.x)} ${n(p.y)}L${n(tip.x)} ${n(tip.y)}L${n(q.x)} ${n(q.y)}Z" ${fill}/>`; }
    const x0 = body.x; const y0 = body.y; const x1 = body.x + body.w; const y1 = body.y + body.h;
    return `${svg}<path d="M${n(x0 + c)} ${n(y0)}L${n(x1 - c)} ${n(y0)}L${n(x1)} ${n(y0 + c)}L${n(x1)} ${n(y1 - c)}L${n(x1 - c)} ${n(y1)}L${n(x0 + c)} ${n(y1)}L${n(x0)} ${n(y1 - c)}L${n(x0)} ${n(y0 + c)}Z" ${fill}${shadowAttr(st)}/>${text}`;
  }
  if (style === 'oval') {
    if (tail) { const [p, q, tip] = pullIn(tail, body); svg += `<path d="M${n(p.x)} ${n(p.y)}L${n(tip.x)} ${n(tip.y)}L${n(q.x)} ${n(q.y)}Z" ${fill}/>`; }
    return `${svg}<ellipse cx="${n(body.x + body.w / 2)}" cy="${n(body.y + body.h / 2)}" rx="${n(body.w / 2)}" ry="${n(body.h / 2)}" ${fill}${shadowAttr(st)}/>${text}`;
  }
  const r = style === 'round' ? Math.min(14, body.h / 4, body.w / 4) : style === 'pill' ? Math.min(body.h, body.w) / 2 : 0;
  svg += `<rect x="${n(body.x)}" y="${n(body.y)}" width="${n(body.w)}" height="${n(body.h)}" rx="${n(r)}" ${fill}${shadowAttr(st)}/>`;
  if (tail) {
    const [p, q, tip] = tail;
    svg += `<path d="M${n(p.x)} ${n(p.y)}L${n(tip.x)} ${n(tip.y)}L${n(q.x)} ${n(q.y)}" fill="${esc(st.fill)}" ${strokeAttr(st)} stroke-linejoin="round"/>`;
    // The body's edge between the tail's feet is painted over in the fill: one outline.
    const dx = (q.x - p.x) * 0.06;
    const dy = (q.y - p.y) * 0.06;
    svg += `<path d="M${n(p.x + dx)} ${n(p.y + dy)}L${n(q.x - dx)} ${n(q.y - dy)}" stroke="${esc(st.fill)}" stroke-width="${n(lw(st) + 1.5)}"/>`;
  }
  return svg + text;
}

// ───────────────────────── lists and tables

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** The list's rows: { marker, text, checked } (a check list reads "[x]" / "[ ]" at a line's start). */
export function listRows(v) {
  const style = v.listStyle ?? 'bullet';
  return textOf(v).split('\n').map((line, i) => {
    let text = line;
    let checked = false;
    if (style === 'check') {
      const m = /^\s*\[([ xX✓]?)\]\s?/.exec(text);
      if (m) { checked = Boolean(m[1].trim()); text = text.slice(m[0].length); }
    }
    const marker = style === 'number' ? `${i + 1}.` : style === 'letter' ? `${LETTERS[i % 26]}.` : style === 'dash' ? '–' : style === 'check' ? '' : '•';
    return { marker, text, checked };
  });
}
/** The table's cells: rows split at '|' or a tab ("| a | b |" as in Markdown; "---" rows are skipped). */
export function tableCells(v) {
  const rows = textOf(v).split('\n').filter((row) => !/^\s*\|?\s*:?-{3,}/.test(row)).map((row) => {
    let text = row.trim();
    if (text.startsWith('|')) text = text.slice(1);
    if (text.endsWith('|')) text = text.slice(0, -1);
    return text.split(/\t|\|/).map((cell) => cell.trim());
  });
  const columns = Math.max(1, ...rows.map((row) => row.length));
  return rows.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? ''));
}
function tableMetrics(ctx, v, st) {
  const cells = tableCells(v);
  const rowH = Math.round(st.size * 1.25 + 10);
  const widths = cells[0].map((_, c) => Math.max(40, ...cells.map((row, r) => Math.ceil(ctx.measure(row[c], { fontSize: st.size, bold: (r === 0 && v.headerRow !== false) || (c === 0 && v.headerColumn) }) + 16))));
  return { cells, rowH, widths, w: widths.reduce((a, b) => a + b, 0), h: rowH * cells.length };
}

// ───────────────────────── the entries

const ratingStar = (cx, cy, r) => {
  const points = [];
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 ? r * 0.45 : r;
    points.push(`${n(cx + radius * Math.cos(a))} ${n(cy + radius * Math.sin(a))}`);
  }
  return `M${points.join('L')}Z`;
};

export const STENCIL_DRAWINGS = {
  // A shape of the library, its parts filled with the scheme's fill and a lighter and a darker tone.
  stencilShape: {
    clip: (v) => stencilShape(v.stencil).clip,
    size: (ctx, v) => ({ ...stencilShape(v.stencil).size }),
    draw: (ctx, v, el, b, st) => {
      const shape = stencilShape(v.stencil);
      // The scheme's accent tints the shape unless the Style panel gave it a fill of its own.
      const accent = st.userFill ? null : ctx.palette?.accent;
      const tones = accent ? accentTones(st.fill, accent, st.line, isDark(ctx)) : shapeTones(st.fill, st.line, isDark(ctx));
      const line = v.lineColor ? st.line : tones.line;
      const parts = shape.geometry(b).map((part, i) => `<path d="${part.d}" fill="${esc(tones[part.tone] ?? st.fill)}"${part.evenodd ? ' fill-rule="evenodd"' : ''} ${strokeAttr(st, line)} stroke-linejoin="round"${i === 0 ? shadowAttr(st) : ''}/>`).join('');
      return parts + centred(ctx, inset(b, shape.text), st, linesOf(v));
    },
  },
  emoji: {
    clip: 'rect',
    size: () => ({ w: 56, h: 56 }),
    draw: (ctx, v, el, b) => {
      const emoji = cleanEmoji(v.emoji) || '🙂';
      const size = Math.max(6, Math.min(b.w, b.h) * 0.82);
      return `<text x="${n(b.x + b.w / 2)}" y="${n(b.y + b.h / 2 + size * 0.35)}" font-family="${esc(EMOJI_FONT)}" font-size="${n(size)}" text-anchor="middle">${esc(emoji)}</text>`;
    },
  },
  callout: {
    clip: (v) => (v.calloutStyle === 'oval' || v.calloutStyle === 'cloud' ? 'ellipse' : 'rect'),
    size: (ctx, v, el, st) => { const s = fitLines(ctx, st, linesOf(v), { padX: 16, padY: 12, minW: 120, minH: 50 }); return { w: s.w, h: Math.round(s.h * 1.3) }; },
    draw: (ctx, v, el, b, st) => drawCallout(ctx, v, b, schemeStyle(ctx, v, st)),
  },
  sticky: {
    clip: 'rect',
    size: () => ({ w: 150, h: 130 }),
    draw: (ctx, v, el, b, st) => {
      const paper = st.userFill ? st.fill : tintColor(v.tint ?? 'yellow', st, isDark(ctx));
      const f = Math.min(18, b.w / 5, b.h / 5);
      const fold = tint(paper, isDark(ctx) ? 0.25 : -0.12);
      return `<path d="M${n(b.x)} ${n(b.y)}H${n(b.x + b.w)}V${n(b.y + b.h - f)}L${n(b.x + b.w - f)} ${n(b.y + b.h)}H${n(b.x)}Z" fill="${esc(paper)}" ${strokeAttr(st, tint(paper, isDark(ctx) ? 0.35 : -0.3))}${shadowAttr(st)}/>`
        + `<path d="M${n(b.x + b.w)} ${n(b.y + b.h - f)}H${n(b.x + b.w - f)}V${n(b.y + b.h)}Z" fill="${esc(fold)}" ${strokeAttr(st, tint(paper, isDark(ctx) ? 0.35 : -0.3))}/>`
        + textStack(linesOf(v, 'left'), b.x + 4, b.y + 10, b.w - 8 - f / 2, base(st), ctx.measure, { padX: 6 }).svg;
    },
  },
  heading: {
    clip: 'rect',
    size: (ctx, v, el, st) => {
      const size = headingSize(v, st);
      const lines = linesOf(v, 'left', { size, bold: true });
      const s = fitLines(ctx, { ...st, size }, lines, { padX: 4, padY: 3, minW: 60, minH: size + 8 });
      return { w: s.w, h: s.h + (v.rule === false ? 0 : 8) };
    },
    draw: (ctx, v, el, b, st) => {
      const size = headingSize(v, st);
      const lines = linesOf(v, 'left', { size, bold: true });
      const rule = v.rule === false ? '' : `<path d="M${n(b.x)} ${n(b.y + b.h - 2)}H${n(b.x + b.w)}" stroke="${esc(st.line)}" stroke-width="${String(v.level ?? '1') === '1' ? 2.5 : 1.5}"/>`;
      return textStack(lines, b.x, b.y + 3, b.w, { ...base(st), size }, ctx.measure, { padX: 4 }).svg + rule;
    },
  },
  textList: {
    clip: 'rect',
    size: (ctx, v, el, st) => {
      const rows = listRows(v);
      const marker = Math.max(st.size, ...rows.map((row) => ctx.measure(row.marker, { fontSize: st.size }))) + 8;
      return { w: Math.max(80, Math.ceil(marker + Math.max(0, ...rows.map((row) => ctx.measure(row.text, { fontSize: st.size }))) + 16)), h: Math.max(24, Math.ceil(rows.length * st.size * 1.5 + 10)) };
    },
    draw: (ctx, v, el, b, st) => {
      const rows = listRows(v);
      const marker = Math.max(st.size, ...rows.map((row) => ctx.measure(row.marker, { fontSize: st.size }))) + 8;
      const lineH = st.size * 1.5;
      return rows.map((row, i) => {
        const y = b.y + 5 + i * lineH + st.size * 1.05;
        let mark;
        if ((v.listStyle ?? 'bullet') === 'check') {
          const s = st.size * 0.85;
          const top = y - s * 0.88;
          mark = `<rect x="${n(b.x + 6)}" y="${n(top)}" width="${n(s)}" height="${n(s)}" rx="2" fill="none" ${strokeAttr(st)}/>${row.checked ? `<path d="M${n(b.x + 6 + s * 0.2)} ${n(top + s * 0.55)}l${n(s * 0.22)} ${n(s * 0.22)}l${n(s * 0.4)} ${n(-s * 0.5)}" fill="none" stroke="${esc(st.line)}" stroke-width="1.8" stroke-linecap="round"/>` : ''}`;
        } else mark = textLine(row.marker, b.x + marker - 4, y, { ...base(st), anchor: 'end', bold: v.listStyle !== 'dash' && v.listStyle !== 'bullet' ? false : true });
        return mark + textLine(row.text, b.x + marker + 4, y, { ...base(st), strike: row.checked && (v.listStyle ?? 'bullet') === 'check' });
      }).join('');
    },
  },
  textTable: {
    clip: 'rect',
    size: (ctx, v, el, st) => { const m = tableMetrics(ctx, v, st); return { w: m.w, h: m.h }; },
    draw: (ctx, v, el, b, st) => {
      const m = tableMetrics(ctx, v, st);
      const sx = b.w / m.w;
      const sy = b.h / m.h;
      const head = tint(st.fill, isDark(ctx) ? 0.16 : -0.1);
      const xs = [b.x];
      for (const w of m.widths) xs.push(xs.at(-1) + w * sx);
      const rowH = m.rowH * sy;
      let svg = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${esc(st.fill)}" ${strokeAttr(st)}${shadowAttr(st)}/>`;
      if (v.headerRow !== false) svg += `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(rowH)}" fill="${esc(head)}"/>`;
      if (v.headerColumn) svg += `<rect x="${n(b.x)}" y="${n(b.y + (v.headerRow !== false ? rowH : 0))}" width="${n(xs[1] - b.x)}" height="${n(b.h - (v.headerRow !== false ? rowH : 0))}" fill="${esc(head)}"/>`;
      let grid = `M${n(b.x)} ${n(b.y)}H${n(b.x + b.w)}V${n(b.y + b.h)}H${n(b.x)}Z`;
      for (let r = 1; r < m.cells.length; r += 1) grid += `M${n(b.x)} ${n(b.y + r * rowH)}H${n(b.x + b.w)}`;
      for (let c = 1; c < xs.length - 1; c += 1) grid += `M${n(xs[c])} ${n(b.y)}V${n(b.y + b.h)}`;
      svg += `<path d="${grid}" fill="none" ${strokeAttr(st)}/>`;
      m.cells.forEach((row, r) => row.forEach((cell, c) => {
        const bold = (r === 0 && v.headerRow !== false) || (c === 0 && v.headerColumn);
        svg += textLine(cell, xs[c] + 8, b.y + r * rowH + rowH / 2 + st.size * 0.36, { ...base(st), bold });
      }));
      return svg;
    },
  },
  codeBlock: {
    clip: 'rect',
    size: (ctx, v, el, st) => {
      const lines = textOf(v).split('\n');
      const gutter = v.lineNumbers === false ? 0 : String(lines.length).length * st.size * 0.62 + 14;
      return { w: Math.max(120, Math.ceil(gutter + Math.max(...lines.map((line) => line.length)) * st.size * 0.62 + 24)), h: Math.max(30, Math.ceil(lines.length * st.size * 1.4 + 16)) };
    },
    draw: (ctx, v, el, b, st) => {
      const dark = isDark(ctx);
      const bg = tint(st.fill, dark ? -0.35 : -0.05);
      const lines = textOf(v).split('\n');
      const gutter = v.lineNumbers === false ? 0 : String(lines.length).length * st.size * 0.62 + 14;
      const text = (value, x, y, extra = '') => `<text x="${n(x)}" y="${n(y)}" font-family="${esc(MONO)}" font-size="${n(st.size)}" fill="${esc(st.color)}"${extra} xml:space="preserve">${esc(value)}</text>`;
      let svg = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" rx="4" fill="${esc(st.userFill ? st.fill : bg)}" ${strokeAttr(st)}${shadowAttr(st)}/>`;
      if (gutter) svg += `<path d="M${n(b.x + gutter)} ${n(b.y)}V${n(b.y + b.h)}" stroke="${esc(st.line)}" stroke-opacity="0.35"/>`;
      lines.forEach((line, i) => {
        const y = b.y + 8 + i * st.size * 1.4 + st.size;
        if (gutter) svg += text(String(i + 1), b.x + gutter - 6, y, ' text-anchor="end" fill-opacity="0.55"');
        svg += text(line, b.x + gutter + 8, y);
      });
      return svg;
    },
  },
  badge: {
    clip: 'rect',
    size: (ctx, v, el, st) => ({ w: Math.max(40, Math.ceil(ctx.measure(textOf(v).split('\n')[0], { fontSize: st.size, bold: true }) + 28)), h: Math.round(st.size * 2) }),
    draw: (ctx, v, el, b, st) => {
      const dark = isDark(ctx);
      const name = v.tint ?? 'blue';
      const fill = st.userFill ? st.fill : tintColor(name, st, dark, true);
      const ink = v.fontColor || (TINT_HUES[name] === undefined ? st.fill : dark ? '#111827' : '#ffffff');
      return `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" rx="${n(b.h / 2)}" fill="${esc(fill)}" stroke="none"${shadowAttr(st)}/>`
        + textLine(textOf(v).split('\n')[0], b.x + b.w / 2, b.y + b.h / 2 + st.size * 0.36, { ...base(st), color: ink, bold: true, anchor: 'middle' });
    },
  },
  quote: {
    clip: 'rect',
    size: (ctx, v, el, st) => {
      const s = fitLines(ctx, st, [...linesOf(v, 'left', { italic: true }), ...(v.cite ? [{ text: `— ${v.cite}`, size: st.size - 1 }] : [])], { padX: 16, padY: 10, minW: 120, minH: 36 });
      return { w: s.w + 12, h: s.h };
    },
    draw: (ctx, v, el, b, st) => {
      const tones = shapeTones(st.fill, st.line, isDark(ctx));
      const lines = linesOf(v, 'left', { italic: true });
      let svg = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${esc(st.userFill ? st.fill : tones.light)}" stroke="none"${shadowAttr(st)}/>`
        + `<rect x="${n(b.x)}" y="${n(b.y)}" width="4" height="${n(b.h)}" fill="${esc(st.line)}"/>`
        + `<text x="${n(b.x + b.w - 8)}" y="${n(b.y + st.size * 2.2)}" font-family="Georgia, serif" font-size="${n(st.size * 2.6)}" fill="${esc(st.line)}" fill-opacity="0.25" text-anchor="end">”</text>`;
      svg += textStack(lines, b.x + 12, b.y + 9, b.w - 20, base(st), ctx.measure, { padX: 4 }).svg;
      if (v.cite) svg += textLine(`— ${v.cite}`, b.x + b.w - 10, b.y + b.h - 8, { ...base(st), size: st.size - 1, anchor: 'end' });
      return svg;
    },
  },
  divider: {
    clip: 'rect',
    size: () => ({ w: 240, h: 24 }),
    draw: (ctx, v, el, b, st) => {
      const y = b.y + b.h / 2;
      const label = textOf(v).split('\n')[0];
      const gap = label ? ctx.measure(label, { fontSize: st.size }) + 16 : 0;
      const mid = b.x + b.w / 2;
      const kind = v.lineKind ?? 'solid';
      const dash = kind === 'dash' ? ' stroke-dasharray="8 5"' : kind === 'dot' ? ' stroke-dasharray="0.1 5" stroke-linecap="round"' : '';
      const width = kind === 'dot' ? Math.max(2.5, lw(st) * 2.5) : lw(st);
      const seg = (dy) => `M${n(b.x)} ${n(y + dy)}H${n(mid - gap / 2)}M${n(mid + gap / 2)} ${n(y + dy)}H${n(b.x + b.w)}`;
      const d = kind === 'double' ? seg(-2) + seg(2) : seg(0);
      return `<path d="${d}" fill="none" stroke="${esc(st.line)}" stroke-width="${n(width)}"${dash}/>` + (label ? textLine(label, mid, y + st.size * 0.36, { ...base(st), anchor: 'middle' }) : '');
    },
  },
  progressBar: {
    clip: 'rect',
    size: () => ({ w: 220, h: 40 }),
    draw: (ctx, v, el, b, st) => {
      const value = clamp(finite(v.progress, 0), 0, 100);
      const label = textOf(v).split('\n')[0];
      const showPercent = v.showPercent !== false;
      const top = label || showPercent ? b.y + st.size + 6 : b.y;
      const barH = clamp(b.y + b.h - top, 4, 16);
      const barY = label || showPercent ? top : b.y + (b.h - barH) / 2;
      const track = tint(st.fill, isDark(ctx) ? 0.15 : -0.1);
      const fill = v.fillColor || st.line;
      let svg = '';
      if (label) svg += textLine(label, b.x, b.y + st.size, base(st));
      if (showPercent) svg += textLine(`${Math.round(value)}%`, b.x + b.w, b.y + st.size, { ...base(st), anchor: 'end', bold: true });
      svg += `<rect x="${n(b.x)}" y="${n(barY)}" width="${n(b.w)}" height="${n(barH)}" rx="${n(barH / 2)}" fill="${esc(track)}"/>`;
      if (value > 0) svg += `<rect x="${n(b.x)}" y="${n(barY)}" width="${n(Math.max(barH, (b.w * value) / 100))}" height="${n(barH)}" rx="${n(barH / 2)}" fill="${esc(fill)}"/>`;
      return svg;
    },
  },
  rating: {
    clip: 'rect',
    size: (ctx, v) => ({ w: Math.round(clamp(finite(v.outOf, 5), 3, 10) * 28), h: 28 }),
    draw: (ctx, v, el, b, st) => {
      const outOf = Math.round(clamp(finite(v.outOf, 5), 3, 10));
      const rating = clamp(finite(v.rating, 0), 0, outOf);
      const cell = Math.min(b.h, b.w / outOf);
      const r = cell * 0.45;
      const color = v.fillColor || st.line;
      let svg = '';
      for (let i = 0; i < outOf; i += 1) {
        const cx = b.x + cell * i + cell / 2;
        const cy = b.y + b.h / 2;
        const d = ratingStar(cx, cy, r);
        const part = clamp(rating - i, 0, 1);
        svg += `<path d="${d}" fill="none" stroke="${esc(color)}" stroke-width="1.2" stroke-linejoin="round"/>`;
        if (part >= 1) svg += `<path d="${d}" fill="${esc(color)}"/>`;
        else if (part > 0) {
          const id = `rating-${String(v._id ?? 'x').replace(/[^\w-]/g, '')}-${i}`;
          svg += `<clipPath id="${id}"><rect x="${n(cx - r)}" y="${n(cy - r)}" width="${n(r * 2 * part)}" height="${n(r * 2)}"/></clipPath><path d="${d}" fill="${esc(color)}" clip-path="url(#${id})"/>`;
        }
      }
      return svg;
    },
  },
};

function headingSize(v, st) {
  if (v.fontSize) return st.size;
  return Math.round(st.size * ({ 1: 1.9, 2: 1.5, 3: 1.2 }[String(v.level ?? '1')] ?? 1.9));
}

/** Shapes whose stored size wins over the fitted size. */
export const STENCIL_FREE = ['stencilShape', 'emoji', 'callout', 'sticky', 'divider', 'progressBar', 'rating'];
