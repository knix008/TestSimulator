// The writing tools in a PDF made by the page (pdfpages.js): ruby text, enclosed letters, text effects,
// manuscript paper and vertical writing. `pages` is pdfpages.js's Pages.

const K = 0.75; // layout px → points
const round = (v) => Math.round(v * 100) / 100;
/** The letters that stand upright in a vertical line; every other run lies on its side. */
const UPRIGHT = /[\u1100-\u11ff\u2e80-\u303f\u3040-\ua4cf\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe7\u2460-\u24ff\u3200-\u33ff\u2600-\u27bf]|[\ud83c-\ud87e][\udc00-\udfff]/;
/** Brackets and dashes that turn with the line. */
const TURNED = /[\u3008-\u3011\u3014-\u301b\uff08\uff09\uff3b\uff3d\uff5b\uff5d\uff5e\u30fc\u301c]/;
/** Marks that move to the upper right of their square. */
const CORNER = /[\u3001\u3002\uff0c\uff0e]/;

let pad = null;
const scratch = () => (pad ??= document.createElement('canvas').getContext('2d'));
const widthIn = (font, text) => { const g = scratch(); g.font = font; return g.measureText(text).width; };
const isVertical = (el) => getComputedStyle(el).writingMode.startsWith('vertical');

/** The effects (outline, shadow, glow) of the text in `el`, as drawn() needs them; null: plain text. */
export function effectOf(el) {
  const fx = el.closest('[data-fx]');
  if (!fx) return null;
  const cs = getComputedStyle(el);
  // "rgb(…) 1px 1px 2px, …" — the first shadow is on top.
  const shadows = cs.textShadow === 'none' ? [] : cs.textShadow.split(/,(?![^(]*\))/).map((s) => {
    const color = /(#[\da-f]+|[a-z]+\([^)]*\))/i.exec(s)?.[0] ?? '#000000';
    const [dx = 0, dy = 0, blur = 0] = s.replace(color, '').match(/-?[\d.]+/g)?.map(Number) ?? [];
    return { color, dx, dy, blur };
  });
  return { shadows, stroke: parseFloat(cs.webkitTextStrokeWidth) || 0, strokeColor: cs.webkitTextStrokeColor, fill: cs.color, room: Math.ceil(Math.max(2, ...shadows.map((s) => Math.max(Math.abs(s.dx), Math.abs(s.dy)) + s.blur * 1.5))) };
}

/** Writes one word with its effects on a canvas whose origin is the word's baseline. */
export function paintEffect(g, text, fx, scale) {
  // Canvas shadows take their offsets in pixels, whatever the transform.
  for (const s of [...fx.shadows].reverse()) {
    g.save();
    g.shadowColor = s.color;
    g.shadowBlur = s.blur * scale;
    g.shadowOffsetX = s.dx * scale;
    g.shadowOffsetY = s.dy * scale;
    g.fillStyle = s.color;
    g.fillText(text, 0, 0);
    g.restore();
  }
  if (fx.stroke) { g.lineWidth = fx.stroke; g.lineJoin = 'round'; g.strokeStyle = fx.strokeColor; g.strokeText(text, 0, 0); }
  g.fillStyle = fx.fill;
  g.fillText(text, 0, 0);
}

/** A ruby's note (its reading above or below, or beside it in a vertical line). */
export function rubyNote(pages, el, layer) {
  const under = Boolean(el.dataset.under);
  const style = pages.styleOf(el, under ? '::after' : '::before');
  const text = el.dataset.ruby ?? '';
  const r = el.getBoundingClientRect();
  if (!text.trim() || !r.width) return;
  const high = style.size * 1.15;
  if (isVertical(el)) {
    const tall = runLength(text, style);
    const x = under ? r.left + high / 2 : r.right - high / 2;
    verticalRun(pages, text, style, x, r.top + (r.height - tall) / 2, layer);
    return;
  }
  const w = widthIn(style.css, text);
  const top = (under ? r.bottom - high : r.top) + (high - style.up - style.down) / 2;
  pages.line([[text, r.left + (r.width - w) / 2, w]], top, style, { layer });
}

/** Enclosed letters: the shape and the letters in it as a picture, with the text behind it. */
export function enclosed(pages, el, layer) {
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const shape = el.dataset.enclose ?? '';
  const cs = getComputedStyle(el);
  const size = parseFloat(cs.fontSize);
  const letters = [...el.querySelectorAll('.ov')].filter((o) => !o.querySelector('.ov')).map((o) => ({ text: o.textContent, r: o.getBoundingClientRect(), cs: getComputedStyle(o) }));
  const scale = 5;
  const room = 2;
  const index = pages.image(`enclose|${el.outerHTML}|${cs.font}|${cs.color}`, () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((r.width + room * 2) * scale);
    canvas.height = Math.ceil((r.height + room * 2) * scale);
    const g = canvas.getContext('2d');
    g.scale(scale, scale);
    g.translate(room, room);
    const [w, h, line] = [r.width, r.height, size * 0.05];
    g.strokeStyle = g.fillStyle = cs.color;
    g.lineWidth = line;
    g.lineJoin = 'miter';
    g.beginPath();
    if (shape.startsWith('circle')) g.ellipse(w / 2, h / 2, (w - line) / 2, (h - line) / 2, 0, 0, Math.PI * 2);
    else if (shape.startsWith('square')) g.rect(line / 2, line / 2, w - line, h - line);
    else if (shape.startsWith('diamond')) { const d = w * 0.35 * Math.SQRT2; g.moveTo(w / 2, h / 2 - d); g.lineTo(w / 2 + d, h / 2); g.lineTo(w / 2, h / 2 + d); g.lineTo(w / 2 - d, h / 2); g.closePath(); } else if (shape.startsWith('triangle')) { g.moveTo(w / 2, line); g.lineTo(w - line, h - line * 2); g.lineTo(line, h - line * 2); g.closePath(); }
    if (shape.endsWith('Fill')) g.fill();
    if (shape) g.stroke();
    g.textAlign = 'center';
    for (const o of letters) {
      const k = /matrix\(([\d.]+)/.exec(o.cs.transform)?.[1] ?? 1;
      g.font = `${o.cs.fontStyle} ${o.cs.fontWeight} ${parseFloat(o.cs.fontSize) * Number(k)}px ${o.cs.fontFamily}`;
      g.fillStyle = shape.endsWith('Fill') ? '#ffffff' : o.cs.color;
      const m = g.measureText(o.text);
      g.fillText(o.text, (o.r.left + o.r.right) / 2 - r.left, (o.r.top + o.r.bottom) / 2 - r.top + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
    }
    return { data: canvas.toDataURL('image/png').split(',')[1], kind: 'png' };
  });
  const at = pages.at(r);
  pages.add(at.page, { op: 'image', image: index, x: round((at.x - room) * K), y: round((at.y - room) * K), w: round((r.width + room * 2) * K), h: round((r.height + room * 2) * K) }, layer);
  const text = letters.map((o) => o.text).join('');
  if (text) pages.line([[text, r.left, r.width]], r.top, pages.styleOf(el), { hidden: true, base: r.bottom - r.height * 0.25, size: r.height * 0.7 });
}

/** The boxes of manuscript paper on a sheet, as lines. */
export function paperLines(pages, sheet, page) {
  const svg = sheet.querySelector(':scope > .ms-paper svg, :scope > svg.ms-grid');
  const path = svg?.querySelector('path');
  if (!path) return;
  const from = sheet.getBoundingClientRect();
  const r = svg.getBoundingClientRect();
  const [ox, oy] = [r.left - from.left, r.top - from.top];
  const color = path.getAttribute('stroke');
  const w = round(Number(path.getAttribute('stroke-width')) * K);
  for (const m of path.getAttribute('d').matchAll(/M([-\d.]+) ([-\d.]+)([HV])([-\d.]+)/g)) {
    const [x, y, to] = [Number(m[1]), Number(m[2]), Number(m[4])];
    pages.add(page, { op: 'line', x1: round((ox + x) * K), y1: round((oy + y) * K), x2: round((ox + (m[3] === 'H' ? to : x)) * K), y2: round((oy + (m[3] === 'V' ? to : y)) * K), w, color }, 0);
  }
}

// ───────────────────────── vertical lines

/** Says which effects the text just written has (drawText paints them). */
const mark = (pages, op, style) => { if (op && style.fx) pages.texts[pages.texts.length - 1].fx = style.fx; };

const runs = (text) => text.match(new RegExp(`(?:${UPRIGHT.source})|(?:(?!${UPRIGHT.source})[\\s\\S])+`, 'gu')) ?? [];
const runLength = (text, style) => runs(text).reduce((sum, s) => sum + (UPRIGHT.test(s) ? style.size : widthIn(style.css, s)), 0);

/** One upright letter: cx the line's middle, top and high its place along the line (screen px). */
function upright(pages, c, style, cx, top, high, layer) {
  const w = widthIn(style.css, c);
  if (TURNED.test(c)) { sideways(pages, c, style, cx, top + Math.max(0, (high - w) / 2), w, layer); return; }
  const shift = CORNER.test(c) ? style.size * 0.55 : 0;
  // (The letter's own square is size × size: its baseline stands 0.86 of it down.)
  mark(pages, pages.line([[c, cx - w / 2 + shift, w]], 0, style, { layer, base: top + (high - style.size) / 2 + style.size * 0.86 - shift }), style);
}

/** A run on its side: it reads downwards, its feet to the left. */
function sideways(pages, text, style, cx, top, long, layer) {
  const base = cx - (style.up - style.down) / 2;
  const op = pages.line([[text, base, long]], 0, style, { layer, base: top + 0.01 });
  if (op) op.angle = 90;
  mark(pages, op, style);
}

function verticalRun(pages, text, style, cx, top, layer) {
  let y = top;
  for (const s of runs(text)) {
    const long = UPRIGHT.test(s) ? style.size : widthIn(style.css, s);
    if (UPRIGHT.test(s)) upright(pages, s, style, cx, y, long, layer); else if (s.trim()) sideways(pages, s.trim(), style, cx, y, long, layer);
    y += long;
  }
}

/** A text node of a vertical line. → whether it was one (and is written). */
export function verticalText(pages, node, deco, layer) {
  const el = node.parentElement;
  if (!isVertical(el)) return false;
  const style = { ...pages.styleOf(el), fx: effectOf(el) };
  if (!style.fill.alpha) return true;
  const range = document.createRange();
  const rectOf = (a, b) => { range.setStart(node, a); range.setEnd(node, b); return [...range.getClientRects()].filter((r) => r.height > 0.01)[0]; };
  let run = null;
  const lines = [];
  const flush = () => {
    if (run) sideways(pages, run.text, style, run.cx, run.top, run.bottom - run.top, layer);
    run = null;
  };
  let at = 0;
  for (const c of node.data) {
    const from = at;
    at += c.length;
    if (/[\s\u200b\u00ad]/u.test(c)) { flush(); continue; }
    const r = rectOf(from, at);
    if (!r) continue;
    const cx = (r.left + r.right) / 2;
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.cx - cx) < 1 && r.top >= line.bottom - 1 && r.top < line.bottom + style.size * 2) line.bottom = r.bottom; else lines.push({ cx, top: r.top, bottom: r.bottom });
    if (UPRIGHT.test(c)) { flush(); upright(pages, c, style, cx, r.top, el.closest('[data-ms]') ? widthIn(style.css, c) : r.height, layer); continue; }
    if (run && Math.abs(run.cx - cx) < 1 && r.top - run.bottom < 1) { run.text += c; run.bottom = r.bottom; } else { flush(); run = { text: c, cx, top: r.top, bottom: r.bottom }; }
  }
  flush();
  // (Under the line: on its right in Korean and Japanese, on its left otherwise.)
  const side = /^(ko|ja)/.test(el.closest('[lang]')?.lang ?? '') ? 1 : -1;
  for (const d of deco) for (const l of lines) {
    const p = pages.at({ left: l.cx, top: l.top, height: l.bottom - l.top });
    const x = p.x + (d.kind === 'under' ? side * style.size * 0.62 : d.kind === 'over' ? -side * style.size * 0.62 : 0);
    pages.add(p.page, { op: 'line', x1: round(x * K), x2: round(x * K), y1: round(p.y * K), y2: round((p.y + l.bottom - l.top) * K), w: round(Math.max(0.7, style.size / 16) * K), color: d.color, dash: d.dash }, layer);
  }
  return true;
}

/** A list item's number in a vertical line. → whether the line is vertical. */
export function verticalMark(pages, li, text) {
  if (!isVertical(li)) return false;
  const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim()) continue;
    range.selectNodeContents(n);
    const r = [...range.getClientRects()].find((q) => q.height > 0.01);
    if (!r) continue;
    const style = pages.styleOf(li);
    const mark = text ?? '•';
    verticalRun(pages, mark.trim(), style, (r.left + r.right) / 2, li.getBoundingClientRect().top - runLength(mark, style) - (text === null ? style.size * 0.5 : 0), 1);
    break;
  }
  return true;
}
