// Text layout: a text layer's characters cut into lines (word wrap, CJK anywhere), with line height,
// letter spacing, paragraph spacing, lists, letter case, alignment, truncation and styled spans
// (bold / italic / colour / underline / link on part of the text). Measuring is handed in, so the same
// code runs with a canvas in the app and with an estimate in tests.

export const FONT_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
export const WEIGHT_NAMES = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };
/** Fonts offered when the system list is not available. */
export const FALLBACK_FONTS = ['Inter', 'Arial', 'Helvetica', 'Segoe UI', 'Roboto', 'Noto Sans KR', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Georgia', 'Times New Roman', 'Courier New', 'Consolas', 'Verdana', 'Tahoma', 'Trebuchet MS'];

export const fontStack = (family) => `"${String(family || 'Inter').replace(/"/g, '')}", "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", Arial, sans-serif`;
export const fontCss = (s) => `${s.italic ? 'italic ' : ''}${s.fontWeight ?? 400} ${s.fontSize ?? 16}px ${fontStack(s.fontFamily)}`;

/** Width estimate without a canvas (tests, workers): CJK is square, Latin about half. */
export function estimateMeasure(text, style = {}) {
  const size = style.fontSize ?? 16;
  let w = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if ((c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef)) w += size;
    else if (ch === ' ') w += size * 0.28;
    else if (/[il.,:;'|!]/.test(ch)) w += size * 0.28;
    else if (/[mwMW@]/.test(ch)) w += size * 0.82;
    else if (/[A-Z0-9]/.test(ch)) w += size * 0.64;
    else w += size * 0.54;
  }
  return w * ((style.fontWeight ?? 400) >= 600 ? 1.05 : 1);
}

/** A measure function backed by a canvas (cached per font). */
export function canvasMeasure() {
  if (typeof document === 'undefined') return estimateMeasure;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const cache = new Map();
  return (text, style = {}) => {
    const font = fontCss(style);
    const key = `${font}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(String(text)).width;
      if (cache.size > 20000) cache.clear();
      cache.set(key, w);
    }
    return w;
  };
}

export function applyCase(text, textCase) {
  switch (textCase) {
    case 'upper': return text.toUpperCase();
    case 'lower': return text.toLowerCase();
    case 'title': return text.replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    default: return text;
  }
}

/** Line height in pixels. */
export function lineHeightPx(node, fontSize = node.fontSize ?? 16) {
  const lh = node.lineHeight ?? { unit: 'auto' };
  if (lh.unit === 'px') return Number(lh.value) || fontSize * 1.21;
  if (lh.unit === '%' || lh.unit === 'percent') return (fontSize * (Number(lh.value) || 121)) / 100;
  return Math.round(fontSize * 1.21 * 100) / 100;
}

export function letterSpacingPx(node, fontSize = node.fontSize ?? 16) {
  const ls = node.letterSpacing ?? { unit: 'px', value: 0 };
  return ls.unit === '%' || ls.unit === 'percent' ? (fontSize * (Number(ls.value) || 0)) / 100 : Number(ls.value) || 0;
}

/** The style in force at a character (node style with the span over it). */
export function styleAt(node, index) {
  const base = { fontFamily: node.fontFamily, fontSize: node.fontSize, fontWeight: node.fontWeight, italic: node.italic, textDecoration: node.textDecoration, fills: node.fills };
  for (const span of node.spans ?? []) if (index >= span.start && index < span.end) Object.assign(base, Object.fromEntries(Object.entries(span).filter(([k, v]) => k !== 'start' && k !== 'end' && v !== undefined && v !== null)));
  return base;
}

const isCjk = (ch) => { const c = ch.codePointAt(0); return (c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff); };

/** Tokens of a paragraph: words with their following spaces, or single CJK characters. */
function tokens(text, offset) {
  const out = [];
  let i = 0;
  const chars = [...text];
  let pos = 0;
  while (i < chars.length) {
    const start = pos;
    let t = '';
    if (isCjk(chars[i])) { t = chars[i]; i += 1; while (i < chars.length && chars[i] === ' ') t += chars[i++]; } else {
      while (i < chars.length && chars[i] !== ' ' && !isCjk(chars[i])) t += chars[i++];
      while (i < chars.length && chars[i] === ' ') t += chars[i++];
    }
    pos += t.length;
    out.push({ text: t, start: offset + start });
  }
  return out;
}

/**
 * Lays out a text layer. Returns { lines: [{ text, start, x, y, width, baseline, runs }], width, height, lineHeight }.
 * Each run = { text, start, style }. With textAutoResize 'width' nothing wraps and the box takes the text's width.
 */
export function layoutText(node, measure = estimateMeasure) {
  const fontSize = node.fontSize ?? 16;
  const lh = lineHeightPx(node, fontSize);
  const ls = letterSpacingPx(node, fontSize);
  const wrap = node.textAutoResize !== 'width';
  const maxWidth = Math.max(1, node.width ?? 100);
  const raw = applyCase(String(node.characters ?? ''), node.textCase);
  const paragraphs = raw.split('\n');
  const list = node.listStyle && node.listStyle !== 'none';
  const indent = list ? fontSize * 1.4 : 0;
  const measureRun = (text, style) => measure(text, style) + ls * [...text].length;
  const lines = [];
  let offset = 0;
  let y = 0;
  let pIndex = 0;
  for (const para of paragraphs) {
    const marker = list ? (node.listStyle === 'ordered' || node.listStyle === 'number' ? `${pIndex + 1}.` : '•') : '';
    let first = true;
    let current = { tokens: [], width: 0 };
    const flush = () => {
      lines.push({ tokens: current.tokens, width: current.width, y, marker: first ? marker : '', indent, paragraph: pIndex });
      y += lh;
      first = false;
      current = { tokens: [], width: 0 };
    };
    const room = maxWidth - indent;
    for (const tok of tokens(para, offset)) {
      const style = styleAt(node, tok.start);
      const w = measureRun(tok.text, style);
      const trimmedW = measureRun(tok.text.replace(/ +$/, ''), style);
      if (wrap && current.tokens.length && current.width + trimmedW > room + 0.01) flush();
      // A word longer than the line is cut into pieces that fit.
      if (wrap && !current.tokens.length && trimmedW > room && [...tok.text].length > 1) {
        let piece = '';
        let pieceStart = tok.start;
        for (const ch of tok.text) {
          if (piece && measureRun(piece + ch, style) > room) {
            current.tokens.push({ text: piece, start: pieceStart, width: measureRun(piece, style) });
            current.width += measureRun(piece, style);
            flush();
            pieceStart += piece.length;
            piece = '';
          }
          piece += ch;
        }
        if (piece) { const pw = measureRun(piece, style); current.tokens.push({ text: piece, start: pieceStart, width: pw }); current.width += pw; }
        continue;
      }
      current.tokens.push({ text: tok.text, start: tok.start, width: w });
      current.width += w;
    }
    flush();
    offset += para.length + 1;
    pIndex += 1;
    y += node.paragraphSpacing ?? 0;
  }
  y -= node.paragraphSpacing ?? 0;
  // Truncation: at most maxLines (or what fits in a fixed box), the last one with "…".
  let limit = Infinity;
  if (node.maxLines > 0) limit = node.maxLines;
  if (node.textAutoResize === 'truncate') limit = Math.min(limit, Math.max(1, Math.floor((node.height ?? lh) / lh)));
  let truncated = false;
  if (lines.length > limit) { lines.length = limit; truncated = true; }
  const result = lines.map((line) => {
    // Trailing spaces do not count for alignment.
    const toks = line.tokens.map((t) => ({ ...t }));
    const last = toks.at(-1);
    if (last) { const trimmed = last.text.replace(/ +$/, ''); if (trimmed !== last.text) { last.width = measureRun(trimmed, styleAt(node, last.start)); last.text = trimmed; } }
    let width = toks.reduce((s, t) => s + t.width, 0);
    return { ...line, tokens: toks, width };
  });
  if (truncated && result.length) {
    const line = result.at(-1);
    const room = maxWidth - line.indent;
    const style = styleAt(node, line.tokens[0]?.start ?? 0);
    const ell = measureRun('…', style);
    let text = line.tokens.map((t) => t.text).join('');
    while (text && measureRun(text, style) + ell > room) text = [...text].slice(0, -1).join('');
    const start = line.tokens[0]?.start ?? 0;
    line.tokens = [{ text: `${text.replace(/ +$/, '')}…`, start, width: measureRun(`${text.replace(/ +$/, '')}…`, style) }];
    line.width = line.tokens[0].width;
  }
  const contentWidth = Math.max(0, ...result.map((l) => l.width + l.indent));
  const height = Math.max(lh, result.length ? result.at(-1).y + lh : lh);
  const boxWidth = node.textAutoResize === 'width' ? Math.ceil(contentWidth) : maxWidth;
  const boxHeight = node.textAutoResize === 'width' || node.textAutoResize === 'height' ? Math.ceil(height) : node.height ?? height;
  const vOffset = node.textAlignV === 'center' || node.textAlignV === 'middle' ? (boxHeight - height) / 2 : node.textAlignV === 'bottom' ? boxHeight - height : 0;
  const ascent = fontSize * 0.8 + (lh - fontSize * 1.21) / 2 + fontSize * 0.105;
  const out = result.map((line) => {
    const avail = boxWidth - line.indent;
    const align = node.textAlignH ?? 'left';
    const x = line.indent + (align === 'center' ? (avail - line.width) / 2 : align === 'right' ? avail - line.width : 0);
    const isLastOfParagraph = !result.some((l) => l.paragraph === line.paragraph && l.y > line.y);
    const justify = align === 'justified' && !isLastOfParagraph && line.tokens.length > 1 ? (avail - line.width) / (line.tokens.length - 1) : 0;
    const runs = [];
    let cx = x;
    for (const tok of line.tokens) {
      // Split a token where the style changes (a span starts or ends inside it).
      let piece = '';
      let pieceStart = tok.start;
      let pieceStyle = styleAt(node, tok.start);
      let i = 0;
      for (const ch of tok.text) {
        const st = styleAt(node, tok.start + i);
        if (piece && !sameStyle(st, pieceStyle)) {
          runs.push({ text: piece, start: pieceStart, x: cx, style: pieceStyle });
          cx += measureRun(piece, pieceStyle);
          pieceStart = tok.start + i;
          piece = '';
          pieceStyle = st;
        }
        piece += ch;
        i += ch.length;
      }
      if (piece) { runs.push({ text: piece, start: pieceStart, x: cx, style: pieceStyle }); cx += measureRun(piece, pieceStyle); }
      cx += justify;
    }
    return { text: line.tokens.map((t) => t.text).join(''), start: line.tokens[0]?.start ?? 0, x, y: line.y + vOffset, width: line.width, baseline: line.y + vOffset + ascent, runs, marker: line.marker, indent: line.indent };
  });
  return { lines: out, width: boxWidth, height: boxHeight, contentHeight: height, lineHeight: lh, letterSpacing: ls, truncated };
}

const sameStyle = (a, b) => a.fontWeight === b.fontWeight && a.italic === b.italic && a.fontSize === b.fontSize && a.fontFamily === b.fontFamily && a.textDecoration === b.textDecoration && JSON.stringify(a.fills) === JSON.stringify(b.fills) && a.link === b.link;

/** Size a text layer takes for its auto-resize mode: { width, height }. */
export function textSize(node, measure = estimateMeasure) {
  const layout = layoutText(node, measure);
  return { width: layout.width, height: layout.height };
}

/** Sets a style on a range of characters (spans merge with what is there). */
export function setSpanStyle(node, start, end, patch) {
  if (end <= start) return node;
  const length = String(node.characters ?? '').length;
  // Cut the existing spans at the range edges, then patch those inside.
  const cuts = new Set([0, length, start, end]);
  for (const s of node.spans ?? []) { cuts.add(s.start); cuts.add(s.end); }
  const points = [...cuts].filter((p) => p >= 0 && p <= length).sort((a, b) => a - b);
  const spans = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]; const b = points[i + 1];
    if (a === b) continue;
    const own = {};
    for (const s of node.spans ?? []) if (a >= s.start && b <= s.end) Object.assign(own, s);
    delete own.start; delete own.end;
    if (a >= start && b <= end) Object.assign(own, patch);
    for (const [k, v] of Object.entries(own)) if (v === null || v === undefined) delete own[k];
    if (Object.keys(own).length) spans.push({ start: a, end: b, ...own });
  }
  // Join neighbours with the same style.
  const merged = [];
  for (const s of spans) {
    const prev = merged.at(-1);
    const strip = (x) => JSON.stringify({ ...x, start: 0, end: 0 });
    if (prev && prev.end === s.start && strip(prev) === strip(s)) prev.end = s.end; else merged.push(s);
  }
  node.spans = merged;
  return node;
}

/** Keeps spans in step with an edit of the characters (text replaced between from and to by inserted). */
export function shiftSpans(spans, from, to, insertedLength) {
  const delta = insertedLength - (to - from);
  return (spans ?? []).map((s) => {
    let { start, end } = s;
    if (start >= to) start += delta; else if (start > from) start = from + insertedLength;
    if (end >= to) end += delta; else if (end > from) end = from + insertedLength;
    return { ...s, start, end };
  }).filter((s) => s.end > s.start);
}
