// A canvas (.canvas) drawn as one SVG picture: cards, groups and arrows (canvas › Save as image).
// Plain SVG shapes and text only (no HTML inside), so the picture can also be turned into PNG.

const COLORS = { 1: '#e5484d', 2: '#f76b15', 3: '#ffc53d', 4: '#30a46c', 5: '#0bd8b6', 6: '#8e4ec6' };
const colorOf = (c) => (c ? COLORS[c] ?? (/^#[0-9a-f]{3,8}$/i.test(c) ? c : null) : null);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const anchor = (n, side) => ({
  top: { x: n.x + n.width / 2, y: n.y }, bottom: { x: n.x + n.width / 2, y: n.y + n.height },
  left: { x: n.x, y: n.y + n.height / 2 }, right: { x: n.x + n.width, y: n.y + n.height / 2 },
}[side] ?? { x: n.x + n.width, y: n.y + n.height / 2 });

function facing(n, other) {
  const dx = other.x + other.width / 2 - (n.x + n.width / 2);
  const dy = other.y + other.height / 2 - (n.y + n.height / 2);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
}

function edgePath(a, aSide, b, bSide) {
  const out = (side, d) => ({ top: [0, -d], bottom: [0, d], left: [-d, 0], right: [d, 0] }[side] ?? [d, 0]);
  const d = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) * 0.4);
  const [ax, ay] = out(aSide, d);
  const [bx, by] = out(bSide, d);
  return `M${a.x},${a.y} C${a.x + ax},${a.y + ay} ${b.x + bx},${b.y + by} ${b.x},${b.y}`;
}

/** Roughly how wide a text is at a font size (wide letters such as Hangul take a whole em). */
export function textWidth(text, size) {
  let w = 0;
  for (const ch of String(text)) w += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/.test(ch) ? size : /[A-Z0-9MW@#%&]/.test(ch) ? size * 0.62 : size * 0.52;
  return w;
}

/** Lines of `text` that fit `width` at `size` (words kept whole where they can be). */
export function wrapText(text, width, size) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    if (!para.trim()) { out.push(''); continue; }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (textWidth(next, size) <= width || !line.trim()) {
        // A single word wider than the card: cut it.
        if (textWidth(next, size) > width && !line.trim()) {
          let part = '';
          for (const ch of next) { if (textWidth(part + ch, size) > width && part) { out.push(part); part = ''; } part += ch; }
          line = part;
        } else line = next;
      } else { out.push(line.trimEnd()); line = word.trimStart(); }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Markdown made plain for a card: no heading marks, emphasis, link brackets. */
export function plainMarkdown(text) {
  return String(text ?? '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b ?? a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|==|~~|`)/g, '')
    .replace(/^\s*[-*+]\s+\[(.)\]\s+/gm, (_, c) => (c === ' ' ? '☐ ' : '☑ '))
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/^>\s?/gm, '');
}

/**
 * The SVG of a canvas. `theme`: { bg, card, text, muted, border, edge } colours; `title(node)`: the text
 * shown for a file card (its file name). Returns { svg, width, height }.
 */
export function canvasSvg(data, { theme = {}, title = (n) => n.file ?? '', pad = 40 } = {}) {
  const colors = { bg: '#ffffff', card: '#ffffff', text: '#1f2328', muted: '#6b7280', border: '#c9ced6', edge: '#8a8f98', ...theme };
  const nodes = data?.nodes ?? [];
  const edges = data?.edges ?? [];
  if (!nodes.length) {
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect width="400" height="200" fill="${colors.bg}"/></svg>`, width: 400, height: 200 };
  }
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const n of nodes) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y - (n.type === 'group' && n.label ? 26 : 0)); maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height); }
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const width = Math.ceil(maxX - minX);
  const height = Math.ceil(maxY - minY);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const font = 'font-family="Segoe UI, Malgun Gothic, Apple SD Gothic Neo, Noto Sans KR, sans-serif"';
  const parts = [];
  // Groups first, behind the cards.
  for (const n of nodes.filter((x) => x.type === 'group')) {
    const c = colorOf(n.color) ?? colors.muted;
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="12" fill="${c}" fill-opacity="0.08" stroke="${c}" stroke-width="2" stroke-dasharray="8 6"/>`);
    if (n.label) parts.push(`<text x="${n.x + 4}" y="${n.y - 8}" ${font} font-size="15" font-weight="600" fill="${colors.text}">${esc(n.label)}</text>`);
  }
  // Arrows.
  parts.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke"/></marker></defs>`);
  for (const e of edges) {
    const a = byId.get(e.fromNode);
    const b = byId.get(e.toNode);
    if (!a || !b) continue;
    const aSide = e.fromSide ?? facing(a, b);
    const bSide = e.toSide ?? facing(b, a);
    const p1 = anchor(a, aSide);
    const p2 = anchor(b, bSide);
    const c = colorOf(e.color) ?? colors.edge;
    const end = (e.toEnd ?? 'arrow') === 'arrow' ? ' marker-end="url(#arrow)"' : '';
    const start = e.fromEnd === 'arrow' ? ' marker-start="url(#arrow)"' : '';
    parts.push(`<path d="${edgePath(p1, aSide, p2, bSide)}" fill="none" stroke="${c}" stroke-width="2"${end}${start}/>`);
    if (e.label) {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      const w = textWidth(e.label, 13) + 16;
      parts.push(`<rect x="${mx - w / 2}" y="${my - 12}" width="${w}" height="24" rx="6" fill="${colors.bg}" stroke="${colors.border}"/><text x="${mx}" y="${my + 4.5}" text-anchor="middle" ${font} font-size="13" fill="${colors.text}">${esc(e.label)}</text>`);
    }
  }
  // Cards.
  let clip = 0;
  for (const n of nodes.filter((x) => x.type !== 'group')) {
    const c = colorOf(n.color);
    const id = `c${clip++}`;
    parts.push(`<clipPath id="${id}"><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10"/></clipPath>`);
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10" fill="${c ? c : colors.card}" fill-opacity="${c ? 0.12 : 1}" stroke="${c ?? colors.border}" stroke-width="${c ? 2 : 1.5}"/>`);
    if (c) parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10" fill="${colors.card}" fill-opacity="0.75" stroke="none"/>`);
    let y = n.y + 14;
    const lines = [];
    if (n.type === 'file') {
      lines.push({ text: title(n), size: 16, weight: 600 });
      if (n.preview) for (const l of wrapText(plainMarkdown(n.preview), n.width - 28, 14)) lines.push({ text: l, size: 14 });
    } else if (n.type === 'link') {
      lines.push({ text: '🔗', size: 16 });
      for (const l of wrapText(n.url ?? '', n.width - 28, 14)) lines.push({ text: l, size: 14, color: '#2563eb' });
    } else {
      const text = plainMarkdown(n.text ?? '');
      const heading = /^#{1,6}\s/.test(String(n.text ?? '').trimStart());
      wrapText(text, n.width - 28, 14).forEach((l, k) => lines.push({ text: l, size: k === 0 && heading ? 17 : 14, weight: k === 0 && heading ? 600 : 400 }));
    }
    const body = [];
    for (const l of lines) {
      y += l.size * 1.45;
      if (y > n.y + n.height - 6) break;
      body.push(`<text x="${n.x + 14}" y="${y}" ${font} font-size="${l.size}"${l.weight ? ` font-weight="${l.weight}"` : ''} fill="${l.color ?? colors.text}">${esc(l.text)}</text>`);
    }
    parts.push(`<g clip-path="url(#${id})">${body.join('')}</g>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}"><rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${colors.bg}"/>${parts.join('')}</svg>`;
  return { svg, width, height };
}
