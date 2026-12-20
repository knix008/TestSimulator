// The drawing of a shape that has a geometry, a gradient, a pattern, dashes, arrow heads or a shadow of its own, or rich
// text in it: an SVG over its box, its text in a box of its own beside it. The core writes the same one
// (crates/docscore/src/drawx.rs; a check compares the two), so a shape is drawn again when something about it changes.
import { OUTLINES } from './shapes.js';
import { PATTERNS } from './tablelook.js';

const r2 = (v) => Math.floor(v * 100 + 0.5) / 100 + 0;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rad = (deg) => deg * (Math.PI / 180);

function keyOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `d${h.toString(16)}`;
}

/** An outline's letters and numbers, the numbers scaled. */
export function scaled(d, sx, sy) {
  let across = true;
  return d.split(/\s+/).filter(Boolean).map((token) => {
    const v = Number(token);
    if (Number.isNaN(v)) { across = true; return token; }
    const out = String(r2(v * (across ? sx : sy)));
    across = !across;
    return out;
  }).join(' ');
}

/** The outline of a shape of w × h. */
export function outline(kind, geo, w, h) {
  const name = geo ? geo.kind ?? '' : kind;
  const rect = (radius) => {
    const r = Math.min(radius, w / 2, h / 2);
    if (r <= 0) return `M 0 0 L ${r2(w)} 0 L ${r2(w)} ${r2(h)} L 0 ${r2(h)} Z`;
    const k = r * 0.447715;
    const [a, b, c, d, e, f, W, H] = [r2(r), r2(w - r), r2(h - r), r2(k), r2(w - k), r2(h - k), r2(w), r2(h)];
    return `M ${a} 0 L ${b} 0 C ${e} 0 ${W} ${d} ${W} ${a} L ${W} ${c} C ${W} ${f} ${e} ${H} ${b} ${H} L ${a} ${H} C ${d} ${H} 0 ${f} 0 ${c} L 0 ${a} C 0 ${d} ${d} 0 ${a} 0 Z`;
  };
  if (geo?.d) {
    const side = (i, now) => (geo.box?.[i] > 0 ? now / geo.box[i] : 1);
    return scaled(geo.d, side(0, w), side(1, h));
  }
  if (name === 'ellipse') {
    const [x, y] = [w / 2, h / 2];
    const [a, b] = [x * 0.447715, y * 0.447715];
    const [W, H, X, Y, A, B, E, F] = [r2(w), r2(h), r2(x), r2(y), r2(a), r2(b), r2(w - a), r2(h - b)];
    return `M ${W} ${Y} C ${W} ${F} ${E} ${H} ${X} ${H} C ${A} ${H} 0 ${F} 0 ${Y} C 0 ${B} ${A} 0 ${X} 0 C ${E} 0 ${W} ${B} ${W} ${Y} Z`;
  }
  if (name === 'line') return `M 0 0 L ${r2(w)} ${r2(h)}`;
  if (name === 'roundrect') return rect(10);
  if (!geo && OUTLINES[name]) return scaled(OUTLINES[name], w / 21600, h / 21600);
  return rect(geo ? (Math.min(geo.round ?? 0, 50) / 100) * Math.min(w, h) : 0);
}

const DASHES = { dash: [6, 3], dot: [1.5, 2], dashDot: [8, 3, 1.5, 3], dashDotDot: [8, 3, 1.5, 3, 1.5, 3], longDash: [12, 4], circle: [0.01, 2] };

/** An arrow head at [x, y] that points along [dx, dy]: [outline, filled]. */
function head(name, size, sw, [x, y], [ax, ay]) {
  const long = Math.sqrt(ax * ax + ay * ay);
  if (!name || long <= 0) return null;
  const [dx, dy] = [ax / long, ay / long];
  const unit = Math.max(sw, 2.88);
  const len = unit * (2 + 2 * Math.min(Math.floor(size / 3), 2));
  const half = unit * (1 + (size % 3));
  const p = (along, side) => `${r2(x - dx * along + dy * side)} ${r2(y - dy * along - dx * side)}`;
  const shape = name.replace(/^-+/, '');
  let d;
  if (shape === 'spear') d = `M ${p(len, -half)} L ${p(0, 0)} L ${p(len, half)}`;
  else if (shape === 'concave') d = `M ${p(0, 0)} L ${p(len, -half)} L ${p(len * 0.7, 0)} L ${p(len, half)} Z`;
  else if (shape === 'diamond') d = `M ${p(0, 0)} L ${p(len / 2, -half)} L ${p(len, 0)} L ${p(len / 2, half)} Z`;
  else if (shape === 'box') d = `M ${p(0, -half)} L ${p(len, -half)} L ${p(len, half)} L ${p(0, half)} Z`;
  else if (shape === 'circle') {
    const [c, a, b, k] = [len / 2, len * 0.4, half * 0.8, 0.552285];
    d = `M ${p(c + a, 0)} C ${p(c + a, k * b)} ${p(c + k * a, b)} ${p(c, b)} C ${p(c - k * a, b)} ${p(c - a, k * b)} ${p(c - a, 0)} C ${p(c - a, -k * b)} ${p(c - k * a, -b)} ${p(c, -b)} C ${p(c + k * a, -b)} ${p(c + a, -k * b)} ${p(c + a, 0)} Z`;
  } else d = `M ${p(0, 0)} L ${p(len, -half)} L ${p(len, half)} Z`;
  return [d, shape !== 'spear' && !name.startsWith('-')];
}

/** The first two different points of an outline and its last two. */
function ends(d) {
  const all = [];
  let x = null;
  for (const token of d.split(/\s+/)) {
    const v = Number(token);
    if (Number.isNaN(v)) { x = null; continue; }
    if (x === null) { x = v; continue; }
    const last = all[all.length - 1];
    if (!last || last[0] !== x || last[1] !== v) all.push([x, v]);
    x = null;
  }
  const n = all.length;
  return n >= 2 ? [all[0], all[1], all[n - 2], all[n - 1]] : null;
}

function castMatrix(c, w, h) {
  const FAR = 6;
  const kind = c.kind ?? 0;
  let m;
  if (kind >= 1 && kind <= 4) m = [1, 0, 0, 1, kind % 2 === 1 ? -FAR : FAR, kind <= 2 ? -FAR : FAR];
  else if (kind >= 5 && kind <= 12) {
    const k = (kind - 5) % 4;
    const lean = k % 2 === 0 ? 0.56756 : -0.56756;
    const flat = k < 2 ? 0.5 : -0.5;
    m = [1, 0, lean, flat, -lean * h, h - flat * h];
  } else if (kind === 13) m = [0.75, 0, 0, 0.75, -FAR, -FAR];
  else if (kind === 14) m = [1.25, 0, 0, 1.25, -0.25 * w - FAR, -0.25 * h - FAR];
  else return null;
  m[4] += c.dx ?? 0;
  m[5] += c.dy ?? 0;
  return m;
}

function rgb(color) {
  const m = /^#([0-9a-f]{6})$/i.exec(color ?? '');
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [255, 255, 255];
}
const hex = (c) => `#${c.map((v) => clamp(Math.floor(v + 0.5), 0, 255).toString(16).padStart(2, '0')).join('')}`;

function places(f) {
  const n = f.colors.length;
  return f.colors.map((_, i) => (f.stops?.length === n ? f.stops[i] / 100 : i / (Math.max(n, 2) - 1)));
}
function colorAt(f, t) {
  const at = places(f);
  let i = at.findIndex((p) => p >= t);
  if (i < 0) i = at.length - 1;
  i = Math.min(Math.max(i, 1), at.length - 1);
  const [a, b] = [rgb(f.colors[i - 1]), rgb(f.colors[i])];
  const span = at[i] - at[i - 1];
  const k = span > 0 ? clamp((t - at[i - 1]) / span, 0, 1) : 1;
  return hex(a.map((v, j) => v + (b[j] - v) * k));
}
function bands(f, n) {
  const mid = (f.middle || 50) / 100;
  const place = (v) => (v <= 0.5 ? 2 * v * mid : mid + (v - 0.5) * 2 * (1 - mid));
  return Array.from({ length: n }, (_, i) => [place(i / n), colorAt(f, i / (Math.max(n, 2) - 1))]);
}
function stopList(f) {
  if (f.steps > 1 && f.steps < 64) {
    const b = bands(f, f.steps);
    return b.flatMap(([at, color], i) => [[at, color], [b[i + 1]?.[0] ?? 1, color]]);
  }
  return places(f).map((p, i) => [p, f.colors[i]]);
}
/**
 * A picture made lighter and flatter at once (a watermark): its darkest parts become light, its light ones
 * stay white. "" where it is not both. (The same in the core: objx.rs washed.)
 */
export function washed({ brightness = 0, contrast = 0, tone = '' }) {
  if (!(brightness > 0 && contrast < 0)) return '';
  const steep = 1 + contrast / 100;
  const all = steep + 2 * ((1 - steep) / 2 + (0.745 * brightness) / 100);
  return `${tone === 'gray' ? 'grayscale(1) ' : ''}contrast(${r2(steep / all)}) brightness(${r2(all)})`;
}
function filterOf(f) {
  const list = [];
  const wash = washed(f);
  if (wash) list.push(wash);
  else if (f.brightness) list.push(`brightness(${r2(1 + f.brightness / 100)})`);
  if (!wash && f.contrast) list.push(`contrast(${r2(1 + f.contrast / 100)})`);
  if (!wash && f.tone === 'gray') list.push('grayscale(1)');
  if (f.tone === 'black') list.push('grayscale(1) contrast(100)');
  return list.length ? ` style="filter:${list.join(' ')}"` : '';
}

/** [what it defines, what is drawn inside the outline, the paint of the outline itself]. */
function paint(f, color, d, w, h) {
  const plain = color || 'none';
  if (!f) return ['', '', plain];
  const many = (v) => (v ?? []).map((n) => String(r2(n ?? 0))).join(',');
  const src = f.src ?? '';
  const end = [...src].reverse().slice(0, 40).join('');
  const key = keyOf([f.kind ?? '', many([f.angle, f.cx, f.cy, f.steps, f.middle]), (f.colors ?? []).join(','), many(f.stops), src.length, end, many(f.size), f.mode ?? '', many([f.brightness, f.contrast]), f.tone ?? '', f.pattern ?? '', f.ink ?? '', color, d, many([w, h])].join('|'));
  const clip = (inner) => [`<clipPath id="${key}c"><path d="${d}"/></clipPath>`, `<g clip-path="url(#${key}c)">${inner}</g>`, 'none'];
  const [angle, fx, fy] = [f.angle ?? 0, f.cx ?? 0, f.cy ?? 0];
  if (f.colors?.length >= 2) {
    const [cx, cy] = [(w * fx) / 100, (h * fy) / 100];
    const stops = (list) => list.map(([at, c]) => `<stop offset="${r2(at * 100) / 100}" stop-color="${c}"/>`).join('');
    if (f.kind === 'radial') {
      const [a, b] = [Math.max(cx, w - cx), Math.max(cy, h - cy)];
      return [`<radialGradient id="${key}" gradientUnits="userSpaceOnUse" cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(Math.sqrt(a * a + b * b))}">${stops(stopList(f))}</radialGradient>`, '', `url(#${key})`];
    }
    if (f.kind === 'square') {
      const n = f.steps > 1 ? Math.min(f.steps, 48) : 48;
      const r = Math.max(cx, w - cx, cy, h - cy);
      let inner = `<rect x="0" y="0" width="${r2(w)}" height="${r2(h)}" fill="${colorAt(f, 1)}"/>`;
      let last = 1;
      for (const [at, c] of bands(f, n).reverse()) {
        const k = r * last;
        inner += `<rect x="${r2(cx - k)}" y="${r2(cy - k)}" width="${r2(k * 2)}" height="${r2(k * 2)}" fill="${c}"/>`;
        last = at;
      }
      return clip(`<g transform="rotate(${r2(angle)} ${r2(cx)} ${r2(cy)})">${inner}</g>`);
    }
    if (f.kind === 'conical') {
      const n = f.steps > 1 ? Math.min(f.steps, 60) : 60;
      const r = w + h;
      let inner = `<rect x="0" y="0" width="${r2(w)}" height="${r2(h)}" fill="${colorAt(f, 1)}"/>`;
      const spot = (deg) => `${r2(cx + r * Math.sin(rad(deg)))} ${r2(cy - r * Math.cos(rad(deg)))}`;
      const step = 180 / n;
      for (let i = 0; i < n; i += 1) {
        const c = colorAt(f, i / (n - 1));
        for (const side of [1, -1]) inner += `<path d="M ${r2(cx)} ${r2(cy)} L ${spot(angle + side * i * step)} L ${spot(angle + side * ((i + 1) * step + 0.5))} Z" fill="${c}"/>`;
      }
      return clip(inner);
    }
    const [dx, dy] = [Math.sin(rad(angle)), -Math.cos(rad(angle))];
    const half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
    const [x1, y1] = [w / 2 - dx * half, h / 2 - dy * half];
    const c = half > 0 ? clamp(((cx - x1) * dx + (cy - y1) * dy) / (2 * half), 0, 1) : 0;
    const list = stopList(f);
    const all = [];
    if (c > 0.001) all.push(...[...list].reverse().map(([p, v]) => [c * (1 - p), v]));
    if (c < 0.999) all.push(...list.map(([p, v]) => [c + (1 - c) * p, v]));
    return [`<linearGradient id="${key}" gradientUnits="userSpaceOnUse" x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(w / 2 + dx * half)}" y2="${r2(h / 2 + dy * half)}">${stops(all)}</linearGradient>`, '', `url(#${key})`];
  }
  if (src) {
    const [pw, ph] = f.size?.length === 2 && f.size[0] > 0 && f.size[1] > 0 ? f.size : [w, h];
    const img = (x, y, a, b, keep) => `<image href="${esc(src)}" x="${r2(x)}" y="${r2(y)}" width="${r2(a)}" height="${r2(b)}" preserveAspectRatio="${keep}"${filterOf(f)}/>`;
    const under = color ? `<rect x="0" y="0" width="${r2(w)}" height="${r2(h)}" fill="${color}"/>` : '';
    const mode = f.mode ?? '';
    if (mode.startsWith('tile')) {
      const [x, y] = [mode === 'tileRight' ? w - pw : 0, mode === 'tileBottom' ? h - ph : 0];
      const [tw, th] = [['tileTop', 'tileBottom', 'tile'].includes(mode) ? w : pw, ['tileLeft', 'tileRight', 'tile'].includes(mode) ? h : ph];
      const [defs, inner, none] = clip(`${under}<rect x="${r2(x)}" y="${r2(y)}" width="${r2(tw)}" height="${r2(th)}" fill="url(#${key}p)"/>`);
      return [`<pattern id="${key}p" patternUnits="userSpaceOnUse" x="${r2(x)}" y="${r2(y)}" width="${r2(pw)}" height="${r2(ph)}">${img(0, 0, pw, ph, 'none')}</pattern>${defs}`, inner, none];
    }
    if (mode === 'fit' || !mode) return clip(under + img(0, 0, w, h, 'none'));
    if (mode === 'zoom' || mode === 'none') return clip(under + img(0, 0, w, h, 'xMidYMid meet'));
    const name = mode.toLowerCase();
    const x = name.includes('left') ? 0 : name.includes('right') ? w - pw : (w - pw) / 2;
    const y = name.includes('top') ? 0 : name.includes('bottom') ? h - ph : (h - ph) / 2;
    return clip(under + img(x, y, pw, ph, 'none'));
  }
  const tile = f.pattern && PATTERNS[f.pattern];
  if (tile) {
    const ink = f.ink || '#808080';
    const under = color ? `<rect width="8" height="8" fill="${color}"/>` : '';
    const look = f.pattern.startsWith('p') ? `fill="${ink}"` : `fill="none" stroke="${ink}" stroke-width="1"`;
    return [`<pattern id="${key}p" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="scale(0.75)">${under}<path d="${tile}" ${look}/></pattern>`, '', `url(#${key}p)`];
  }
  return ['', '', plain];
}

/** The drawing of a shape of w × h pt. */
export function drawing(kind, obj, [w, h], fill, stroke, sw, flip = [false, false]) {
  const line = obj.line ?? {};
  const lineKind = line.kind ?? '';
  const d = outline(kind, obj.geo, w, h);
  const open = !d.endsWith('Z');
  const see = (alpha, name) => (alpha > 0 ? ` ${name}="${r2(1 - Math.min(alpha, 100) / 100)}"` : '');
  const [made, inner, flat] = open && !obj.fill ? ['', '', 'none'] : paint(obj.fill, fill, d, w, h);
  const clear = obj.fill?.alpha ?? 0;
  const drawn = sw > 0 && lineKind !== 'none';
  const ink = stroke || '#000000';
  const dash = DASHES[lineKind] ?? [];
  let stroked = ` stroke-width="${r2(sw)}"`;
  if (dash.length) stroked += ` stroke-dasharray="${dash.map((v) => r2(v * Math.max(sw, 0.5))).join(' ')}"`;
  if (lineKind === 'circle') stroked += ' stroke-linecap="round"';
  else if (line.cap === 'square' && !dash.length) stroked += ' stroke-linecap="square"';
  else if (!line.cap && !dash.length && open) stroked += ' stroke-linecap="round"';
  let body = '';
  const cast = obj.cast && castMatrix(obj.cast, w, h);
  if (cast) {
    const c = obj.cast.color || '#b2b2b2';
    const m = cast.map((v) => Math.floor(v * 10000 + 0.5) / 10000 + 0).join(' ');
    const filled = flat !== 'none' || inner;
    body += `<path d="${d}" transform="matrix(${m})" fill="${filled ? c : 'none'}"${drawn ? ` stroke="${c}"${stroked}` : ''}${see(obj.cast.alpha ?? 0, 'opacity')}/>`;
  }
  if (inner) body += clear > 0 ? `<g${see(clear, 'opacity')}>${inner}</g>` : inner;
  const edge = drawn ? ` stroke="${ink}"${stroked} stroke-linejoin="miter"${see(line.alpha ?? 0, 'stroke-opacity')}` : '';
  body += `<path d="${d}" fill="${flat}"${flat === 'none' ? '' : see(clear, 'fill-opacity')}${edge}/>`;
  if (drawn && sw >= 1.5 && ['double', 'thinThick', 'thickThin', 'triple'].includes(lineKind)) {
    body += `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="${r2(sw * (lineKind === 'double' ? 0.4 : 0.25))}"/>`;
    if (lineKind === 'triple') body += `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${r2(sw * 0.1)}"/>`;
  }
  const tips = drawn && open ? ends(d) : null;
  if (tips) {
    const [a, b, y, z] = tips;
    for (const [name, size, at, along] of [[line.head, line.headSize ?? 0, a, [a[0] - b[0], a[1] - b[1]]], [line.tail, line.tailSize ?? 0, z, [z[0] - y[0], z[1] - y[1]]]]) {
      const tip = head(name ?? '', size, sw, at, along);
      if (tip) body += `<path d="${tip[0]}" fill="${tip[1] ? ink : tip[0].endsWith('Z') ? '#ffffff' : 'none'}" stroke="${ink}" stroke-width="${tip[1] ? 0 : r2(Math.max(sw * 0.5, 0.5))}"${see(line.alpha ?? 0, 'opacity')}/>`;
    }
  }
  const defs = made ? `<defs>${made}</defs>` : '';
  const turned = flip[0] || flip[1] ? `scale:${flip[0] ? -1 : 1} ${flip[1] ? -1 : 1};` : '';
  return `<svg class="draw" xmlns="http://www.w3.org/2000/svg" contenteditable="false" viewBox="0 0 ${r2(Math.max(w, 1))} ${r2(Math.max(h, 1))}" preserveAspectRatio="none" style="position:absolute;left:0;top:0;width:100%;height:100%;min-width:1pt;min-height:1pt;overflow:visible;pointer-events:none;${turned}">${defs}${body}</svg>`;
}

/** The CSS of the box a shape's text is in. */
export function bodyStyle(obj) {
  const side = besideOf(obj);
  if (side) {
    const [left, width, gap] = side;
    const v = { middle: 'justify-content:safe center;', bottom: 'justify-content:safe flex-end;' }[obj.cap.valign] ?? '';
    return `position:absolute;inset:0;overflow:visible;display:flex;flex-direction:column;box-sizing:border-box;padding:${left ? `0 calc(100% - ${r2(width)}pt) 0 0` : `0 0 0 calc(100% - ${r2(width)}pt)`};--at:${left ? r2(width + gap) : 0}pt;${v}`;
  }
  const p = (i) => (obj.pad?.length === 4 ? r2(obj.pad[i]) : [2, 4, 2, 4][i]);
  const v = { middle: 'justify-content:safe center;', bottom: 'justify-content:safe flex-end;' }[obj.valign] ?? '';
  const to = { vertical: 'writing-mode:vertical-rl;', down: 'writing-mode:vertical-rl;text-orientation:sideways;' }[obj.direction] ?? '';
  return `position:absolute;inset:0;overflow:visible;display:flex;flex-direction:column;box-sizing:border-box;padding:${p(0)}pt ${p(1)}pt ${p(2)}pt ${p(3)}pt;${v}${to}`;
}

/** A frame whose caption stands beside its object: [on the left, how wide, how far] or null (drawx.rs beside). */
export const besideOf = (obj) => (obj?.frame && ['left', 'right'].includes(obj.cap?.side) ? [obj.cap.side === 'left', obj.cap.width > 0 ? obj.cap.width : 85.04, obj.cap.gap || 0] : null);

/** Whether what `x` (data-ix) says needs a drawing of its own. */
export const needsDrawing = (x) => Boolean(x.obj && (x.obj.geo || x.obj.fill || x.obj.line || x.obj.cast || x.obj.pad?.length === 4));

const numOf = (v) => Number(v) || 0;

/** Draws a shape again from its data-* attributes (only when one of them changed). */
const painted = new WeakMap();
export function paintDrawn(el) {
  const d = el.dataset;
  const key = [d.shape, d.w, d.h, d.fill, d.stroke, d.sw, d.ix].join('|');
  if (painted.get(el) === key) return;
  const before = painted.get(el);
  painted.set(el, key);
  if (d.shape === 'group') { resizeParts(el); return; }
  let x = {};
  try { x = d.ix ? JSON.parse(d.ix) : {}; } catch { /* as it is */ }
  const obj = x.obj ?? {};
  const old = [...el.children].find((c) => c.classList.contains('draw'));
  // (What the core drew stays until something changes.)
  if (old && before === undefined) return;
  const holder = document.createElement('span');
  holder.innerHTML = drawing(d.shape, obj, [r2(numOf(d.w)), r2(numOf(d.h))], d.fill ?? '', d.stroke ?? '', d.sw === undefined || d.sw === '' ? 1 : numOf(d.sw), [Boolean(x.flipH), Boolean(x.flipV)]);
  if (old) old.replaceWith(holder.firstChild); else el.prepend(holder.firstChild);
  const body = bodyOf(el);
  if (body) { body.style.cssText = bodyStyle(obj); body.classList.toggle('beside', Boolean(besideOf(obj))); }
  el.style.scale = '';
}

/** The box of a drawn shape's text. */
export const bodyOf = (el) => [...el.children].find((c) => c.classList.contains('bx')) ?? null;

/**
 * The element that holds the paragraphs of a shape's text: on the page a part of the box of its own
 * (`.bt`, typed in: an <object> would take the letters that are composed for a plug-in), else the box.
 */
export const linesOf = (el) => { const body = bodyOf(el); return body ? [...body.children].find((c) => c.classList.contains('bt')) ?? body : null; };
/** The part of a box that is typed in, made when there is none. */
export function typedPart(body) {
  let part = [...body.children].find((c) => c.classList.contains('bt'));
  if (!part) {
    part = document.createElement('div');
    part.className = 'bt';
    part.append(...body.childNodes);
    body.append(part);
  }
  part.contentEditable = 'true';
  return part;
}

/** Makes a plain shape a drawn one (its text becomes paragraphs). */
export function makeDrawn(el) {
  if (el.classList.contains('drawn')) return el;
  const text = el.innerText ?? el.textContent;
  el.textContent = '';
  el.classList.add('drawn');
  for (const k of ['background', 'border', 'borderRadius']) el.style[k] = '';
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  if (text.trim()) setText(el, text);
  painted.set(el, null);
  paintDrawn(el);
  return el;
}

/** A drawn shape's text box, made when there is none. */
export function textBox(el) {
  let body = bodyOf(el);
  if (body) return body;
  body = document.createElement('object');
  body.className = 'bx';
  let x = {};
  try { x = el.dataset.ix ? JSON.parse(el.dataset.ix) : {}; } catch { /* none */ }
  body.style.cssText = bodyStyle(x.obj ?? {});
  const p = document.createElement('p');
  p.append(document.createElement('br'));
  body.append(p);
  const after = [...el.children].find((c) => c.classList.contains('draw'));
  if (after) after.after(body); else el.prepend(body);
  return body;
}

/** Sets the text of a drawn shape (lines become paragraphs; the first one's look stays). */
export function setText(el, text) {
  textBox(el);
  const body = linesOf(el);
  const first = body.querySelector('p');
  const lines = String(text).split('\n');
  const made = lines.map((line) => {
    const p = first ? first.cloneNode(false) : document.createElement('p');
    if (line) p.textContent = line; else p.append(document.createElement('br'));
    return p;
  });
  body.replaceChildren(...made);
}

/** A group made larger or smaller: its objects with it. */
function resizeParts(el) {
  const w = numOf(el.dataset.w);
  const h = numOf(el.dataset.h);
  const was = (el.dataset.was ?? '').split(' ').map(Number);
  if (was.length === 2 && was[0] > 0 && was[1] > 0 && (Math.abs(was[0] - w) > 0.05 || Math.abs(was[1] - h) > 0.05)) {
    const [sx, sy] = [w / was[0], h / was[1]];
    for (const part of el.children) {
      if (!part.dataset || !(part.matches('img, .shape, .math'))) continue;
      const side = (name, data) => numOf(part.dataset[data]) || parseFloat(part.style[name]) || 0;
      const [pw, ph] = [r2(side('width', 'w') * sx), r2(side('height', 'h') * sy)];
      if (part.matches('.shape')) { part.dataset.w = String(pw); part.dataset.h = String(ph); }
      part.style.width = `${pw}pt`;
      part.style.height = `${ph}pt`;
      part.dataset.x = String(r2(numOf(part.dataset.x) * sx));
      part.dataset.y = String(r2(numOf(part.dataset.y) * sy));
      part.style.left = `${part.dataset.x}pt`;
      part.style.top = `${part.dataset.y}pt`;
      if (part.matches('.shape.drawn')) paintDrawn(part);
    }
  }
  el.dataset.was = `${w} ${h}`;
}
