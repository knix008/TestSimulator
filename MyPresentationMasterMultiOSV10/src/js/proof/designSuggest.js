// Design suggestions: rule-based layout variants of the current slide built
// from its content (title, bullets, pictures, charts / tables / media / diagrams) and the deck
// theme. DOM-free and offline; the pane draws live thumbnails and applies one (undoable).
//
// Elements a variant adds carry `designSuggest: 'decor'` (bands, frames, number circles — dropped
// when another variant is applied) or `designSuggest: 'item'` (a bullet paragraph turned into its
// own card / chevron — read back as bullets by the next variant).
import { deepClone, uid } from '../core/util.js';
import { makeElement, textBody, paragraph, titleElement, isTextEmpty, plainText, walkElements } from '../core/model.js';

const VISUAL = new Set(['chart', 'table', 'media', 'group', 'equation', 'model3d', 'camera']);

/** Split a slide into what design suggestions work with. */
export function analyzeSlide(slide) {
  const els = slide.elements.filter((e) => e.designSuggest !== 'decor');
  const items = els.filter((e) => e.designSuggest === 'item').sort((a, b) => (Math.abs(a.y - b.y) > 12 ? a.y - b.y : a.x - b.x));
  const rest = els.filter((e) => e.designSuggest !== 'item');
  const title = titleElement({ elements: rest.filter((e) => !e.locked && !e.hidden) });
  const texts = rest.filter((e) => e !== title && !e.locked && !e.hidden && e.text && (e.type === 'text' || e.type === 'shape') && !isTextEmpty(e.text) && (e.type === 'text' || e.placeholder));
  const bodies = texts.sort((a, b) => plainText(b.text).length - plainText(a.text).length).slice(0, 2).sort((a, b) => a.x - b.x || a.y - b.y);
  const pictures = rest.filter((e) => e.type === 'image' && e.media && !e.locked && !e.hidden);
  const visuals = rest.filter((e) => (VISUAL.has(e.type) || (e.type === 'icon' && e.w * e.h > 120 * 120)) && !e.locked && !e.hidden && !(e.type === 'media' && e.kind === 'audio'));
  const used = new Set([title, ...bodies, ...pictures, ...visuals].filter(Boolean).map((e) => e.id));
  // empty picture / text placeholders disappear in a design; everything else stays where it is
  const others = rest.filter((e) => !used.has(e.id) && !(e.placeholder && ((e.type === 'image' && !e.media) || (e.text && isTextEmpty(e.text)))));
  const itemParas = items.flatMap((e) => (e.text?.paragraphs || []).filter((p) => p.runs.some((r) => r.text.trim())));
  const bodyParas = [...(bodies[0] ? bodies[0].text.paragraphs.filter((p) => p.runs.some((r) => r.text.trim())) : []), ...itemParas];
  return { title, bodies, bodyParas, items, pictures, visuals, others };
}

// ── geometry helpers ──

/** Resize / move an element into a box (tables scale rows and columns, groups their children, pictures crop to cover). */
export function fitInto(e, x, y, w, h, { cover = true, keepAspect = false } = {}) {
  x = Math.round(x); y = Math.round(y); w = Math.max(8, Math.round(w)); h = Math.max(8, Math.round(h));
  if (keepAspect && e.w > 0 && e.h > 0) {
    const k = Math.min(w / e.w, h / e.h);
    const nw = e.w * k, nh = e.h * k;
    x += (w - nw) / 2; y += (h - nh) / 2; w = Math.round(nw); h = Math.round(nh);
  }
  if (e.type === 'image' && cover) {
    const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
    const na = (e.w / Math.max(0.05, 1 - c.l - c.r)) / (e.h / Math.max(0.05, 1 - c.t - c.b));
    const ta = w / h;
    if (ta > na) { const v = (1 - na / ta) / 2; e.crop = { l: 0, r: 0, t: v, b: v }; } else { const v = (1 - ta / na) / 2; e.crop = { t: 0, b: 0, l: v, r: v }; }
  }
  if (e.type === 'table') {
    const sx = w / (e.w || w), sy = h / (e.h || h);
    e.cols = (e.cols || []).map((c) => c * sx);
    for (const r of e.rows || []) r.h *= sy;
  }
  if (e.type === 'group') {
    const sx = w / (e.w || w), sy = h / (e.h || h);
    walkElements(e.children || [], (c) => { c.x = x + (c.x - e.x) * sx; c.y = y + (c.y - e.y) * sy; c.w *= sx; c.h *= sy; });
  }
  Object.assign(e, { x, y, w, h, rot: 0 });
  return e;
}

/** Arrange elements in a grid inside a box. */
function grid(list, x, y, w, h, gap, opts) {
  const n = list.length;
  if (!n) return;
  const cols = n <= 3 ? n : Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const cw = (w - gap * (cols - 1)) / cols, ch = (h - gap * (rows - 1)) / rows;
  list.forEach((e, i) => fitInto(e, x + (i % cols) * (cw + gap), y + Math.floor(i / cols) * (ch + gap), cw, ch, opts));
}

const decor = (shape, x, y, w, h, color, extra = {}) => makeElement('shape', {
  name: 'Design', designSuggest: 'decor', shape, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h),
  fill: { type: 'solid', color }, line: { color, width: 0, dash: 'solid', head: 'none', tail: 'none' }, text: null, ...extra,
});

function recolor(e, color) {
  if (!e?.text) return;
  for (const p of e.text.paragraphs) for (const r of p.runs) r.color = color;
}
function align(e, a) { if (e?.text) for (const p of e.text.paragraphs) p.align = a; }

/** The body text box for a variant (the original body, or a new one built from the bullets). */
function bodyBox(P, k) {
  if (!P.bodyParas.length) return null;
  const base = P.bodies[0] ? P.bodies[0] : makeElement('text', { placeholder: 'body', name: 'Content', text: textBody([], { autofit: 'shrink' }) });
  base.text.paragraphs = deepClone(P.bodyParas).map((p) => ({ ...p, bullet: p.bullet || { type: 'char', char: '•' }, runs: p.runs.map((r) => ({ ...r, size: r.size || Math.round(24 * k) })) }));
  base.text.autofit = 'shrink';
  return base;
}

/** Turn bullet paragraphs into suggestion items (cards, chevrons …). */
function itemsFrom(P, shape, color, k, { textColor = '#ffffff', size = 20 } = {}) {
  return P.bodyParas.map((p, i) => makeElement('shape', {
    name: `Item ${i + 1}`, designSuggest: 'item', shape, fill: { type: 'solid', color: typeof color === 'function' ? color(i) : color },
    line: { color: '#00000000', width: 0, dash: 'solid', head: 'none', tail: 'none' },
    text: textBody([{ ...deepClone(p), bullet: null, level: 0, align: 'center', runs: p.runs.map((r) => ({ ...deepClone(r), color: textColor, size: Math.round((r.size ? Math.min(r.size, size) : size) * k) })) }], { vAlign: 'middle', autofit: 'shrink', inset: { l: 12, t: 8, r: 12, b: 8 } }),
  }));
}

const ACC = (i) => `theme:accent${(i % 6) + 1}`;

// ── variants ──

function V(id, ko, en, build) { return { id, name: { ko, en }, build }; }

const TEXT_VARIANTS = [
  V('accent-line', '강조선', 'Accent line', (S, P, W, H, k) => {
    const t = P.title, b = bodyBox(P, k);
    if (t) fitInto(t, W * 0.06, H * 0.06, W * 0.88, H * 0.14);
    S.elements.push(decor('rect', W * 0.06, H * 0.205, W * 0.14, 6 * k, 'theme:accent1'));
    if (b) { fitInto(b, W * 0.06, H * 0.26, W * 0.88, H * 0.66); S.elements.push(b); }
  }),
  V('side-panel', '왼쪽 패널', 'Side panel', (S, P, W, H, k) => {
    S.elements.unshift(decor('rect', 0, 0, W * 0.36, H, 'theme:accent1'));
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.04, H * 0.1, W * 0.28, H * 0.8); recolor(t, '#ffffff'); t.text.vAlign = 'middle'; }
    if (b) { fitInto(b, W * 0.41, H * 0.1, W * 0.53, H * 0.8); b.text.vAlign = 'middle'; S.elements.push(b); }
  }),
  V('top-band', '위쪽 띠', 'Top band', (S, P, W, H, k) => {
    S.elements.unshift(decor('rect', 0, 0, W, H * 0.25, 'theme:accent2'));
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.06, H * 0.04, W * 0.88, H * 0.17); recolor(t, '#ffffff'); align(t, 'center'); }
    if (b) { fitInto(b, W * 0.1, H * 0.31, W * 0.8, H * 0.62); S.elements.push(b); }
  }),
  V('cards', '카드', 'Cards', (S, P, W, H, k) => {
    const t = P.title;
    if (t) { fitInto(t, W * 0.06, H * 0.05, W * 0.88, H * 0.15); align(t, 'center'); }
    const items = itemsFrom(P, 'roundRect', ACC, k);
    grid(items, W * 0.06, H * 0.26, W * 0.88, H * 0.66, 18 * k, { cover: false });
    S.elements.push(...items);
  }),
  V('numbered', '번호 목록', 'Numbered list', (S, P, W, H, k) => {
    const t = P.title;
    if (t) fitInto(t, W * 0.06, H * 0.05, W * 0.88, H * 0.14);
    const n = P.bodyParas.length, top = H * 0.24, avail = H * 0.7, rowH = Math.min(avail / n, 110 * k), d = Math.min(rowH * 0.8, 64 * k);
    const items = itemsFrom(P, 'rect', '#00000000', k, { textColor: 'theme:text', size: 22 });
    items.forEach((it, i) => {
      const y = top + i * rowH;
      S.elements.push(decor('ellipse', W * 0.08, y + (rowH - d) / 2, d, d, ACC(i), { text: textBody([paragraph(String(i + 1), { align: 'center' }, { color: '#ffffff', b: true, size: Math.round(22 * k) })], { vAlign: 'middle', autofit: 'shrink', inset: { l: 0, t: 0, r: 0, b: 0 } }) }));
      fitInto(it, W * 0.08 + d + 20 * k, y, W * 0.8 - d, rowH);
      align(it, 'left');
    });
    S.elements.push(...items);
  }),
  V('process', '단계(갈매기형)', 'Process', (S, P, W, H, k) => {
    const t = P.title;
    if (t) { fitInto(t, W * 0.06, H * 0.06, W * 0.88, H * 0.15); align(t, 'center'); }
    const items = itemsFrom(P, 'chevron', ACC, k, { size: 18 });
    const n = items.length, gap = -12 * k, w = (W * 0.9 - gap * (n - 1)) / n;
    items.forEach((it, i) => fitInto(it, W * 0.05 + i * (w + gap), H * 0.42, w, H * 0.26));
    S.elements.push(...items);
  }),
  V('timeline', '타임라인', 'Timeline', (S, P, W, H, k) => {
    const t = P.title;
    if (t) fitInto(t, W * 0.06, H * 0.05, W * 0.88, H * 0.15);
    const n = P.bodyParas.length, lineY = H * 0.5;
    S.elements.push(decor('rect', W * 0.06, lineY - 3 * k, W * 0.88, 6 * k, 'theme:accent1'));
    const items = itemsFrom(P, 'roundRect', '#00000000', k, { textColor: 'theme:text', size: 18 });
    const step = (W * 0.88) / n;
    items.forEach((it, i) => {
      const cx = W * 0.06 + step * (i + 0.5);
      S.elements.push(decor('ellipse', cx - 13 * k, lineY - 13 * k, 26 * k, 26 * k, ACC(i)));
      fitInto(it, cx - step / 2 + 6 * k, i % 2 ? lineY + 30 * k : lineY - 30 * k - H * 0.24, step - 12 * k, H * 0.24);
      it.text.vAlign = i % 2 ? 'top' : 'bottom';
    });
    S.elements.push(...items);
  }),
  V('dark', '어두운 배경', 'Dark', (S, P, W, H, k) => {
    S.background = { type: 'solid', color: '#111827' };
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.08, H * 0.08, W * 0.84, H * 0.16); recolor(t, '#ffffff'); }
    S.elements.push(decor('rect', W * 0.08, H * 0.25, W * 0.1, 6 * k, 'theme:accent3'));
    if (b) { fitInto(b, W * 0.08, H * 0.31, W * 0.84, H * 0.6); recolor(b, '#e5e7eb'); S.elements.push(b); }
  }),
  V('centered', '가운데', 'Centered', (S, P, W, H, k) => {
    const t = P.title, b = bodyBox(P, k);
    const short = P.bodyParas.length <= 3;
    if (t) { fitInto(t, W * 0.1, short ? H * 0.2 : H * 0.07, W * 0.8, H * 0.2); align(t, 'center'); }
    S.elements.push(decor('rect', W * 0.44, short ? H * 0.42 : H * 0.29, W * 0.12, 5 * k, 'theme:accent1'));
    if (b) { fitInto(b, W * 0.14, short ? H * 0.47 : H * 0.33, W * 0.72, short ? H * 0.4 : H * 0.6); align(b, 'center'); for (const p of b.text.paragraphs) p.bullet = null; S.elements.push(b); }
  }),
  V('frame', '테두리', 'Frame', (S, P, W, H, k) => {
    S.elements.unshift(decor('rect', W * 0.03, H * 0.05, W * 0.94, H * 0.9, '#00000000', { line: { color: 'theme:accent1', width: Math.round(4 * k), dash: 'solid', head: 'none', tail: 'none' } }));
    S.elements.push(decor('rect', W * 0.03, H * 0.05, W * 0.012, H * 0.9, 'theme:accent1'));
    const t = P.title, b = bodyBox(P, k);
    if (t) fitInto(t, W * 0.08, H * 0.1, W * 0.84, H * 0.15);
    if (b) { fitInto(b, W * 0.08, H * 0.29, W * 0.84, H * 0.6); S.elements.push(b); }
  }),
  V('bottom-band', '아래쪽 띠', 'Bottom band', (S, P, W, H, k) => {
    S.elements.unshift(decor('rect', 0, H * 0.78, W, H * 0.22, 'theme:accent1'));
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.06, H * 0.8, W * 0.88, H * 0.17); recolor(t, '#ffffff'); }
    if (b) { fitInto(b, W * 0.06, H * 0.07, W * 0.88, H * 0.66); S.elements.push(b); }
    else if (t) { fitInto(t, W * 0.06, H * 0.79, W * 0.88, H * 0.18); }
  }),
  V('two-column', '두 단', 'Two columns', (S, P, W, H, k) => {
    const t = P.title;
    if (t) fitInto(t, W * 0.06, H * 0.05, W * 0.88, H * 0.14);
    S.elements.push(decor('rect', W * 0.497, H * 0.26, 3 * k, H * 0.62, 'theme:accent1'));
    const half = Math.ceil(P.bodyParas.length / 2);
    const b1 = bodyBox({ ...P, bodyParas: P.bodyParas.slice(0, half) }, k);
    const b2 = makeElement('text', { name: 'Content 2', placeholder: 'body2', text: textBody(deepClone(P.bodyParas.slice(half)).map((p) => ({ ...p, bullet: p.bullet || { type: 'char', char: '•' } })), { autofit: 'shrink' }) });
    if (b1) { fitInto(b1, W * 0.06, H * 0.26, W * 0.41, H * 0.66); S.elements.push(b1); }
    fitInto(b2, W * 0.53, H * 0.26, W * 0.41, H * 0.66); S.elements.push(b2);
  }),
  V('title-circle', '원 강조', 'Circle accent', (S, P, W, H, k) => {
    const d = H * 0.7;
    S.elements.unshift(decor('ellipse', W - d * 0.75, -d * 0.25, d, d, 'theme:accent2', { opacity: 0.9 }));
    S.elements.unshift(decor('ellipse', -d * 0.3, H - d * 0.35, d * 0.6, d * 0.6, 'theme:accent4', { opacity: 0.7 }));
    const t = P.title, b = bodyBox(P, k);
    if (t) fitInto(t, W * 0.07, H * 0.1, W * 0.6, H * 0.2);
    if (b) { fitInto(b, W * 0.07, H * 0.33, W * 0.6, H * 0.55); S.elements.push(b); }
  }),
];

/** Picture / visual variants: `media` = pictures + visuals arranged in one region. */
const MEDIA_VARIANTS = [
  V('media-left', '그림 왼쪽', 'Picture left', (S, P, W, H, k, M) => {
    grid(M, 0, 0, W * 0.5, H, 4 * k, { keepAspect: !allPictures(M) });
    textRight(S, P, W, H, k, W * 0.54, W * 0.42);
  }),
  V('media-right', '그림 오른쪽', 'Picture right', (S, P, W, H, k, M) => {
    grid(M, W * 0.5, 0, W * 0.5, H, 4 * k, { keepAspect: !allPictures(M) });
    textRight(S, P, W, H, k, W * 0.05, W * 0.41);
  }),
  V('media-full', '전체 배경', 'Full bleed', (S, P, W, H, k, M) => {
    grid(M, 0, 0, W, H, 0, {});
    S.elements.push(decor('rect', 0, H * 0.55, W, H * 0.45, '#000000a6'));
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.06, H * 0.58, W * 0.88, H * 0.16); recolor(t, '#ffffff'); }
    if (b) { fitInto(b, W * 0.06, H * 0.75, W * 0.88, H * 0.22); recolor(b, '#f3f4f6'); S.elements.push(b); }
  }),
  V('media-top', '그림 위', 'Picture on top', (S, P, W, H, k, M) => {
    grid(M, 0, 0, W, H * 0.56, 4 * k, { keepAspect: !allPictures(M) });
    const t = P.title, b = bodyBox(P, k);
    if (t) fitInto(t, W * 0.06, H * 0.6, W * (b ? 0.4 : 0.88), H * 0.34);
    if (b) { fitInto(b, W * 0.5, H * 0.6, W * 0.44, H * 0.36); S.elements.push(b); }
  }),
  V('media-circle', '원형 그림', 'Circle picture', (S, P, W, H, k, M) => {
    const d = Math.min(W * 0.4, H * 0.74);
    S.elements.unshift(decor('ellipse', W * 0.56 - 10 * k, (H - d) / 2 - 10 * k, d + 20 * k, d + 20 * k, 'theme:accent1'));
    grid(M, W * 0.56, (H - d) / 2, d, d, 6 * k, {});
    for (const m of M) if (m.type === 'image') { m.mask = 'ellipse'; }
    textRight(S, P, W, H, k, W * 0.06, W * 0.45);
  }),
  V('media-frame', '액자', 'Framed', (S, P, W, H, k, M) => {
    S.elements.unshift(decor('rect', W * 0.07, H * 0.13, W * 0.46, H * 0.74, 'theme:accent2'));
    grid(M, W * 0.05, H * 0.1, W * 0.46, H * 0.74, 8 * k, { keepAspect: !allPictures(M) });
    textRight(S, P, W, H, k, W * 0.58, W * 0.37);
  }),
  V('media-card', '카드', 'Card', (S, P, W, H, k, M) => {
    S.background = { type: 'solid', color: '#f1f5f9' };
    S.elements.unshift(decor('roundRect', W * 0.47, H * 0.08, W * 0.49, H * 0.84, '#ffffff', { shadow: { color: '#0f172a33', blur: 18, dx: 0, dy: 6 } }));
    grid(M, W * 0.49, H * 0.11, W * 0.45, H * 0.78, 8 * k, { keepAspect: true });
    textRight(S, P, W, H, k, W * 0.05, W * 0.38);
  }),
  V('media-band', '띠 + 그림', 'Band and media', (S, P, W, H, k, M) => {
    S.elements.unshift(decor('rect', 0, 0, W, H * 0.22, 'theme:accent1'));
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.05, H * 0.03, W * 0.9, H * 0.16); recolor(t, '#ffffff'); }
    grid(M, b ? W * 0.42 : W * 0.1, H * 0.27, b ? W * 0.54 : W * 0.8, H * 0.67, 8 * k, { keepAspect: !allPictures(M) });
    if (b) { fitInto(b, W * 0.05, H * 0.28, W * 0.34, H * 0.65); S.elements.push(b); }
  }),
  V('media-dark', '어두운 배경', 'Dark', (S, P, W, H, k, M) => {
    S.background = { type: 'solid', color: '#0f172a' };
    grid(M, W * 0.45, H * 0.1, W * 0.5, H * 0.8, 10 * k, { keepAspect: !allPictures(M) });
    for (const m of M) if (m.type === 'image') m.radius = Math.round(16 * k);
    textRight(S, P, W, H, k, W * 0.06, W * 0.35, '#ffffff');
  }),
  V('media-center', '가운데 강조', 'Centered visual', (S, P, W, H, k, M) => {
    const t = P.title, b = bodyBox(P, k);
    if (t) { fitInto(t, W * 0.06, H * 0.04, W * 0.88, H * 0.13); align(t, 'center'); }
    grid(M, W * 0.12, H * 0.19, W * 0.76, b ? H * 0.56 : H * 0.74, 10 * k, { keepAspect: !allPictures(M) });
    if (b) { fitInto(b, W * 0.12, H * 0.78, W * 0.76, H * 0.18); align(b, 'center'); for (const p of b.text.paragraphs) p.bullet = null; S.elements.push(b); }
  }),
  V('media-sidebar', '측면 띠', 'Side strip', (S, P, W, H, k, M) => {
    S.elements.unshift(decor('rect', 0, 0, W * 0.03, H, 'theme:accent1'));
    const t = P.title, b = bodyBox(P, k);
    if (t) fitInto(t, W * 0.07, H * 0.06, W * 0.86, H * 0.14);
    grid(M, W * 0.07, H * 0.24, b ? W * 0.5 : W * 0.86, H * 0.7, 8 * k, { keepAspect: !allPictures(M) });
    if (b) { fitInto(b, W * 0.6, H * 0.24, W * 0.34, H * 0.7); S.elements.push(b); }
  }),
];

function allPictures(M) { return M.every((m) => m.type === 'image'); }

function textRight(S, P, W, H, k, x, w, color = null) {
  const t = P.title, b = bodyBox(P, k);
  if (t) { fitInto(t, x, H * 0.1, w, H * 0.22); t.text.vAlign = 'bottom'; if (color) recolor(t, color); }
  if (b) { fitInto(b, x, H * 0.36, w, H * 0.54); if (color) recolor(b, '#e5e7eb'); S.elements.push(b); }
  else if (t) { fitInto(t, x, H * 0.2, w, H * 0.6); t.text.vAlign = 'middle'; }
}

/**
 * Layout variants of a slide: [{ id, name: {ko, en}, slide }] — at least 8 distinct ones.
 * Each `slide` is a full copy with the same element ids (content keeps its id).
 */
export function designVariants(slide, doc) {
  const W = doc.size.w, H = doc.size.h, k = H / 720;
  const base = analyzeSlide(slide);
  const hasMedia = base.pictures.length + base.visuals.length > 0;
  const pool = hasMedia ? [...MEDIA_VARIANTS, ...TEXT_VARIANTS.filter((v) => ['dark', 'frame'].includes(v.id)).map((v) => ({ ...v, id: `${v.id}-m`, media: true, src: v }))] : TEXT_VARIANTS;
  const out = [];
  for (const v of pool) {
    const S = deepClone(slide);
    S.background = slide.background ? deepClone(slide.background) : null;
    const P = analyzeSlide(S);
    const M = [...P.pictures, ...P.visuals];
    const cond = COND.get(v.src || v);
    if (cond && !cond(P, M)) continue;
    // start from the content: drop old decorations, items and the body (bodyBox re-adds it)
    const keep = new Set([P.title, ...P.pictures, ...P.visuals, ...P.others, ...P.bodies.slice(1)].filter(Boolean).map((e) => e.id));
    S.elements = S.elements.filter((e) => keep.has(e.id));
    if (P.title?.text) P.title.text.autofit = 'shrink';
    if (v.media && M.length) {
      // a text variant with the media on the right
      v.build(S, P, W, H, k, M);
      grid(M, W * 0.55, H * 0.28, W * 0.39, H * 0.62, 8 * k, { keepAspect: !allPictures(M) });
      for (const e of [P.title, S.elements.find((x) => x.text && x.placeholder === 'body')]) if (e && e.x + e.w > W * 0.52) fitInto(e, e.x, e.y, W * 0.5 - e.x, e.h);
    } else v.build(S, P, W, H, k, M);
    if (P.bodies[1] && !S.elements.includes(P.bodies[1])) S.elements.push(P.bodies[1]);
    // second body column in text variants: under the first one's region
    if (P.bodies[1] && !hasMedia && !['two-column'].includes(v.id)) {
      const b1 = S.elements.find((e) => e.id === P.bodies[0].id);
      if (b1) { const hw = b1.w / 2 - 10 * k; fitInto(P.bodies[1], b1.x + hw + 20 * k, b1.y, hw, b1.h); fitInto(b1, b1.x, b1.y, hw, b1.h); }
    }
    // animations of elements that are gone (a body turned into items) are dropped
    const ids = new Set();
    walkElements(S.elements, (e) => ids.add(e.id));
    S.animations = (S.animations || []).filter((a) => ids.has(a.target));
    if (S.readingOrder) S.readingOrder = S.readingOrder.filter((id) => ids.has(id));
    S.designSuggestVariant = v.id;
    out.push({ id: v.id, name: v.name, slide: S });
  }
  return out;
}

const COND = new Map();   // variant → condition(P, M): when the variant fits the content
function regCond(list, conds) { for (const v of list) if (conds[v.id]) COND.set(v, conds[v.id]); }
regCond(TEXT_VARIANTS, {
  cards: (P) => P.bodyParas.length >= 2 && P.bodyParas.length <= 9,
  numbered: (P) => P.bodyParas.length >= 2 && P.bodyParas.length <= 7,
  process: (P) => P.bodyParas.length >= 2 && P.bodyParas.length <= 6,
  timeline: (P) => P.bodyParas.length >= 2 && P.bodyParas.length <= 6,
  'two-column': (P) => P.bodyParas.length >= 4 && !P.bodies[1],
});
regCond(MEDIA_VARIANTS, {
  'media-full': (P, M) => allPictures(M),
  'media-circle': (P, M) => allPictures(M) && M.length === 1,
});

/** Apply a variant to the slide in the document (model only; wrap in store.change). */
export function applyVariant(doc, slideId, variant) {
  const s = doc.slides.find((x) => x.id === slideId);
  if (!s) return false;
  const v = variant.slide;
  s.elements = deepClone(v.elements);
  // new elements made by the variant get fresh ids so a second apply does not clash
  const seen = new Set();
  walkElements(s.elements, (e) => { if (seen.has(e.id)) e.id = uid('e'); seen.add(e.id); });
  s.background = v.background ? deepClone(v.background) : null;
  s.animations = deepClone(v.animations || []);
  if (v.readingOrder) s.readingOrder = [...v.readingOrder]; else delete s.readingOrder;
  s.designSuggestVariant = v.designSuggestVariant;
  return true;
}

export { uid };
