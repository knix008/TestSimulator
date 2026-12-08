// Diagrams written as text in a ```diagram code block, drawn as SVG (no library, no network).
//
//   flowchart TD            (or: graph LR · directions TD TB BT LR RL)
//   A[Start] --> B{Ready?}
//   B -- yes --> C(Ship it)
//   B -->|no| D((Wait))     shapes: [box] (round) {decision} ((circle)) ([stadium]) [(database)]
//   D -.-> A                lines: --> plain, -.-> dotted, ==> thick, --- and -.- without an arrow
//
//   sequence                (or: sequenceDiagram)
//   participant A as Alice
//   A ->> B: Hello          ->> solid, -->> dashed reply, -x lost, -) async
//   Note over A, B: text    (or: Note left of A / Note right of B)
//
//   pie Title               "Label" : 42   (one slice per line)
//
// Text that cannot be read gives an error box that says which line was wrong.

const FONT = 13;
const PALETTE = ['#4c8ef7', '#22a06b', '#e2a400', '#d93a3a', '#8f7ee7', '#1d9bb2', '#e86f2c', '#6b778c', '#c25ab8', '#5aa02c'];

function esc(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** About how wide a text is at the diagram's font size (wide letters such as Hangul count double). */
export function textWidth(text, size = FONT) {
  let units = 0;
  for (const ch of String(text || '')) units += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/.test(ch) ? 1.0 : /[A-Z@%#&MW]/.test(ch) ? 0.68 : /[il.,:;'|!]/.test(ch) ? 0.3 : 0.55;
  return units * size;
}

/** The diagram's kind from its first line. */
export function diagramKind(source) {
  const first = String(source || '').split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('%%')) || '';
  if (/^(flowchart|graph)\b/i.test(first)) return 'flowchart';
  if (/^(sequence|sequenceDiagram)\b/i.test(first)) return 'sequence';
  if (/^pie\b/i.test(first)) return 'pie';
  return '';
}

function errorSvg(message) {
  const width = Math.ceil(Math.max(240, textWidth(message) + 32));
  return `<svg class="diagram-svg diagram-error" xmlns="http://www.w3.org/2000/svg" width="${width}" height="44" viewBox="0 0 ${width} 44" role="img"><rect x="1" y="1" width="${width - 2}" height="42" rx="6" fill="#fdeeee" stroke="#d93a3a"/><text x="16" y="27" font-size="${FONT}" fill="#b42318">${esc(message)}</text></svg>`;
}

/** Text → SVG. english picks the language of the error messages. */
export function renderDiagram(source, english = true) {
  const kind = diagramKind(source);
  try {
    if (kind === 'flowchart') return flowchart(source, english);
    if (kind === 'sequence') return sequence(source, english);
    if (kind === 'pie') return pie(source, english);
  } catch (error) {
    return errorSvg(error.message);
  }
  return errorSvg(english ? 'Start with flowchart TD, sequence or pie.' : '첫 줄을 flowchart TD, sequence, pie 중 하나로 시작하세요.');
}

// ---------------------------------------------------------------- flowchart

const SHAPES = [
  ['((', '))', 'circle'], ['([', '])', 'stadium'], ['[(', ')]', 'database'], ['[[', ']]', 'subroutine'],
  ['{{', '}}', 'hexagon'], ['[', ']', 'box'], ['(', ')', 'round'], ['{', '}', 'decision'], ['>', ']', 'flag'],
];

/** "A[Start]" → { id, label, shape }; just "A" keeps whatever shape A had. */
function readNode(text) {
  const match = /^([A-Za-z0-9_À-￿-]+)(.*)$/.exec(text.trim());
  if (!match) return null;
  const [, id, rest] = match;
  const tail = rest.trim();
  if (!tail) return { id, label: null, shape: null };
  for (const [open, close, shape] of SHAPES) {
    if (tail.startsWith(open) && tail.endsWith(close) && tail.length >= open.length + close.length) {
      const label = tail.slice(open.length, tail.length - close.length).trim().replace(/^"(.*)"$/, '$1');
      return { id, label, shape };
    }
  }
  return null;
}

// A link between nodes: --> -.-> ==> --- -.- === with an optional label (-- text --> or -->|text|).
const LINK = /\s*(?:--\s*([^-|>][^>]*?)\s*-->|-->\s*\|([^|]*)\|\s*|-\.->|-->|==>|---|-\.-|===|--x|--o|-\.\s*([^.]+?)\s*\.->|==\s*([^=]+?)\s*==>)\s*/;

function parseFlowchart(source, english) {
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  const head = lines.findIndex((line) => line.trim() && !line.trim().startsWith('%%'));
  const direction = (/^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)/i.exec(lines[head].trim())?.[1] || 'TD').toUpperCase();
  const nodes = new Map();
  const edges = [];
  const touch = (node) => {
    const old = nodes.get(node.id);
    if (!old) nodes.set(node.id, { id: node.id, label: node.label ?? node.id, shape: node.shape || 'box', order: nodes.size });
    else if (node.label !== null) Object.assign(old, { label: node.label, shape: node.shape || old.shape });
    return node.id;
  };
  for (let index = head + 1; index < lines.length; index += 1) {
    for (const part of lines[index].split(';')) {
      const line = part.trim();
      if (!line || line.startsWith('%%') || /^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue;
      // A chain: node link node link node…
      let rest = line;
      let left = null;
      let guard = 0;
      while (rest && guard++ < 50) {
        const found = LINK.exec(rest);
        const nodeText = found ? rest.slice(0, found.index) : rest;
        const groups = nodeText.split('&').map((piece) => readNode(piece));
        if (groups.some((node) => !node)) throw new Error(english ? `Line ${index + 1}: cannot read "${line}"` : `${index + 1}번째 줄을 읽을 수 없습니다: "${line}"`);
        const ids = groups.map(touch);
        if (left) for (const from of left.ids) for (const to of ids) edges.push({ from, to, label: left.label, style: left.style, arrow: left.arrow });
        if (!found) break;
        const sign = found[0].trim();
        const label = (found[1] ?? found[2] ?? found[3] ?? found[4] ?? '').trim();
        const style = /^-\./.test(sign) ? 'dotted' : /^==/.test(sign) ? 'thick' : 'solid';
        const arrow = /(>|x|o)$/.test(sign.replace(/\|[^|]*\|$/, '').trim()) && !/^(---|-\.-|===)$/.test(sign);
        left = { ids, label, style, arrow };
        rest = rest.slice(found.index + found[0].length);
        if (!rest.trim()) throw new Error(english ? `Line ${index + 1}: a line needs a node at its end` : `${index + 1}번째 줄: 선 끝에 노드가 필요합니다`);
      }
    }
  }
  if (!nodes.size) throw new Error(english ? 'The flowchart has no nodes yet.' : '흐름도에 노드가 없습니다.');
  return { direction, nodes: [...nodes.values()], edges };
}

/** Ranks by the longest path from a start (edges that close a loop are ignored), then an order within each rank. */
function layoutFlow(graph) {
  const { nodes, edges } = graph;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out = new Map(nodes.map((node) => [node.id, []]));
  // Edges that go back (found by depth-first search) do not push ranks, so loops still lay out.
  const state = new Map();
  const back = new Set();
  const visit = (id) => {
    state.set(id, 1);
    for (const edge of edges.filter((item) => item.from === id)) {
      if (state.get(edge.to) === 1) back.add(edge);
      else if (!state.get(edge.to)) visit(edge.to);
    }
    state.set(id, 2);
  };
  for (const node of nodes) if (!state.get(node.id)) visit(node.id);
  const forward = edges.filter((edge) => !back.has(edge) && edge.from !== edge.to);
  for (const edge of forward) out.get(edge.from).push(edge.to);
  const rank = new Map(nodes.map((node) => [node.id, 0]));
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let moved = false;
    for (const edge of forward) if (rank.get(edge.to) < rank.get(edge.from) + 1) { rank.set(edge.to, rank.get(edge.from) + 1); moved = true; }
    if (!moved) break;
  }
  const layers = [];
  for (const node of nodes) (layers[rank.get(node.id)] ||= []).push(node);
  // A few sweeps of the barycentre rule: each node moves toward the average place of its neighbours above.
  const place = new Map();
  layers.forEach((layer) => layer.forEach((node, at) => place.set(node.id, at)));
  for (let sweep = 0; sweep < 4; sweep += 1) {
    for (let r = 1; r < layers.length; r += 1) {
      const weight = (node) => {
        const ups = forward.filter((edge) => edge.to === node.id && rank.get(edge.from) === r - 1).map((edge) => place.get(edge.from));
        return ups.length ? ups.reduce((a, b) => a + b, 0) / ups.length : place.get(node.id);
      };
      layers[r].sort((a, b) => weight(a) - weight(b) || a.order - b.order);
      layers[r].forEach((node, at) => place.set(node.id, at));
    }
  }
  return { layers: layers.filter(Boolean), rank, byId, back };
}

function nodeSize(node) {
  const width = Math.max(56, textWidth(node.label) + 28);
  if (node.shape === 'decision') return { w: width + 34, h: 56 };
  if (node.shape === 'circle') { const d = Math.max(48, textWidth(node.label) + 22); return { w: d, h: d }; }
  if (node.shape === 'hexagon') return { w: width + 20, h: 40 };
  return { w: width, h: 40 };
}

/** Where the line from the centre of a node toward (tx, ty) leaves its outline. */
function boundary(node, tx, ty) {
  const dx = tx - node.x;
  const dy = ty - node.y;
  if (!dx && !dy) return { x: node.x, y: node.y };
  const hw = node.w / 2;
  const hh = node.h / 2;
  if (node.shape === 'circle') { const len = Math.hypot(dx, dy); return { x: node.x + (dx / len) * hw, y: node.y + (dy / len) * hh }; }
  if (node.shape === 'decision') { const t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh); return { x: node.x + dx * t, y: node.y + dy * t }; }
  const t = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9));
  return { x: node.x + dx * t, y: node.y + dy * t };
}

function shapeSvg(node, fill, stroke) {
  const { x, y, w, h } = node;
  const left = x - w / 2;
  const top = y - h / 2;
  const common = `fill="${fill}" stroke="${stroke}" stroke-width="1.4"`;
  switch (node.shape) {
    case 'round': return `<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="12" ${common}/>`;
    case 'stadium': return `<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="${h / 2}" ${common}/>`;
    case 'circle': return `<ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="${h / 2}" ${common}/>`;
    case 'decision': return `<polygon points="${x},${top} ${left + w},${y} ${x},${top + h} ${left},${y}" ${common}/>`;
    case 'hexagon': return `<polygon points="${left + 12},${top} ${left + w - 12},${top} ${left + w},${y} ${left + w - 12},${top + h} ${left + 12},${top + h} ${left},${y}" ${common}/>`;
    case 'flag': return `<polygon points="${left},${top} ${left + w},${top} ${left + w},${top + h} ${left},${top + h} ${left + 12},${y}" ${common}/>`;
    case 'database': return `<path d="M${left},${top + 6} a${w / 2},6 0 0,0 ${w},0 a${w / 2},6 0 0,0 ${-w},0 v${h - 12} a${w / 2},6 0 0,0 ${w},0 v${-(h - 12)}" ${common}/>`;
    case 'subroutine': return `<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="3" ${common}/><line x1="${left + 7}" y1="${top}" x2="${left + 7}" y2="${top + h}" stroke="${stroke}"/><line x1="${left + w - 7}" y1="${top}" x2="${left + w - 7}" y2="${top + h}" stroke="${stroke}"/>`;
    default: return `<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="4" ${common}/>`;
  }
}

function flowchart(source, english) {
  const graph = parseFlowchart(source, english);
  const { layers, byId, rank, back } = layoutFlow(graph);
  const bends = new Map();
  const across = ['LR', 'RL'].includes(graph.direction);
  for (const node of graph.nodes) Object.assign(node, nodeSize(node));
  const gapAlong = 56;
  const gapAcross = 28;
  // Each rank is as deep as its deepest node; nodes in a rank sit side by side, centred.
  const depth = layers.map((layer) => Math.max(...layer.map((node) => (across ? node.w : node.h))));
  const breadth = layers.map((layer) => layer.reduce((sum, node) => sum + (across ? node.h : node.w), 0) + gapAcross * (layer.length - 1));
  const widest = Math.max(...breadth);
  let along = 20;
  layers.forEach((layer, r) => {
    let cross = 20 + (widest - breadth[r]) / 2;
    for (const node of layer) {
      const size = across ? node.h : node.w;
      const centreAlong = along + depth[r] / 2;
      const centreCross = cross + size / 2;
      if (across) { node.x = centreAlong; node.y = centreCross; } else { node.x = centreCross; node.y = centreAlong; }
      cross += size + gapAcross;
    }
    along += depth[r] + gapAlong;
  });
  let width = across ? along - gapAlong + 20 : widest + 40;
  let height = across ? widest + 40 : along - gapAlong + 20;
  // Bottom-to-top and right-to-left mirror the drawing.
  if (graph.direction === 'BT') for (const node of graph.nodes) node.y = height - node.y;
  if (graph.direction === 'RL') for (const node of graph.nodes) node.x = width - node.x;
  const lines = [];
  const labels = [];
  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const dash = edge.style === 'dotted' ? ' stroke-dasharray="4 4"' : '';
    const stroke = edge.style === 'thick' ? 2.6 : 1.4;
    const marker = edge.arrow ? ' marker-end="url(#dg-arrow)"' : '';
    if (from === to) {
      // A loop to itself: a small arc on the node's right side.
      const sx = from.x + from.w / 2;
      lines.push(`<path d="M${sx},${from.y - 8} C${sx + 34},${from.y - 26} ${sx + 34},${from.y + 26} ${sx},${from.y + 8}" fill="none" stroke="#6b778c" stroke-width="${stroke}"${dash}${marker}/>`);
      if (edge.label) labels.push({ x: sx + 30, y: from.y, text: edge.label });
      continue;
    }
    // A line back up, or one that skips a rank, bends to the side so it does not run over other lines and nodes.
    const span = Math.abs(rank.get(edge.to) - rank.get(edge.from));
    if (back.has(edge) || span !== 1) {
      const key = [edge.from, edge.to].sort().join('>');
      const count = bends.get(key) || 0;
      bends.set(key, count + 1);
      const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      const side = (back.has(edge) ? 1 : -1) * (1 + count * 0.6);
      const bend = Math.min(90, 34 + len * 0.12) * side;
      const cx = (from.x + to.x) / 2 + (-(to.y - from.y) / len) * bend;
      const cy = (from.y + to.y) / 2 + ((to.x - from.x) / len) * bend;
      const start = boundary(from, cx, cy);
      const end = boundary(to, cx, cy);
      lines.push(`<path d="M${start.x.toFixed(1)},${start.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${end.x.toFixed(1)},${end.y.toFixed(1)}" fill="none" stroke="#6b778c" stroke-width="${stroke}"${dash}${marker}/>`);
      if (edge.label) labels.push({ x: 0.25 * start.x + 0.5 * cx + 0.25 * end.x, y: 0.25 * start.y + 0.5 * cy + 0.25 * end.y, text: edge.label });
      continue;
    }
    const start = boundary(from, to.x, to.y);
    const end = boundary(to, from.x, from.y);
    lines.push(`<line x1="${start.x.toFixed(1)}" y1="${start.y.toFixed(1)}" x2="${end.x.toFixed(1)}" y2="${end.y.toFixed(1)}" stroke="#6b778c" stroke-width="${stroke}"${dash}${marker}/>`);
    if (edge.label) labels.push({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, text: edge.label });
  }
  const shapes = graph.nodes.map((node) => `<g class="dg-node">${shapeSvg(node, '#eef4fe', '#4c8ef7')}<text x="${node.x}" y="${node.y + 4.5}" text-anchor="middle" font-size="${FONT}" fill="#172b4d">${esc(node.label)}</text></g>`);
  const tags = labels.map((label) => { const w = textWidth(label.text, 12) + 10; return `<rect x="${(label.x - w / 2).toFixed(1)}" y="${(label.y - 9).toFixed(1)}" width="${w.toFixed(1)}" height="18" rx="4" fill="#ffffff" stroke="#dfe1e6"/><text x="${label.x.toFixed(1)}" y="${(label.y + 4).toFixed(1)}" text-anchor="middle" font-size="12" fill="#44546f">${esc(label.text)}</text>`; });
  width = Math.ceil(Math.max(width, ...graph.nodes.map((node) => node.x + node.w / 2 + 50)));
  height = Math.ceil(height);
  return `<svg class="diagram-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="flowchart" font-family="system-ui, sans-serif"><defs><marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b778c"/></marker></defs>${lines.join('')}${shapes.join('')}${tags.join('')}</svg>`;
}

// ---------------------------------------------------------------- sequence

function parseSequence(source, english) {
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  const head = lines.findIndex((line) => line.trim() && !line.trim().startsWith('%%'));
  const people = new Map();
  const steps = [];
  const person = (id, label) => {
    const key = id.trim();
    if (!people.has(key)) people.set(key, { id: key, label: (label || key).trim() });
    else if (label) people.get(key).label = label.trim();
    return people.get(key);
  };
  for (let index = head + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith('%%') || /^(autonumber|activate|deactivate|end|loop|alt|else|opt|par|rect)\b/.test(line)) continue;
    const declared = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(line);
    if (declared) { person(declared[2], declared[3]); continue; }
    const note = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line);
    if (note) {
      const who = note[2].split(',').map((name) => person(name).id);
      steps.push({ kind: 'note', where: note[1].toLowerCase(), who, text: note[3] });
      continue;
    }
    const message = /^(.+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)(.+?)\s*:\s*(.*)$/.exec(line);
    if (message) {
      const from = person(message[1]).id;
      const to = person(message[4]).id;
      const sign = message[2];
      steps.push({ kind: 'message', from, to, text: message[5], dashed: sign.startsWith('--'), head: /x$/.test(sign) ? 'cross' : /\)$/.test(sign) ? 'open' : />>$/.test(sign) ? 'arrow' : 'line' });
      continue;
    }
    throw new Error(english ? `Line ${index + 1}: cannot read "${line}"` : `${index + 1}번째 줄을 읽을 수 없습니다: "${line}"`);
  }
  if (!people.size) throw new Error(english ? 'The sequence has no participants yet.' : '순서도에 참여자가 없습니다.');
  return { people: [...people.values()], steps };
}

function sequence(source, english) {
  const { people, steps } = parseSequence(source, english);
  const at = new Map(people.map((item, index) => [item.id, index]));
  // The gap between two neighbours fits their boxes and the longest message between them.
  const boxW = people.map((item) => Math.max(80, textWidth(item.label) + 26));
  const gaps = people.slice(1).map((_, index) => Math.max((boxW[index] + boxW[index + 1]) / 2 + 30, 120));
  for (const step of steps) {
    if (step.kind !== 'message' || step.from === step.to) continue;
    const a = Math.min(at.get(step.from), at.get(step.to));
    const b = Math.max(at.get(step.from), at.get(step.to));
    const need = textWidth(step.text, 12) + 36;
    let have = 0;
    for (let i = a; i < b; i += 1) have += gaps[i];
    if (have < need) for (let i = a; i < b; i += 1) gaps[i] += (need - have) / (b - a);
  }
  const xs = [20 + boxW[0] / 2];
  gaps.forEach((gap) => xs.push(xs[xs.length - 1] + gap));
  const top = 20;
  const boxH = 34;
  let y = top + boxH + 26;
  const parts = [];
  for (const step of steps) {
    if (step.kind === 'note') {
      const columns = step.who.map((id) => xs[at.get(id)]);
      const w = Math.max(textWidth(step.text, 12) + 20, step.where === 'over' && columns.length > 1 ? Math.max(...columns) - Math.min(...columns) + 40 : 0);
      let left;
      if (step.where === 'left of') left = columns[0] - w - 10;
      else if (step.where === 'right of') left = columns[0] + 10;
      else left = (Math.min(...columns) + Math.max(...columns)) / 2 - w / 2;
      parts.push(`<rect x="${left.toFixed(1)}" y="${y - 12}" width="${w.toFixed(1)}" height="26" rx="3" fill="#fff7e0" stroke="#e2a400"/><text x="${(left + w / 2).toFixed(1)}" y="${y + 5}" text-anchor="middle" font-size="12" fill="#172b4d">${esc(step.text)}</text>`);
      y += 40;
      continue;
    }
    const x1 = xs[at.get(step.from)];
    const x2 = xs[at.get(step.to)];
    const dash = step.dashed ? ' stroke-dasharray="5 4"' : '';
    const marker = step.head === 'arrow' ? ' marker-end="url(#sq-arrow)"' : step.head === 'open' ? ' marker-end="url(#sq-open)"' : '';
    if (x1 === x2) {
      parts.push(`<path d="M${x1},${y} h36 v18 h-34" fill="none" stroke="#44546f" stroke-width="1.3"${dash}${marker}/><text x="${x1 + 42}" y="${y + 13}" font-size="12" fill="#172b4d">${esc(step.text)}</text>`);
      y += 46;
      continue;
    }
    parts.push(`<text x="${((x1 + x2) / 2).toFixed(1)}" y="${y - 6}" text-anchor="middle" font-size="12" fill="#172b4d">${esc(step.text)}</text><line x1="${x1}" y1="${y}" x2="${x2 + (x2 > x1 ? -1 : 1)}" y2="${y}" stroke="#44546f" stroke-width="1.3"${dash}${marker}/>`);
    if (step.head === 'cross') parts.push(`<path d="M${x2 - 5},${y - 5} l10,10 M${x2 + 5},${y - 5} l-10,10" stroke="#d93a3a" stroke-width="1.6"/>`);
    y += 40;
  }
  const bottom = y;
  const width = Math.ceil(xs[xs.length - 1] + boxW[boxW.length - 1] / 2 + 20 + 60);
  const height = Math.ceil(bottom + boxH + 20);
  const boxes = (yy) => people.map((item, index) => `<rect x="${(xs[index] - boxW[index] / 2).toFixed(1)}" y="${yy}" width="${boxW[index].toFixed(1)}" height="${boxH}" rx="4" fill="#eef4fe" stroke="#4c8ef7" stroke-width="1.4"/><text x="${xs[index].toFixed(1)}" y="${yy + 21.5}" text-anchor="middle" font-size="${FONT}" fill="#172b4d">${esc(item.label)}</text>`).join('');
  const lifelines = xs.map((x) => `<line x1="${x.toFixed(1)}" y1="${top + boxH}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#a5adba" stroke-dasharray="3 3"/>`).join('');
  return `<svg class="diagram-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="sequence" font-family="system-ui, sans-serif"><defs><marker id="sq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#44546f"/></marker><marker id="sq-open" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10" fill="none" stroke="#44546f" stroke-width="1.5"/></marker></defs>${lifelines}${boxes(top)}${parts.join('')}${boxes(bottom)}</svg>`;
}

// ---------------------------------------------------------------- pie

function pie(source, english) {
  const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
  const head = lines.findIndex((line) => line.trim() && !line.trim().startsWith('%%'));
  let title = /^pie\s*(?:showData\s*)?(?:title\s+)?(.*)$/i.exec(lines[head].trim())?.[1] || '';
  const slices = [];
  for (let index = head + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith('%%')) continue;
    const named = /^title\s+(.+)$/i.exec(line);
    if (named) { title = named[1]; continue; }
    const slice = /^"?([^":]+?)"?\s*:\s*(-?[0-9.]+)\s*$/.exec(line);
    if (!slice) throw new Error(english ? `Line ${index + 1}: write "Label" : number` : `${index + 1}번째 줄: "이름" : 숫자 로 쓰세요`);
    slices.push({ label: slice[1], value: Math.max(0, Number(slice[2]) || 0) });
  }
  const total = slices.reduce((sum, item) => sum + item.value, 0);
  if (!total) throw new Error(english ? 'The pie has no values yet.' : '원그래프에 값이 없습니다.');
  const r = 90;
  const cx = 110;
  const cy = (title ? 34 : 14) + r;
  let angle = -Math.PI / 2;
  const arcs = slices.map((item, index) => {
    const share = item.value / total;
    const next = angle + share * Math.PI * 2;
    const color = PALETTE[index % PALETTE.length];
    let path;
    if (share >= 0.9999) path = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
    else {
      const large = next - angle > Math.PI ? 1 : 0;
      const p = (a) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
      path = `<path d="M${cx},${cy} L${p(angle)} A${r},${r} 0 ${large} 1 ${p(next)} z" fill="${color}" stroke="#ffffff" stroke-width="1.5"><title>${esc(item.label)}: ${item.value}</title></path>`;
    }
    angle = next;
    return path;
  });
  const legend = slices.map((item, index) => `<rect x="${cx + r + 24}" y="${cy - r + 6 + index * 22}" width="12" height="12" rx="2" fill="${PALETTE[index % PALETTE.length]}"/><text x="${cx + r + 42}" y="${cy - r + 16 + index * 22}" font-size="12" fill="#172b4d">${esc(item.label)} · ${Math.round((item.value / total) * 1000) / 10}%</text>`).join('');
  const width = Math.ceil(cx + r + 50 + Math.max(...slices.map((item) => textWidth(`${item.label} · 100.0%`, 12))) + 10);
  const height = Math.ceil(Math.max(cy + r + 14, cy - r + 6 + slices.length * 22 + 10));
  const heading = title ? `<text x="${cx}" y="22" text-anchor="middle" font-size="14" font-weight="600" fill="#172b4d">${esc(title)}</text>` : '';
  return `<svg class="diagram-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="pie" font-family="system-ui, sans-serif">${heading}${arcs.join('')}${legend}</svg>`;
}
