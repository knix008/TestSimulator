// The floor plan under the model. Its lines stay out of the undo history: the model
// holds an id and where the drawing lies, the lines are kept here and go into the file.
const drawings = new Map();
let counter = 0;

export const UNDERLAY_NUMBERS = { x: 0, y: 0, rot: 0, scale: 1, opacity: 60 };
export function addUnderlay(name, { lines, texts = [], width, height }, at = {}) {
  const id = `u${Date.now().toString(36)}${counter++}`;
  drawings.set(id, { lines, texts, width, height });
  return { id, name, visible: true, ...UNDERLAY_NUMBERS, ...at };
}
export const underlayDrawing = (u) => (u ? drawings.get(u.id) ?? null : null);

/** From a model file (with its lines) or a copy of the model in memory (without). */
export function normalizeUnderlay(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let id = String(raw.id ?? '');
  if (raw.drawing && Array.isArray(raw.drawing.lines)) {
    const d = raw.drawing; const num = (v) => Number(v) || 0;
    ({ id } = addUnderlay('', { lines: d.lines.filter((p) => Array.isArray(p) && p.length >= 4 && p.length % 2 === 0).map((p) => p.map(num)), texts: (Array.isArray(d.texts) ? d.texts : []).map((q) => ({ x: num(q.x), y: num(q.y), h: num(q.h), rot: num(q.rot), text: String(q.text ?? '') })), width: num(d.width), height: num(d.height) }));
  }
  if (!drawings.has(id)) return null;
  const out = { id, name: String(raw.name ?? ''), visible: raw.visible !== false };
  for (const [key, def] of Object.entries(UNDERLAY_NUMBERS)) { const v = Number(raw[key] ?? def); out[key] = Number.isFinite(v) ? v : def; }
  if (!(out.scale > 0)) out.scale = 1;
  out.opacity = Math.max(5, Math.min(100, out.opacity));
  return out;
}
/** With the lines, for the model file. */
export const packUnderlay = (u) => { const d = underlayDrawing(u); return d ? { ...u, drawing: d } : null; };

/** Corners of the drawing on the floor: { x0, y0, x1, y1 }. */
export function underlayBounds(u) {
  const d = underlayDrawing(u); if (!d) return null;
  const a = (u.rot * Math.PI) / 180; const q = [[0, 0], [d.width, 0], [0, d.height], [d.width, d.height]].map(([x, y]) => [u.x + (x * Math.cos(a) - y * Math.sin(a)) * u.scale, u.y + (x * Math.sin(a) + y * Math.cos(a)) * u.scale]);
  return { x0: Math.min(...q.map((p) => p[0])), y0: Math.min(...q.map((p) => p[1])), x1: Math.max(...q.map((p) => p[0])), y1: Math.max(...q.map((p) => p[1])) };
}
