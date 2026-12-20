// The tool in hand, which survives switching workspaces. What belongs to a brush or to a paint mode is kept with the brushes of the document; the
// names here are ways to it, so that scripts and the other editors go on as before.
import { activeBrush, activeBrushId, brushesOf, findBrush, modeOfDoc, modeValue, setActiveBrush, setBrushValue, setModeValue } from '../core/brushes.js';
import { activeObject } from '../core/doc.js';

let app = null;
export const bindSession = (to) => { app = to; };

/** The kinds of sculpting brush as they were called before there was more than one plane. */
export const oldName = (type) => (type === 'PLANE' ? 'FLATTEN' : type);
const newName = (name) => (name === 'FLATTEN' ? 'PLANE' : name);

const lastOf = new Map(); // mode|kind → the brush of that kind last in hand
/** Takes up a brush of a kind: the one last used, or the first. */
export function takeKind(doc, mode, kind) {
  const type = newName(kind);
  const now = activeBrush(doc, mode);
  if (now.values.type === type) return false;
  const of = brushesOf(doc, mode).filter((b) => b.values.type === type);
  const id = lastOf.get(`${mode}|${type}`);
  const to = of.some((b) => b.id === id) ? id : of[0]?.id;
  return Boolean(to) && takeBrush(doc, mode, to);
}
export function takeBrush(doc, mode, id) {
  const now = activeBrushId(doc, mode);
  lastOf.set(`${mode}|${findBrush(doc, now)?.values.type}`, now);
  return setActiveBrush(doc, mode, id);
}

const mode = () => modeOfDoc(app.doc) ?? 'IMAGE';
const brush = (key, of = mode) => ({ get: () => activeBrush(app.doc, of()).values[key], set: (v) => setBrushValue(app.doc, of(), key, v) });
const sculpt = (key) => ({ get: () => modeValue(app.doc, 'SCULPT', key), set: (v) => setModeValue(app.doc, 'SCULPT', key, v) });
const shared = (key) => { const of = () => modeOfDoc(app.doc) ?? 'SCULPT'; return { get: () => modeValue(app.doc, of(), key), set: (v) => setModeValue(app.doc, of(), key, v) }; };
const painted = () => { const o = activeObject(app.doc); return o?.type === 'MESH' ? o.data : null; };

export const sessionTool = { name: 'select', stencil: '', stencilMode: 'COLOR', stencilSize: 256, stencilAngle: 0, cloneAt: null };
for (const [name, way] of Object.entries({
  brush: { get: () => oldName(activeBrush(app.doc, 'SCULPT').values.type), set: (v) => takeKind(app.doc, 'SCULPT', v) },
  paintTool: { get: () => activeBrush(app.doc, 'IMAGE').values.type, set: (v) => takeKind(app.doc, 'IMAGE', v) },
  radius: brush('radius'), strength: brush('strength'), paintColor: brush('color'), paintBlend: brush('blend'), weight: brush('weight', () => 'WEIGHT'),
  symmetryX: shared('symmetryX'), symmetryY: shared('symmetryY'), symmetryZ: shared('symmetryZ'),
  dyntopo: sculpt('dyntopo'), detail: sculpt('detail'), detailMode: sculpt('detailMode'), detailPixels: sculpt('detailPixels'), detailPercent: sculpt('detailPercent'), detailMethod: sculpt('detailMethod'),
  group: { get: () => { const m = painted(); return m?.vgroups?.[m.activeGroup ?? 0]?.name ?? ''; }, set: (v) => { const m = painted(); const i = m?.vgroups?.findIndex((g) => g.name === v) ?? -1; if (i >= 0) m.activeGroup = i; } },
})) Object.defineProperty(sessionTool, name, { ...way, enumerable: true });
