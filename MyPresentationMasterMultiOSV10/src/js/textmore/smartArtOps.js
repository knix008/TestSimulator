// Package textmore — SmartArt Design / Format editing (DOM-free, unit-tested). The extras package
// builds a SmartArt group from nodes (extras/smartArt.js: buildSmartArt, smartArtNodes); here the
// nodes are edited and the graphic is laid out again with its options kept:
//   smartArt.colors  colour scheme id (SA_COLORS)       smartArt.style  SmartArt Style id (SA_STYLES)
//   smartArt.rtl     Right to Left                      smartArt.assist node indexes that are assistants
// Node edits: addNode(nodes, i, where) where = after | before | above | below | assistant,
// promoteNode, demoteNode, moveNode(±1), deleteNode. relayout(g, nodes, opts) → the new group.
import { buildSmartArt, smartArtNodes, saLayout, SA_LAYOUTS, isSmartArt } from '../extras/smartArt.js';
import { walkElements } from '../core/model.js';
import { deepClone } from '../core/util.js';

export { SA_LAYOUTS, isSmartArt, smartArtNodes };

const ACC = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
/** Change Colors gallery: [id, fill(i, n) → color, line, text]. */
export const SA_COLORS = [
  { id: 'colorful1', group: 'colorful', ko: '색상형 - 강조색', en: 'Colorful - Accent Colors', fill: (i) => `theme:${ACC[i % 6]}` },
  { id: 'colorful2', group: 'colorful', ko: '색상형 범위 - 강조색 2~3', en: 'Colorful Range - Accent Colors 2 to 3', fill: (i) => `theme:${ACC[1 + (i % 2)]}` },
  { id: 'colorful3', group: 'colorful', ko: '색상형 범위 - 강조색 4~5', en: 'Colorful Range - Accent Colors 4 to 5', fill: (i) => `theme:${ACC[3 + (i % 2)]}` },
  { id: 'colorful4', group: 'colorful', ko: '색상형 범위 - 강조색 5~6', en: 'Colorful Range - Accent Colors 5 to 6', fill: (i) => `theme:${ACC[4 + (i % 2)]}` },
  ...ACC.map((a, k) => ({ id: a, group: 'accent', ko: `강조 ${k + 1}`, en: `Accent ${k + 1}`, fill: () => `theme:${a}` })),
  ...ACC.map((a, k) => ({ id: `${a}Outline`, group: 'outline', ko: `윤곽선 - 강조 ${k + 1}`, en: `Outline - Accent ${k + 1}`, fill: () => '#ffffff', line: `theme:${a}`, text: `theme:${a}` })),
  { id: 'dark', group: 'primary', ko: '어두운 색 1 윤곽선', en: 'Dark 1 Outline', fill: () => 'theme:text', text: 'theme:bg' },
  { id: 'light', group: 'primary', ko: '밝은 색', en: 'Light', fill: () => 'theme:bg', line: 'theme:text', text: 'theme:text' },
];
/** SmartArt Styles gallery. */
export const SA_STYLES = [
  { id: 'simple', ko: '단순형 채우기', en: 'Simple Fill', apply: (e) => { e.line = { ...(e.line || {}), color: '#ffffff', width: 1.5 }; } },
  { id: 'white', ko: '흰색 윤곽선', en: 'White Outline', apply: (e) => { e.line = { ...(e.line || {}), color: '#ffffff', width: 3 }; } },
  { id: 'subtle', ko: '미세 효과', en: 'Subtle Effect', apply: (e) => { e.shadow = { kind: 'outer', color: '#00000040', blur: 4, dx: 0, dy: 2 }; } },
  { id: 'moderate', ko: '보통 효과', en: 'Moderate Effect', apply: (e) => { e.shadow = { kind: 'outer', color: '#00000066', blur: 8, dx: 0, dy: 4 }; } },
  { id: 'intense', ko: '강한 효과', en: 'Intense Effect', apply: (e) => { e.shadow = { kind: 'outer', color: '#00000088', blur: 12, dx: 0, dy: 6 }; e.line = { ...(e.line || {}), color: '#ffffff', width: 2.5 }; } },
  { id: 'polished', ko: '광택', en: 'Polished', apply: (e) => { e.format3d = { bevel: { kind: 'circle', w: 6, h: 6 }, bevelB: null, depth: null, contour: null, material: 'plastic', lighting: 'threePt', lightAngle: 0 }; e.shadow = { kind: 'outer', color: '#00000055', blur: 6, dx: 0, dy: 3 }; } },
  { id: 'inset', ko: '안쪽 그림자', en: 'Inset', apply: (e) => { e.shadow = { kind: 'inner', color: '#00000066', blur: 8, dx: 2, dy: 3 }; } },
  { id: 'cartoon', ko: '만화', en: 'Cartoon', apply: (e) => { e.line = { ...(e.line || {}), color: '#1f2937', width: 3 }; e.shadow = { kind: 'outer', color: '#1f2937ff', blur: 0, dx: 4, dy: 4 }; } },
  { id: 'bevel', ko: '경사', en: 'Bevel', apply: (e) => { e.format3d = { bevel: { kind: 'angle', w: 8, h: 8 }, bevelB: null, depth: null, contour: null, material: 'matte', lighting: 'balanced', lightAngle: 0 }; } },
  { id: 'glow', ko: '네온', en: 'Glow', apply: (e) => { e.glow = { color: '#f59e0b99', size: 8 }; } },
];

// ───────────── nodes ─────────────

export function subtreeEnd(nodes, i) {
  let j = i + 1;
  while (j < nodes.length && nodes[j].level > nodes[i].level) j++;
  return j;
}
const blank = (level) => ({ text: '', level });

/** Add Shape: returns { nodes, index } (the new node's index). */
export function addNode(nodes, i, where = 'after') {
  const n = nodes.map((x) => ({ ...x }));
  if (!n.length) return { nodes: [blank(0)], index: 0 };
  const cur = n[i] || n.at(-1);
  i = n.indexOf(cur);
  const L = cur.level;
  let at;
  switch (where) {
    case 'before': at = i; n.splice(at, 0, blank(L)); break;
    case 'above':
      at = i;
      for (let k = i, end = subtreeEnd(n, i); k < end; k++) n[k].level = Math.min(8, n[k].level + 1);
      n.splice(at, 0, blank(L));
      break;
    case 'below': at = subtreeEnd(n, i); n.splice(at, 0, blank(Math.min(8, L + 1))); break;
    case 'assistant': at = i + 1; n.splice(at, 0, { ...blank(Math.min(8, L + 1)), assistant: true }); break;
    default: at = subtreeEnd(n, i); n.splice(at, 0, blank(L));
  }
  return { nodes: n, index: at };
}
export function promoteNode(nodes, i) {
  const n = nodes.map((x) => ({ ...x }));
  if (!n[i] || n[i].level === 0) return { nodes: n, index: i };
  const end = subtreeEnd(n, i);
  for (let k = i; k < end; k++) n[k].level = Math.max(0, n[k].level - 1);
  return { nodes: n, index: i };
}
export function demoteNode(nodes, i) {
  const n = nodes.map((x) => ({ ...x }));
  if (!n[i] || i === 0 || n[i - 1].level < n[i].level) return { nodes: n, index: i };
  const end = subtreeEnd(n, i);
  for (let k = i; k < end; k++) n[k].level = Math.min(8, n[k].level + 1);
  return { nodes: n, index: i };
}
/** Move Up / Move Down: the node with its subtree trades places with its sibling. */
export function moveNode(nodes, i, dir) {
  const n = nodes.map((x) => ({ ...x }));
  const cur = n[i];
  if (!cur) return { nodes: n, index: i };
  const end = subtreeEnd(n, i);
  if (dir < 0) {
    let p = i - 1;
    while (p >= 0 && n[p].level > cur.level) p--;
    if (p < 0 || n[p].level !== cur.level) return { nodes: n, index: i };
    const block = n.splice(i, end - i);
    n.splice(p, 0, ...block);
    return { nodes: n, index: p };
  }
  if (end >= n.length || n[end].level !== cur.level) return { nodes: n, index: i };
  const nEnd = subtreeEnd(n, end);
  const block = n.splice(i, end - i);
  const at = nEnd - block.length;
  n.splice(at, 0, ...block);
  return { nodes: n, index: at };
}
export function deleteNode(nodes, i) {
  const n = nodes.map((x) => ({ ...x }));
  if (!n[i]) return { nodes: n, index: i };
  const end = subtreeEnd(n, i);
  // the children move up one level (PowerPoint keeps them)
  for (let k = i + 1; k < end; k++) n[k].level = Math.max(n[i].level, n[k].level - 1);
  n.splice(i, 1);
  return { nodes: n, index: Math.max(0, Math.min(i, n.length - 1)) };
}

/** The SmartArt's nodes with their assistant marks. */
export function nodesOf(g) {
  const nodes = smartArtNodes(g).map((x) => ({ text: x.text, level: x.level }));
  for (const k of g.smartArt?.assist || []) if (nodes[k]) nodes[k].assistant = true;
  return nodes;
}

/** Index of the node an item shape of the group stands for (saItem = the node's index at build time). */
export function nodeIndexOfShape(g, shape) {
  if (!shape || shape.saItem == null) return -1;
  const tagged = (g.children || []).filter((c) => c.saItem != null && c.text?.paragraphs).sort((a, b) => a.saItem - b.saItem);
  if (!tagged.length) return -1;
  const hier = g.smartArt?.kind === 'hierarchy';
  let idx = 0;
  const text = (p) => (p?.runs || []).map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
  for (const s of tagged) {
    if (s === shape || s.id === shape.id) return idx;
    idx += 1;
    if (!hier) {
      idx += s.text.paragraphs.slice(1).filter((p) => text(p)).length;
      const box = (g.children || []).find((c) => c.saChildren === s.saItem && c.text?.paragraphs);
      if (box) idx += box.text.paragraphs.filter((p) => text(p)).length;
    } else idx += s.text.paragraphs.slice(1).filter((p) => text(p)).length;
  }
  return -1;
}

/** Lay the graphic out again from nodes, keeping its layout, colours, style, direction and assistants. */
export function relayout(g, nodes, { variant, colors, style, rtl, reset = false } = {}) {
  const sa = g.smartArt || {};
  const lay = saLayout(variant || sa.variant || sa.kind || (g.name || '').replace(/^SmartArt\s*/, '') || 'list');
  const list = nodes.length ? nodes : [{ text: ' ', level: 0 }];
  const ng = buildSmartArt(lay.id, list.map((x) => ({ text: x.text || ' ', level: x.level, assistant: !!x.assistant })), { x: g.x, y: g.y, w: g.w, h: g.h });
  ng.id = g.id;
  for (const k of ['name', 'rot', 'opacity', 'alt', 'locked', 'hidden', 'link']) if (g[k] !== undefined && !(k === 'name' && /^SmartArt\b/.test(g.name || ''))) ng[k] = deepClone(g[k]);
  const opts = reset ? {} : { colors: colors ?? sa.colors ?? null, style: style ?? sa.style ?? null, rtl: rtl ?? !!sa.rtl };
  ng.smartArt.colors = opts.colors || null;
  ng.smartArt.style = opts.style || null;
  ng.smartArt.rtl = !!opts.rtl;
  ng.smartArt.assist = reset ? [] : list.map((x, i) => (x.assistant ? i : -1)).filter((i) => i >= 0);
  decorate(ng);
  return ng;
}

/** Colours, style, assistants and direction drawn onto the built shapes. */
export function decorate(g) {
  const sa = g.smartArt || {};
  const items = (g.children || []).filter((c) => c.saItem != null).sort((a, b) => a.saItem - b.saItem);
  const scheme = SA_COLORS.find((c) => c.id === sa.colors);
  if (scheme) {
    items.forEach((e, i) => {
      e.fill = { type: 'solid', color: scheme.fill(i, items.length) };
      if (scheme.line) e.line = { ...(e.line || {}), color: scheme.line, width: 2 };
      if (scheme.text && e.text) for (const p of e.text.paragraphs) for (const r of p.runs) r.color = scheme.text;
    });
  }
  const st = SA_STYLES.find((s) => s.id === sa.style);
  if (st) for (const e of items) st.apply(e);
  // package limits: hierarchy layouts place assistants themselves (beside the parent); other layouts mark them
  for (const k of sa.kind === 'hierarchy' ? [] : sa.assist || []) {
    const e = items.find((x) => x.saItem === k);
    if (e) { e.line = { ...(e.line || {}), dash: 'dash', width: Math.max(1.5, e.line?.width || 0) }; const dw = e.w * 0.15; e.x += dw; e.w -= dw * 2; e.saAssistant = true; }
  }
  if (sa.rtl) {
    const X = g.x, W = g.w;
    walkElements(g.children, (e) => { e.x = X + W - (e.x - X) - e.w; if (e.type === 'line' || e.shape === 'rightArrow' || e.shape === 'leftArrow' || e.shape === 'chevron' || e.shape === 'homePlate') e.flipH = !e.flipH; });
  }
  return g;
}
