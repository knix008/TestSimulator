// Names over the globe and the flat map, from the atlas inside the program: countries, towns, seas, lakes.
// What matters more is written first; what would cover a name already there is left out.
import { ask } from './engine.js';
import { lang } from './i18n.js';

let all = null;
/** The atlas as lists, once. */
export const atlas = () => (all ??= ask('atlas-names'));

const wide = new Map();
const width = (g, font, t) => { const k = `${font}|${t}`; let w = wide.get(k); if (w === undefined) { if (wide.size > 9000) wide.clear(); g.font = font; w = g.measureText(t).width; wide.set(k, w); } return w; };
/** From which enlargement on a town is written. */
const townFrom = (p) => (p.top ? Math.min(3.9 + p.r * 0.35, 3.2 + p.r / 1.5) : 3.8 + p.r / 1.5);

/** `level`: how large the world is drawn, as the zoom of a map with tiles of 256. `at(lon, lat)`: where on
 *  the picture, or null. `far`: shows only names that lie well in view. Answers how many were written. */
export function writeNames(g, { level, at, w, h, font, most = 90, room = 1, taken = [] }) {
  const a = atlas(); const ko = lang() === 'ko'; let n = 0;
  const free = (b) => { for (const t of taken) if (b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]) return false; taken.push(b); return true; };
  g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const write = (v, style, size, ink, edge, { dot = null, spread = 0 } = {}) => {
    if (n >= most) return;
    const p = at(v.lon, v.lat); if (!p || p[0] < -20 || p[1] < -10 || p[0] > w + 20 || p[1] > h + 10) return;
    const t = ko ? v.ko : v.en; const f = `${style} ${size}px ${font}`; const tw = width(g, f, t) + spread * t.length;
    const y = dot ? p[1] - size * 0.95 : p[1]; const pad = 4 * room;
    if (!free([p[0] - tw / 2 - pad, y - size * 0.65 - pad / 2, p[0] + tw / 2 + pad, y + size * 0.65 + pad / 2 + (dot ? 7 : 0)])) return;
    n++; g.font = f; if ('letterSpacing' in g) g.letterSpacing = `${spread}px`;
    g.lineWidth = 3; g.strokeStyle = edge; g.strokeText(t, p[0], y); g.fillStyle = ink; g.fillText(t, p[0], y);
    if (dot) { g.beginPath(); if (dot === 'top') g.rect(p[0] - 3, p[1] - 3, 6, 6); else g.arc(p[0], p[1], 2.6, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#20242e'; g.stroke(); }
  };
  if (level < 7.6) for (const c of a.countries) if (c.r <= level + 0.9) write(c, '700', c.r < 3 ? 14 : 12.5, '#ffffff', 'rgba(16,24,38,.82)');
  for (const s of a.seas) if (s.r ? level > 3.3 : level > 2) write(s, 'italic 500', s.r ? 12 : 13.5, '#bfe4ff', 'rgba(8,34,66,.72)', { spread: s.r ? 0 : 2 });
  for (const p of a.places) { if (n >= most) break; if (townFrom(p) <= level) write(p, p.top ? '600' : '500', p.top ? 12 : 11.5, p.top ? '#ffe9a8' : '#f2f5fa', 'rgba(16,24,38,.85)', { dot: p.top ? 'top' : 'town' }); }
  if (level > 4.5) for (const l of a.lakes) if (l.r + 4.2 <= level) write(l, 'italic 500', 11, '#bfe4ff', 'rgba(8,34,66,.72)');
  g.restore();
  return n;
}
