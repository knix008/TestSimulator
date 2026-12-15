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
  const pad = text.box || text.boxStroke ? text.size * (text.boxPadding ?? 0.4) : 0;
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

/** Canvas shadows ignore the transform: sets one in text units (fractions of the size) as it shows on screen. */
function setShadow(ctx, text) {
  const t = ctx.getTransform?.() ?? { a: 1, b: 0, c: 0, d: 1 };
  const k = Math.hypot(t.a, t.b) || 1;
  const dx = text.size * (text.shadowX ?? 0);
  const dy = text.size * (text.shadowY ?? 0.04);
  ctx.shadowColor = text.shadowColor || 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = text.size * (text.shadowBlur ?? 0.18) * k;
  ctx.shadowOffsetX = t.a * dx + t.c * dy;
  ctx.shadowOffsetY = t.b * dx + t.d * dy;
}

/** Words of a text light up one after the other while it shows, each for as long as it is. */
export const WORD_STYLES = ['color', 'fill', 'box', 'underline'];

/** Which characters are spoken at `progress` (0 … 1): { from, to }, counted over the whole text. */
export function spokenWord(lines, progress) {
  const words = [];
  let at = 0;
  let sum = 0;
  for (const line of lines) {
    for (const m of line.matchAll(/\S+/g)) { words.push({ from: at + m.index, to: at + m.index + m[0].length, end: sum += m[0].replace(/[^\p{L}\p{N}]/gu, '').length + 1.5 }); }
    at += line.length;
  }
  if (!words.length) return null;
  return words.find((w) => progress * sum < w.end) ?? words[words.length - 1];
}

const noShadow = (ctx) => { ctx.shadowColor = 'rgba(0,0,0,0)'; };

/**
 * Draws a text centred on (0, 0) of the context. `reveal` (0…1) shows that share of the characters
 * (typewriter); the box and everything else follow the full text so nothing jumps. Besides the basic
 * fields a text may have a second fill colour (`gradient`, top to bottom), an outer outline
 * (`stroke2`, `stroke2Width`), a box outline (`boxStroke`, `boxStrokeWidth`), a shadow offset and
 * softness (`shadowX`, `shadowY`, `shadowBlur`, fractions of the size) and a 3D depth (`depth`, `depthColor`).
 */
export function drawText(ctx, text, project, { reveal = 1, progress = null } = {}) {
  const m = measureText(ctx, text, project);
  ctx.save();
  ctx.font = fontOf(text);
  ctx.textBaseline = 'middle';
  const align = text.align ?? 'center';
  ctx.textAlign = align;
  const left = -m.w / 2;
  const top = -m.h / 2;
  const unit = text.size / 40;
  if (text.box || text.boxStroke) {
    ctx.save();
    roundedRect(ctx, left, top, m.w, m.h, text.size * (text.boxRadius ?? 0.25));
    if (text.box) {
      const alpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha * (text.boxOpacity ?? 1);
      ctx.fillStyle = text.box;
      ctx.fill();
      ctx.globalAlpha = alpha;
    }
    if (text.boxStroke && (text.boxStrokeWidth ?? 2) > 0) {
      ctx.strokeStyle = text.boxStroke;
      ctx.lineWidth = (text.boxStrokeWidth ?? 2) * unit;
      ctx.stroke();
    }
    ctx.restore();
  }
  const x = align === 'left' ? left + m.pad : align === 'right' ? -left - m.pad : 0;
  const total = m.lines.reduce((n, l) => n + l.length, 0);
  let budget = reveal >= 1 ? Infinity : Math.floor(total * reveal);
  const stroked = Boolean(text.stroke && text.strokeWidth);
  const outer = Boolean(text.stroke2 && text.stroke2Width);
  const spacing = text.letterSpacing ?? 0;
  ctx.lineJoin = 'round';
  // 3D depth: copies of the text stepped down and right, the deepest one casting the shadow.
  const depth = text.depth > 0 ? text.size * text.depth : 0;
  const steps = depth ? Math.min(24, Math.max(2, Math.round(depth / Math.max(1, unit)))) : 0;
  const word = text.karaoke && progress !== null ? spokenWord(m.lines, Math.min(1, Math.max(0, progress))) : null;
  const accent = text.karaokeColor || '#ffd60a';
  let before = 0; // characters in the lines above
  m.lines.forEach((line, i) => {
    const first = before;
    before += line.length;
    if (budget <= 0) return;
    const shown = budget >= line.length ? line : line.slice(0, budget);
    budget -= line.length;
    const y = top + m.pad + m.lineHeight * (i + 0.5);
    // The part of this line that lights up, and where it stands.
    let lit = null;
    if (word && word.to > first && (text.karaoke === 'fill' || word.from < first + line.length)) {
      const [from, to] = [text.karaoke === 'fill' ? 0 : word.from - first, Math.min(line.length, word.to - first)];
      const measure = (s) => ctx.measureText(s).width + s.length * spacing;
      const whole = measure(line) - spacing;
      const start = align === 'center' ? x - whole / 2 : align === 'right' ? x - whole : x;
      lit = { x: start + measure(line.slice(0, from)), w: Math.max(1, measure(line.slice(from, to)) - spacing), text: line.slice(from, Math.min(to, shown.length)) };
    }
    if (lit && text.karaoke === 'box') {
      noShadow(ctx);
      ctx.fillStyle = accent;
      const pad = text.size * 0.14;
      roundedRect(ctx, lit.x - pad, y - text.size * 0.58, lit.w + pad * 2, text.size * 1.16, text.size * 0.18);
      ctx.fill();
    }
    let shadow = Boolean(text.shadow);
    const shade = () => { if (shadow) { setShadow(ctx, text); shadow = false; } else noShadow(ctx); };
    if (steps) {
      ctx.fillStyle = text.depthColor || '#000000';
      ctx.strokeStyle = text.depthColor || '#000000';
      ctx.lineWidth = (stroked ? text.strokeWidth : 0) * unit + (outer ? text.stroke2Width * 2 * unit : 0);
      for (let s = steps; s >= 1; s -= 1) {
        shade();
        const d = (depth * s) / steps;
        drawLine(ctx, shown, x + d, y + d, spacing, true, ctx.lineWidth > 0);
      }
    }
    if (outer) {
      shade();
      ctx.strokeStyle = text.stroke2;
      ctx.lineWidth = (stroked ? text.strokeWidth : 0) * unit + text.stroke2Width * 2 * unit;
      drawLine(ctx, shown, x, y, spacing, false, true);
    }
    shade();
    if (text.gradient) {
      const g = ctx.createLinearGradient(0, y - text.size * 0.5, 0, y + text.size * 0.5);
      g.addColorStop(0, text.color || '#ffffff');
      g.addColorStop(1, text.gradient);
      ctx.fillStyle = g;
    } else ctx.fillStyle = text.color || '#ffffff';
    if (stroked) {
      ctx.strokeStyle = text.stroke;
      ctx.lineWidth = text.strokeWidth * unit;
    }
    drawLine(ctx, shown, x, y, spacing, true, stroked);
    if (lit && text.karaoke !== 'box') {
      noShadow(ctx);
      ctx.fillStyle = accent;
      if (text.karaoke === 'underline') ctx.fillRect(lit.x, y + text.size * 0.5, lit.w, Math.max(2, text.size * 0.09));
      else { ctx.textAlign = 'left'; drawLine(ctx, lit.text, lit.x, y, spacing, true, false); ctx.textAlign = align; }
    }
    if (text.underline) {
      const w = ctx.measureText(shown).width;
      const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      ctx.fillRect(x0, y + text.size * 0.45, w, Math.max(2, text.size * 0.06));
    }
  });
  ctx.restore();
  return m;
}
