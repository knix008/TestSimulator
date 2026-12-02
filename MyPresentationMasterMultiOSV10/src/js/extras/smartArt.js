// Package extras — SmartArt from bulleted text and back (DOM-free, testable in Node):
//   nodesFromText(textBody)            → [{ text, level }] (nested bullet levels, normalised)
//   buildSmartArt(layout, nodes, box)  → a SmartArt group element (shapes + connectors)
//   smartArtNodes(group)               → the nodes of a SmartArt group (smartArt.items/levels, else its texts)
//   smartArtToTextElement(group)       → a bulleted text box (Convert to Text)
//   smartArtToShapes(group)            → the group's shapes, ungrouped and no longer SmartArt
// Hierarchy layouts make every bullet level a tree level; the other layouts draw the top-level
// bullets as shapes and put the deeper levels inside them as bullets (as PowerPoint does).
import { makeElement, textBody, paragraph, walkElements } from '../core/model.js';
import { boundsOf, deepClone, uid } from '../core/util.js';

/** The Convert to SmartArt gallery. `kind` is the model / PPTX kind; `ooxml` the built-in layout. */
export const SA_LAYOUTS = [
  { id: 'verticalBullet', kind: 'list', ooxml: 'vList2', ko: '세로 글머리 기호 목록', en: 'Vertical Bullet List' },
  { id: 'blockList', kind: 'list', ooxml: 'default', ko: '기본 블록 목록', en: 'Basic Block List' },
  { id: 'horizontalBullet', kind: 'list', ooxml: 'hList1', ko: '가로 글머리 기호 목록', en: 'Horizontal Bullet List' },
  { id: 'basicProcess', kind: 'process', ooxml: 'process1', ko: '기본 프로세스', en: 'Basic Process' },
  { id: 'chevron', kind: 'process', ooxml: 'chevron1', ko: '기본 갈매기형 수장 프로세스', en: 'Basic Chevron Process' },
  { id: 'stepDown', kind: 'process', ooxml: 'StepDownProcess', ko: '단계 내려가기 프로세스', en: 'Step Down Process' },
  { id: 'basicCycle', kind: 'cycle', ooxml: 'cycle1', ko: '기본 주기형', en: 'Basic Cycle' },
  { id: 'orgChart', kind: 'hierarchy', ooxml: 'hierarchy1', ko: '계층 구조', en: 'Hierarchy' },
  { id: 'horizontalHierarchy', kind: 'hierarchy', ooxml: 'hierarchy2', ko: '가로 계층 구조', en: 'Horizontal Hierarchy' },
  { id: 'basicPyramid', kind: 'pyramid', ooxml: 'pyramid1', ko: '기본 피라미드형', en: 'Basic Pyramid' },
  { id: 'basicMatrix', kind: 'matrix', ooxml: 'matrix3', ko: '기본 행렬형', en: 'Basic Matrix' },
  { id: 'basicVenn', kind: 'venn', ooxml: 'venn1', ko: '기본 벤형', en: 'Basic Venn' },
  { id: 'basicTimeline', kind: 'timeline', ooxml: 'hProcess11', ko: '기본 시간 표시 막대', en: 'Basic Timeline' },
];
export const saLayout = (id) => SA_LAYOUTS.find((l) => l.id === id) || SA_LAYOUTS.find((l) => l.kind === id) || SA_LAYOUTS[0];
const ACC = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
const LINE = (w = 2) => ({ color: '#9ca3af', width: w, dash: 'solid', head: 'none', tail: 'none' });

/** Paragraphs → nodes: non-empty paragraphs, levels made consecutive (no jumps, top = 0). */
export function nodesFromText(tb) {
  const raw = (tb?.paragraphs || []).map((p) => ({ text: p.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim(), level: Math.max(0, Math.min(8, p.level || 0)) })).filter((n) => n.text);
  if (!raw.length) return [];
  const min = Math.min(...raw.map((n) => n.level));
  const out = [];
  for (const n of raw) {
    const prev = out.at(-1);
    let lv = n.level - min;
    if (!prev) lv = 0; else if (lv > prev.level + 1) lv = prev.level + 1;
    out.push({ text: n.text, level: lv });
  }
  return out;
}

/** Top-level nodes with their descendants: [{ text, level: 0, children: [{ text, level }] }]. */
export function topGroups(nodes) {
  const g = [];
  for (const n of nodes) {
    if (n.level === 0 || !g.length) g.push({ text: n.text, level: 0, children: [], index: nodes.indexOf(n) });
    else g.at(-1).children.push({ text: n.text, level: n.level - 1 });
  }
  return g;
}

/** A tree of all nodes (hierarchy layouts). Several top-level nodes → several roots. */
export function nodeTree(nodes) {
  const roots = [], stack = [];
  nodes.forEach((n, index) => {
    const t = { text: n.text, level: n.level, children: [], index, assistant: !!n.assistant };   // package limits: assistant
    while (stack.length && stack.at(-1).level >= n.level) stack.pop();
    (stack.length ? stack.at(-1).children : roots).push(t);
    stack.push(t);
  });
  return roots;
}

const fontFor = (n, base = 24) => Math.max(10, Math.round(base * (n <= 2 ? 1 : n <= 4 ? 0.8 : n <= 6 ? 0.66 : 0.55)));

/** A shape whose text is the node (first paragraph) and its children (bullets). */
function nodeShape(x, y, w, h, grp, i, { shape = 'roundRect', size = 20, fill = null, textColor = '#ffffff', align = 'center', childBox = false } = {}) {
  const paras = [paragraph(grp.text, { align: grp.children?.length && !childBox ? 'left' : align }, { color: textColor, size, b: true })];
  if (!childBox) for (const c of grp.children || []) paras.push(paragraph(c.text, { align: 'left', level: Math.min(8, c.level + 1), bullet: { type: 'char', char: '•' } }, { color: textColor, size: Math.round(size * 0.75) }));
  return makeElement('shape', { x, y, w, h, shape, name: grp.text, saItem: grp.index ?? i, fill: fill || { type: 'solid', color: `theme:${ACC[i % 6]}` }, line: { color: '#ffffff', width: 1.5, dash: 'solid', head: 'none', tail: 'none' }, text: textBody(paras, { vAlign: grp.children?.length && !childBox ? 'top' : 'middle', autofit: 'shrink', inset: { l: 10, t: 6, r: 10, b: 6 } }) });
}
function bulletBox(x, y, w, h, kids, color = 'theme:text', size = 16, parent = null) {
  const paras = kids.length ? kids.map((c) => paragraph(c.text, { align: 'left', level: Math.min(8, c.level), bullet: { type: 'char', char: '•' } }, { color, size })) : [paragraph('', { align: 'left' }, { color, size })];
  return makeElement('shape', { x, y, w, h, shape: 'rect', name: '', ...(parent != null ? { saChildren: parent } : {}), fill: { type: 'solid', color: '#94a3b81f' }, line: { color: '#94a3b8', width: 1, dash: 'solid', head: 'none', tail: 'none' }, text: textBody(paras, { vAlign: 'top', autofit: 'shrink', inset: { l: 12, t: 8, r: 10, b: 6 } }) });
}

/** An elbow connector from (x1, y1) to (x2, y2) (vertical: down then across then down). */
function connector(x1, y1, x2, y2, horizontal = false) {
  const el = makeElement('line', { lineKind: 'elbow', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), line: LINE(2), name: '' });
  if (x2 < x1) el.flipH = true;
  if (y2 < y1) el.flipV = true;
  if (horizontal) el.connector = null;
  return el;
}

/**
 * Lay out `nodes` with a gallery layout in `box` ({ x, y, w, h }) → group element (children first
 * the item shapes in item order, then connectors / decoration), with
 * smartArt = { kind, variant, items, levels, layout }.
 */
export function buildSmartArt(layoutId, nodes, box) {
  const L = saLayout(layoutId);
  const list = nodes.length ? nodes : [{ text: ' ', level: 0 }];
  const { x: X, y: Y, w: W, h: H } = box;
  const shapes = [], deco = [];
  const groups = topGroups(list);
  const n = groups.length;
  const size = fontFor(n, 24);
  switch (L.id) {
    case 'verticalBullet': {
      const gap = 10;
      const weights = groups.map((g) => 1 + g.children.length * 0.7);
      const tot = weights.reduce((a, b) => a + b, 0);
      let y = Y;
      groups.forEach((g, i) => {
        const hh = ((H - gap * (n - 1)) * weights[i]) / tot;
        const head = Math.min(hh, Math.max(36, (H / n) * 0.45), g.children.length ? hh * 0.42 : hh);
        shapes.push(nodeShape(X, y, W, head, { ...g, children: [] }, i, { size, align: 'left' }));
        if (g.children.length) deco.push(bulletBox(X + 18, y + head, W - 18, hh - head, g.children, 'theme:text', Math.round(size * 0.72), g.index));
        y += hh + gap;
      });
      break;
    }
    case 'horizontalBullet': {
      const gap = 14, w = (W - gap * (n - 1)) / n, head = Math.min(70, H * 0.22);
      groups.forEach((g, i) => {
        shapes.push(nodeShape(X + i * (w + gap), Y, w, head, { ...g, children: [] }, i, { size, shape: 'rect' }));
        deco.push(bulletBox(X + i * (w + gap), Y + head, w, H - head, g.children, 'theme:text', Math.round(size * 0.72), g.index));
      });
      break;
    }
    case 'blockList': {
      const cols = n <= 3 ? n : n <= 4 ? 2 : n <= 6 ? 3 : Math.ceil(Math.sqrt(n * 1.6));
      const rows = Math.ceil(n / cols), gap = 14;
      const w = (W - gap * (cols - 1)) / cols, hh = Math.min((H - gap * (rows - 1)) / rows, w * 0.75);
      const y0 = Y + (H - (rows * hh + (rows - 1) * gap)) / 2;
      groups.forEach((g, i) => {
        const r = Math.floor(i / cols), c = i % cols, inRow = Math.min(cols, n - r * cols);
        const x0 = X + (W - (inRow * w + (inRow - 1) * gap)) / 2;
        shapes.push(nodeShape(x0 + c * (w + gap), y0 + r * (hh + gap), w, hh, g, i, { size, shape: 'rect' }));
      });
      break;
    }
    case 'basicProcess': case 'chevron': {
      const chev = L.id === 'chevron';
      const gap = chev ? -W * 0.02 : Math.min(48, W * 0.05), w = (W - gap * (n - 1)) / n;
      const hh = Math.min(H, chev ? w * 0.42 : Math.max(w * 0.62, groups.some((g) => g.children.length) ? H * 0.7 : 0));
      const y = Y + (H - hh) / 2;
      groups.forEach((g, i) => {
        shapes.push(nodeShape(X + i * (w + gap), y, w, hh, g, i, { size, shape: chev ? 'chevron' : 'roundRect' }));
        if (!chev && i < n - 1) deco.push(makeElement('shape', { shape: 'rightArrow', name: '', x: X + i * (w + gap) + w + gap * 0.18, y: y + hh / 2 - gap * 0.3, w: gap * 0.64, h: gap * 0.6, fill: { type: 'solid', color: '#9ca3af' }, line: { color: '#9ca3af', width: 0, dash: 'solid', head: 'none', tail: 'none' }, text: null }));
      });
      break;
    }
    case 'stepDown': {
      const stepH = H / n, w = W * 0.42, dx = n > 1 ? (W - w) / (n - 1) : 0;
      groups.forEach((g, i) => {
        shapes.push(nodeShape(X + i * dx, Y + i * stepH, w, stepH * 0.8, g, i, { size, shape: 'roundRect' }));
        if (i < n - 1) deco.push(makeElement('shape', { shape: 'bentArrow', name: '', flipV: true, x: X + i * dx + 6, y: Y + i * stepH + stepH * 0.8, w: Math.min(dx, 40) + 10, h: stepH * 0.2 + 10, fill: { type: 'solid', color: '#9ca3af' }, line: LINE(0), text: null }));
      });
      break;
    }
    case 'basicCycle': {
      const r = Math.min(W, H) / 2 - Math.min(W, H) * 0.14, cx = X + W / 2, cy = Y + H / 2;
      const bw = Math.min(W * 0.3, (2 * Math.PI * r) / Math.max(3, n) * 0.85), bh = Math.min(bw * 0.62, H * 0.3);
      groups.forEach((g, i) => {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        shapes.push(nodeShape(cx + r * Math.cos(a) - bw / 2, cy + r * Math.sin(a) - bh / 2, bw, bh, g, i, { size: Math.round(size * 0.85), shape: 'ellipse' }));
      });
      deco.unshift(makeElement('shape', { shape: 'circularArrow', name: '', x: cx - r, y: cy - r, w: r * 2, h: r * 2, fill: { type: 'solid', color: '#cbd5e155' }, line: LINE(0), text: null }));
      break;
    }
    case 'orgChart': case 'horizontalHierarchy': {
      const horiz = L.id === 'horizontalHierarchy';
      const roots = nodeTree(list);
      // package limits: assistants (PowerPoint's `asst` nodes) sit one row below their parent, beside its
      // connector line; the parent's other children move one row further down
      const rowOf = new Map();
      const setRows = (t, r) => {
        rowOf.set(t, r);
        const hasA = t.children.some((c) => c.assistant);
        for (const c of t.children) setRows(c, r + 1 + (hasA && !c.assistant ? 1 : 0));
      };
      roots.forEach((t) => setRows(t, 0));
      const depth = Math.max(1, ...[...rowOf.values()].map((r) => r + 1));
      const slotKids = (t) => t.children.filter((c) => !c.assistant || c.children.length);
      // leaves get equal slots; parents centre over their children (childless assistants take no slot)
      const leaves = (t) => (slotKids(t).length ? slotKids(t).reduce((a, c) => a + leaves(c), 0) : 1);
      const totalLeaves = roots.reduce((a, t) => a + leaves(t), 0);
      const along = horiz ? H : W, across = horiz ? W : H;
      const slot = along / totalLeaves;
      const gapL = across * 0.12 / Math.max(1, depth - 1);
      const boxA = Math.min((across - gapL * (depth - 1)) / depth, horiz ? across * 0.3 : across * 0.28);
      const boxB = Math.min(slot * 0.86, horiz ? 120 : 220);
      const sz = fontFor(Math.max(n, totalLeaves), 22);
      const pos = new Map();
      let k = 0;
      const place = (t) => {
        let c;
        const kids = slotKids(t);
        if (kids.length) { const cs = kids.map(place); const regs = kids.filter((x) => !x.assistant).map((x) => pos.get(x)); c = regs.length ? (regs[0] + regs.at(-1)) / 2 : (cs[0] + cs.at(-1)) / 2; } else { c = (k + 0.5) * slot; k++; }
        pos.set(t, c);
        // childless assistants: alternately left / right of the parent's line (left first, as PowerPoint)
        let side = -1;
        for (const a of t.children.filter((x) => x.assistant && !x.children.length)) { pos.set(a, c + side * (boxB * 0.75 + 8)); side = -side; }
        return c;
      };
      roots.forEach(place);
      const rect = (t) => {
        const c = pos.get(t), d = rowOf.get(t) * (boxA + gapL);
        return horiz ? { x: X + d, y: Y + c - boxB / 2, w: boxA, h: boxB } : { x: X + c - boxB / 2, y: Y + d, w: boxB, h: boxA };
      };
      const straight = (x1, y1, x2, y2) => makeElement('line', { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), flipH: x2 < x1, line: LINE(2), name: '' });
      let idx = 0;
      const walk = (t) => {
        const r = rect(t);
        const sh = nodeShape(r.x, r.y, r.w, r.h, { text: t.text, children: [], index: t.index }, t.level === 0 ? idx++ : t.level, { size: sz, shape: 'roundRect' });
        if (t.assistant) sh.saAssistant = true;
        shapes.push(sh);
        for (const c of t.children) {
          const q = rect(c);
          if (c.assistant) {
            // down the parent's line to the assistant's middle, then across to its near side
            if (horiz) {
              const lx = r.x + r.w, ly = r.y + r.h / 2, my = q.x + q.w / 2, ey = q.y + q.h / 2 < ly ? q.y + q.h : q.y;
              deco.push(straight(lx, ly, my, ly), straight(my, ly, my, ey));
            } else {
              const lx = r.x + r.w / 2, ly = r.y + r.h, my = q.y + q.h / 2, ex = q.x + q.w / 2 < lx ? q.x + q.w : q.x;
              deco.push(straight(lx, ly, lx, my), straight(lx, my, ex, my));
            }
          } else deco.push(horiz ? connector(r.x + r.w, r.y + r.h / 2, q.x, q.y + q.h / 2, true) : connector(r.x + r.w / 2, r.y + r.h, q.x + q.w / 2, q.y));
          walk(c);
        }
      };
      roots.forEach(walk);
      break;
    }
    case 'basicPyramid': {
      const hh = H / n;
      const tri = makeElement('shape', { shape: 'triangle', name: '', x: X + W * 0.05, y: Y, w: W * 0.55, h: H, fill: { type: 'solid', color: 'theme:accent1' }, line: LINE(0), text: null });
      deco.push(tri);
      groups.forEach((g, i) => {
        shapes.push(nodeShape(X + W * 0.42, Y + i * hh + hh * 0.12, W * 0.58, hh * 0.76, g, i + 1, { size, shape: 'roundRect' }));
      });
      break;
    }
    case 'basicMatrix': {
      const cols = n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), gap = 12;
      const w = (W - gap * (cols - 1)) / cols, hh = (H - gap * (rows - 1)) / rows;
      groups.forEach((g, i) => shapes.push(nodeShape(X + (i % cols) * (w + gap), Y + Math.floor(i / cols) * (hh + gap), w, hh, g, i, { size, shape: 'roundRect' })));
      break;
    }
    case 'basicVenn': {
      const m = Math.min(n, 6), r = Math.min(H / 2, W / (m + 1)) * (m <= 3 ? 1 : 0.85);
      groups.slice(0, 6).forEach((g, i) => {
        const a = m === 1 ? 0 : -Math.PI / 2 + (i / m) * Math.PI * 2, d = m === 1 ? 0 : r * 0.62;
        const e = nodeShape(X + W / 2 + d * Math.cos(a) - r, Y + H / 2 + d * Math.sin(a) - r, r * 2, r * 2, g, i, { size, shape: 'ellipse' });
        e.opacity = 0.72;
        shapes.push(e);
      });
      groups.slice(6).forEach((g, i) => shapes.push(nodeShape(X + W - 160, Y + i * 40, 160, 36, g, i + 6, { size: 14, shape: 'roundRect' })));
      break;
    }
    case 'basicTimeline': default: {
      const mid = Y + H / 2, step = W / n;
      deco.push(makeElement('line', { name: '', x: X, y: mid, w: W, h: 0, line: { color: '#9ca3af', width: 4, dash: 'solid', head: 'none', tail: 'triangle' } }));
      groups.forEach((g, i) => {
        const cx = X + step * i + step / 2, up = i % 2 === 0;
        deco.push(makeElement('shape', { shape: 'ellipse', name: '', x: cx - 11, y: mid - 11, w: 22, h: 22, fill: { type: 'solid', color: `theme:${ACC[i % 6]}` }, line: { color: '#ffffff', width: 2, dash: 'solid', head: 'none', tail: 'none' }, text: null }));
        const bh = Math.min(H / 2 - 22, 46 + g.children.length * 26);
        shapes.push(nodeShape(cx - step / 2 + 6, up ? mid - 18 - bh : mid + 18, step - 12, bh, g, i, { size: Math.round(size * 0.85), shape: 'roundRect' }));
      });
      break;
    }
  }
  const children = [...shapes, ...deco];
  const bb = boundsOf(children);
  const items = list.map((x) => x.text), levels = list.map((x) => x.level);
  return makeElement('group', { ...bb, name: `SmartArt ${L.kind}`, children, smartArt: { kind: L.kind, variant: L.id, items, levels, layout: `urn:microsoft.com/office/officeart/2005/8/layout/${L.ooxml}` } });
}

/** Is this element a SmartArt graphic? */
export const isSmartArt = (e) => e?.type === 'group' && (!!e.smartArt || /^SmartArt\b/.test(e.name || ''));

const paraText = (p) => (p?.runs || []).map((r) => r.text).join('').replace(/\s+/g, ' ').trim();

/**
 * The nodes of a SmartArt group as they are now (the shapes' edited texts): item shapes carry
 * `saItem` (their item index), bullet boxes `saChildren` (the item they belong to). Older groups
 * (no tags) use smartArt.items / levels, else the texts of their shapes.
 */
export function smartArtNodes(g) {
  const sa = g.smartArt || {};
  const tagged = (g.children || []).filter((c) => c.saItem != null && c.text?.paragraphs).sort((a, b) => a.saItem - b.saItem);
  if (tagged.length) {
    const hier = sa.kind === 'hierarchy';
    const out = [];
    for (const s of tagged) {
      const lv = hier ? Math.max(0, Number(sa.levels?.[s.saItem]) || 0) : 0;
      const ps = s.text.paragraphs;
      out.push({ text: paraText(ps[0]) || ' ', level: lv });
      for (const p of ps.slice(1)) if (paraText(p)) out.push({ text: paraText(p), level: lv + Math.max(1, p.level || 1) });
      const box = (g.children || []).find((c) => c.saChildren === s.saItem && c.text?.paragraphs);
      if (box) for (const p of box.text.paragraphs) if (paraText(p)) out.push({ text: paraText(p), level: lv + 1 + Math.max(0, p.level || 0) });
    }
    return out;
  }
  if (sa.items?.length) return sa.items.map((text, i) => ({ text: String(text), level: Math.max(0, Number(sa.levels?.[i]) || 0) }));
  const out = [];
  walkElements(g.children, (c) => {
    if (!c.text?.paragraphs) return;
    c.text.paragraphs.forEach((p, i) => { const txt = paraText(p); if (txt) out.push({ text: txt, level: i === 0 ? 0 : Math.max(1, p.level || 1) }); });
  });
  return out;
}

/** Keep smartArt.items / levels in step with the edited shape texts (before a PowerPoint export). */
export function syncSmartArtItems(g) {
  if (!g.smartArt || !(g.children || []).some((c) => c.saItem != null)) return g;
  const nodes = smartArtNodes(g);
  g.smartArt.items = nodes.map((x) => x.text);
  g.smartArt.levels = nodes.map((x) => x.level);
  return g;
}

/** Convert to Text: a bulleted text box in the group's place. */
export function smartArtToTextElement(g) {
  const nodes = smartArtNodes(g);
  const paras = nodes.map((n) => paragraph(n.text, { align: 'left', level: n.level, bullet: { type: 'char', char: n.level ? '–' : '•' } }, { size: Math.max(14, 28 - n.level * 4), color: 'theme:text' }));
  return makeElement('text', { name: (g.name || '').replace(/^SmartArt\s*/, '') || 'Text', x: g.x, y: g.y, w: g.w, h: g.h, rot: g.rot || 0, text: textBody(paras.length ? paras : [paragraph('')], { autofit: 'shrink', vAlign: 'top' }) });
}

/** Convert to Shapes: copies of the group's children (new ids), free of the SmartArt marker. */
export function smartArtToShapes(g) {
  return (g.children || []).map((c) => {
    const k = deepClone(c);
    walkElements([k], (e) => { e.id = uid('e'); delete e.smartArt; delete e.saItem; delete e.saChildren; });
    return k;
  });
}
