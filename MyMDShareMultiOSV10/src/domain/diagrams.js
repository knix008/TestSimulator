// Diagrams in code blocks (```mermaid): flowcharts ("graph" / "flowchart"), sequence diagrams and pie
// charts drawn as SVG. A layered layout places flowchart nodes; colours come from CSS variables so the
// drawing follows the theme.
import { escapeHtml } from './markdown.js';

const CHAR_W = 7.4;
const textWidth = (s) => [...String(s)].reduce((w, c) => w + (/[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(c) ? CHAR_W * 1.9 : CHAR_W), 0);
const esc = escapeHtml;

// ───────────────────────── flowchart

const SHAPES = [
  [/^\(\[(.*)\]\)$/, 'stadium'], [/^\[\[(.*)\]\]$/, 'subroutine'], [/^\[\((.*)\)\]$/, 'cylinder'], [/^\(\((.*)\)\)$/, 'circle'], [/^\{\{(.*)\}\}$/, 'hexagon'],
  [/^\[\/(.*)\/\]$/, 'parallelogram'], [/^\[\\(.*)\\\]$/, 'parallelogram'], [/^>(.*)\]$/, 'flag'], [/^\{(.*)\}$/, 'diamond'], [/^\((.*)\)$/, 'round'], [/^\[(.*)\]$/, 'rect'],
];
const NODE_RE = /^([\p{L}\p{N}_-]+)\s*((?:\(\[|\[\[|\[\(|\(\(|\{\{|\[\/|\[\\|>|\{|\(|\[)[\s\S]*?(?:\]\)|\]\]|\)\]|\)\)|\}\}|\/\]|\\\]|\]|\}|\)))?/u;
const EDGE_RE = /^\s*(<?)(-{2,}>?|-\.+->?|={2,}>?|-{2,}[xo]|~~~)(\|([^|]*)\|)?\s*/;
const TEXT_EDGE_RE = /^\s*(<?)(--|==|-\.)\s+([^>-][^-=.]*?)\s+(-{2,}>?|={2,}>?|\.->?|-->)\s*/;

function parseNode(text, nodes) {
  const m = NODE_RE.exec(text);
  if (!m) return null;
  const id = m[1];
  let label = null;
  let shape = 'rect';
  if (m[2]) {
    for (const [re, kind] of SHAPES) {
      const sm = re.exec(m[2]);
      if (sm) { label = sm[1].replace(/^"|"$/g, ''); shape = kind; break; }
    }
  }
  const node = nodes.get(id) ?? { id, label: id, shape: 'rect' };
  if (label != null) { node.label = label; node.shape = shape; }
  nodes.set(id, node);
  return { id, rest: text.slice(m[0].length) };
}

export function parseFlowchart(code) {
  const lines = code.split(/\n|;/).map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  const head = /^(graph|flowchart)\s*(TD|TB|BT|LR|RL)?/i.exec(lines[0] ?? '');
  const dir = (head?.[2] ?? 'TB').toUpperCase().replace('TD', 'TB');
  const nodes = new Map();
  const edges = [];
  const groups = [];
  let group = null;
  for (const line of lines.slice(1)) {
    if (/^subgraph\b/i.test(line)) { group = { title: line.replace(/^subgraph\s*/i, '').replace(/^[\w-]+\s*\[(.*)\]$/, '$1'), ids: [] }; groups.push(group); continue; }
    if (/^end$/i.test(line)) { group = null; continue; }
    if (/^(classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue;
    let rest = line;
    let prev = null;
    while (rest) {
      const ids = [];
      // "A & B --> C"
      for (;;) {
        const node = parseNode(rest.trim(), nodes);
        if (!node) { rest = ''; break; }
        ids.push(node.id);
        if (group && !group.ids.includes(node.id)) group.ids.push(node.id);
        rest = node.rest;
        const amp = /^\s*&\s*/.exec(rest);
        if (amp) { rest = rest.slice(amp[0].length); continue; }
        break;
      }
      if (prev) for (const a of prev.ids) for (const b of ids) edges.push({ from: a, to: b, label: prev.label, kind: prev.kind });
      const te = TEXT_EDGE_RE.exec(rest);
      const e = te ? null : EDGE_RE.exec(rest);
      if (te) { prev = { ids, label: te[3], kind: te[2] + te[4] }; rest = rest.slice(te[0].length); continue; }
      if (e) { prev = { ids, label: e[4] ?? '', kind: e[2] }; rest = rest.slice(e[0].length); continue; }
      break;
    }
  }
  return { dir, nodes: [...nodes.values()], edges, groups };
}

function layoutFlowchart({ dir, nodes, edges }) {
  const horizontal = dir === 'LR' || dir === 'RL';
  for (const n of nodes) {
    const w = Math.max(60, textWidth(n.label) + 28);
    n.w = n.shape === 'circle' ? Math.max(w, 60) : n.shape === 'diamond' ? w + 30 : w;
    n.h = n.shape === 'circle' ? n.w : n.shape === 'diamond' ? 56 : 40;
  }
  // Ranks: longest path from the sources, cycles broken by visiting order.
  const out = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  const visiting = new Set();
  const done = new Set();
  const back = new Set();
  const dfs = (id) => {
    visiting.add(id);
    for (const e of edges.filter((x) => x.from === id)) {
      if (visiting.has(e.to)) back.add(e);
      else if (!done.has(e.to)) dfs(e.to);
    }
    visiting.delete(id);
    done.add(id);
  };
  nodes.forEach((n) => { if (!done.has(n.id)) dfs(n.id); });
  for (const e of edges) if (!back.has(e) && e.from !== e.to) { out.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); }
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift();
    for (const to of out.get(id)) {
      rank.set(to, Math.max(rank.get(to), rank.get(id) + 1));
      indeg.set(to, indeg.get(to) - 1);
      if (indeg.get(to) === 0) queue.push(to);
    }
  }
  const layers = [];
  for (const n of nodes) (layers[rank.get(n.id)] ??= []).push(n);
  // Order inside layers by the mean position of the parents (two sweeps).
  const pos = new Map();
  layers.forEach((layer) => layer.forEach((n, k) => pos.set(n.id, k)));
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let r = 1; r < layers.length; r++) {
      const layer = layers[r] ?? [];
      for (const n of layer) {
        const parents = edges.filter((e) => e.to === n.id && rank.get(e.from) < r).map((e) => pos.get(e.from));
        n.bary = parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : pos.get(n.id);
      }
      layer.sort((a, b) => a.bary - b.bary);
      layer.forEach((n, k) => pos.set(n.id, k));
    }
  }
  const GAP_MAIN = 60;
  const GAP_CROSS = 30;
  let main = 20;
  let crossMax = 0;
  const sizes = layers.map((layer) => (layer ?? []).reduce((s, n) => s + (horizontal ? n.h : n.w) + GAP_CROSS, -GAP_CROSS));
  const widest = Math.max(0, ...sizes);
  layers.forEach((layer = [], r) => {
    const thick = Math.max(0, ...layer.map((n) => (horizontal ? n.w : n.h)));
    let cross = 20 + (widest - sizes[r]) / 2;
    for (const n of layer) {
      const along = horizontal ? n.h : n.w;
      if (horizontal) { n.x = main + (thick - n.w) / 2; n.y = cross; } else { n.x = cross; n.y = main + (thick - n.h) / 2; }
      cross += along + GAP_CROSS;
      crossMax = Math.max(crossMax, cross);
    }
    main += thick + GAP_MAIN;
  });
  let width = horizontal ? main - GAP_MAIN + 20 : crossMax + 20 - GAP_CROSS;
  let height = horizontal ? crossMax + 20 - GAP_CROSS : main - GAP_MAIN + 20;
  if (dir === 'BT' || dir === 'RL') {
    for (const n of nodes) {
      if (dir === 'BT') n.y = height - n.y - n.h;
      else n.x = width - n.x - n.w;
    }
  }
  width = Math.max(width, 80);
  height = Math.max(height, 60);
  return { width, height };
}

function clipPoint(n, tx, ty) {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  if (n.shape === 'circle' || n.shape === 'diamond') {
    const r = n.shape === 'circle' ? n.w / 2 : 1;
    if (n.shape === 'circle') { const d = Math.hypot(dx, dy); return [cx + (dx / d) * r, cy + (dy / d) * r]; }
    const t = 1 / (Math.abs(dx) / (n.w / 2) + Math.abs(dy) / (n.h / 2));
    return [cx + dx * t, cy + dy * t];
  }
  const t = Math.min(Math.abs((n.w / 2) / (dx || 1e-9)), Math.abs((n.h / 2) / (dy || 1e-9)));
  return [cx + dx * t, cy + dy * t];
}

function shapeSvg(n) {
  const { x, y, w, h } = n;
  const cls = 'class="dg-node"';
  switch (n.shape) {
    case 'round': return `<rect ${cls} x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>`;
    case 'stadium': return `<rect ${cls} x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`;
    case 'circle': return `<circle ${cls} cx="${x + w / 2}" cy="${y + h / 2}" r="${w / 2}"/>`;
    case 'diamond': return `<polygon ${cls} points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}"/>`;
    case 'hexagon': return `<polygon ${cls} points="${x + 12},${y} ${x + w - 12},${y} ${x + w},${y + h / 2} ${x + w - 12},${y + h} ${x + 12},${y + h} ${x},${y + h / 2}"/>`;
    case 'parallelogram': return `<polygon ${cls} points="${x + 10},${y} ${x + w},${y} ${x + w - 10},${y + h} ${x},${y + h}"/>`;
    case 'flag': return `<polygon ${cls} points="${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h} ${x + 12},${y + h / 2}"/>`;
    case 'subroutine': return `<rect ${cls} x="${x}" y="${y}" width="${w}" height="${h}"/><line class="dg-line" x1="${x + 8}" y1="${y}" x2="${x + 8}" y2="${y + h}"/><line class="dg-line" x1="${x + w - 8}" y1="${y}" x2="${x + w - 8}" y2="${y + h}"/>`;
    case 'cylinder': return `<path ${cls} d="M${x},${y + 6} a${w / 2},6 0 0,0 ${w},0 a${w / 2},6 0 0,0 ${-w},0 v${h - 12} a${w / 2},6 0 0,0 ${w},0 v${-(h - 12)}"/>`;
    default: return `<rect ${cls} x="${x}" y="${y}" width="${w}" height="${h}" rx="3"/>`;
  }
}

function flowchartSvg(code) {
  const chart = parseFlowchart(code);
  if (!chart.nodes.length) throw new Error('empty flowchart');
  const { width, height } = layoutFlowchart(chart);
  const byId = new Map(chart.nodes.map((n) => [n.id, n]));
  const parts = [];
  for (const g of chart.groups) {
    const members = g.ids.map((id) => byId.get(id)).filter(Boolean);
    if (!members.length) continue;
    const x = Math.min(...members.map((n) => n.x)) - 10;
    const y = Math.min(...members.map((n) => n.y)) - 22;
    const x2 = Math.max(...members.map((n) => n.x + n.w)) + 10;
    const y2 = Math.max(...members.map((n) => n.y + n.h)) + 10;
    parts.push(`<rect class="dg-group" x="${x}" y="${y}" width="${x2 - x}" height="${y2 - y}" rx="4"/><text class="dg-group-title" x="${x + 6}" y="${y + 14}">${esc(g.title)}</text>`);
  }
  for (const e of chart.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const [x1, y1] = clipPoint(a, b.x + b.w / 2, b.y + b.h / 2);
    const [x2, y2] = clipPoint(b, a.x + a.w / 2, a.y + a.h / 2);
    const arrow = />|x|o/.test(e.kind) ? ' marker-end="url(#dg-arrow)"' : '';
    const style = e.kind.includes('.') ? ' stroke-dasharray="5 4"' : e.kind.startsWith('=') ? ' stroke-width="2.6"' : '';
    if (a === b) parts.push(`<path class="dg-edge" d="M${a.x + a.w},${a.y + a.h / 2} c40,-30 40,30 0,10"${arrow}/>`);
    else parts.push(`<line class="dg-edge" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${arrow}${style}/>`);
    if (e.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const w = textWidth(e.label) + 8;
      parts.push(`<rect class="dg-label-bg" x="${mx - w / 2}" y="${my - 9}" width="${w}" height="18" rx="3"/><text class="dg-label" x="${mx}" y="${my + 4}" text-anchor="middle">${esc(e.label)}</text>`);
    }
  }
  for (const n of chart.nodes) {
    parts.push(shapeSvg(n));
    parts.push(`<text class="dg-text" x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 5}" text-anchor="middle">${esc(n.label.replace(/<br\s*\/?>/g, ' '))}</text>`);
  }
  return svg(width, height, parts.join(''));
}

const svg = (w, h, body) => `<svg class="dg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}"><defs><marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="dg-arrowhead"/></marker></defs>${body}</svg>`;

// ───────────────────────── sequence

export function parseSequence(code) {
  const actors = [];
  const items = [];
  const actor = (name, kind = 'participant', alias = null) => {
    let a = actors.find((x) => x.id === name);
    if (!a) { a = { id: name, label: alias ?? name, kind }; actors.push(a); }
    else if (alias) a.label = alias;
    return a;
  };
  let auto = false;
  let number = 0;
  for (const raw of code.split('\n').slice(1)) {
    const line = raw.trim();
    if (!line || line.startsWith('%%')) continue;
    let m;
    if (line === 'autonumber') { auto = true; continue; }
    if ((m = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(line))) { actor(m[2], m[1], m[3]); continue; }
    if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line))) { items.push({ type: 'note', where: m[1].toLowerCase(), who: m[2].split(',').map((s) => actor(s.trim()).id), text: m[3] }); continue; }
    if ((m = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/.exec(line))) { items.push({ type: 'open', kind: m[1], text: m[2] }); continue; }
    if ((m = /^(else|and)\b\s*(.*)$/.exec(line))) { items.push({ type: 'else', text: m[2] }); continue; }
    if (line === 'end') { items.push({ type: 'close' }); continue; }
    if ((m = /^(activate|deactivate)\s+(.+)$/.exec(line))) continue;
    if ((m = /^([^-<>x)]+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)([^:]+?)\s*:\s*(.*)$/.exec(line))) {
      const from = actor(m[1].trim()).id;
      const to = actor(m[4].trim()).id;
      items.push({ type: 'message', from, to, arrow: m[2], text: m[5], n: auto ? ++number : null });
    }
  }
  return { actors, items };
}

function sequenceSvg(code) {
  const { actors, items } = parseSequence(code);
  if (!actors.length) throw new Error('empty sequence');
  const boxW = actors.map((a) => Math.max(90, textWidth(a.label) + 24));
  const gap = Math.max(60, ...items.filter((i) => i.type === 'message').map((i) => textWidth(i.text) + 30 - 90));
  const xs = [];
  let x = 20;
  actors.forEach((a, k) => { xs.push(x + boxW[k] / 2); x += boxW[k] + gap; });
  const width = x - gap + 20;
  let y = 70;
  const parts = [];
  const frames = [];
  const center = new Map(actors.map((a, k) => [a.id, xs[k]]));
  for (const item of items) {
    if (item.type === 'message') {
      const x1 = center.get(item.from);
      const x2 = center.get(item.to);
      const dashed = item.arrow.startsWith('--');
      const head = item.arrow.endsWith('>>') || item.arrow.endsWith('>') ? ' marker-end="url(#dg-arrow)"' : '';
      const label = `${item.n ? `${item.n}. ` : ''}${item.text}`;
      if (x1 === x2) {
        parts.push(`<path class="dg-edge" d="M${x1},${y} h40 v20 h-40"${head}${dashed ? ' stroke-dasharray="5 4"' : ''} fill="none"/><text class="dg-label" x="${x1 + 46}" y="${y + 14}">${esc(label)}</text>`);
        y += 44;
      } else {
        parts.push(`<text class="dg-label" x="${(x1 + x2) / 2}" y="${y - 6}" text-anchor="middle">${esc(label)}</text><line class="dg-edge" x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"${head}${dashed ? ' stroke-dasharray="5 4"' : ''}/>`);
        if (item.arrow.includes('x')) parts.push(`<text class="dg-label" x="${x2}" y="${y + 4}" text-anchor="middle">×</text>`);
        y += 40;
      }
    } else if (item.type === 'note') {
      const xsOf = item.who.map((id) => center.get(id));
      const w = Math.max(100, textWidth(item.text) + 20);
      let nx = item.where === 'left of' ? xsOf[0] - w - 10 : item.where === 'right of' ? xsOf[0] + 10 : (Math.min(...xsOf) + Math.max(...xsOf)) / 2 - w / 2;
      nx = Math.max(4, nx);
      parts.push(`<rect class="dg-note" x="${nx}" y="${y - 12}" width="${w}" height="28" rx="2"/><text class="dg-text" x="${nx + w / 2}" y="${y + 6}" text-anchor="middle">${esc(item.text)}</text>`);
      y += 40;
    } else if (item.type === 'open') { frames.push({ kind: item.kind, text: item.text, y: y - 20, elses: [] }); y += 16; }
    else if (item.type === 'else') { frames[frames.length - 1]?.elses.push({ y: y - 14, text: item.text }); y += 14; }
    else if (item.type === 'close') {
      const f = frames.pop();
      if (f) {
        const depth = frames.length;
        parts.unshift(`<rect class="dg-frame" x="${10 + depth * 6}" y="${f.y}" width="${width - 20 - depth * 12}" height="${y - f.y}" rx="2"/><text class="dg-frame-title" x="${16 + depth * 6}" y="${f.y + 13}">${esc(f.kind)}${f.text ? ` [${esc(f.text)}]` : ''}</text>${f.elses.map((e) => `<line class="dg-frame-line" x1="${10 + depth * 6}" x2="${width - 10 - depth * 6}" y1="${e.y}" y2="${e.y}"/><text class="dg-frame-title" x="${16 + depth * 6}" y="${e.y + 13}">${esc(e.text ? `[${e.text}]` : '')}</text>`).join('')}`);
        y += 12;
      }
    }
  }
  const bottom = y + 10;
  const head = actors.map((a, k) => {
    const bx = xs[k] - boxW[k] / 2;
    const box = (yy) => `<rect class="dg-node" x="${bx}" y="${yy}" width="${boxW[k]}" height="34" rx="3"/><text class="dg-text" x="${xs[k]}" y="${yy + 22}" text-anchor="middle">${esc(a.label)}</text>`;
    return `<line class="dg-life" x1="${xs[k]}" y1="44" x2="${xs[k]}" y2="${bottom}"/>${box(10)}${box(bottom)}`;
  }).join('');
  return svg(width, bottom + 50, head + parts.join(''));
}

// ───────────────────────── pie

const PIE_COLORS = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'];

function pieSvg(code) {
  const lines = code.split('\n');
  let title = (/^pie\s+title\s+(.*)$/i.exec(lines[0].trim()) ?? [])[1] ?? '';
  const slices = [];
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    const t = /^title\s+(.*)$/i.exec(line);
    if (t) { title = t[1]; continue; }
    const m = /^"([^"]+)"\s*:\s*([\d.]+)/.exec(line);
    if (m) slices.push({ label: m[1], value: Number(m[2]) });
  }
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (!total) throw new Error('empty pie');
  const r = 110;
  const cx = 140;
  const cy = (title ? 40 : 14) + r;
  let angle = -Math.PI / 2;
  const parts = [];
  slices.forEach((s, k) => {
    const a = (s.value / total) * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(angle + a);
    const y2 = cy + r * Math.sin(angle + a);
    const color = PIE_COLORS[k % PIE_COLORS.length];
    parts.push(slices.length === 1 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>` : `<path d="M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${a > Math.PI ? 1 : 0},1 ${x2},${y2} Z" fill="${color}" stroke="var(--background-primary, #fff)" stroke-width="1.5"/>`);
    const mid = angle + a / 2;
    if (a > 0.25) parts.push(`<text class="dg-pie-pct" x="${cx + r * 0.62 * Math.cos(mid)}" y="${cy + r * 0.62 * Math.sin(mid) + 4}" text-anchor="middle">${Math.round((s.value / total) * 100)}%</text>`);
    parts.push(`<rect x="${cx + r + 30}" y="${cy - r + k * 22}" width="14" height="14" fill="${color}"/><text class="dg-text" x="${cx + r + 50}" y="${cy - r + k * 22 + 12}">${esc(s.label)} (${s.value})</text>`);
    angle += a;
  });
  const width = cx + r + 60 + Math.max(...slices.map((s) => textWidth(`${s.label} (${s.value})`)));
  if (title) parts.push(`<text class="dg-title" x="${width / 2}" y="24" text-anchor="middle">${esc(title)}</text>`);
  return svg(width, Math.max(cy + r + 14, cy - r + slices.length * 22 + 10), parts.join(''));
}

/** A ```mermaid block → SVG markup, or a box with the reason it could not be drawn. */
export function renderDiagram(code) {
  const text = String(code ?? '').trim();
  const first = text.split('\n')[0].trim();
  try {
    if (/^(graph|flowchart)\b/i.test(first)) return flowchartSvg(text);
    if (/^sequenceDiagram\b/.test(first)) return sequenceSvg(text);
    if (/^pie\b/i.test(first)) return pieSvg(text);
  } catch (error) {
    return `<div class="dg-error">${esc(error.message)}</div><pre><code>${esc(text)}</code></pre>`;
  }
  return `<div class="dg-error">${esc(first)}</div><pre><code>${esc(text)}</code></pre>`;
}
