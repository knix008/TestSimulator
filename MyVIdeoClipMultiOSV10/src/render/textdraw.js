// Titles and captions on a 2D canvas: wrapping, alignment, outline, shadow, the box behind the
// text, and the per-character part of animations (typewriter). Sizes are project pixels.
import { roundedRect } from './graphics.js';

export const DEFAULT_FONT_STACK = '"Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans", Arial, sans-serif';

const fontOf = (text) => `${text.italic ? 'italic ' : ''}${text.weight ?? 700} ${text.size}px ${text.font || DEFAULT_FONT_STACK}`;

/** Lines of `content` no wider than `maxWidth` (words; CJK breaks anywhere). */
export function wrapLines(ctx, content, maxWidth, letterSpacing = 0) {
  const width = (s) => ctx.measureText(s).width + Math.max(0, s.length - 1) * letterSpacing;
  const lines = [];
  for (const paragraph of String(content ?? '').split(/\r?\n/)) {
    if (!paragraph) { lines.push(''); continue; }
    const tokens = paragraph.match(/[ᄀ-ᇿ⺀-꓏가-힣豈-﫿＀-｠]|[^\sᄀ-ᇿ⺀-꓏가-힣豈-﫿＀-｠]+\s*|\s+/g) ?? [paragraph];
    let line = '';
    for (const token of tokens) {
      const next = line + token;
      if (line && width(next.trimEnd()) > maxWidth) { lines.push(line.trimEnd()); line = token.trimStart(); } else line = next;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** The size a text clip takes (for the selection box and hit tests): { w, h } in project pixels. */
export function measureText(ctx, text, project) {
  ctx.save();
  ctx.font = fontOf(text);
  const maxWidth = project.width * (text.width ?? 0.86);
  const content = text.upper ? String(text.content).toUpperCase() : text.content;
  const lines = wrapLines(ctx, content, maxWidth, text.letterSpacing ?? 0);
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width + Math.max(0, l.length - 1) * (text.letterSpacing ?? 0)));
  ctx.restore();
  const lineHeight = text.size * (text.lineHeight ?? 1.2);
  const pad = text.box ? text.size * (text.boxPadding ?? 0.4) : 0;
  return { w: widest + pad * 2, h: lines.length * lineHeight + pad * 2, lines, lineHeight, pad, widest };
}

function drawLine(ctx, line, x, y, spacing, fill, stroke) {
  if (!spacing) {
    if (stroke) ctx.strokeText(line, x, y);
    if (fill) ctx.fillText(line, x, y);
    return;
  }
  // Letter spacing by hand (the canvas property is not everywhere): start where the aligned line starts.
  const total = ctx.measureText(line).width + Math.max(0, line.length - 1) * spacing;
  const align = ctx.textAlign;
  let at = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  for (const ch of line) {
    if (stroke) ctx.strokeText(ch, at, y);
    if (fill) ctx.fillText(ch, at, y);
    at += ctx.measureText(ch).width + spacing;
  }
  ctx.textAlign = align;
}

/**
 * Draws a text centred on (0, 0) of the context. `reveal` (0…1) shows that share of the characters
 * (typewriter); the box and everything else follow the full text so nothing jumps.
 */
export function drawText(ctx, text, project, { reveal = 1 } = {}) {
  const m = measureText(ctx, text, project);
  ctx.save();
  ctx.font = fontOf(text);
  ctx.textBaseline = 'middle';
  const align = text.align ?? 'center';
  ctx.textAlign = align;
  const left = -m.w / 2;
  const top = -m.h / 2;
  if (text.box) {
    ctx.save();
    ctx.globalAlpha *= text.boxOpacity ?? 1;
    roundedRect(ctx, left, top, m.w, m.h, text.size * (text.boxRadius ?? 0.25));
    ctx.fillStyle = text.box;
    ctx.fill();
    ctx.restore();
  }
  const x = align === 'left' ? left + m.pad : align === 'right' ? -left - m.pad : 0;
  const total = m.lines.reduce((n, l) => n + l.length, 0);
  let budget = reveal >= 1 ? Infinity : Math.floor(total * reveal);
  if (text.shadow) {
    ctx.shadowColor = text.shadowColor || 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = text.size * 0.18;
    ctx.shadowOffsetY = text.size * 0.04;
  }
  ctx.fillStyle = text.color || '#ffffff';
  if (text.stroke && text.strokeWidth) {
    ctx.strokeStyle = text.stroke;
    ctx.lineWidth = text.strokeWidth * (text.size / 40);
    ctx.lineJoin = 'round';
  }
  m.lines.forEach((line, i) => {
    if (budget <= 0) return;
    const shown = budget >= line.length ? line : line.slice(0, budget);
    budget -= line.length;
    const y = top + m.pad + m.lineHeight * (i + 0.5);
    drawLine(ctx, shown, x, y, text.letterSpacing ?? 0, true, Boolean(text.stroke && text.strokeWidth));
    if (text.underline) {
      const w = ctx.measureText(shown).width;
      const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      ctx.fillRect(x0, y + text.size * 0.45, w, Math.max(2, text.size * 0.06));
    }
  });
  ctx.restore();
  return m;
}
