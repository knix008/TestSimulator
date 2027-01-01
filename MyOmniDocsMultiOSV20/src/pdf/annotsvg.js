// An annotation drawn as SVG over the page picture, the way the core writes its look into the file.
import { escapeHtml } from '../ui/dom.js';

/** Kinds whose box can be pulled to another size by its corners. */
export const SIZABLE = new Set(['text', 'freeText', 'square', 'circle', 'stamp', 'image', 'link', 'redact', 'file', 'ink', 'line', 'arrow', 'polygon', 'polyLine']);

/** The frame of the selected one, with corners to pull. */
function frame(a) {
  const [x, y, w, h] = a.rect;
  const dots = SIZABLE.has(a.type) && !a.locked ? [[x - 3, y - 3, 'nw'], [x + w + 3, y - 3, 'ne'], [x - 3, y + h + 3, 'sw'], [x + w + 3, y + h + 3, 'se']].map(([cx, cy, id]) => `<rect class="pdf-annot-grip ${id}" data-grip="${id}" x="${cx - 3}" y="${cy - 3}" width="6" height="6"/>`).join('') : '';
  return `<rect class="pdf-annot-sel" x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}"/>${dots}`;
}

/** What stands at the end of a line. */
function end(kind, x, y, ang, sw, color, fill) {
  const L = 6 + sw * 2;
  const at = (a, r) => `${x - r * Math.cos(ang + a)} ${y - r * Math.sin(ang + a)}`;
  const solid = fill ?? color;
  switch (kind) {
    case 'ClosedArrow': return `<path d="M${x} ${y} L${at(-0.45, L)} L${at(0.45, L)}Z" fill="${solid}" stroke="${color}"/>`;
    case 'OpenArrow': return `<path d="M${at(-0.45, L)} L${x} ${y} L${at(0.45, L)}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    case 'Butt': return `<path d="M${at(Math.PI / 2, L / 2)} L${at(-Math.PI / 2, L / 2)}" stroke="${color}" stroke-width="${sw}"/>`;
    case 'Slash': return `<path d="M${at(1.05, L / 2)} L${at(1.05 + Math.PI, L / 2)}" stroke="${color}" stroke-width="${sw}"/>`;
    case 'Circle': return `<circle cx="${x}" cy="${y}" r="${L / 3}" fill="${solid}" stroke="${color}"/>`;
    case 'Square': return `<rect x="${x - L / 3}" y="${y - L / 3}" width="${L / 1.5}" height="${L / 1.5}" fill="${solid}" stroke="${color}"/>`;
    case 'Diamond': return `<path d="M${x - L / 2} ${y}L${x} ${y - L / 2}L${x + L / 2} ${y}L${x} ${y + L / 2}Z" fill="${solid}" stroke="${color}"/>`;
    default: return '';
  }
}

/** A closed line of small arcs through the corners. */
export function cloudPath(points) {
  if (points.length < 2) return '';
  let area = 0;
  points.forEach((p, i) => { const q = points[(i + 1) % points.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const sweep = area > 0 ? 1 : 0;
  let d = `M${points[0].join(' ')}`;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 9));
    for (let k = 1; k <= n; k += 1) d += `A5.5 5.5 0 0 ${sweep} ${p[0] + ((q[0] - p[0]) * k) / n} ${p[1] + ((q[1] - p[1]) * k) / n}`;
  });
  return `${d}Z`;
}

/** One annotation as SVG (in page points). */
export function annotSvg(a, selected) {
  // Made elsewhere with a look of its own: it is in the page picture, here is only what takes the click.
  if (a.drawn) {
    const [x, y, w, h] = a.rect;
    return `<g class="pdf-annot" data-annot="${escapeHtml(a.id ?? '')}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent"/>${selected ? frame(a) : ''}</g>`;
  }
  const [x, y, w, h] = a.rect ?? [0, 0, 0, 0];
  const color = escapeHtml(a.color ?? '#ffeb3b');
  const op = a.opacity ?? 1;
  const sw = a.width ?? 2;
  const sel = selected ? frame(a) : '';
  const dash = a.dash?.length ? `stroke-dasharray="${a.dash.join(' ')}"` : '';
  const quads = a.quads?.length ? a.quads : [a.rect];
  let body = '';
  switch (a.type) {
    case 'highlight': body = quads.map((q) => `<rect x="${q[0]}" y="${q[1]}" width="${q[2]}" height="${q[3]}" fill="${color}" fill-opacity="${op}" style="mix-blend-mode:multiply"/>`).join(''); break;
    case 'underline': body = quads.map((q) => `<line x1="${q[0]}" y1="${q[1] + q[3] - 0.8}" x2="${q[0] + q[2]}" y2="${q[1] + q[3] - 0.8}" stroke="${color}" stroke-width="1.2"/>`).join(''); break;
    case 'strikeout': body = quads.map((q) => `<line x1="${q[0]}" y1="${q[1] + q[3] / 2}" x2="${q[0] + q[2]}" y2="${q[1] + q[3] / 2}" stroke="${color}" stroke-width="1.2"/>`).join(''); break;
    case 'squiggly': body = quads.map((q) => { let d = `M${q[0]} ${q[1] + q[3] - 1}`; for (let k = 0, X = q[0]; X < q[0] + q[2]; X += 2, k += 1) d += ` L${X + 2} ${q[1] + q[3] - (k % 2 ? 1 : 2.5)}`; return `<path d="${d}" fill="none" stroke="${color}" stroke-width="0.9"/>`; }).join(''); break;
    case 'text': body = `<g transform="translate(${x} ${y}) scale(${w / 20} ${h / 20})"><path d="M2 2h16v12H9l-4 4v-4H2z" fill="${color}" stroke="#5d4037" stroke-width="1"/><path d="M5 6h10M5 9h8" stroke="#5d4037" stroke-width="1"/></g>`; break;
    case 'freeText': body = `${a.callout?.length >= 2 ? `<polyline points="${a.callout.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${sw}"/>${end('ClosedArrow', ...a.callout[0], Math.atan2(a.callout[0][1] - a.callout[1][1], a.callout[0][0] - a.callout[1][0]), sw, color, color)}<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${a.fill ?? 'none'}" stroke="${color}" stroke-width="${sw}"/>` : a.fill || a.width ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${a.fill ?? 'none'}" stroke="${a.width ? color : 'none'}" stroke-width="${a.width ?? 0}"/>` : ''}<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${selected ? color : 'none'}" stroke-dasharray="3 2" stroke-width="0.6"/><foreignObject x="${x}" y="${y}" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" class="pdf-freetext" style="color:${color};font-size:${a.fontSize ?? 14}px;text-align:${['left', 'center', 'right'][a.align ?? 0] ?? 'left'}${a.bold ? ';font-weight:700' : ''}${a.italic ? ';font-style:italic' : ''}">${escapeHtml(a.contents ?? '')}</div></foreignObject>`; break;
    case 'ink': body = (a.points ?? []).map((list) => `<polyline points="${list.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${op}"/>`).join(''); break;
    case 'square': body = `<rect x="${x + sw / 2}" y="${y + sw / 2}" width="${Math.max(0, w - sw)}" height="${Math.max(0, h - sw)}" fill="${a.fill ?? 'none'}" fill-opacity="${op}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${op}" ${dash}/>`; break;
    case 'circle': body = `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.max(0, w / 2 - sw / 2)}" ry="${Math.max(0, h / 2 - sw / 2)}" fill="${a.fill ?? 'none'}" fill-opacity="${op}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${op}" ${dash}/>`; break;
    case 'line': case 'arrow': {
      const [[x1, y1], [x2, y2]] = a.points?.[0] ?? [[x, y], [x + w, y + h]];
      const [from, to] = a.ends ?? ['None', a.type === 'arrow' ? 'ClosedArrow' : 'None'];
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const label = a.measure && a.contents ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 4}" fill="${color}" font-size="10" text-anchor="middle" font-family="sans-serif">${escapeHtml(a.contents)}</text>` : '';
      body = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-opacity="${op}" ${dash}/>${end(to, x2, y2, ang, sw, color, a.fill)}${end(from, x1, y1, ang + Math.PI, sw, color, a.fill)}${label}`;
      break;
    }
    case 'stamp': body = `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="none" stroke="${color}" stroke-width="2.5"/><text x="${x + w / 2}" y="${y + h / 2}" fill="${color}" font-size="${Math.min(h * 0.55, w / Math.max(3, (a.contents ?? '').length) * 1.6)}" font-weight="700" text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${escapeHtml(a.contents ?? '')}</text></g>`; break;
    case 'polygon': case 'polyLine': {
      const pts = a.points?.[0] ?? [];
      const shape = a.cloud ? `<path d="${cloudPath(pts)}"` : `<${a.type === 'polygon' ? 'polygon' : 'polyline'} points="${pts.map((p) => p.join(',')).join(' ')}"`;
      const mid = pts.reduce((m, p) => [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length], [0, 0]);
      const ends = a.type === 'polyLine' && a.ends && pts.length > 1 ? end(a.ends[1], ...pts[pts.length - 1], Math.atan2(pts[pts.length - 1][1] - pts[pts.length - 2][1], pts[pts.length - 1][0] - pts[pts.length - 2][0]), sw, color, a.fill) + end(a.ends[0], ...pts[0], Math.atan2(pts[0][1] - pts[1][1], pts[0][0] - pts[1][0]), sw, color, a.fill) : '';
      body = `${shape} fill="${a.type === 'polygon' ? a.fill ?? 'none' : 'none'}" fill-opacity="${op}" stroke="${color}" stroke-width="${sw}" stroke-opacity="${op}" stroke-linejoin="round" ${dash}/>${ends}${a.measure && a.contents ? `<text x="${mid[0]}" y="${mid[1]}" fill="${color}" font-size="10" text-anchor="middle" font-family="sans-serif">${escapeHtml(a.contents)}</text>` : ''}`;
      break;
    }
    case 'caret': body = `<path d="M${x} ${y + h}Q${x + w / 2} ${y + h} ${x + w / 2} ${y}Q${x + w / 2} ${y + h} ${x + w} ${y + h}Z" fill="${color}"/>`; break;
    case 'redact': body = quads.map((q) => `<rect x="${q[0]}" y="${q[1]}" width="${q[2]}" height="${q[3]}" fill="${a.fill && a.fill !== 'none' ? a.fill : '#000000'}" fill-opacity="0.25" stroke="${color}" stroke-width="1.2"/>`).join(''); break;
    case 'file': body = `<g transform="translate(${x} ${y}) scale(${w / 24} ${h / 24})"><rect width="24" height="24" fill="transparent"/><path d="M19 11l-7.5 7.5a4.5 4.5 0 0 1-6.4-6.4L13 4.3a3 3 0 0 1 4.2 4.2l-7.6 7.6a1.5 1.5 0 0 1-2.1-2.1L14 7.6" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`; break;
    case 'link': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent" class="pdf-link"/>${selected ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="pdf-link-box"/>` : ''}`; break;
    case 'image': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent"/>`; break;
    default: body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${color}"/>`;
  }
  return `<g class="pdf-annot" data-annot="${escapeHtml(a.id ?? '')}">${body}${sel}</g>`;
}

/** An annotation put `dx`, `dy` further. */
export function moved(a, dx, dy) {
  const at = ([x, y]) => [x + dx, y + dy];
  return { ...a, rect: [a.rect[0] + dx, a.rect[1] + dy, a.rect[2], a.rect[3]], ...(a.quads ? { quads: a.quads.map((q) => [q[0] + dx, q[1] + dy, q[2], q[3]]) } : {}), ...(a.points ? { points: a.points.map((l) => l.map(at)) } : {}), ...(a.callout ? { callout: a.callout.map(at) } : {}) };
}
