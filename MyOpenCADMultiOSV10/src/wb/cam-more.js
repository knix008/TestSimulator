// The rest of the CAM workbench: 3D pocket, slot, V-carve, tapping, probing, custom G-code and a profile along
// curves; boundary, rotary axis map, height correction and array dressups; a tool library, a setup sheet and a
// sanity check of a job. Loaded after cam.js (through parity-more.js).
import { P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { defineCommand, createCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { defineOp, defineDressup, OP_TYPES, DRESSUP_TYPES, PATH_TYPES, jobOf, jobPathNames } from './cam-types.js';
import { TOOL_TYPES, TOOL_NAMES, PathBuilder, stepLevels, stockBox, cutterOf, expandMoves, round } from './cam-lib.js';
import { offsetLoops, loopArea, dropCutter } from '../cad/cam-geom.js';
import { cycleTime, formatTime } from './cam-gcode.js';
import { currentJob, jobPaths } from './cam.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const T = (app, ko, en) => ((app.lang?.() ?? 'ko') === 'ko' ? ko : en);
const sel = (app) => app.selectedObjects?.() ?? [];
const D2R = Math.PI / 180;
const builder = (I) => new PathBuilder({ tool: I.tool, clearance: I.clearance, safe: I.safe, top: stockBox(I.stock).z1 });
const depthsOf = (I, autoStart, autoFinal) => (I.p.AutoDepths === false ? { start: Number(I.p.StartDepth), final: Number(I.p.FinalDepth) } : { start: autoStart, final: autoFinal });
const closedLine = (pl) => pl.length > 2 && Math.hypot(pl[0][0] - pl.at(-1)[0], pl[0][1] - pl.at(-1)[1]) < 1e-6;

// The new tool kinds: thread mills and taps.
for (const [k, ko, en] of [['threadmill', '나사 밀', 'Thread mill'], ['tap', '탭', 'Tap']]) {
  if (!TOOL_TYPES.includes(k)) TOOL_TYPES.push(k);
  TOOL_NAMES[k] = [ko, en];
}

// ───────────────────────── generators

/** 3D pocket: layered roughing of the region between the stock top and the model surface (drop cutter at every level). */
export function genPocket3d(I) {
  const { model, tool, stock } = I;
  const b = stockBox(stock); const allow = Math.max(0, Number(I.p.StockToLeave) || 0);
  const { start, final } = depthsOf(I, b.z1, Math.max(b.z0, model.lo[2]));
  const step = Math.max(0.01, ((Number(I.p.StepOver) || 40) / 100) * tool.d);
  const sample = Math.max(0.1, Number(I.p.SampleInterval) || 1);
  const grid = model.grid(); const cutter = cutterOf(tool);
  if (cutter.type === 'drill') cutter.type = 'flat';
  const surf = (x, y) => dropCutter(grid, cutter, x, y, final) + allow;
  const x0 = Math.max(b.x0, model.lo[0] - tool.r); const x1 = Math.min(b.x1, model.hi[0] + tool.r);
  const y0 = Math.max(b.y0, model.lo[1] - tool.r); const y1 = Math.min(b.y1, model.hi[1] + tool.r);
  const nx = Math.max(2, Math.ceil((x1 - x0) / sample) + 1);
  const pb = builder(I);
  for (const z of stepLevels(start, final, Math.max(0.01, Number(I.p.StepDown) || tool.d))) {
    let flip = false; let first = true;
    for (let y = y0; y <= y1 + 1e-9; y += step) {
      const xs = Array.from({ length: nx }, (_, k) => x0 + ((x1 - x0) * k) / (nx - 1));
      if (flip) xs.reverse();
      for (const x of xs) {
        const p = [x, y, Math.max(z, surf(x, y))];
        if (first) { pb.moveTo(p[0], p[1], p[2]); first = false; } else pb.feed(p);
      }
      flip = !flip;
    }
  }
  return { moves: pb.finish(), warnings: [] };
}

/** Slot: the tool's full width along curves (or from Start to End) down to the depth in step downs. */
export function genSlot(I) {
  const lines = I.polylines?.length ? I.polylines : [[I.p.Start ?? [0, 0, 0], I.p.End ?? [10, 0, 0]]];
  const top = I.model.hi[2];
  const { start, final } = depthsOf(I, top, top - Math.max(0.01, Number(I.p.Depth) || 2));
  const pb = builder(I);
  for (const pl of lines) {
    if (pl.length < 2) continue;
    const closed = closedLine(pl);
    stepLevels(start, final, Math.max(0.01, Number(I.p.StepDown) || 1)).forEach((z, k) => {
      const seq = k % 2 === 1 && !closed ? [...pl].reverse() : pl;
      pb.moveTo(seq[0][0], seq[0][1], z, { stay: k > 0 });
      for (let i = 1; i < seq.length; i++) pb.feed([seq[i][0], seq[i][1], z]);
    });
  }
  return { moves: pb.finish(), warnings: [] };
}

/**
 * V-carve: inside closed curves the V-bit's centre runs on rings offset inwards; at a distance d from the outline it
 * goes d / tan(half angle) deep (the cone touches both walls), never deeper than the maximum depth.
 */
export function genVcarve(I) {
  const { tool } = I;
  if (!['vbit', 'chamfer'].includes(tool.type)) throw new Error('a V-bit is needed');
  const loops = (I.polylines ?? []).filter(closedLine).map((pl) => pl.slice(0, -1).map((q) => [q[0], q[1]]));
  if (!loops.length) throw new Error('pick closed curves to carve');
  const half = Math.tan((tool.tip / 2) * D2R);
  const maxDepth = Math.max(0.01, Number(I.p.MaxDepth) || 3);
  const step = Math.max(0.02, Number(I.p.StepSize) || 0.2);
  const top = I.model.hi[2];
  const region = loops.map((l) => (loopArea(l) < 0 ? [...l].reverse() : l));
  const pb = builder(I);
  let deepest = 0;
  for (let d = step / 2, k = 0; k < 500; d += step, k++) {
    const rings = offsetLoops(region, -d);
    if (!rings.length) break;
    const z = top - Math.min(maxDepth, d / half);
    deepest = Math.max(deepest, top - z);
    for (const ring of rings) {
      pb.moveTo(ring[0][0], ring[0][1], z);
      for (let i = 1; i < ring.length; i++) pb.feed([ring[i][0], ring[i][1], z]);
      pb.feed([ring[0][0], ring[0][1], z]);
    }
  }
  return { moves: pb.finish(), warnings: [], deepest };
}

/** Tapping: a G84 cycle at every hole, fed at the spindle speed × the pitch. */
export function genTapping(I) {
  const { tool } = I;
  if (tool.type !== 'tap') throw new Error('a tap is needed');
  const holes = I.holes ?? [];
  if (!holes.length) throw new Error('no holes to tap');
  const pitch = Math.max(0.05, Number(I.p.Pitch) || 1);
  const pb = builder(I);
  for (const h of holes) {
    const depth = Number(I.p.ThreadDepth) > 0 ? h.top - Number(I.p.ThreadDepth) : h.bottom;
    pb.cycle({ cycle: 'tap', p: [h.x, h.y, round(depth)], r: round(h.top + Math.max(0, Number(I.p.RetractHeight) || 2)), init: I.safe, q: 0, f: tool.rpm * pitch, dwell: 0 });
  }
  return { moves: pb.finish(), warnings: [] };
}

/** Probing: a grid of probe moves over the stock top (G38.2), for a height map. */
export function genProbe(I) {
  const b = stockBox(I.stock);
  const nx = Math.max(1, Math.round(Number(I.p.PointsX) || 3)); const ny = Math.max(1, Math.round(Number(I.p.PointsY) || 3));
  const inset = Math.max(0, Number(I.p.Inset) || 2); const depth = Math.max(0.1, Number(I.p.ProbeDepth) || 5);
  const moves = []; const f = Math.max(1, Number(I.p.ProbeFeed) || 100);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = nx === 1 ? (b.x0 + b.x1) / 2 : b.x0 + inset + ((b.x1 - b.x0 - 2 * inset) * i) / (nx - 1);
      const y = ny === 1 ? (b.y0 + b.y1) / 2 : b.y0 + inset + ((b.y1 - b.y0 - 2 * inset) * j) / (ny - 1);
      moves.push({ k: 'r', p: [x, y, I.safe] }, { k: 'probe', p: [x, y, b.z1 - depth], f }, { k: 'r', p: [x, y, I.safe] });
    }
  }
  return { moves: [{ k: 'r', p: [moves[0].p[0], moves[0].p[1], I.clearance] }, ...moves, { k: 'r', p: [moves.at(-1).p[0], moves.at(-1).p[1], I.clearance] }], warnings: [] };
}

/** Custom G-code: the lines as they are (after a move to the location when one is given). */
export function genCustom(I) {
  const text = String(I.p.Gcode ?? '').trim();
  if (!text) throw new Error('no G-code lines');
  const at = I.p.UseLocation ? [{ k: 'r', p: [I.p.Location[0], I.p.Location[1], I.clearance] }] : [];
  return { moves: [...at, { k: 'raw', text }], warnings: [] };
}

/** Profile along curves: closed ones offset by the tool radius to a side (or on the line), open ones on the line. */
export function genProfileCurves(I) {
  const lines = I.polylines ?? [];
  if (!lines.length) throw new Error('pick curves to follow');
  const top = I.model.hi[2];
  const { start, final } = depthsOf(I, top, top - Math.max(0.01, Number(I.p.Depth) || 3));
  const r = I.tool.r + Math.max(0, Number(I.p.StockToLeave) || 0);
  const pb = builder(I);
  for (const pl of lines) {
    let paths = [pl];
    if (closedLine(pl) && I.p.Side !== 'on') {
      const loop = pl.slice(0, -1).map((q) => [q[0], q[1]]);
      const ccwLoop = loopArea(loop) < 0 ? [...loop].reverse() : loop;
      paths = offsetLoops([ccwLoop], I.p.Side === 'inside' ? -r : r).map((l) => [...l, l[0]]);
    }
    for (const path of paths) {
      stepLevels(start, final, Math.max(0.01, Number(I.p.StepDown) || 1)).forEach((z) => {
        pb.moveTo(path[0][0], path[0][1], z);
        for (let i = 1; i < path.length; i++) pb.feed([path[i][0], path[i][1], z]);
      });
    }
  }
  return { moves: pb.finish(), warnings: [] };
}

// ───────────────────────── operations

const DEPTH = (v) => P('Depth', 'length', v, L('깊이', 'Depth', 'Operation', { min: 0.01, task: true }));
defineOp('cam.pocket3d', {
  icon: 'camPocket3d', ko: '3D 포켓', en: '3D pocket', base: 'Pocket3D', gen: genPocket3d, stepDown: 2,
  tipKo: '층마다 모델 곡면 위까지만 내려가며 소재를 걷어내는 3D 황삭입니다.', tipEn: '3D roughing: clears the stock level by level, never below the model surface.',
  props: [P('StepOver', 'percent', 40, L('옆 간격 (지름 %)', 'Step over (% of diameter)', 'Pattern', { min: 1, max: 100 })), P('SampleInterval', 'length', 1, L('샘플 간격', 'Sample interval', 'Pattern', { min: 0.1 })), P('StockToLeave', 'length', 0.3, L('남길 여유', 'Stock to leave', 'Pattern', { min: 0 }))],
});
defineOp('cam.slot', {
  icon: 'camSlot', ko: '슬롯', en: 'Slot', base: 'Slot', gen: genSlot, curves: true, stepDown: 1,
  tipKo: '곡선을 따라(없으면 시작점에서 끝점까지) 공구 폭의 홈을 깎습니다.', tipEn: 'Cuts a slot of the tool width along curves (or from the start point to the end point).',
  props: [DEPTH(2), P('Start', 'vector', [0, 0, 0], L('시작점', 'Start point', 'Slot')), P('End', 'vector', [20, 0, 0], L('끝점', 'End point', 'Slot'))],
});
defineOp('cam.vcarve', {
  icon: 'camVcarve', ko: 'V 조각', en: 'V-carve', base: 'Vcarve', gen: genVcarve, curves: true, stepDown: 10,
  tipKo: 'V 비트로 닫힌 곡선(글자·도안) 안쪽을 깎습니다. 가운데로 갈수록 깊어져 날카로운 모서리가 살아납니다.', tipEn: 'Carves inside closed curves (letters, artwork) with a V-bit, deeper towards the middle so sharp corners stay.',
  props: [P('MaxDepth', 'length', 3, L('최대 깊이', 'Maximum depth', 'V-carve', { min: 0.01, task: true })), P('StepSize', 'length', 0.2, L('고리 간격', 'Ring step', 'V-carve', { min: 0.02 }))],
});
defineOp('cam.tapping', {
  icon: 'camTapping', ko: '탭 가공', en: 'Tapping', base: 'Tapping', gen: genTapping, stepDown: 1,
  tipKo: '탭 공구로 구멍에 나사를 냅니다(G84 사이클, 이송 = 회전수 × 피치).', tipEn: 'Taps threads in holes with a tap (G84 cycle, feed = spindle speed × pitch).',
  holes: (h, tool, p) => Math.abs(2 * h.r - tool.d) <= (Number(p.DiameterTolerance) || 1.5) + 1e-9,
  props: [P('Pitch', 'length', 1, L('피치', 'Pitch', 'Thread', { min: 0.05, task: true })), P('ThreadDepth', 'length', 0, L('나사 깊이 (0 = 구멍 바닥)', 'Thread depth (0 = hole bottom)', 'Thread', { min: 0 })), P('RetractHeight', 'length', 2, L('후퇴 높이', 'Retract height', 'Thread', { min: 0 })), P('DiameterTolerance', 'length', 1.5, L('지름 허용차', 'Diameter tolerance', 'Thread', { min: 0 }))],
});
defineOp('cam.probe', {
  icon: 'camProbe', ko: '탐침 측정', en: 'Probe', base: 'Probe', gen: genProbe, stepDown: 1,
  tipKo: '소재 윗면을 격자로 탐침해(G38.2) 높이 지도를 얻는 경로를 만듭니다. 결과는 높이 보정 드레스업에 씁니다.', tipEn: 'Probes the stock top on a grid (G38.2) for a height map; the height correction dressup uses it.',
  props: [P('PointsX', 'int', 3, L('X 점 수', 'Points in X', 'Probe', { min: 1, max: 50 })), P('PointsY', 'int', 3, L('Y 점 수', 'Points in Y', 'Probe', { min: 1, max: 50 })), P('Inset', 'length', 2, L('안쪽 여백', 'Inset', 'Probe', { min: 0 })), P('ProbeDepth', 'length', 5, L('탐침 깊이', 'Probe depth', 'Probe', { min: 0.1 })), P('ProbeFeed', 'float', 100, L('탐침 이송 (mm/min)', 'Probe feed (mm/min)', 'Probe', { min: 1 }))],
});
defineOp('cam.custom', {
  icon: 'camCustom', ko: '사용자 G-code', en: 'Custom G-code', base: 'Custom', gen: genCustom, stepDown: 1,
  tipKo: '직접 쓴 G-code 줄을 프로그램의 이 자리에 그대로 넣습니다.', tipEn: 'Puts G-code lines you write into the program at this point, as they are.',
  props: [P('Gcode', 'text', 'G4 P1\nM0', L('G-code 줄', 'G-code lines', 'Custom', { task: true })), P('UseLocation', 'bool', false, L('먼저 위치로 이동', 'Move to a location first', 'Custom')), P('Location', 'vector', [0, 0, 0], L('위치', 'Location', 'Custom'))],
});
defineOp('cam.profileCurves', {
  icon: 'camProfileCurves', ko: '곡선 윤곽 가공', en: 'Profile along curves', base: 'ProfileCurves', gen: genProfileCurves, curves: true, stepDown: 1,
  tipKo: '고른 곡선(모서리·스케치)을 따라 깎습니다. 닫힌 곡선은 공구 반지름만큼 바깥·안쪽으로 띄웁니다.', tipEn: 'Cuts along the picked curves (edges, sketches); closed ones are offset by the tool radius outside or inside.',
  props: [DEPTH(3), P('Side', 'enum', 'outside', L('깎는 쪽', 'Side', 'Pattern', { options: ['outside', 'inside', 'on'] })), P('StockToLeave', 'length', 0, L('남길 여유', 'Stock to leave', 'Pattern', { min: 0 }))],
});
const NEW_OPS = ['cam.pocket3d', 'cam.slot', 'cam.vcarve', 'cam.tapping', 'cam.probe', 'cam.custom', 'cam.profileCurves'];
for (const id of NEW_OPS) if (!OP_TYPES.includes(id)) { OP_TYPES.push(id); PATH_TYPES.push(id); }

// ───────────────────────── dressups

const highest = (moves) => Math.max(...expandMoves(moves).filter((m) => m.p).map((m) => m.p[2]));

/** Only the cuts inside a rectangle: outside it the tool lifts to the top height and moves over. */
export function dressBoundary(moves, { x0, y0, x1, y1 }) {
  const inside = (p) => p[0] >= x0 - 1e-9 && p[0] <= x1 + 1e-9 && p[1] >= y0 - 1e-9 && p[1] <= y1 + 1e-9;
  const top = highest(moves); const out = []; let wasOut = false;
  for (const m of expandMoves(moves)) {
    if (!m.p || m.k === 'r' || m.k === 'raw') { out.push(m); wasOut = false; continue; }
    if (!inside(m.p)) { if (!wasOut) out.push({ k: 'r', p: [out.at(-1)?.p?.[0] ?? m.p[0], out.at(-1)?.p?.[1] ?? m.p[1], top] }); wasOut = true; continue; }
    if (wasOut) { out.push({ k: 'r', p: [m.p[0], m.p[1], top] }); wasOut = false; }
    out.push(m);
  }
  return out;
}

/** Y wrapped onto a rotary A axis round X: A = y / radius (degrees), Y = 0, Z measured from the axis. */
export function dressAxisMap(moves, { radius = 10, axis = 'Y' } = {}) {
  const k = 180 / (Math.PI * Math.max(1e-6, radius));
  return expandMoves(moves).map((m) => {
    if (!m.p) return m;
    const [x, y, z] = m.p;
    return axis === 'X' ? { ...m, p: [0, y, z, x * k] } : { ...m, p: [x, 0, z, y * k] };
  });
}

/** Every height corrected by a probed height map [[x, y, dz], …] (inverse distance weights). */
export function dressZCorrect(moves, points) {
  const pts = (points ?? []).filter((q) => q.length >= 3);
  if (!pts.length) return moves;
  const dzAt = (x, y) => {
    let sw = 0; let s = 0;
    for (const [px, py, dz] of pts) { const d = Math.hypot(x - px, y - py); if (d < 1e-9) return dz; const w = 1 / (d * d); sw += w; s += w * dz; }
    return s / sw;
  };
  return expandMoves(moves).map((m) => (m.p && m.k !== 'r' ? { ...m, p: [m.p[0], m.p[1], m.p[2] + dzAt(m.p[0], m.p[1]), ...m.p.slice(3)] } : m));
}

/** The path repeated on a grid of copies, the tool rising to the top height between them. */
export function dressArray(moves, { countX = 2, countY = 1, spacingX = 50, spacingY = 50 } = {}) {
  const base = expandMoves(moves); const top = highest(moves); const out = [];
  for (let j = 0; j < Math.max(1, countY); j++) {
    for (let i = 0; i < Math.max(1, countX); i++) {
      const dx = i * spacingX; const dy = j * spacingY;
      const first = base.find((m) => m.p);
      if (out.length && first) out.push({ k: 'r', p: [out.at(-1).p?.[0] ?? 0, out.at(-1).p?.[1] ?? 0, top] }, { k: 'r', p: [first.p[0] + dx, first.p[1] + dy, top] });
      for (const m of base) out.push(m.p ? { ...m, p: [m.p[0] + dx, m.p[1] + dy, m.p[2], ...m.p.slice(3)] } : m);
    }
  }
  return out;
}

defineDressup('cam.dressBoundary', {
  icon: 'camDressBoundary', ko: '경계 드레스업', en: 'Boundary dressup', base: 'BoundaryDressup',
  tipKo: '사각 경계 안의 절삭만 남기고, 밖에서는 공구를 들어 넘어갑니다.', tipEn: 'Keeps only the cuts inside a rectangle; outside it the tool lifts over.',
  props: [P('XMin', 'length', 0, L('X 최소', 'X minimum', 'Boundary', { task: true })), P('YMin', 'length', 0, L('Y 최소', 'Y minimum', 'Boundary', { task: true })), P('XMax', 'length', 50, L('X 최대', 'X maximum', 'Boundary', { task: true })), P('YMax', 'length', 50, L('Y 최대', 'Y maximum', 'Boundary', { task: true }))],
  apply: (moves, p) => dressBoundary(moves, { x0: p.XMin, y0: p.YMin, x1: p.XMax, y1: p.YMax }),
});
defineDressup('cam.dressAxisMap', {
  icon: 'camDressAxisMap', ko: '회전축 매핑 드레스업', en: 'Axis map dressup', base: 'AxisMapDressup',
  tipKo: '평면 경로의 Y(또는 X)를 회전축 A로 감아 원통에 깎게 합니다.', tipEn: 'Wraps the Y (or X) of a flat path onto the rotary A axis to cut on a cylinder.',
  props: [P('Radius', 'length', 10, L('원통 반지름', 'Cylinder radius', 'Axis map', { min: 0.1, task: true })), P('Axis', 'enum', 'Y', L('감을 축', 'Axis to wrap', 'Axis map', { options: ['X', 'Y'] }))],
  apply: (moves, p) => dressAxisMap(moves, { radius: p.Radius, axis: p.Axis }),
});
defineDressup('cam.dressZCorrect', {
  icon: 'camDressZCorrect', ko: '높이 보정 드레스업', en: 'Z correction dressup', base: 'ZCorrectDressup',
  tipKo: '탐침으로 잰 높이 차(x, y, dz 점들)만큼 절삭 높이를 고칩니다(휜 소재에 일정한 깊이로 새김).', tipEn: 'Corrects the cutting heights by the probed height differences (x, y, dz points), for an even depth on a warped stock.',
  props: [P('Points', 'vectorList', [[0, 0, 0], [50, 0, 0.2], [0, 50, -0.1], [50, 50, 0.1]], L('높이 차 점 (x, y, dz)', 'Height points (x, y, dz)', 'Z correction'))],
  apply: (moves, p) => dressZCorrect(moves, p.Points),
});
defineDressup('cam.dressArray', {
  icon: 'camDressArray', ko: '배열 드레스업', en: 'Array dressup', base: 'ArrayDressup',
  tipKo: '경로를 X·Y 격자로 여러 번 되풀이합니다(같은 부품 여러 개).', tipEn: 'Repeats the path on an X and Y grid (several of the same part).',
  props: [P('CountX', 'int', 2, L('X 개수', 'Count in X', 'Array', { min: 1, max: 100, task: true })), P('CountY', 'int', 1, L('Y 개수', 'Count in Y', 'Array', { min: 1, max: 100 })), P('SpacingX', 'length', 50, L('X 간격', 'Spacing in X', 'Array')), P('SpacingY', 'length', 50, L('Y 간격', 'Spacing in Y', 'Array'))],
  apply: (moves, p) => dressArray(moves, { countX: p.CountX, countY: p.CountY, spacingX: p.SpacingX, spacingY: p.SpacingY }),
});
const NEW_DRESSUPS = ['cam.dressBoundary', 'cam.dressAxisMap', 'cam.dressZCorrect', 'cam.dressArray'];
for (const id of NEW_DRESSUPS) if (!DRESSUP_TYPES.includes(id)) { DRESSUP_TYPES.push(id); PATH_TYPES.push(id); }

// ───────────────────────── commands: operations and dressups

const currentTool = (app, job) => {
  const doc = app.doc();
  const picked = sel(app).find((n) => doc.get(n)?.type === 'cam.tool');
  if (picked) return picked;
  const tools = doc.ofType('cam.tool');
  return (tools.filter((t) => t.props.Job === job).at(-1) ?? tools.at(-1))?.name ?? null;
};
const pickedFaces = (app) => {
  const map = new Map();
  for (const s of app.selection?.() ?? []) if (/^Face\d+$/.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
};
const curvesOf = (app) => sel(app).filter((n) => { const t = app.doc().get(n)?.type ?? ''; return !t.startsWith('cam.') && (t === 'sketch' || t.startsWith('draft.') || Boolean(app.result(n)?.lines)); });
/** An operation with the job and its tool: the tool of the wanted kind when the job has one. */
const opFrom = (extra = {}, kind = null) => (app) => {
  const job = currentJob(app); const doc = app.doc();
  const ofKind = kind ? doc.ofType('cam.tool').find((t) => t.props.Job === job && kind.includes(t.props.ToolType))?.name : null;
  return { Job: job, Tool: ofKind ?? currentTool(app, job), Base: pickedFaces(app), ...(typeof extra === 'function' ? extra(app) : extra) };
};
const needsTool = (app) => Boolean(currentJob(app)) && Boolean(currentTool(app, currentJob(app)));
createCommand('cam.pocket3d', 'cam.pocket3d', { icon: 'camPocket3d', needs: needsTool, from: opFrom({ Base: [] }) });
createCommand('cam.slot', 'cam.slot', { icon: 'camSlot', needs: needsTool, from: opFrom((app) => ({ Base: [], Shapes: curvesOf(app) })) });
createCommand('cam.vcarve', 'cam.vcarve', { icon: 'camVcarve', needs: needsTool, from: opFrom((app) => ({ Base: [], Shapes: curvesOf(app) }), ['vbit', 'chamfer']) });
createCommand('cam.tapping', 'cam.tapping', { icon: 'camTapping', needs: needsTool, from: opFrom({}, ['tap']) });
createCommand('cam.probe', 'cam.probe', { icon: 'camProbe', needs: needsTool, from: opFrom({ Base: [] }) });
createCommand('cam.custom', 'cam.custom', { icon: 'camCustom', needs: needsTool, from: opFrom({ Base: [] }) });
createCommand('cam.profileCurves', 'cam.profileCurves', { icon: 'camProfileCurves', needs: needsTool, from: opFrom((app) => ({ Base: [], Shapes: curvesOf(app) })) });
const selectedPath = (app) => sel(app).find((n) => PATH_TYPES.includes(app.doc()?.get(n)?.type)) ?? null;
for (const [id, icon] of [['cam.dressBoundary', 'camDressBoundary'], ['cam.dressAxisMap', 'camDressAxisMap'], ['cam.dressZCorrect', 'camDressZCorrect'], ['cam.dressArray', 'camDressArray']]) {
  createCommand(id, id, { icon, needs: (app) => Boolean(selectedPath(app)), from: (app) => ({ Base: selectedPath(app) }) });
}

// ───────────────────────── tool library, setup sheet, sanity check

/** Common tools of the library: [name, ToolType, Diameter, Flutes, TipAngle, SpindleSpeed, FeedRate]. */
export const TOOL_LIBRARY = [
  ['Flat end mill 3 mm', 'endmill', 3, 2, 0, 15000, 500], ['Flat end mill 6 mm', 'endmill', 6, 3, 0, 12000, 800], ['Flat end mill 10 mm', 'endmill', 10, 4, 0, 9000, 1000],
  ['Ball end mill 4 mm', 'ball', 4, 2, 0, 14000, 600], ['Bull nose 8 mm R1', 'bullnose', 8, 4, 0, 10000, 900], ['Drill 5 mm', 'drill', 5, 2, 118, 3000, 150],
  ['Drill 6.8 mm (M8 tap)', 'drill', 6.8, 2, 118, 2500, 150], ['Chamfer mill 90° 8 mm', 'chamfer', 8, 2, 90, 10000, 600], ['V-bit 60° 6 mm', 'vbit', 6, 2, 60, 16000, 800],
  ['Thread mill 6 mm', 'threadmill', 6, 3, 0, 8000, 300], ['Tap M8×1.25', 'tap', 8, 3, 0, 300, 375],
];
defineCommand('cam.toolLibrary', {
  icon: 'camToolLibrary', ko: '공구 라이브러리', en: 'Tool library', tipKo: '흔히 쓰는 공구(엔드밀·볼·드릴·모따기·V 비트·나사 밀·탭) 목록에서 골라 작업에 공구 컨트롤러로 넣습니다.', tipEn: 'Adds tool controllers to the job from a list of common tools (end mills, ball, drills, chamfer, V-bit, thread mill, tap).',
  enabled: (app) => app.hasDoc() && Boolean(currentJob(app)),
  run: async (app) => {
    const job = currentJob(app); const doc = app.doc();
    const v = await app.form({ ko: '공구 라이브러리', en: 'Tool library', icon: 'camToolLibrary', fields: [{ key: 'tool', ko: '공구', en: 'Tool', kind: 'enum', value: TOOL_LIBRARY[1][0], options: TOOL_LIBRARY.map((t) => t[0]) }] });
    if (!v) return null;
    const [label, ToolType, Diameter, Flutes, TipAngle, SpindleSpeed, FeedRate] = TOOL_LIBRARY.find((t) => t[0] === v.tool) ?? TOOL_LIBRARY[1];
    const used = doc.ofType('cam.tool').map((t) => t.props.ToolNumber);
    let name;
    app.transact('cam.toolLibrary', () => { name = doc.addObject('cam.tool', { label: doc.uniqueLabel(label.replace(/[^A-Za-z0-9]+/g, '_')), props: { Job: job, ToolNumber: used.length ? Math.max(...used) + 1 : 1, ToolType, Diameter, Flutes, ...(TipAngle ? { TipAngle } : {}), SpindleSpeed, FeedRate, PlungeRate: Math.round(FeedRate / 3) } }).name; });
    await app.recompute?.();
    return name;
  },
});

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** A setup sheet of a job: the stock, origin, tools and operations with their times (HTML for the print window). */
export function jobSetupSheet(doc, jobName, lang = 'en') {
  const r = doc.results.get(jobName); const j = r?.job;
  if (!j) return null;
  const ko = lang === 'ko'; const t = (k, e) => (ko ? k : e);
  const paths = jobPaths(doc, jobName);
  const ct = cycleTime(paths, { rapid: j.rapid, toolChange: j.toolChange });
  const s = stockBox(j.stock);
  const tools = [...new Map(paths.map((p) => [p.tool.number, p.tool])).values()];
  const rows = (cells) => `<tr>${cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(doc.get(jobName).label)}</title><style>body{font:12px sans-serif}table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #888;padding:3px 6px;text-align:left}</style></head><body>`
    + `<h1>${t('셋업 시트', 'Setup sheet')}: ${esc(doc.get(jobName).label)}</h1>`
    + `<p>${t('소재', 'Stock')}: ${(s.x1 - s.x0).toFixed(2)} × ${(s.y1 - s.y0).toFixed(2)} × ${(s.z1 - s.z0).toFixed(2)} mm · ${t('원점', 'Origin')}: ${j.origin.map((v) => v.toFixed(2)).join(', ')} · ${t('단위', 'Units')}: ${j.units} · ${t('포스트', 'Post')}: ${j.post}</p>`
    + `<h2>${t('공구', 'Tools')}</h2><table><tr><th>T</th><th>${t('종류', 'Type')}</th><th>${t('지름', 'Diameter')}</th><th>${t('날 수', 'Flutes')}</th><th>rpm</th><th>${t('이송', 'Feed')}</th></tr>${tools.map((x) => rows([`T${x.number}`, (TOOL_NAMES[x.type] ?? [x.type, x.type])[ko ? 0 : 1], x.d, x.flutes, Math.round(x.rpm), Math.round(x.feed)])).join('')}</table>`
    + `<h2>${t('가공 순서', 'Operations')}</h2><table><tr><th>#</th><th>${t('이름', 'Name')}</th><th>T</th><th>${t('시간', 'Time')}</th></tr>${paths.map((p, i) => rows([i + 1, p.name, `T${p.tool.number}`, formatTime(ct.perOp[i], ko)])).join('')}</table>`
    + `<p>${t('합계', 'Total')}: ${formatTime(ct.total, ko)} · ${t('공구 교환', 'Tool changes')}: ${ct.changes}</p></body></html>`;
}
defineCommand('cam.setupSheet', {
  icon: 'camSetupSheet', ko: '셋업 시트', en: 'Setup sheet', tipKo: '작업의 소재·원점·공구·가공 순서와 시간을 한 장으로 정리해 인쇄 창에서 엽니다.', tipEn: 'Opens a one-page summary of the job (stock, origin, tools, operations and times) in the print window.',
  enabled: (app) => app.hasDoc() && Boolean(currentJob(app)),
  run: async (app) => {
    await app.recompute?.();
    const html = jobSetupSheet(app.doc(), currentJob(app), app.lang?.() ?? 'en');
    if (!html) return null;
    app.popups?.open?.('print', { title: T(app, '셋업 시트', 'Setup sheet'), html });
    return html;
  },
});

/** Problems of a job: [{ name, problem }] (no tool, wrong tool kind, slow or missing feeds, errors, no moves). */
export function camSanity(doc, jobName) {
  const out = [];
  const job = doc.get(jobName);
  if (!job?.props.Model) out.push({ name: jobName, problem: 'noModel' });
  if (doc.results.get(jobName)?.error) out.push({ name: jobName, problem: 'error' });
  const ops = doc.list().filter((x) => PATH_TYPES.includes(x.type) && jobOf(doc, x) === jobName);
  if (!ops.length) out.push({ name: jobName, problem: 'noOperations' });
  for (const o of ops) {
    const r = doc.results.get(o.name);
    if (OP_TYPES.includes(o.type) && !o.props.Tool) { out.push({ name: o.name, problem: 'noTool' }); continue; }
    if (r?.error) { out.push({ name: o.name, problem: 'error' }); continue; }
    if (o.props.Active !== false && r && !(r.moves?.length)) out.push({ name: o.name, problem: 'noMoves' });
    const tool = r?.tool;
    if (tool && o.type === 'cam.tapping' && tool.type !== 'tap') out.push({ name: o.name, problem: 'toolKind' });
    if (tool && o.type === 'cam.vcarve' && !['vbit', 'chamfer'].includes(tool.type)) out.push({ name: o.name, problem: 'toolKind' });
    if (tool && o.type === 'cam.drilling' && !['drill', 'endmill'].includes(tool.type)) out.push({ name: o.name, problem: 'toolKind' });
  }
  for (const t of doc.ofType('cam.tool').filter((x) => x.props.Job === jobName)) if (!(t.props.FeedRate > 0) || !(t.props.SpindleSpeed > 0)) out.push({ name: t.name, problem: 'feeds' });
  void jobPathNames;
  return out;
}
const SANITY_TEXT = { noModel: ['모델 없음', 'no model'], error: ['계산 오류', 'build error'], noOperations: ['가공 없음', 'no operations'], noTool: ['공구 없음', 'no tool'], noMoves: ['경로 없음', 'no moves'], toolKind: ['맞지 않는 공구 종류', 'wrong tool kind'], feeds: ['이송·회전수 없음', 'no feed or spindle speed'] };
defineCommand('cam.sanity', {
  icon: 'camSanity', ko: '작업 점검', en: 'Check job', tipKo: '작업의 모델·공구·이송·경로를 점검해 문제(공구 없음, 맞지 않는 공구, 빈 경로, 오류)를 알려 줍니다.', tipEn: 'Checks the job’s model, tools, feeds and toolpaths and reports problems (no tool, wrong tool kind, empty paths, errors).',
  enabled: (app) => app.hasDoc() && Boolean(currentJob(app)),
  run: async (app) => {
    await app.recompute?.();
    const doc = app.doc(); const found = camSanity(doc, currentJob(app));
    if (!found.length) { app.notify?.('success', T(app, '문제가 없습니다.', 'No problems found.')); return found; }
    for (const x of found) app.report?.(`${doc.get(x.name)?.label ?? x.name}: ${T(app, ...SANITY_TEXT[x.problem])}`, 'warning');
    app.notify?.('warning', T(app, `문제 ${found.length}개를 찾았습니다(보고서 참고).`, `Found ${found.length} problems (see the report).`));
    return found;
  },
});
void codeError;

// ───────────────────────── workbench

extendWorkbench('cam', {
  toolbars: [
    {
      id: 'cam.more', ko: 'CAM 더 보기', en: 'More CAM', items: [
        { flyout: ['cam.pocket3d', 'cam.slot', 'cam.profileCurves', 'cam.vcarve', 'cam.tapping', 'cam.probe', 'cam.custom'], icon: 'camPocket3d', ko: '가공 더 보기', en: 'More operations' },
        { flyout: ['cam.dressBoundary', 'cam.dressAxisMap', 'cam.dressZCorrect', 'cam.dressArray'], icon: 'camDressBoundary', ko: '드레스업 더 보기', en: 'More dressups' },
        { flyout: ['cam.toolLibrary', 'cam.setupSheet', 'cam.sanity'], icon: 'camToolLibrary', ko: 'CAM 도구', en: 'CAM tools' },
      ],
    },
  ],
  menu: [
    { sub: { ko: '가공 더 보기', en: 'More operations', icon: 'camPocket3d', items: ['cam.pocket3d', 'cam.slot', 'cam.profileCurves', 'cam.vcarve', 'cam.tapping', 'cam.probe', 'cam.custom'] } },
    { sub: { ko: '드레스업 더 보기', en: 'More dressups', icon: 'camDressBoundary', items: ['cam.dressBoundary', 'cam.dressAxisMap', 'cam.dressZCorrect', 'cam.dressArray'] } },
    'cam.toolLibrary', 'cam.setupSheet', 'cam.sanity',
  ],
});
