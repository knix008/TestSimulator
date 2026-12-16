// What the PDF tool draws over its pages: the measure of a turned and cropped page, the look and the box
// of each thing that can lie on it. The file gets the same from pdf/compose.js. (tools/pdf.js uses it.)
import { inkPath, linePaths, roundRect, wrapText } from '../pdf/compose.js';
import { FONTS } from '../pdf/lib.js';
import { t } from '../i18n.js';
import { e } from './kit.js';

const measureWith = document.createElement('canvas').getContext('2d');
/** A measure of texts in one of the tool's fonts: text → points. */
export const measure = (font, size) => { const f = FONTS[font] ?? FONTS.sans; return (s) => { measureWith.font = `100px ${f.css}`; return (measureWith.measureText(s).width * size) / 100; }; };
export const round = (n) => Math.round(n * 100) / 100;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const quarter = (page) => (((page.turn + page.rot) % 360) + 360) % 360;

/** From the page's own measure to the page as it is seen: the numbers of matrix(). */
export function seenMatrix(page) {
  const [cx, cy, cw, ch] = page.crop ?? [0, 0, page.w, page.h];
  return { 0: [1, 0, 0, 1, -cx, -cy], 90: [0, 1, -1, 0, ch + cy, -cx], 180: [-1, 0, 0, -1, cw + cx, ch + cy], 270: [0, -1, 1, 0, -cy, cw + cx] }[quarter(page)];
}
export const apply = ([a, b, c, d, x, y], [px, py]) => [a * px + c * py + x, b * px + d * py + y];
export const back = ([a, b, c, d, x, y], [px, py]) => { const k = a * d - b * c; return [(d * (px - x) - c * (py - y)) / k, (a * (py - y) - b * (px - x)) / k]; };
/** The angle at which a thing stands upright for the reader. */
export const upright = (page) => -quarter(page) || 0;
export const boxOf = (page, [x, y, w, h]) => { const m = seenMatrix(page); const [a, b] = [apply(m, [x, y]), apply(m, [x + w, y + h])]; return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]; };

/** The lines of a text as the file will have them, and how much room they take. */
export function layText(it) {
  const lines = wrapText(it.text, it.wrap ? it.w : 0, measure(it.font, it.size));
  return { lines, width: Math.max(10, ...lines.map(measure(it.font, it.size))), height: lines.length * it.size * (it.leading ?? 1.25) + it.size * 0.1 };
}

/** The box of a thing (strokes and lines have points instead of a place). */
export function itemBox(it) {
  const around = (points) => { const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]); const [x, y] = [Math.min(...xs), Math.min(...ys)]; return [x, y, Math.max(...xs) - x, Math.max(...ys) - y]; };
  if (it.type === 'ink') return around(it.strokes.flat());
  if (it.p) return around(it.p);
  if (it.type === 'mark') return around(it.rects.flatMap(([x, y, w, h]) => [[x, y], [x + w, y + h]]));
  if (it.type === 'note') return [it.x, it.y, 20, 20];
  return [it.x, it.y, it.w, it.h];
}
export const moved = (it, dx, dy) => (it.type === 'ink' ? { ...it, strokes: it.strokes.map((s) => s.map(([x, y]) => [x + dx, y + dy])) } : it.p ? { ...it, p: it.p.map(([x, y]) => [x + dx, y + dy]) } : it.type === 'mark' ? { ...it, rects: it.rects.map(([x, y, w, h]) => [x + dx, y + dy, w, h]) } : { ...it, x: it.x + dx, y: it.y + dy });
/** The thing with another box: strokes stretch along. */
export function resized(it, [x, y, w, h]) {
  if (it.type !== 'ink') return { ...it, x, y, w, h };
  const [ox, oy, ow, oh] = itemBox(it);
  return { ...it, strokes: it.strokes.map((s) => s.map(([px, py]) => [x + ((px - ox) / (ow || 1)) * w, y + ((py - oy) / (oh || 1)) * h])) };
}

/** A new text typed on a turned page: upright for the reader, its first letter where it was typed. */
export function turnedIn(page, it, width, height) {
  const angle = upright(page);
  const r = (angle * Math.PI) / 180;
  const [dx, dy] = [width / 2, height / 2];
  const c = [it.x + dx * Math.cos(r) - dy * Math.sin(r), it.y + dx * Math.sin(r) + dy * Math.cos(r)];
  return { angle, x: round(c[0] - width / 2), y: round(c[1] - height / 2) };
}

/** The stamp's frame and the size of its letters. */
export function layStamp(it) {
  const line = Math.max(1.2, it.h * 0.06);
  return { line, size: Math.min(it.h * 0.55, (it.w - line * 6) / Math.max(0.01, measure('sansBold', 1)(it.text))) };
}

/** A thing as SVG. `urlOf(id)` answers the address of a kept picture. */
export function itemSvg(it, urlOf) {
  const turn = it.angle && it.w !== undefined ? ` transform="rotate(${round(it.angle)} ${round(it.x + it.w / 2)} ${round(it.y + it.h / 2)})"` : '';
  const dim = it.opacity !== undefined && it.opacity < 100 ? ` opacity="${it.opacity / 100}"` : '';
  const place = `x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"`;
  const pen = `stroke="${e(it.color)}" stroke-width="${it.line}"`;
  let body = '';
  switch (it.type) {
    case 'text': {
      const [dx, anchor] = { center: [it.w / 2, 'middle'], right: [it.w, 'end'] }[it.align] ?? [0, 'start'];
      body = `${it.bg ? `<rect ${place} fill="${e(it.bg)}"/>` : `<rect ${place} fill="transparent"/>`}${layText(it).lines.map((line, i) => `<text xml:space="preserve" x="${round(it.x + dx)}" y="${round(it.y + it.size * 0.95 + i * it.size * (it.leading ?? 1.25))}" text-anchor="${anchor}" font-family="${FONTS[it.font].css}" font-size="${round(it.size)}" fill="${e(it.color)}">${e(line)}</text>`).join('')}`;
      break;
    }
    case 'stamp': {
      const { line, size } = layStamp(it);
      body = `<rect ${place} fill="transparent"/><path d="${roundRect(it.x + line / 2, it.y + line / 2, it.w - line, it.h - line, it.h * 0.16)}" fill="none" stroke="${e(it.color)}" stroke-width="${line}"/><text x="${it.x + it.w / 2}" y="${it.y + it.h / 2 + size * 0.35}" text-anchor="middle" font-family="PdfSansBold" font-size="${size}" fill="${e(it.color)}">${e(it.text)}</text>`;
      break;
    }
    case 'image': body = `<image href="${urlOf(it.image)}" ${place} preserveAspectRatio="none"/>`; break;
    case 'rect': body = `<rect ${place} fill="${it.fill ? e(it.fill) : 'transparent'}" ${pen}/>`; break;
    case 'ellipse': body = `<ellipse cx="${it.x + it.w / 2}" cy="${it.y + it.h / 2}" rx="${it.w / 2}" ry="${it.h / 2}" fill="${it.fill ? e(it.fill) : 'transparent'}" ${pen}/>`; break;
    case 'line': case 'arrow': body = `${linePaths(it).map((p) => `<path d="${p.d}" ${p.fill ? `fill="${e(it.color)}"` : `fill="none" ${pen} stroke-linecap="round"`}/>`).join('')}<path class="pdf-grab" d="M${it.p[0]}L${it.p[1]}"/>`; break;
    case 'ink': body = `<path d="${inkPath(it.strokes)}" fill="none" ${pen} stroke-linecap="round" stroke-linejoin="round"/><path class="pdf-grab" d="${inkPath(it.strokes)}"/>`; break;
    case 'mark': body = it.rects.map(([x, y, w, h]) => (it.style === 'highlight' ? `<rect class="pdf-multiply" x="${x}" y="${y}" width="${w}" height="${h}" fill="${e(it.color)}"/>` : `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent"/><path d="M${x} ${it.style === 'strike' ? y + h * 0.55 : y + h * 0.93}h${w}" stroke="${e(it.color)}" stroke-width="${Math.max(0.7, h * 0.06)}"/>`)).join(''); break;
    case 'note': body = `<rect x="${it.x + 1}" y="${it.y + 2}" width="18" height="14" rx="1" fill="${e(it.color)}" stroke="#444" stroke-width="0.8"/><path d="M${it.x + 4} ${it.y + 6}h12M${it.x + 4} ${it.y + 9}h12M${it.x + 4} ${it.y + 12}h8" stroke="#444" stroke-width="1"/><title>${e(it.text)}</title>`; break;
    case 'link': body = `<rect ${place} fill="#3b82f622" stroke="#3b82f6" stroke-dasharray="4 3"><title>${e(it.url || t('pdf.toPage', { n: it.page }))}</title></rect>`; break;
    case 'redact': body = `<rect ${place} fill="#000"/>`; break;
    default:
  }
  return `<g data-item="${it.id}"${turn}${dim}>${body}</g>`;
}

/** Watermark, headers and page numbers as they will be, for the page as it is seen. */
export function marksSvg(marks, [w, h], { index, total, name }) {
  const { watermark: wm, lines } = marks;
  let out = '';
  if (wm?.text) {
    const unit = measure('sansBold', 1)(wm.text);
    const size = wm.tile ? (Math.min(w, h) * wm.size) / 100 / Math.max(unit, 2.5) : Math.min((Math.hypot(w, h) * 0.86 * wm.size) / 100 / unit, h * 0.4);
    const one = (x, y) => `<text x="${round(x)}" y="${round(y + size * 0.35)}" transform="rotate(${-(wm.angle ?? 45)} ${round(x)} ${round(y)})" text-anchor="middle" font-family="PdfSansBold" font-size="${round(size)}" fill="${e(wm.color)}" opacity="${wm.opacity / 100}">${e(wm.text)}</text>`;
    if (wm.tile) { const [sx, sy] = [unit * size * 1.15, Math.max(size * 3.2, unit * size * 0.75)]; for (let j = 0, y = h - sy / 2; y > -sy / 2; y -= sy, j += 1) for (let x = j % 2 ? 0 : sx / 2; x < w + sx; x += sx) out += one(x, y); } else out += one(w / 2, h / 2);
  }
  if (lines && !(lines.skipFirst && index === 0)) for (const [key, y] of [['head', lines.margin], ['foot', h - lines.margin + lines.size * 0.7]]) lines[key].forEach((said, i) => {
    if (said) out += `<text x="${[lines.margin, w / 2, w - lines.margin][i]}" y="${y}" text-anchor="${['start', 'middle', 'end'][i]}" font-family="PdfSans" font-size="${lines.size}" fill="${e(lines.color)}">${e(said.replace(/\{n\}/g, index + lines.start).replace(/\{total\}/g, total).replace(/\{date\}/g, new Date().toLocaleDateString()).replace(/\{name\}/g, name))}</text>`;
  });
  return `<svg viewBox="0 0 ${round(w)} ${round(h)}" class="pdf-svg pdf-marks">${out}</svg>`;
}
