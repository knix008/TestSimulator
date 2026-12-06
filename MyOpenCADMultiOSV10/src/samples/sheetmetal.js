// Sheet metal samples: a bracket with walls and bend reliefs, and an enclosure with closed corners, hems and a louver;
// each with its flat pattern beside it. Edges and faces are picked by where they are on the model (after a recompute
// in the build), the same way the workbench's commands take them from the 3D view.
import { createSketchGeometry, addRectangle, addCircle } from '../cad/sketch.js';
import { sheetEdgeName, sheetFaceName } from '../wb/sheetmetal.js';

const at = (x, y, z) => ({ base: [x, y, z], axis: [0, 0, 1], angle: 0 });
const ko = (doc) => doc.language === 'ko';
const add = (doc, type, props, label) => doc.addObject(type, { label, props }).name;
const hide = (doc, ...names) => { for (const n of names) doc.setView(n, 'Visibility', false); };

async function built(doc, R) {
  const r = await doc.recompute({ kernel: () => R });
  if (r?.errors?.length) throw new Error(`sample build: ${JSON.stringify(r.errors)}`);
}

/** The edge name of wall `panel`'s edge `edge` (top or bottom face) of a built sheet metal feature. */
function edgeOf(doc, name, panel, edge, top = true) {
  const sub = sheetEdgeName(doc.results.get(name), panel, edge, top);
  if (!sub) throw new Error(`${name}: no edge ${panel}/${edge}`);
  return { obj: name, subs: [sub] };
}

export const SHEETMETAL_SAMPLES = [
  {
    id: 'sm-bracket', group: 'drawing', icon: 'smWall', workbench: 'sheetmetal', view: 'iso',
    ko: ['판금 브래킷', '구멍 뚫린 판에 위·아래로 굽힌 벽, 굽힘 릴리프, 옆에 펼친 모양'],
    en: ['Sheet metal bracket', 'A drilled plate with walls bent up and down, bend reliefs, and its flat pattern beside it'],
    async build(doc, { R }) {
      const k = ko(doc);
      const g = createSketchGeometry();
      addRectangle(g, 0, 0, 80, 50); addCircle(g, 20, 25, 4); addCircle(g, 60, 25, 4);
      const sk = add(doc, 'sketch', { MapMode: 'XY', Geometry: g }, k ? '바탕 스케치' : 'Base sketch');
      const base = add(doc, 'sm.baseWall', { Sketch: sk, Thickness: 2, Radius: 2, Material: 'steel' }, k ? '바탕 판' : 'Base plate');
      await built(doc, R);
      // A narrower wall up on the front edge (gaps and rectangular reliefs), a full wall down on the back edge.
      const front = add(doc, 'sm.wall', { Base: base, Edges: edgeOf(doc, base, 1, 0, true), Length: 30, Gap1: 12, Gap2: 12, Relief: 'rect', ReliefWidth: 2, ReliefDepth: 2, Position: 'materialInside' }, k ? '앞 벽' : 'Front wall');
      await built(doc, R);
      const back = add(doc, 'sm.wall', { Base: front, Edges: edgeOf(doc, front, 1, 2, false), Length: 20, Angle: 90 }, k ? '뒤 벽' : 'Back wall');
      await built(doc, R);
      const flat = add(doc, 'sm.unfold', { Base: back, Placement: at(110, 0, 0) }, k ? '펼친 모양' : 'Flat pattern');
      add(doc, 'sm.flatSketch', { Source: flat, Placement: at(110, 0, 2.05) }, k ? '펼친 윤곽' : 'Flat outline');
      hide(doc, sk, base, front);
      doc.setView(back, 'ShapeColor', '#9fb4c8');
    },
  },
  {
    id: 'sm-enclosure', group: 'drawing', icon: 'smHem', workbench: 'sheetmetal', view: 'iso',
    ko: ['판금 함체', '네 벽을 세우고 모서리를 닫은 상자, 윗가장자리 헤밍, 옆면 루버, 옆에 펼친 모양'],
    en: ['Sheet metal enclosure', 'A tray with four walls and closed corners, hemmed top edges, a louver in a side, and its flat pattern'],
    async build(doc, { R }) {
      const k = ko(doc);
      const g = createSketchGeometry();
      addRectangle(g, 0, 0, 120, 80);
      const sk = add(doc, 'sketch', { MapMode: 'XY', Geometry: g }, k ? '바닥 스케치' : 'Bottom sketch');
      const base = add(doc, 'sm.baseWall', { Sketch: sk, Thickness: 1.5, Radius: 1.5, Material: 'galvanized', KFactorMode: 'material' }, k ? '바닥' : 'Bottom');
      await built(doc, R);
      const sides = [0, 1, 2, 3].map((i) => sheetEdgeName(doc.results.get(base), 1, i, true));
      const walls = add(doc, 'sm.wall', { Base: base, Edges: { obj: base, subs: sides }, Length: 40, LengthType: 'outer', Position: 'materialInside' }, k ? '네 벽' : 'Four walls');
      await built(doc, R);
      const corners = add(doc, 'sm.corner', { Base: walls, CornerType: 'closed', Gap: 0.2 }, k ? '닫힌 모서리' : 'Closed corners');
      await built(doc, R);
      // Hems on the top edges of the long walls, folded inward.
      const model = doc.results.get(corners).sheet;
      const long = model.bends.filter((b) => b.edge === 0 || b.edge === 2).map((b) => b.child);
      const hemEdges = long.map((p) => sheetEdgeName(doc.results.get(corners), p, 1, true));
      const hem = add(doc, 'sm.hem', { Base: corners, Edges: { obj: corners, subs: hemEdges }, HemType: 'open', Length: 6, Gap: 1.5 }, k ? '헤밍' : 'Hems');
      await built(doc, R);
      // A louver in a short side wall.
      const side = doc.results.get(hem).sheet.bends.find((b) => b.edge === 1).child;
      const louver = add(doc, 'sm.form', { Base: hem, Face: { obj: hem, subs: [sheetFaceName(doc.results.get(hem), side, false)] }, Tool: 'louver', Length: 30, Width: 6, Depth: 3, Rotation: 90 }, k ? '루버' : 'Louver');
      await built(doc, R);
      add(doc, 'sm.unfold', { Base: louver, Placement: at(150, 0, 0) }, k ? '펼친 모양' : 'Flat pattern');
      hide(doc, sk, base, walls, corners, hem);
      doc.setView(louver, 'ShapeColor', '#b8c4b0');
    },
  },
];
