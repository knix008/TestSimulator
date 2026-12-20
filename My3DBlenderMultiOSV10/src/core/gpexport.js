// Grease pencil drawings as pictures of lines: SVG and PDF as a view sees them, and SVG read into a drawing.
import { Matrix4, Vector4 } from 'three';
import { getMaterial, strokeDeformer, worldMatrix, isVisible } from './doc.js';
import { applyGPModifiers, keysOf, strokesAt } from './gpencil.js';
import { layerHidden, materialStyle } from './gpencildata.js';
import { evenly, lengthsOf, radiusAt, strengthAt } from './gpencilstroke.js';
import { drawnLengths } from './gpsvgpath.js';
import { parseTransform, parseXML, svgColor } from './svg.js';

const toSrgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
const hex = (c) => `#${c.slice(0, 3).map((x) => toSrgb(x).toString(16).padStart(2, '0')).join('')}`;
const n2 = (x) => Number(x.toFixed(2)).toString();

/** The frames a drawing is written at: the one shown, those whose keys are selected, or all of the scene's. */
export function exportFrames(doc, obj, mode = 'ACTIVE') {
  if (mode === 'SCENE') return Array.from({ length: doc.frameEnd - doc.frameStart + 1 }, (_, i) => doc.frameStart + i);
  if (mode === 'SELECTED') {
    const all = [...new Set((obj.data.layers ?? []).flatMap((l) => (l.selFrames?.length ? l.selFrames : keysOf(l))))].sort((a, b) => a - b);
    return all.filter((f) => f >= doc.frameStart && f <= doc.frameEnd);
  }
  return [doc.frame];
}
/**
 * What one page holds: [{ name, layers: [{ name, shapes: [{ kind: 'fill' | 'line', points: [[x, y]], radii, closed, color, alpha }] }] }], in pixels, y down.
 * `eye` is { matrix: projection times view, width, height }.
 */
export function pageOf(doc, objects, eye, { frame = doc.frame, use_fill = true, stroke_sample = 0 } = {}) {
  const { width, height } = eye;
  const out = [];
  const v = new Vector4();
  for (const obj of objects) {
    const world = worldMatrix(doc, obj);
    const all = new Matrix4().multiplyMatrices(eye.matrix, world);
    const size = Math.max(...[0, 1, 2].map((k) => Math.hypot(...world.elements.slice(k * 4, k * 4 + 3))));
    // How many pixels a length is at a place: from the rows of the projection, its y one, and how deep the place lies.
    const e = eye.matrix.elements;
    const rise = Math.hypot(e[1], e[5], e[9]);
    const deform = strokeDeformer(doc, obj, frame);
    const layers = [];
    for (const layer of obj.data.layers ?? []) {
      if (layerHidden(obj.data, layer)) continue;
      const shown = applyGPModifiers(obj.data, layer, strokesAt(layer, frame), frame, deform);
      const shapes = [];
      const tinted = (c) => (layer.tintFactor && c ? mixedColor([[...(layer.tintColor ?? [0, 0, 0]), layer.tintFactor]], c) : c);
      for (let s of shown.strokes) {
        const look = s.material == null ? null : materialStyle(getMaterial(doc, (obj.materials ?? [])[s.material]));
        if (look?.hide) continue;
        if (stroke_sample > 0 && s.points.length > 1) s = evenly(s, Math.max(2, Math.round(lengthsOf(s.points, s.cyclic).at(-1) / stroke_sample) + 1));
        let behind = false;
        const radii = [];
        const points = s.points.map((p, i) => { v.set(p[0], p[1], p[2], 1).applyMatrix4(all); if (v.w <= 1e-6) behind = true; radii.push(Math.max(0, radiusAt(s, i) + (layer.radiusOffset ?? 0)) *(layer.thickness ?? 1) * size * rise * (height / 2) / Math.max(1e-6, v.w)); return [(v.x / v.w * 0.5 + 0.5) * width, (0.5 - v.y / v.w * 0.5) * height]; });
        if (behind || !points.length) continue;
        const strong = s.points.reduce((sum, _, i) => sum + strengthAt(s, i), 0) / s.points.length;
        const opacity = shown.opacity ?? layer.opacity ?? 1;
        if (use_fill && points.length > 2 && (look ? look.showFill : s.area || layer.fill)) shapes.push({ kind: 'fill', points, closed: true, color: tinted(mixedColor(s.fillTint && [s.fillTint], look?.fillColor ?? s.fillColor ?? shown.fillColor)), alpha: (look?.fillAlpha ?? 1) * opacity * (s.fillOpacity ?? 1) });
        if (look ? look.showStroke : !s.area) shapes.push({ kind: 'line', points, radii, closed: Boolean(s.cyclic), color: tinted(mixedColor(s.colors, look?.color ?? shown.color)), alpha: (look?.alpha ?? 1) * strong * opacity });
      }
      if (shapes.length) layers.push({ name: layer.name, shapes });
    }
    out.push({ name: obj.name, layers });
  }
  return out;
}
/** Painted points tint their stroke: what they come to on average. */
function mixedColor(colors, base) {
  if (!colors?.length) return base;
  const sum = [0, 0, 0];
  for (const c of colors) { const a = c[3] ?? 1; for (let k = 0; k < 3; k++) sum[k] += c[k] * a + (base?.[k] ?? 0) * (1 - a); }
  return sum.map((x) => x / colors.length);
}
/** The outline of a line whose width changes along it, round at both ends. */
export function outlineOf(points, radii, closed = false) {
  const pts = [];
  const r = [];
  points.forEach((p, i) => { if (!pts.length || Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) > 1e-4) { pts.push(p); r.push(radii[i]); } });
  if (closed && pts.length > 2) { pts.push(pts[0]); r.push(r[0]); }
  if (pts.length < 2) return Array.from({ length: 12 }, (_, i) => [pts[0][0] + r[0] * Math.cos(i * Math.PI / 6), pts[0][1] + r[0] * Math.sin(i * Math.PI / 6)]);
  const way = pts.map((_, i) => { const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]]; return Math.atan2(b[1] - a[1], b[0] - a[0]); });
  const at = (i, angle) => [pts[i][0] + r[i] * Math.cos(angle), pts[i][1] + r[i] * Math.sin(angle)];
  const last = pts.length - 1;
  const cap = (i, from) => Array.from({ length: 7 }, (_, k) => at(i, from - (k + 1) * Math.PI / 8));
  return [...pts.map((_, i) => at(i, way[i] + Math.PI / 2)), ...cap(last, way[last] + Math.PI / 2), ...pts.map((_, i) => at(last - i, way[last - i] - Math.PI / 2)), ...cap(0, way[0] - Math.PI / 2)];
}
const even = (radii) => radii.reduce((a, b) => a + b, 0) / radii.length;
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const list2 = (points) => points.map((p) => `${n2(p[0])},${n2(p[1])}`).join(' ');

/** One frame as an SVG file. `clip` cuts off what lies outside the picture. */
export function writeSVG(page, { width, height, use_uniform_width = false, clip = false }) {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${n2(width)}px" height="${n2(height)}px" viewBox="0 0 ${n2(width)} ${n2(height)}">`];
  if (clip) out.push(`<clipPath id="clip-path"><rect x="0" y="0" width="${n2(width)}" height="${n2(height)}"/></clipPath>`);
  for (const o of page) {
    out.push(`<g id="${xml(o.name)}"${clip ? ' clip-path="url(#clip-path)"' : ''}>`);
    for (const l of o.layers) {
      out.push(`<g id="${xml(l.name)}">`);
      for (const s of l.shapes) {
        const solid = s.kind === 'fill' || !use_uniform_width;
        const shape = s.kind === 'fill' ? s.points : solid ? outlineOf(s.points, s.radii, s.closed) : s.points;
        out.push(solid ? `<polygon fill="${hex(s.color)}" fill-opacity="${n2(s.alpha)}" stroke="none" points="${list2(shape)}"/>`
          : `<${s.closed ? 'polygon' : 'polyline'} fill="none" stroke="${hex(s.color)}" stroke-opacity="${n2(s.alpha)}" stroke-width="${n2(even(s.radii) * 2)}" stroke-linecap="round" stroke-linejoin="round" points="${list2(shape)}"/>`);
      }
      out.push('</g>');
    }
    out.push('</g>');
  }
  return `${out.join('\n')}\n</svg>\n`;
}

/** The pages as a PDF file, one for each frame. */
export function writePDF(pages, { width, height, use_uniform_width = false }) {
  const objects = [null, null];
  const add = (text) => { objects.push(text); return objects.length; };
  const f = (x) => Number(x.toFixed(3)).toString();
  const rgb = (c) => c.slice(0, 3).map((x) => f(toSrgb(x) / 255)).join(' ');
  const kids = pages.map((page) => {
    const alphas = new Map();
    const out = ['1 J 1 j'];
    const path = (points, closed) => `${points.map((p, i) => `${f(p[0])} ${f(height - p[1])} ${i ? 'l' : 'm'}`).join(' ')}${closed ? ' h' : ''}`;
    for (const s of page.flatMap((o) => o.layers.flatMap((l) => l.shapes))) {
      const a = n2(s.alpha);
      if (!alphas.has(a)) alphas.set(a, `G${alphas.size}`);
      out.push(`/${alphas.get(a)} gs`);
      if (s.kind === 'fill') out.push(`${rgb(s.color)} rg ${path(s.points, true)} f*`);
      else if (use_uniform_width) out.push(`${rgb(s.color)} RG ${f(even(s.radii) * 2)} w ${path(s.points, s.closed)} S`);
      else out.push(`${rgb(s.color)} rg ${path(outlineOf(s.points, s.radii, s.closed), true)} f`);
    }
    const body = out.join('\n');
    const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    const states = [...alphas].map(([a, n]) => `/${n} << /ca ${a} /CA ${a} >>`).join(' ');
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(width)} ${f(height)}] /Contents ${content} 0 R /Resources << /ExtGState << ${states} >> >> >>`);
  });
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let text = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const here = text.length; text += `${i + 1} 0 obj\n${o}\nendobj\n`; return here; });
  const start = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

// ─────────────── SVG into a drawing
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const styleOf = (node, above) => {
  const own = { ...above };
  const css = Object.fromEntries(String(node.attrs.style ?? '').split(';').map((x) => x.split(':').map((y) => y.trim())).filter((x) => x.length === 2));
  for (const k of ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'display']) { const v = css[k] ?? node.attrs[k]; if (v == null || v === 'inherit') continue; own[k] = k === 'opacity' ? Number(v) * (above.opacity ?? 1) : v; }
  return own;
};
const MM = { px: 25.4 / 96, pt: 25.4 / 72, pc: 25.4 / 6, mm: 1, cm: 10, in: 25.4 };
/** From the file's own numbers to millimetres: its picture box laid into the size it says it has. */
function pageMatrix(a) {
  const size = (v) => { const m = /^\s*([\d.eE+-]+)\s*(px|pt|pc|mm|cm|in)?\s*$/.exec(String(v ?? '')); return m && Number(m[1]) > 0 ? Number(m[1]) * MM[m[2] ?? 'px'] : null; };
  const view = String(a.viewBox ?? '').trim().split(/[\s,]+/).map(Number);
  if (view.length !== 4 || !view.every(Number.isFinite) || !(view[2] > 0 && view[3] > 0)) return [MM.px, 0, 0, MM.px, 0, 0];
  const [w, h] = [size(a.width), size(a.height)];
  const [sx, sy] = [w ?? (h ? h / view[3] * view[2] : view[2] * MM.px), h ?? (w ? w / view[2] * view[3] : view[3] * MM.px)].map((x, i) => x / view[i + 2]);
  const k = Math.min(sx, sy);
  return /none/.test(a.preserveAspectRatio ?? '') ? [sx, 0, 0, sy, 0, 0] : [k, 0, 0, k, 0, 0];
}
/**
 * The strokes of an SVG file: [{ points: [[x, y]], cyclic, fill: linear colour or null, stroke: colour or null, width, alpha, fillAlpha, name }], y up, in
 * millimetres (96 of the file's pixels an inch), the middle of everything drawn, its lines' width too, in the middle. `resolution` is how many straight pieces a bend is made of.
 */
export function readDrawing(text, { resolution = 10 } = {}) {
  const root = parseXML(text);
  const svg = root.tag === 'svg' ? root : (root.children ?? []).find((c) => c.tag === 'svg') ?? root;
  const out = [];
  const ids = new Map();
  const index = (node) => { if (node.attrs?.id) ids.set(node.attrs.id, node); (node.children ?? []).forEach(index); };
  index(svg);
  let count = 0;
  const walk = (node, matrix, above, name, depth = 0) => {
    if (!node.attrs || depth > 24 || ['defs', 'clipPath', 'mask', 'symbol', 'pattern', 'metadata', 'title', 'style'].includes(node.tag)) return;
    const look = styleOf(node, above);
    if (look.display === 'none') return;
    let m = node.attrs.transform ? mul(matrix, parseTransform(node.attrs.transform)) : matrix;
    if (node.tag === 'use') { const to = ids.get(String(node.attrs['xlink:href'] ?? node.attrs.href ?? '').slice(1)); m = mul(m, [1, 0, 0, 1, Number(node.attrs.x ?? 0), Number(node.attrs.y ?? 0)]); if (to) walk(to.tag === 'symbol' ? { ...to, tag: 'g' } : to, m, look, name, depth + 1); return; }
    const lines = drawnLengths(node, resolution);
    if (lines) {
      // Named by itself, by the group it is in, or by its number.
      const called = node.attrs.id ?? name ?? `Layer_${String(count).padStart(3, '0')}`;
      count++;
      const color = (v, def) => { const x = v ?? def; return !x || x === 'none' || x === 'transparent' ? null : svgColor(x.startsWith('url') ? '#808080' : x) ?? [0, 0, 0]; };
      const fill = node.tag === 'line' ? null : color(look.fill, '#000');
      const stroke = color(look.stroke, null);
      const size = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      const strong = Number(look.opacity ?? 1);
      for (const l of lines) if (l.points.length && (fill || stroke)) out.push({ name: called, points: l.points.map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]), cyclic: l.closed, fill, stroke, width: Number.parseFloat(look['stroke-width'] ?? 1) * size, alpha: strong * Number(look['stroke-opacity'] ?? 1), fillAlpha: strong * Number(look['fill-opacity'] ?? 1) });
    }
    for (const c of node.children ?? []) walk(c, m, look, node.tag === 'g' && node.attrs.id ? node.attrs.id : name, depth + 1);
  };
  walk({ ...svg, tag: 'g', attrs: { ...svg.attrs, id: undefined } }, pageMatrix(svg.attrs ?? {}), {}, null);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of out) for (const [x, y] of s.points) { const r = s.width / 2; box[0] = Math.min(box[0], x - r); box[1] = Math.min(box[1], y - r); box[2] = Math.max(box[2], x + r); box[3] = Math.max(box[3], y + r); }
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  for (const s of out) s.points = s.points.map(([x, y]) => [x - cx, cy - y]);
  return out;
}
/**
 * Those strokes as a drawing's data and the materials it needs: { data, materials: [{ name, gp }] }: one for fills, one for lines, one for both; the colours are the strokes' own.
 * A millimetre of the file is a thousandth of `scale` metres; the drawing stands up, facing front.
 */
export function drawingOf(list, { scale = 10, unit = 1 } = {}) {
  const k = scale * unit * 0.001;
  const layers = new Map();
  for (const s of list) {
    if (!layers.has(s.name)) layers.set(s.name, { name: s.name, hide: false, color: [0, 0, 0], strokes: [] });
    layers.get(s.name).strokes.push({
      points: s.points.map(([x, y]) => [x * k, 0, y * k]), width: Math.max(0.01, s.width * k * 100), cyclic: s.cyclic, material: s.stroke ? (s.fill ? 2 : 1) : 0,
      ...(s.stroke ? { colors: s.points.map(() => [...s.stroke.slice(0, 3), 1]), ...(s.alpha < 1 ? { strength: s.points.map(() => s.alpha) } : {}) } : {}), ...(s.fill ? { fillTint: [...s.fill.slice(0, 3), 1], ...(s.fillAlpha < 1 ? { fillOpacity: s.fillAlpha } : {}) } : {}),
    });
  }
  return { data: { layers: layers.size ? [...layers.values()] : [{ name: 'Layer', hide: false, color: [0, 0, 0], strokes: [] }], activeLayer: 0 }, materials: [['Fill', false, true], ['Stroke', true, false], ['Both', true, true]].map(([n, showStroke, showFill]) => ({ name: n, gp: { showStroke, color: [0, 0, 0], alpha: 1, showFill, fillColor: [0.5, 0.5, 0.5], fillAlpha: 1 } })) };
}
/** The drawings a picture is made of: the active one, the selected ones, or all that are seen. */
export const drawingsOf = (doc, kind = 'ACTIVE') => doc.objects.filter((o) => o.type === 'GPENCIL' && o.data?.layers && (kind === 'ACTIVE' ? o.id === doc.activeId : kind === 'SELECTED' ? doc.selected.includes(o.id) && isVisible(doc, o) : isVisible(doc, o)));
