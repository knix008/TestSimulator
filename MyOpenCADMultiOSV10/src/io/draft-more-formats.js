// More 2D drafting formats: OCA (the open CAD text format: points, lines, circles, arcs and areas) and airfoil
// DAT profiles (Selig and Lednicer point lists). OCA reads and writes; DAT reads into a closed wire.
import { defineFormat, asText, stemOf } from './formats.js';
import { codeError } from '../core/document.js';
import { itemsToDraft } from './draft-formats.js';
import { classifyEdge, edgesOf, circumcenter, dist } from '../wb/draft-geom.js';

const num = (v) => { const r = Math.round(Number(v) * 1e6) / 1e6; return Object.is(r, -0) ? '0' : String(r); };

// ───────────────────────── OCA

/**
 * Reads OCA text into drawing items ({ kind: 'poly' | 'circle' | 'arc', … } as itemsToDraft takes them).
 * Lines: "Pn=x;y;z" points · "Ln=P1 P2 …" polylines (points by name or inline "P(x y z)") · "Cn=P1 r" circles ·
 * "Cn=P1 P2 P3" arcs through three points · "An=L1 L2 …" areas (closed outlines, filled) · "DEFCOL r g b" colour ·
 * "#" comments. Unknown lines are skipped.
 */
export function readOca(text) {
  const points = new Map(); const lines = new Map(); const items = []; let color = null;
  const pointOf = (tok) => {
    const inline = /^P\(([^)]*)\)$/i.exec(tok);
    if (inline) { const v = inline[1].split(/[\s;,]+/).filter(Boolean).map(Number); return [v[0] || 0, v[1] || 0, v[2] || 0]; }
    return points.get(tok.toUpperCase()) ?? null;
  };
  const tokens = (rest) => rest.match(/P\([^)]*\)|[^\s]+/gi) ?? [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const col = /^DEFCOL\s+(\d+)\s+(\d+)\s+(\d+)/i.exec(line);
    if (col) { color = `#${[col[1], col[2], col[3]].map((v) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, '0')).join('')}`; continue; }
    const m = /^([PLCA]\d+)\s*=\s*(.*)$/i.exec(line);
    if (!m) continue;
    const id = m[1].toUpperCase(); const rest = m[2].trim();
    if (id[0] === 'P') { const v = rest.split(/[\s;,]+/).filter(Boolean).map(Number); points.set(id, [v[0] || 0, v[1] || 0, v[2] || 0]); continue; }
    const tk = tokens(rest);
    if (id[0] === 'L') {
      const pts = tk.map(pointOf).filter(Boolean);
      if (pts.length >= 2) { lines.set(id, pts); items.push({ kind: 'poly', pts, closed: false, color, layer: 'OCA' }); }
      continue;
    }
    if (id[0] === 'C') {
      const c = pointOf(tk[0] ?? '');
      if (!c) continue;
      if (tk.length === 2 && Number.isFinite(Number(tk[1]))) { items.push({ kind: 'circle', c, r: Number(tk[1]), color, layer: 'OCA' }); continue; }
      const b = pointOf(tk[1] ?? ''); const e = pointOf(tk[2] ?? '');
      if (!b || !e) continue;
      const center = circumcenter(c, b, e);
      if (!center) { items.push({ kind: 'poly', pts: [c, b, e], closed: false, color, layer: 'OCA' }); continue; }
      const ang = (p) => { let t = (Math.atan2(p[1] - center[1], p[0] - center[0]) * 180) / Math.PI; if (t < 0) t += 360; return t; };
      const a0 = ang(c); const a1 = ang(b); const a2 = ang(e);
      const ccw = (x, y) => ((y - x) % 360 + 360) % 360;
      const [first, last] = ccw(a0, a1) <= ccw(a0, a2) ? [a0, a2] : [a2, a0];
      items.push({ kind: 'arc', c: center, r: dist(center, c), a0: first, a1: last <= first ? last + 360 : last, color, layer: 'OCA' });
      continue;
    }
    if (id[0] === 'A') {
      // An area: its outline lines joined end to end (each line is drawn once, as part of the area).
      const parts = tk.map((t) => lines.get(t.toUpperCase())).filter(Boolean);
      if (!parts.length) continue;
      const pts = [...parts[0]];
      for (const part of parts.slice(1)) { const seg = dist(part[0], pts.at(-1)) < dist(part.at(-1), pts.at(-1)) ? part : [...part].reverse(); pts.push(...seg.slice(dist(seg[0], pts.at(-1)) < 1e-9 ? 1 : 0)); }
      if (pts.length > 2 && dist(pts[0], pts.at(-1)) < 1e-9) pts.pop();
      for (const part of parts) { const k = items.findIndex((it) => it.kind === 'poly' && it.pts === part); if (k >= 0) items.splice(k, 1); }
      items.push({ kind: 'poly', pts, closed: true, face: true, color, layer: 'OCA' });
    }
  }
  return items;
}

/** OCA text of draft objects (their edges: lines and polylines, circles, arcs through three points). */
export function writeOca(doc, R, names) {
  const out = ['#oca', '#exported by MyOpenCAD (mm)', 'DEFCOL 0 0 0'];
  let np = 0; let nl = 0; let nc = 0;
  const point = (p) => { np++; out.push(`P${np}=${num(p[0])};${num(p[1])};${num(p[2])}`); return `P${np}`; };
  let any = false;
  for (const n of names) {
    const r = doc.results.get(n);
    if (!r?.shape) continue;
    for (const e of edgesOf(r.shape)) {
      const c = classifyEdge(R, e);
      any = true;
      if (c.kind === 'line') { const a = point(c.a); const b = point(c.b); nl++; out.push(`L${nl}=${a} ${b}`); }
      else if (c.kind === 'circle' && c.full) { const p = point(c.center); nc++; out.push(`C${nc}=${p} ${num(c.r)}`); }
      else if (c.kind === 'circle') { const a = point(c.a); const m = point(c.m); const b = point(c.b); nc++; out.push(`C${nc}=${a} ${m} ${b}`); }
      else {
        const pts = c.points ?? [];
        if (pts.length < 2) continue;
        const ids = pts.map(point); nl++; out.push(`L${nl}=${ids.join(' ')}`);
      }
    }
  }
  if (!any) throw codeError('format.nothingToExport');
  return `${out.join('\n')}\n`;
}

defineFormat('oca', {
  ext: ['oca', 'gcad'], ko: 'OCA 도면', en: 'OCA drawing', binary: false, kind: '2d', mime: 'text/plain',
  import: async (data, { doc }) => {
    const items = readOca(asText(data));
    if (!items.length) throw codeError('format.empty', 'OCA');
    const made = itemsToDraft(doc, items, { makeLayers: false });
    // Areas are filled outlines.
    items.forEach((it, i) => { if (it.face && made[i]) doc.setProp(made[i], 'MakeFace', true); });
    return made;
  },
  export: async (names, { doc, R }) => writeOca(doc, R, names),
});

// ───────────────────────── airfoil DAT

/**
 * Reads an airfoil profile: { name, points: [[x, y], …] } going round the profile once (trailing edge → upper
 * side → leading edge → lower side). Selig files list it so; Lednicer files list the two sides from the leading
 * edge after a line of their point counts.
 */
export function readAirfoilDat(text) {
  const rows = []; let name = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const w = raw.trim().split(/[\s,]+/).filter(Boolean);
    if (w.length >= 2 && w.slice(0, 2).every((x) => Number.isFinite(Number(x)))) rows.push([Number(w[0]), Number(w[1])]);
    else if (!rows.length && raw.trim() && !name) name = raw.trim();
  }
  if (rows.length < 3) throw codeError('format.empty', 'airfoil');
  let points = rows;
  if (rows[0][0] > 1.5 && rows[0][1] > 1.5) {
    const nu = Math.round(rows[0][0]); const nl = Math.round(rows[0][1]);
    const upper = rows.slice(1, 1 + nu); const lower = rows.slice(1 + nu, 1 + nu + nl);
    points = [...upper.reverse(), ...lower.slice(dist([...lower[0], 0], [...upper.at(-1), 0]) < 1e-9 ? 1 : 0)];
  }
  // The closing point repeats the first at a sharp trailing edge.
  if (points.length > 3 && Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) < 1e-9) points = points.slice(0, -1);
  return { name, points };
}

defineFormat('airfoil', {
  ext: ['dat'], ko: '날개 단면 DAT', en: 'Airfoil DAT profile', binary: false, kind: '2d', mime: 'text/plain',
  import: async (data, { doc, name, options = {} }) => {
    const { name: title, points } = readAirfoilDat(asText(data));
    const chord = Number(options.chord) > 0 ? Number(options.chord) : 100;
    const o = doc.addObject('draft.wire', { label: doc.uniqueLabel(title || stemOf(name) || 'Airfoil'), props: { Points: points.map(([x, y]) => [x * chord, y * chord, 0]), Closed: true, MakeFace: true } });
    return [o.name];
  },
});

export const DRAFT_MORE_FORMATS_LOADED = true;
