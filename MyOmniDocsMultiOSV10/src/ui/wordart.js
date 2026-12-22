// Decorative text: drawn from data, so it can be edited again in every editor.
//
// How to use it (word processor, spreadsheet, presentation):
//   import { WARPS, ART_PRESETS, artFromPreset, normalizeArt, wordArtPng } from '../ui/wordart.js';
//   const art = normalizeArt({ text: 'Hello', font: 'Arial', size: 48, ...artFromPreset('ocean'), warp: 'archUp' });
//   const { png, width, height } = wordArtPng(art);      // a transparent PNG (data URL); width, height in pt
//   keep `art` (plain JSON) beside the picture — e.g. <img data-graphic="wordart" data-graphic-data='{…}'> —
//   and draw again with wordArtPng after a change.
//   const next = await openWordArt({ art })              // ui/wordartwindow.js: the dialog → the new art, or null
// wordArtCanvas(art, scale) gives the canvas itself (for a page drawn on a canvas). Everything is
// synchronous and needs no server. ooxmlWarp / warpOfOoxml map the warps to a:prstTxWarp names.
// textEffectCss(fx) is the CSS of effects on ordinary text (outline, shadow, glow; see below).
//
// The art: { text, font, size (pt), bold, italic, align, spacing (pt),
//   fill: { kind: 'solid' | 'gradient' | 'none', color, color2, angle (degrees, 90: top to bottom) },
//   outline: { color, width (pt) } | null, shadow: { color, opacity, dx, dy, blur (pt) } | null,
//   glow: { color, radius (pt), opacity } | null, reflection: { opacity, size (0–1), gap (pt) } | null,
//   warp (an id of WARPS), bend (0–1: how strong) }

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? String(v).toLowerCase() : d);
const { sin, cos, PI, abs, sqrt } = Math;

/** An upper half circle's height over u (0–1): 0 at the ends, 1 in the middle. */
const dome = (u) => sqrt(Math.max(0, 1 - (2 * u - 1) ** 2));

/**
 * The warps. edge(u, b) gives where the top and the bottom of the text are at u (0 left – 1 right) as
 * parts of the box's height (0 top – 1 bottom), b the bend (0–1); grow: how much taller than the text
 * the box is at full bend; side(v, b): the left and right ends at height v (text that narrows);
 * path: the text goes round an arc instead, each letter turned.
 */
export const WARPS = [
  { id: 'none', ooxml: 'textNoShape', grow: 0, edge: () => [0, 1] },
  { id: 'archUp', ooxml: 'textArchUp', path: 'up' },
  { id: 'archDown', ooxml: 'textArchDown', path: 'down' },
  { id: 'circle', ooxml: 'textCircle', path: 'circle' },
  { id: 'curveUp', ooxml: 'textCurveUp', grow: 0.9, edge: (u, b) => [(1 - u) ** 1.7 * 0.5 * b, 1 - u ** 1.7 * 0.5 * b] },
  { id: 'curveDown', ooxml: 'textCurveDown', grow: 0.9, edge: (u, b) => [u ** 1.7 * 0.5 * b, 1 - (1 - u) ** 1.7 * 0.5 * b] },
  { id: 'wave1', ooxml: 'textWave1', grow: 0.6, edge: (u, b) => { const a = 0.18 * b; const y = -sin(u * 2 * PI) * a; return [a + y, 1 - a + y]; } },
  { id: 'wave2', ooxml: 'textWave2', grow: 0.6, edge: (u, b) => { const a = 0.18 * b; const y = sin(u * 2 * PI) * a; return [a + y, 1 - a + y]; } },
  { id: 'doubleWave', ooxml: 'textDoubleWave1', grow: 0.5, edge: (u, b) => { const a = 0.13 * b; const y = -sin(u * 4 * PI) * a; return [a + y, 1 - a + y]; } },
  { id: 'inflate', ooxml: 'textInflate', grow: 0.7, edge: (u, b) => { const a = 0.28 * b * (1 - dome(u)); return [a, 1 - a]; } },
  { id: 'deflate', ooxml: 'textDeflate', grow: 0.7, edge: (u, b) => { const a = 0.28 * b * sin(u * PI); return [a, 1 - a]; } },
  { id: 'inflateTop', ooxml: 'textInflateTop', grow: 0.6, edge: (u, b) => [0.4 * b * (1 - dome(u)), 1] },
  { id: 'inflateBottom', ooxml: 'textInflateBottom', grow: 0.6, edge: (u, b) => [0, 1 - 0.4 * b * (1 - dome(u))] },
  { id: 'deflateTop', ooxml: 'textDeflateTop', grow: 0.6, edge: (u, b) => [0.45 * b * sin(u * PI), 1] },
  { id: 'deflateBottom', ooxml: 'textDeflateBottom', grow: 0.6, edge: (u, b) => [0, 1 - 0.45 * b * sin(u * PI)] },
  { id: 'triangle', ooxml: 'textTriangle', grow: 0.8, edge: (u, b) => [abs(2 * u - 1) * 0.55 * b, 1] },
  { id: 'triangleInverted', ooxml: 'textTriangleInverted', grow: 0.8, edge: (u, b) => [0, 1 - abs(2 * u - 1) * 0.55 * b] },
  { id: 'chevron', ooxml: 'textChevron', grow: 0.6, edge: (u, b) => { const a = 0.3 * b; const y = abs(2 * u - 1) * a; return [y, 1 - a + y]; } },
  { id: 'chevronInverted', ooxml: 'textChevronInverted', grow: 0.6, edge: (u, b) => { const a = 0.3 * b; const y = (1 - abs(2 * u - 1)) * a; return [y, 1 - a + y]; } },
  { id: 'slantUp', ooxml: 'textSlantUp', grow: 0.9, edge: (u, b) => { const a = 0.42 * b; return [(1 - u) * a, 1 - u * a]; } },
  { id: 'slantDown', ooxml: 'textSlantDown', grow: 0.9, edge: (u, b) => { const a = 0.42 * b; return [u * a, 1 - (1 - u) * a]; } },
  { id: 'fadeRight', ooxml: 'textFadeRight', grow: 0.5, edge: (u, b) => { const a = 0.33 * b * u; return [a, 1 - a]; } },
  { id: 'fadeLeft', ooxml: 'textFadeLeft', grow: 0.5, edge: (u, b) => { const a = 0.33 * b * (1 - u); return [a, 1 - a]; } },
  { id: 'fadeUp', ooxml: 'textFadeUp', grow: 0.2, edge: () => [0, 1], side: (v, b) => { const a = 0.22 * b * (1 - v); return [a, 1 - a]; } },
  { id: 'fadeDown', ooxml: 'textFadeDown', grow: 0.2, edge: () => [0, 1], side: (v, b) => { const a = 0.22 * b * v; return [a, 1 - a]; } },
  { id: 'stop', ooxml: 'textStop', grow: 0.4, edge: (u, b) => { const a = 0.22 * b * Math.max(0, 1 - Math.min(u, 1 - u) / 0.22); return [a, 1 - a]; } },
  { id: 'canUp', ooxml: 'textCanUp', grow: 0.5, edge: (u, b) => { const a = 0.25 * b; const y = -dome(u) * a; return [a + y, 1 + y]; } },
  { id: 'canDown', ooxml: 'textCanDown', grow: 0.5, edge: (u, b) => { const a = 0.25 * b; const y = dome(u) * a; return [y, 1 - a + y]; } },
];
const warpOf = (id) => WARPS.find((w) => w.id === id) ?? WARPS[0];
export const ooxmlWarp = (id) => warpOf(id).ooxml;
export const warpOfOoxml = (name) => WARPS.find((w) => w.ooxml === name)?.id ?? 'none';

const solid = (color) => ({ kind: 'solid', color });
const gradient = (color, color2, angle = 90) => ({ kind: 'gradient', color, color2, angle });
const soft = { color: '#000000', opacity: 0.35, dx: 2, dy: 2, blur: 3 };

/** Ready-made looks: [id, the look]. Names for people: t(`wordart.preset.${id}`). */
export const ART_PRESETS = [
  ['ink', { fill: solid('#1f3864'), outline: null, shadow: soft }],
  ['ocean', { fill: gradient('#4fc3f7', '#0d47a1'), outline: { color: '#0b3c91', width: 0.75 }, shadow: soft }],
  ['sunrise', { fill: gradient('#ffd54f', '#e53935'), outline: { color: '#b71c1c', width: 0.75 }, shadow: null }],
  ['mint', { fill: gradient('#a5f3c9', '#0f8a5f'), outline: null, shadow: { color: '#0f5b40', opacity: 0.4, dx: 1.5, dy: 2.5, blur: 0 } }],
  ['grape', { fill: gradient('#d1a7ff', '#5b21b6'), outline: { color: '#ffffff', width: 1 }, shadow: { color: '#3b0a78', opacity: 0.6, dx: 0, dy: 2, blur: 4 } }],
  ['outline', { fill: { kind: 'none' }, outline: { color: '#2f5496', width: 1.5 }, shadow: null }],
  ['paper', { fill: solid('#ffffff'), outline: { color: '#404040', width: 1 }, shadow: { color: '#000000', opacity: 0.45, dx: 3, dy: 3, blur: 0 } }],
  ['neon', { fill: solid('#ffffff'), outline: { color: '#ff2fa0', width: 1 }, shadow: null, glow: { color: '#ff2fa0', radius: 8, opacity: 0.8 } }],
  ['lake', { fill: gradient('#0ea5a5', '#134e6f'), outline: null, shadow: null, reflection: { opacity: 0.45, size: 0.6, gap: 1 } }],
  ['steel', { fill: gradient('#f4f6f8', '#7b8794'), outline: { color: '#4b5563', width: 0.75 }, shadow: soft, reflection: { opacity: 0.3, size: 0.4, gap: 1 } }],
  ['candy', { fill: gradient('#ff8fb1', '#ffb36b', 0), outline: { color: '#ffffff', width: 1.5 }, shadow: { color: '#a03050', opacity: 0.5, dx: 0, dy: 3, blur: 3 } }],
  ['seal', { fill: solid('#b3261e'), outline: null, shadow: null }],
];
/** A preset's look, every effect named (null: none), to lay over the art being edited. */
export function artFromPreset(id) {
  const look = ART_PRESETS.find(([p]) => p === id)?.[1] ?? ART_PRESETS[0][1];
  return structuredClone({ outline: null, shadow: null, glow: null, reflection: null, ...look });
}

/** The art with every value there and in range. */
export function normalizeArt(a = {}) {
  const part = (v, fn) => (v && typeof v === 'object' ? fn(v) : null);
  const f = a.fill ?? {};
  return {
    text: String(a.text ?? '').slice(0, 400),
    font: String(a.font ?? '').replace(/["';]/g, ''),
    size: clamp(num(a.size, 40), 6, 300),
    bold: a.bold ?? true ? true : false,
    italic: Boolean(a.italic),
    align: ['left', 'center', 'right'].includes(a.align) ? a.align : 'center',
    spacing: clamp(num(a.spacing, 0), -20, 100),
    fill: { kind: ['solid', 'gradient', 'none'].includes(f.kind) ? f.kind : 'solid', color: hex(f.color, '#2f5496'), color2: hex(f.color2, '#0b2a5b'), angle: num(f.angle, 90) },
    outline: part(a.outline, (o) => ({ color: hex(o.color, '#000000'), width: clamp(num(o.width, 1), 0.1, 20) })),
    shadow: part(a.shadow, (s) => ({ color: hex(s.color, '#000000'), opacity: clamp(num(s.opacity, 0.4), 0, 1), dx: clamp(num(s.dx, 2), -60, 60), dy: clamp(num(s.dy, 2), -60, 60), blur: clamp(num(s.blur, 3), 0, 60) })),
    glow: part(a.glow, (g) => ({ color: hex(g.color, '#ffc000'), radius: clamp(num(g.radius, 6), 0, 60), opacity: clamp(num(g.opacity, 0.7), 0, 1) })),
    reflection: part(a.reflection, (r) => ({ opacity: clamp(num(r.opacity, 0.4), 0, 1), size: clamp(num(r.size, 0.5), 0.05, 1), gap: clamp(num(r.gap, 1), 0, 60) })),
    warp: WARPS.some((w) => w.id === a.warp) ? a.warp : 'none',
    bend: clamp(num(a.bend, 1), 0.05, 1),
  };
}

const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
const rgba = (color, opacity) => `rgba(${[1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(',')},${opacity})`;
const fontOf = (art, px) => `${art.italic ? 'italic ' : ''}${art.bold ? 'bold ' : ''}${px}px ${art.font ? `"${art.font}", ` : ''}"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif`;

/** Letters as the reader sees them (an emoji or a joined mark is one). */
const letters = (text) => (globalThis.Intl?.Segmenter ? [...new Intl.Segmenter().segment(text)].map((s) => s.segment) : [...text]);

/** The fill of a box as a canvas style. */
function fillStyle(g, fill, w, h) {
  if (fill.kind !== 'gradient') return fill.color;
  const a = (fill.angle * PI) / 180;
  const [dx, dy] = [cos(a), sin(a)];
  const r = (abs(dx) * w + abs(dy) * h) / 2;
  const grad = g.createLinearGradient(w / 2 - dx * r, h / 2 - dy * r, w / 2 + dx * r, h / 2 + dy * r);
  grad.addColorStop(0, fill.color);
  grad.addColorStop(1, fill.color2);
  return grad;
}

/** The plain text as two layers of one size: the letters (alpha) and their outline. k: pixels a pt. */
function flatText(art, k) {
  const px = art.size * k;
  const lines = art.text.split('\n');
  const probe = canvasOf(1, 1).getContext('2d');
  probe.font = fontOf(art, px);
  probe.letterSpacing = `${art.spacing * k}px`;
  const sizes = lines.map((line) => probe.measureText(line || ' '));
  const sw = (art.outline?.width ?? 0) * k;
  const pad = sw + px * 0.06;
  const line = px * 1.16;
  // One line: just its letters' height, so a warp pulls the letters themselves to the curve.
  const up = lines.length === 1 ? Math.max(px * 0.5, sizes[0].actualBoundingBoxAscent) : px * 0.95;
  const down = lines.length === 1 ? Math.max(0, sizes[0].actualBoundingBoxDescent) : px * 0.28;
  const w = Math.max(1, ...sizes.map((m) => Math.max(m.width, m.actualBoundingBoxRight + Math.max(0, m.actualBoundingBoxLeft)))) + 2 * pad;
  const h = up + down + line * (lines.length - 1) + 2 * pad;
  const draw = (paint) => {
    const c = canvasOf(w, h);
    const g = c.getContext('2d');
    g.font = fontOf(art, px);
    g.letterSpacing = `${art.spacing * k}px`;
    g.lineJoin = 'round';
    g.lineWidth = sw * 2;
    lines.forEach((text, i) => {
      const free = w - 2 * pad - sizes[i].width;
      paint(g, text, pad + (art.align === 'left' ? 0 : art.align === 'right' ? free : free / 2), pad + up + line * i);
    });
    return c;
  };
  return { w, h, body: draw((g, s, x, y) => g.fillText(s, x, y)), line: sw ? draw((g, s, x, y) => { g.strokeText(s, x, y); g.globalCompositeOperation = 'destination-out'; g.fillText(s, x, y); g.globalCompositeOperation = 'source-over'; g.lineWidth = sw; g.strokeText(s, x, y); g.lineWidth = sw * 2; }) : null };
}

/** A layer pulled into the warp's envelope, a pixel column (or row) at a time. */
function envelope(src, w, h, warp, bend, height) {
  const out = canvasOf(w, height);
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if (warp.side) {
    for (let y = 0; y < height; y += 1) {
      const [a, b] = warp.side((y + 0.5) / height, bend);
      g.drawImage(src, 0, (y * h) / height, w, Math.max(1, h / height), a * w, y, (b - a) * w, 1);
    }
    return out;
  }
  for (let x = 0; x < w; x += 1) {
    const [a, b] = warp.edge((x + 0.5) / w, bend);
    g.drawImage(src, x, 0, 1, h, x, a * height, 1, Math.max(1, (b - a) * height));
  }
  return out;
}

/** The text round an arc (up, down) or a whole circle: each letter turned to stand on it. */
function onPath(art, k, warp) {
  const px = art.size * k;
  const probe = canvasOf(1, 1).getContext('2d');
  probe.font = fontOf(art, px);
  const list = letters(art.text.replace(/\n/g, ' '));
  const widths = list.map((c) => probe.measureText(c).width + art.spacing * k);
  const total = Math.max(1, widths.reduce((a, b) => a + b, 0));
  const full = warp.path === 'circle';
  const angle = full ? 2 * PI * 0.97 : PI * art.bend;
  const r = Math.max(total / angle, px * 0.55);
  const spread = total / r;
  const sw = (art.outline?.width ?? 0) * k;
  const pad = sw + px * 0.08;
  const down = warp.path === 'down';
  const [up, low] = [px * 0.92, px * 0.28];
  const R = down ? r + up : r + up;
  const half = spread / 2;
  const reach = half >= PI / 2 ? R : Math.max(R * sin(half), 1);
  const w = 2 * reach + 2 * pad + px * 0.2;
  // From the top of the arc to the lowest letter's foot.
  const depth = R - (r - low) * cos(Math.min(half, PI)) + (half >= PI ? up : 0);
  const h = (full ? 2 * R : Math.min(2 * R, depth)) + 2 * pad;
  const centre = { x: w / 2, y: down ? h - pad - R : pad + R };
  const draw = (paint) => {
    const c = canvasOf(w, h);
    const g = c.getContext('2d');
    g.font = fontOf(art, px);
    g.textAlign = 'center';
    g.lineJoin = 'round';
    let at = -spread / 2;
    list.forEach((letter, i) => {
      const mid = at + widths[i] / r / 2;
      at += widths[i] / r;
      g.save();
      g.translate(centre.x, centre.y);
      // Up: the letters stand on the circle; down: they hang inside its lower half, still upright.
      if (down) { g.rotate(-mid); g.translate(0, r + up * 0.75); } else { g.rotate(mid); g.translate(0, -r); }
      paint(g, letter);
      g.restore();
    });
    return c;
  };
  return { w, h, body: draw((g, s) => g.fillText(s, 0, 0)), line: sw ? draw((g, s) => { g.lineWidth = sw; g.strokeText(s, 0, 0); }) : null };
}

/** One colour (or gradient) where a layer has ink. */
function tinted(layer, style) {
  const c = canvasOf(layer.width, layer.height);
  const g = c.getContext('2d');
  g.drawImage(layer, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = typeof style === 'function' ? style(g) : style;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/** The art on a canvas of its own, `scale` pixels a point. → { canvas, width, height } (pt). */
export function wordArtCanvas(value, scale = 3) {
  const art = normalizeArt(value);
  if (!art.text.trim()) art.text = ' ';
  const warp = warpOf(art.warp);
  // Very large art is drawn a little coarser (a canvas has a limit).
  const k = Math.min(scale, 9000 / Math.max(1, art.size * Math.max(4, ...art.text.split('\n').map((l) => l.length))));
  let { w, h, body, line } = warp.path ? onPath(art, k, warp) : flatText(art, k);
  if (!warp.path && art.warp !== 'none') {
    const height = Math.round(h * (1 + warp.grow * art.bend));
    body = envelope(body, body.width, body.height, warp, art.bend, height);
    line = line && envelope(line, line.width, line.height, warp, art.bend, height);
    h = height;
  }
  w = body.width;
  h = body.height;
  const face = canvasOf(w, h);
  const fg = face.getContext('2d');
  if (art.fill.kind !== 'none') fg.drawImage(tinted(body, (g) => fillStyle(g, art.fill, w, h)), 0, 0);
  if (line) fg.drawImage(tinted(line, art.outline.color), 0, 0);
  // Room round the letters for the effects.
  const { shadow: s, glow, reflection: mirror } = art;
  const room = (glow ? glow.radius * 1.6 : 0) * k;
  const left = Math.max(room, s ? (s.blur - s.dx) * k : 0, 0);
  const right = Math.max(room, s ? (s.blur + s.dx) * k : 0, 0);
  const top = Math.max(room, s ? (s.blur - s.dy) * k : 0, 0);
  const mirrorH = mirror ? h * mirror.size + mirror.gap * k : 0;
  const bottom = Math.max(room, s ? (s.blur + s.dy) * k : 0, mirrorH, 0);
  const out = canvasOf(w + left + right, h + top + bottom);
  const g = out.getContext('2d');
  // A shadow or a glow alone: the face is drawn off the canvas, only its shadow falls on it.
  const halo = (color, blur, dx, dy) => {
    g.save();
    g.shadowColor = color;
    g.shadowBlur = blur * 2;
    g.shadowOffsetX = out.width * 2 + dx;
    g.shadowOffsetY = dy;
    g.drawImage(face, left - out.width * 2, top);
    g.restore();
  };
  if (s) halo(rgba(s.color, s.opacity), s.blur * k * 0.5, s.dx * k, s.dy * k);
  if (glow) for (const part of [1, 0.5]) halo(rgba(glow.color, glow.opacity), glow.radius * k * 0.5 * part, 0, 0);
  if (mirror) {
    const m = canvasOf(w, h);
    const mg = m.getContext('2d');
    mg.translate(0, h);
    mg.scale(1, -1);
    mg.drawImage(face, 0, 0);
    mg.setTransform(1, 0, 0, 1, 0, 0);
    mg.globalCompositeOperation = 'destination-in';
    const fade = mg.createLinearGradient(0, 0, 0, h * mirror.size);
    fade.addColorStop(0, `rgba(0,0,0,${mirror.opacity})`);
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    mg.fillStyle = fade;
    mg.fillRect(0, 0, w, h);
    g.drawImage(m, left, top + h + mirror.gap * k);
  }
  g.drawImage(face, left, top);
  return { canvas: out, width: Math.round((out.width / k) * 100) / 100, height: Math.round((out.height / k) * 100) / 100 };
}

/** The art as a transparent PNG: { png (data URL), width, height (pt) }. */
export function wordArtPng(art, scale = 3) {
  const { canvas, width, height } = wordArtCanvas(art, scale);
  return { png: canvas.toDataURL('image/png'), width, height };
}

// ───────────────────────── effects on ordinary text
//
// fx, as kept on a run (data-fx, the core's Marks.effect): parts joined by ";":
//   outline:#rrggbb:width   shadow:#rrggbb:dx:dy:blur   glow:#rrggbb:radius   (lengths in pt)
//   emboss | engrave   (raised letters, or letters cut into the page)

/** "outline:#c00000:0.75;shadow:#808080:1:1:2" → { outline, shadow, glow }. */
export function parseEffect(text) {
  const out = {};
  for (const part of String(text ?? '').split(';')) {
    const [kind, color, ...n] = part.split(':');
    if (kind === 'emboss' || kind === 'engrave') { out.relief = kind; continue; }
    const v = n.map(Number);
    if (!hex(color, '') || v.some((x) => !Number.isFinite(x))) continue;
    if (kind === 'outline') out.outline = { color: hex(color), width: v[0] ?? 0.75 };
    if (kind === 'shadow') out.shadow = { color: hex(color), dx: v[0] ?? 1, dy: v[1] ?? 1, blur: v[2] ?? 2 };
    if (kind === 'glow') out.glow = { color: hex(color), radius: v[0] ?? 4 };
  }
  return out;
}
export function effectText({ outline, shadow, glow, relief } = {}) {
  return [outline && `outline:${outline.color}:${outline.width}`, shadow && `shadow:${shadow.color}:${shadow.dx}:${shadow.dy}:${shadow.blur}`, glow && `glow:${glow.color}:${glow.radius}`, (relief === 'emboss' || relief === 'engrave') && relief].filter(Boolean).join(';');
}
/** The CSS declarations of the effects (the core's export/html.rs writes the same). */
export function textEffectCss(fx) {
  const { outline, shadow, glow, relief } = typeof fx === 'string' ? parseEffect(fx) : fx ?? {};
  const shadows = [];
  if (shadow) shadows.push(`${shadow.dx}pt ${shadow.dy}pt ${shadow.blur}pt ${shadow.color}`);
  if (glow) shadows.push(`0 0 ${glow.radius}pt ${glow.color}`, `0 0 ${glow.radius / 2}pt ${glow.color}`);
  // (As the core's effects.rs: lit from the top left, or the other way round when cut in.)
  if (relief === 'emboss') shadows.push('-0.05em -0.05em 0 rgba(255,255,255,.95), 0.05em 0.05em 0 rgba(0,0,0,.45)');
  if (relief === 'engrave') shadows.push('0.05em 0.05em 0 rgba(255,255,255,.95), -0.05em -0.05em 0 rgba(0,0,0,.45)');
  return { '-webkit-text-stroke': outline ? `${outline.width}pt ${outline.color}` : '', 'paint-order': outline ? 'stroke fill' : '', 'text-shadow': shadows.join(', ') };
}
