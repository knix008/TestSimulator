// Pictures, shapes and table cells in a PDF made by the page (pdfpages.js): a cell's pattern and
// diagonal lines, its text turned a quarter, and pictures as they are shown (turned, cut, with their
// corners, shadow, glow and reflection). `pages` is pdfpages.js's Pages.
import { cellX, lineParts, PATTERNS } from './tablelook.js';

const K = 0.75; // layout px → points
const round = (v) => Math.round(v * 100) / 100;
const base64Of = (url) => url.slice(url.indexOf(',') + 1);

// ───────────────────────── cells

/** A cell's pattern and its lines from corner to corner, over its colour. */
export function cellLook(pages, cell, layer) {
  if (!cell.dataset.cx) return;
  const x = cellX(cell);
  const lines = [[x.diagonalDown, 0, 1], [x.diagonalUp, 1, 0]].map(([b, from, to]) => ({ p: lineParts(b), from, to })).filter((l) => l.p);
  if (!lines.length && !PATTERNS[x.pattern]) return;
  const r = cell.getBoundingClientRect();
  const { page, x: left, y: top } = pages.at(r);
  if (PATTERNS[x.pattern]) {
    const color = x.patternColor || '#808080';
    const [w, h] = [Math.ceil(r.width), Math.ceil(r.height)];
    const image = pages.image(`pattern|${x.pattern}|${color}|${w}x${h}`, () => {
      const scale = 3;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      const g = canvas.getContext('2d');
      g.scale(scale, scale);
      const path = new Path2D(PATTERNS[x.pattern]);
      [g.fillStyle, g.strokeStyle, g.lineWidth] = [color, color, 1];
      for (let ty = 0; ty < h; ty += 8) for (let tx = 0; tx < w; tx += 8) {
        g.save();
        g.translate(tx, ty);
        g.beginPath();
        g.rect(0, 0, 8, 8);
        g.clip();
        if (x.pattern.startsWith('p')) g.fill(path); else g.stroke(path);
        g.restore();
      }
      return { data: base64Of(canvas.toDataURL('image/png')), kind: 'png' };
    });
    pages.add(page, { op: 'image', image, x: round(left * K), y: round(top * K), w: round(r.width * K), h: round(r.height * K) }, layer);
  }
  for (const { p, from, to } of lines) {
    pages.add(page, { op: 'line', x1: round(left * K), y1: round((top + from * r.height) * K), x2: round((left + r.width) * K), y2: round((top + to * r.height) * K), w: round(p.width), color: p.color, dash: /dashed|dotted/.test(p.style) ? p.style : undefined }, layer);
  }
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

const LOOK = ['object-view-box', 'object-fit', 'filter', '-webkit-box-reflect', 'border', 'border-radius', 'box-sizing', 'rotate', 'scale', 'background-color'];

/** Is a picture shown otherwise than its file is? */
export const changed = (cs) => cs.rotate !== 'none' || cs.scale !== 'none' || (cs.objectViewBox && cs.objectViewBox !== 'none') || (cs.webkitBoxReflect && cs.webkitBoxReflect !== 'none');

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
