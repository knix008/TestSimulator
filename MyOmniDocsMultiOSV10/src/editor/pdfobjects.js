// Pictures, shapes and table cells in a PDF made by the page (pdfpages.js): a cell's pattern and
// diagonal lines, its text turned a quarter, and pictures as they are shown (turned, cut, with their
// corners, shadow, glow and reflection). `pages` is pdfpages.js's Pages.
import { cellX, backgrounds } from './tablelook.js';
import { lineParts, crossPaths } from './tablefx.js';
import { signMark } from './proofsigns.js';

const K = 0.75; // layout px → points
const round = (v) => Math.round(v * 100) / 100;
const base64Of = (url) => url.slice(url.indexOf(',') + 1);

// ───────────────────────── cells

/** CSS backgrounds drawn on a canvas `w` × `h` (px): what no line or colour of a PDF says. */
async function painted(css, w, h) {
  const scale = Math.max(1, Math.min(3, 3000 / Math.max(w, h)));
  const div = document.createElement('div');
  div.setAttribute('style', `${css};width:${w}px;height:${h}px;`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${new XMLSerializer().serializeToString(div)}</foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return base64Of(canvas.toDataURL('image/png'));
}
async function paintOn(pages, layer, css, { left, top, width, height }) {
  const [w, h] = [Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height))];
  let data;
  try { data = await painted(css, w, h); } catch { return; }
  const { page, x, y } = pages.at({ left, top, width, height });
  pages.add(page, { op: 'image', image: pages.image(`css|${css}|${w}x${h}`, () => ({ data, kind: 'png' })), x: round(x * K), y: round(y * K), w: round(w * K), h: round(h * K) }, layer);
}
const layered = (list) => `background-image:${list.map((i) => i.image).join(',')};background-size:${list.map((i) => i.size).join(',')};background-repeat:${list.map((i) => i.repeat).join(',')};background-position:${list.map((i) => i.position).join(',')}`;

/** The pictures of a box drawn under the text (a part of a cell that goes on on the next page). */
export const boxLook = (pages, box, cs, layer) => paintOn(pages, layer, `background-image:${cs.backgroundImage};background-size:${cs.backgroundSize};background-repeat:${cs.backgroundRepeat};background-position:${cs.backgroundPosition}`, box.getBoundingClientRect());

/** The areas of a table with a look of their own, under its cells. */
export async function tableLook(pages, table, layer) {
  if (!table.style.backgroundImage) return;
  const s = table.style;
  const rows = [...table.rows].map((row) => row.getBoundingClientRect()).filter((r) => r.height);
  if (!rows.length) return;
  const [top, bottom] = [Math.min(...rows.map((r) => r.top)), Math.max(...rows.map((r) => r.bottom))];
  const r = table.getBoundingClientRect();
  await paintOn(pages, layer, `background-image:${s.backgroundImage};background-size:${s.backgroundSize};background-repeat:${s.backgroundRepeat};background-position:${s.backgroundPosition}`, { left: r.left, top, width: r.width, height: bottom - top });
}

/** A cell's fills, its lines through it and its lines of finer kinds, over its colour. */
export async function cellLook(pages, cell, layer) {
  if (!cell.dataset.cx) return;
  const x = cellX(cell);
  const r = cell.getBoundingClientRect();
  const fills = backgrounds({ ...x, diagonalDown: '', diagonalUp: '', middleH: '', middleV: '' });
  if (fills.length) await paintOn(pages, layer, layered(fills), r);
  const { page, x: left, y: top } = pages.at(r);
  for (const [border, path] of crossPaths(x)) {
    const p = lineParts(border);
    // (The paths go by M, L and H over a box of 100 × 100.)
    let [px, py] = [0, 0];
    for (const [, c, text] of path.matchAll(/([MLHV])([\d. ]+)/g)) {
      const n = text.trim().split(' ').map(Number);
      const [nx, ny] = c === 'H' ? [n[0], py] : c === 'V' ? [px, n[0]] : n;
      if (c !== 'M') pages.add(page, { op: 'line', x1: round((left + (px / 100) * r.width) * K), y1: round((top + (py / 100) * r.height) * K), x2: round((left + (nx / 100) * r.width) * K), y2: round((top + (ny / 100) * r.height) * K), w: round(p.width), color: p.color, dash: /dashed|dotted/.test(p.style) ? p.style : undefined }, layer);
      [px, py] = [nx, ny];
    }
  }
  if (cell.dataset.kinds) {
    const [t, right, b, l] = cell.style.getPropertyValue('--ko').trim().split(' ').map((v) => -(parseFloat(v) || 0) / K);
    const z = r.width / (cell.offsetWidth || 1) || 1;
    const box = { left: r.left + (cell.clientLeft - l) * z, top: r.top + (cell.clientTop - t) * z, width: (cell.clientWidth + l + right) * z, height: (cell.clientHeight + t + b) * z };
    await paintOn(pages, layer, `background:${cell.style.getPropertyValue('--ki')} 0 0/100% 100% no-repeat`, box);
  }
}

/** The character of a proofreading sign over the first letter it is about. */
export function proofMark(pages, el, layer) {
  const id = el.dataset.comment;
  if (el.closest('.doc-body')?.querySelector(`span[data-comment="${CSS.escape(id)}"]`) !== el) return;
  const r = el.getClientRects()[0];
  const mark = signMark(el.dataset.commentSign);
  if (!r || !mark) return;
  const style = pages.styleOf(el);
  const red = { ...style, fill: { color: '#d0021b', alpha: 1 } };
  pages.line([[mark, r.left, style.size ?? 10]], 0, red, { layer, base: r.top + (style.size ?? 10) * 0.25 });
}

/** A text node whose letters all lie on their side (a cell's turned text). → whether it was one. */
export function turnedText(pages, node, layer) {
  const el = node.parentElement;
  const cs = getComputedStyle(el);
  const up = cs.writingMode === 'sideways-lr';
  if (!up && !(cs.writingMode === 'sideways-rl' || (cs.writingMode === 'vertical-rl' && cs.textOrientation === 'sideways'))) return false;
  const style = pages.styleOf(el);
  if (!style.fill.alpha) return true;
  const range = document.createRange();
  let run = null;
  const flush = () => {
    if (!run) return;
    const { text, left, right, top, bottom } = run;
    const cx = (left + right) / 2;
    const base = up ? cx + (style.up - style.down) / 2 : cx - (style.up - style.down) / 2;
    const op = pages.line([[text, base, bottom - top]], 0, style, { layer, base: up ? bottom - 0.01 : top + 0.01 });
    if (op) op.angle = up ? -90 : 90;
    run = null;
  };
  let at = 0;
  for (const c of node.data) {
    const from = at;
    at += c.length;
    if (/[\s\u200b\u00ad]/u.test(c)) { flush(); continue; }
    range.setStart(node, from);
    range.setEnd(node, at);
    const r = [...range.getClientRects()].find((q) => q.height > 0.01);
    if (!r) continue;
    const goesOn = run && Math.abs(run.left - r.left) < 1 && (up ? Math.abs(r.bottom - run.top) < 1 : Math.abs(r.top - run.bottom) < 1);
    if (!goesOn) { flush(); run = { text: c, left: r.left, right: r.right, top: r.top, bottom: r.bottom }; } else { run.text += c; run.top = Math.min(run.top, r.top); run.bottom = Math.max(run.bottom, r.bottom); }
  }
  flush();
  return true;
}

// ───────────────────────── pictures

const LOOK = ['object-view-box', 'object-fit', 'filter', '-webkit-box-reflect', 'border', 'border-radius', 'box-sizing', 'rotate', 'scale', 'background-color', 'mask-image', 'mask-size', 'mask-repeat'];

/** Is a picture shown otherwise than its file is? */
export const changed = (cs) => cs.rotate !== 'none' || cs.scale !== 'none' || (cs.objectViewBox && cs.objectViewBox !== 'none') || (cs.webkitBoxReflect && cs.webkitBoxReflect !== 'none') || (cs.maskImage && cs.maskImage !== 'none');

/** A picture (or a drawn shape) with all that is done to it, on a canvas. → { data, kind, w, h, x, y }: its place from the corner of the page's box `r`. */
export async function pictured(el, r) {
  const cs = getComputedStyle(el);
  const [w, h] = [el.offsetWidth || r.width, el.offsetHeight || r.height];
  // Room for shadows, glows and the reflection.
  const far = [...cs.filter.matchAll(/drop-shadow\(([^()]*(?:\([^)]*\))?[^()]*)\)/g)].map((m) => Math.max(...[...m[1].replace(/rgba?\([^)]*\)/g, '').matchAll(/(-?[\d.]+)px/g)].map((v) => Math.abs(Number(v[1])))) * 2.5);
  let pad = Math.ceil(Math.max(2, ...far));
  if (cs.webkitBoxReflect && cs.webkitBoxReflect !== 'none') pad += Math.ceil(Math.max(w, h));
  const [W, H] = [Math.ceil(r.width) + pad * 2, Math.ceil(r.height) + pad * 2];
  const scale = Math.max(1, Math.min(4, 3000 / Math.max(W, H), el.naturalWidth ? Math.max(2, el.naturalWidth / w) : 3));
  const css = LOOK.map((k) => `${k}:${cs.getPropertyValue(k)};`).join('');
  const copy = document.createElement('img');
  copy.setAttribute('src', el.src);
  copy.setAttribute('style', `${css}position:absolute;margin:0;left:${pad + (Math.ceil(r.width) - w) / 2}px;top:${pad + (Math.ceil(r.height) - h) / 2}px;width:${w}px;height:${h}px;`);
  const markup = new XMLSerializer().serializeToString(copy);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${W}px;height:${H}px">${markup}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const g = canvas.getContext('2d');
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { ...trimmed(canvas, scale), pad };
}

/**
 * The drawing of a shape with what reaches over its box (its line, arrow heads and shadow), or with
 * `whole` the shape with its text and pictures. → { data, kind, w, h, x, y, pad } from the corner of its box, or null.
 */
export async function shapeDrawn(el, whole = false) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  const drawings = [...el.querySelectorAll(whole ? 'svg.draw' : ':scope > svg.draw')];
  if (!drawings.length && !whole) return null;
  const rects = drawings.flatMap((svg) => [...svg.querySelectorAll('path, image, ellipse, rect')].filter((p) => !p.closest('defs, pattern, clipPath, mask')).map((p) => p.getBoundingClientRect()));
  const over = rects.reduce((n, q) => Math.max(n, r.left - q.left, r.top - q.top, q.right - r.right, q.bottom - r.bottom), 0);
  const far = [...cs.filter.matchAll(/(-?[\d.]+)px/g)].reduce((n, m) => Math.max(n, Math.abs(Number(m[1])) * 2.5), 0);
  const pad = Math.ceil(Math.min(over, 2000) + far + 8);
  const copy = el.cloneNode(true);
  if (whole) {
    const [from, to] = [[el, ...el.querySelectorAll('*:not(svg *)')], [copy, ...copy.querySelectorAll('*:not(svg *)')]];
    from.forEach((node, i) => { const own = getComputedStyle(node); to[i].setAttribute('style', [...own].filter((k) => !/^(-webkit-user|user-select|cursor|caret|transition|animation)/.test(k)).map((k) => `${k}:${own.getPropertyValue(k)};`).join('')); });
  } else {
    copy.replaceChildren(...[...copy.children].filter((c) => c.matches('svg.draw')));
    copy.setAttribute('style', `rotate:${cs.rotate};scale:${cs.scale};filter:${cs.filter};opacity:${cs.opacity};`);
  }
  for (const [k, v] of Object.entries({ position: 'absolute', display: 'block', margin: '0', float: 'none', left: `${pad + (r.width - w) / 2}px`, top: `${pad + (r.height - h) / 2}px`, width: `${w}px`, height: `${h}px` })) copy.style.setProperty(k, v);
  const [W, H] = [Math.ceil(r.width) + pad * 2, Math.ceil(r.height) + pad * 2];
  const scale = Math.max(1, Math.min(4, 4000 / Math.max(W, H)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${W}px;height:${H}px">${new XMLSerializer().serializeToString(copy)}</div></foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(W * scale), Math.round(H * scale)];
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return { ...trimmed(canvas, scale), pad };
}

/** Without the empty edges: { data, kind, x, y, w, h } (px of the layout). */
function trimmed(canvas, scale) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  let [l, t, r, b] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  if (r < l) [l, t, r, b] = [0, 0, 0, 0];
  const out = document.createElement('canvas');
  [out.width, out.height] = [r - l + 1, b - t + 1];
  out.getContext('2d').drawImage(canvas, -l, -t);
  return { data: base64Of(out.toDataURL('image/png')), kind: 'png', x: l / scale, y: t / scale, w: out.width / scale, h: out.height / scale };
}
