// Ghosts of a drawing: the drawings before and after the one shown, faint and in colours of their own, so that the next one can be drawn to them.
// They belong to the 3D view; no render has them. `data.onion` says how, `layer.noGhosts` and a material's `ghost` leave something out.
import { gpencilMeshes, keysOf } from './gpencil.js';
import { editFrames } from './gpenciledit.js';

export const ONION = {
  on: { def: false, en: 'Show Ghosts', ko: '앞뒤 그림 비쳐 보이기' },
  mode: { def: 'RELATIVE', options: ['ABSOLUTE', 'RELATIVE', 'SELECTED'], en: 'Mode', ko: '고르는 법' },
  opacity: { def: 0.5, min: 0, max: 1, step: 0.05, en: 'Opacity', ko: '불투명도' },
  filter: { def: 'ALL', options: ['ALL', 'KEYFRAME', 'BREAKDOWN'], en: 'Keyframe Type', ko: '키프레임 종류' },
  before: { def: 1, min: 0, max: 120, step: 1, int: true, en: 'Before', ko: '앞 그림' }, after: { def: 1, min: 0, max: 120, step: 1, int: true, en: 'After', ko: '뒤 그림' },
  colors: { def: true, en: 'Custom Colors', ko: '색 정하기' },
  beforeColor: { def: [0.145098, 0.419608, 0.137255], color: true, en: 'Before Color', ko: '앞 그림 색' }, afterColor: { def: [0.12549, 0.082353, 0.529412], color: true, en: 'After Color', ko: '뒤 그림 색' },
  fade: { def: true, en: 'Fade', ko: '멀수록 옅게' }, loop: { def: false, en: 'Show Start Frame', ko: '되풀이로 잇기' },
};
export const onionOf = (data) => Object.fromEntries(Object.entries(ONION).map(([k, p]) => [k, data.onion?.[k] ?? p.def]));

/** The frames of a layer whose drawings show as ghosts: [{ frame, away }], `away` telling how many drawings before (−) or after (+) the one shown. */
export function ghostFrames(layer, frame, onion) {
  if (!layer.keyed) return [];
  const keys = keysOf(layer);
  const now = keys.findLastIndex((f) => f <= frame);
  const kind = (f) => onion.filter === 'ALL' || (onion.filter === 'BREAKDOWN') === Boolean(layer.breakdowns?.includes(f));
  const out = [];
  keys.forEach((f, i) => {
    if (i === now || !kind(f) || (onion.mode === 'SELECTED' && !layer.selFrames?.includes(f))) return;
    const reach = (away) => (onion.mode === 'ABSOLUTE' ? Math.abs(f - frame) : Math.abs(away)) <= (away < 0 ? onion.before : onion.after);
    const away = i - now;
    if (onion.mode === 'SELECTED' || reach(away)) { out.push({ frame: f, away }); return; }
    // An animation that repeats goes on with its first drawings after the last, and comes to the first ones from the last.
    if (!onion.loop || onion.mode !== 'RELATIVE') return;
    const around = away < 0 ? away + keys.length : away - keys.length;
    if (reach(around)) out.push({ frame: f, away: around });
  });
  return out.sort((a, b) => Math.abs(b.away) - Math.abs(a.away) || a.away - b.away);
}

/**
 * The ghosts of a drawing at a frame, as `gpencilMeshes` gives drawings: those furthest away first. `multi`: drawings edited together with the one shown
 * are seen as they are.
 */
export function gpencilGhosts(data, frame, deform = null, multi = false) {
  const onion = onionOf(data);
  const at = new Map();
  const whole = new Set();
  if (multi && data.multiFrame) for (const layer of data.layers) {
    const keys = keysOf(layer);
    const now = keys.findLastIndex((f) => f <= frame);
    for (const f of editFrames(data, layer, frame)) { const away = keys.indexOf(f) - now; if (!layer.keyed || away === 0) continue; whole.add(`${layer.name}|${f}`); const key = `${away}|${f}|whole`; if (!at.has(key)) at.set(key, { frame: f, away, whole: true, layers: new Set() }); at.get(key).layers.add(layer); }
  }
  if (!onion.on && !whole.size) return [];
  if (onion.on) for (const layer of data.layers) if (!layer.noGhosts) for (const g of ghostFrames(layer, frame, onion)) { if (whole.has(`${layer.name}|${g.frame}`)) continue; const key = `${g.away}|${g.frame}`; if (!at.has(key)) at.set(key, { ...g, layers: new Set() }); at.get(key).layers.add(layer); }
  const style = deform?.style && ((slot) => { const s = deform.style(slot); return s?.ghost ? { ...s, hide: true } : s; });
  return [...at.values()].sort((a, b) => Math.abs(b.away) - Math.abs(a.away) || a.away - b.away).flatMap((g) => {
    const fade = g.whole ? 1 : onion.opacity / (onion.fade ? Math.abs(g.away) : 1);
    const color = onion.colors && !g.whole ? (g.away < 0 ? onion.beforeColor : onion.afterColor) : null;
    return gpencilMeshes({ ...data, layers: data.layers.map((l) => (g.layers.has(l) ? l : { ...l, hide: true })) }, g.frame, deform && { ...deform, ...(style && !g.whole ? { style } : {}) })
      .map((part) => ({ ...part, ghost: g.away, opacity: part.opacity * fade, ...(color ? { color, fillColor: color, lineLook: null, fillLook: null } : {}) }));
  });
}
/** The parts of a drawing on top of its ghosts, each drawing in front of the one before it. */
export function withGhosts(parts, data, frame, deform = null, multi = false) {
  const ghosts = gpencilGhosts(data, frame, deform, multi);
  if (!ghosts.length) return parts;
  let floor = 0;
  let [top, away] = [0, null];
  const lift = (p) => { for (const m of [p.fills, p.lines]) if (m.order) { m.order = m.order.map((at) => at + floor); for (const at of m.order) if (at >= top) top = at + 1; } };
  for (const p of [...ghosts, ...parts]) { const g = p.ghost ?? 0; if (away !== null && g !== away) floor = top; away = g; lift(p); }
  return [...ghosts, ...parts];
}
