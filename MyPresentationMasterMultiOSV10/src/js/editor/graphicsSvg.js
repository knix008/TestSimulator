// Graphics (SVG pictures) — package fillline: PowerPoint's Graphics Format tab.
//   Graphics Fill / Graphics Outline recolour every part of an SVG picture (a new SVG media file,
//   so PowerPoint receives the recoloured graphic too), Graphics Styles apply fill + outline
//   presets, Reset Graphic restores the original, Convert to Shape turns the SVG into editable
//   freeform shapes (a group when there are several) keeping their fills and outlines.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { uid } from '../core/util.js';
import { resolveColor, makeElement, findElement } from '../core/model.js';
import { hexToRgba, rgbaToHex } from '../core/colorModel.js';
import { parsePath, mapCmds, serializePath, flattenCmds } from '../render/pathBool.js';
import { toast } from './dialogs.js';
import * as ops from './ops.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const GEOM = 'path, rect, circle, ellipse, line, polyline, polygon';

export const mimeOf = (id) => store.media.get(id)?.mime || store.doc?.media?.[id]?.mime || '';
export const isSvgPicture = (e) => !!e && e.type === 'image' && !!e.media && /svg/.test(mimeOf(e.media));
export const svgSelection = () => store.selected().filter(isSvgPicture);
export function svgTextOf(id) {
  const m = store.media.get(id);
  return m?.data ? new TextDecoder().decode(m.data) : '';
}

/** Parses SVG text into a live (mounted, hidden) element so computed styles and matrices work. */
function mount(text, w = 300, h = 300) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none';
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = document.importNode(doc.documentElement, true);
  if (svg.nodeName.toLowerCase() !== 'svg') throw new Error('not an SVG');
  if (!svg.getAttribute('viewBox')) {
    const W = parseFloat(svg.getAttribute('width')) || w, H = parseFloat(svg.getAttribute('height')) || h;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  }
  svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h));
  host.appendChild(svg);
  document.body.appendChild(host);
  return { svg, done: () => host.remove() };
}
const css2hex = (c) => {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/.exec(c || '');
  if (!m) return null;
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4];
  return rgbaToHex({ r: +m[1], g: +m[2], b: +m[3], a });
};

/**
 * Recolours SVG text: fill → every filled part (null keeps), outline → every part's stroke
 * ({ color, width } or null keeps, 'none' removes). Returns new SVG text.
 */
export function recolorSvg(text, { fill = null, outline = null } = {}) {
  const { svg, done } = mount(text);
  try {
    // style text is written as-is (CSSOM would turn the colours into rgb() in the saved file)
    const plan = [...svg.querySelectorAll(`${GEOM}, text, tspan`)].map((el) => {
      const cs = getComputedStyle(el);
      const add = [];
      if (fill && cs.fill !== 'none') add.push(`fill:${fill} !important`, 'fill-opacity:1');
      if (outline === 'none') add.push('stroke:none !important');
      else if (outline) {
        add.push(`stroke:${outline.color} !important`, 'vector-effect:non-scaling-stroke');
        if (outline.width != null) add.push(`stroke-width:${outline.width}px !important`);
      }
      return [el, add];
    });
    for (const [el, add] of plan) {
      if (!add.length) continue;
      const old = (el.getAttribute('style') || '').trim().replace(/;?$/, '');
      el.setAttribute('style', `${old ? `${old};` : ''}${add.join(';')}`);
    }
    svg.removeAttribute('width'); svg.removeAttribute('height');
    return new XMLSerializer().serializeToString(svg);
  } finally { done(); }
}

/** SVG text → PNG bytes (the raster copy PowerPoint shows when it cannot read the SVG). */
async function rasterize(text, w, h) {
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg')); img.src = url; });
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}
function putMedia(id, bytes, mime, name) {
  store.media.set(id, { mime, name, data: bytes, url: URL.createObjectURL(new Blob([bytes], { type: mime })) });
  store.doc.media[id] = { mime, name };
}

/** Applies graphic settings ({ fill, outline, width, style }) to the selected SVG pictures. */
export async function applyGraphics(patch, label = t('fl.graphicsFill')) {
  const sel = svgSelection();
  if (!sel.length) { toast(t('fl.noSvgSelected')); return 0; }
  for (const e of sel) {
    const g = { ...(e.graphic || {}), ...patch };
    const original = g.original || e.media;
    const text = svgTextOf(original);
    if (!text) continue;
    const fill = g.fill ? resolveColor(g.fill, store.doc.theme) : null;
    const outline = g.outline === 'none' ? 'none' : g.outline ? { color: resolveColor(g.outline, store.doc.theme), width: g.outlineWidth ?? 1.5 } : null;
    const out = fill || outline ? recolorSvg(text, { fill, outline }) : text;
    const bytes = new TextEncoder().encode(out);
    const media = fill || outline ? store.addMedia(bytes, 'image/svg+xml', `${e.name || 'graphic'}.svg`) : original;
    if (media !== original && !store.media.has(`${media}#png`)) {
      try { putMedia(`${media}#png`, await rasterize(out, Math.min(2048, e.w * 2), Math.min(2048, e.h * 2)), 'image/png', `${e.name || 'graphic'}.png`); } catch { /* the SVG still goes out */ }
    }
    ops.updateEl(e.id, label, (x) => { x.media = media; x.graphic = { ...g, original }; if (media === original) delete x.graphic; });
  }
  return sel.length;
}
export const graphicsFill = (color) => applyGraphics({ fill: color }, t('fl.graphicsFill'));
export const graphicsOutline = (color, width) => applyGraphics({ outline: color || 'none', ...(width != null ? { outlineWidth: width } : {}) }, t('fl.graphicsOutline'));
export const resetGraphic = () => applyGraphics({ fill: null, outline: null, style: null }, t('fl.graphicsReset'));

/** Graphics Styles: fill / outline presets (PowerPoint's gallery: Fill, Outline, Fill + Dark Outline, …). */
export const GRAPHICS_STYLES = [
  ...['text', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((k) => ({ id: `fill-${k}`, fill: `theme:${k}`, outline: 'none' })),
  ...['text', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map((k) => ({ id: `outline-${k}`, fill: '#ffffff', outline: `theme:${k}`, outlineWidth: 2 })),
  ...['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'text'].map((k) => ({ id: `both-${k}`, fill: `theme:${k};lumMod=0.4;lumOff=0.6`, outline: `theme:${k};lumMod=0.5`, outlineWidth: 2 })),
  ...['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'text'].map((k) => ({ id: `dark-${k}`, fill: `theme:${k}`, outline: 'theme:text', outlineWidth: 1.5 })),
];
export function applyGraphicsStyle(id) {
  const s = GRAPHICS_STYLES.find((x) => x.id === id);
  if (!s) return 0;
  return applyGraphics({ fill: s.fill, outline: s.outline, outlineWidth: s.outlineWidth, style: s.id }, t('fl.graphicsStyles'));
}

// ── Convert to Shape ──
const num = (v, d = 0) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);
/** Path data of one SVG geometry element in its own user space. */
export function elementPathData(el) {
  const A = (k) => num(el.getAttribute(k));
  switch (el.nodeName.toLowerCase()) {
    case 'path': return el.getAttribute('d') || '';
    case 'rect': {
      const x = A('x'), y = A('y'), w = A('width'), h = A('height');
      let rx = num(el.getAttribute('rx'), NaN), ry = num(el.getAttribute('ry'), NaN);
      if (!Number.isFinite(rx)) rx = Number.isFinite(ry) ? ry : 0;
      if (!Number.isFinite(ry)) ry = rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y} H${x + w} V${y + h} H${x} Z`;
      return `M${x + rx} ${y} H${x + w - rx} A${rx} ${ry} 0 0 1 ${x + w} ${y + ry} V${y + h - ry} A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h} H${x + rx} A${rx} ${ry} 0 0 1 ${x} ${y + h - ry} V${y + ry} A${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`;
    }
    case 'circle': case 'ellipse': {
      const cx = A('cx'), cy = A('cy'), rx = el.nodeName === 'circle' ? A('r') : A('rx'), ry = el.nodeName === 'circle' ? A('r') : A('ry');
      return `M${cx + rx} ${cy} A${rx} ${ry} 0 1 1 ${cx - rx} ${cy} A${rx} ${ry} 0 1 1 ${cx + rx} ${cy} Z`;
    }
    case 'line': return `M${A('x1')} ${A('y1')} L${A('x2')} ${A('y2')}`;
    case 'polyline': case 'polygon': {
      const p = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      const pts = [];
      for (let i = 0; i + 1 < p.length; i += 2) pts.push(`${p[i]} ${p[i + 1]}`);
      return pts.length ? `M${pts.join(' L')}${el.nodeName === 'polygon' ? ' Z' : ''}` : '';
    }
    default: return '';
  }
}

/** SVG text drawn into a w × h box → freeform elements (absolute to the box's x, y). */
export function svgToShapes(text, box) {
  const { svg, done } = mount(text, box.w, box.h);
  const out = [];
  try {
    // screen matrices include the viewBox scale; the svg's own box origin makes them element-local px
    const r0 = svg.getBoundingClientRect();
    for (const el of svg.querySelectorAll(GEOM)) {
      if (el.closest('defs, clipPath, mask, symbol, marker, pattern')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const d = elementPathData(el);
      if (!d) continue;
      const m = el.getScreenCTM ? el.getScreenCTM() : null;
      const map = m ? (x, y) => [m.a * x + m.c * y + m.e - r0.left, m.b * x + m.d * y + m.f - r0.top] : (x, y) => [x, y];
      let cmds;
      try { cmds = mapCmds(parsePath(d), map); } catch { continue; }
      const rings = flattenCmds(cmds, 2);
      if (!rings.length) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of rings) for (const [x, y] of r.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const w = Math.max(x1 - x0, 0.5), h = Math.max(y1 - y0, 0.5);
      const local = serializePath(mapCmds(cmds, (x, y) => [((x - x0) / w) * 1000, ((y - y0) / h) * 1000]));
      const op = num(cs.opacity, 1) * 1;
      const paint = (val, opacity) => {
        if (!val || val === 'none') return null;
        if (val.startsWith('url(')) {
          const id = /#([^)"']+)/.exec(val)?.[1];
          const g = id ? svg.querySelector(`#${CSS.escape(id)}`) : null;
          const stops = g ? [...g.querySelectorAll('stop')].map((s) => ({ pos: Math.min(1, Math.max(0, parseFloat(s.getAttribute('offset')) / (String(s.getAttribute('offset')).includes('%') ? 100 : 1) || 0)), color: css2hex(getComputedStyle(s).stopColor) || '#000000' })) : [];
          return stops.length ? { type: 'gradient', kind: g.nodeName === 'radialGradient' ? 'radial' : 'linear', angle: 90, stops } : { type: 'solid', color: '#808080' };
        }
        const c = css2hex(val);
        if (!c) return null;
        const rgba = hexToRgba(c);
        return { type: 'solid', color: rgbaToHex({ ...rgba, a: rgba.a * opacity * op }) };
      };
      const fill = paint(cs.fill, num(cs.fillOpacity, 1));
      const stroke = paint(cs.stroke, num(cs.strokeOpacity, 1));
      const sw = num(cs.strokeWidth, 1) * (m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1);
      const closed = /z\s*$/i.test(d.trim()) || ['rect', 'circle', 'ellipse', 'polygon'].includes(el.nodeName.toLowerCase());
      out.push(makeElement('freeform', {
        name: el.id || el.nodeName, path: local, closed: closed || !!fill, fillRule: cs.fillRule === 'evenodd' ? 'evenodd' : undefined,
        x: box.x + x0, y: box.y + y0, w, h,
        fill: fill || { type: 'none' },
        line: stroke ? { color: stroke.type === 'solid' ? stroke.color : stroke.stops[0].color, width: Math.round(sw * 100) / 100, dash: 'solid', head: 'none', tail: 'none', cap: cs.strokeLinecap === 'round' ? 'round' : cs.strokeLinecap === 'square' ? 'square' : 'flat', join: cs.strokeLinejoin === 'bevel' ? 'bevel' : cs.strokeLinejoin === 'miter' ? 'miter' : 'round' } : { color: '#000000', width: 0, dash: 'solid', head: 'none', tail: 'none' },
      }));
    }
  } finally { done(); }
  return out;
}

/** Convert to Shape: the selected SVG pictures become editable shapes (grouped when several). */
export function convertToShape() {
  const sel = svgSelection();
  if (!sel.length) { toast(t('fl.noSvgSelected')); return []; }
  const made = [];
  store.change(t('cmd.convertToShape'), () => {
    for (const e of sel) {
      const f = findElement(store.slide, e.id);
      if (!f) continue;
      const shapes = svgToShapes(svgTextOf(e.media), { x: e.x, y: e.y, w: e.w, h: e.h });
      if (!shapes.length) continue;
      const repl = shapes.length === 1 ? { ...shapes[0], rot: e.rot || 0 } : { ...makeElement('group', { name: e.name || t('fl.graphic'), x: e.x, y: e.y, w: e.w, h: e.h, rot: e.rot || 0 }), children: shapes, id: uid('e') };
      f.list.splice(f.list.indexOf(f.el), 1, repl);
      made.push(repl.id);
    }
  });
  if (made.length) store.select(made);
  return made;
}
void SVG_NS;
