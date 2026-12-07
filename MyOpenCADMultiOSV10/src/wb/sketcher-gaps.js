// The last Sketcher commands: the arc overlay, the B-spline information switches (degree, control polygon, curvature
// comb, knot multiplicities, pole weights), copy / cut / paste of elements between sketches, the periodic spline by
// interpolation, the rendering order of normal / construction / external geometry, internal alignment geometry as a
// switch (ellipse axes and foci, B-spline pole circles), selecting the horizontal and vertical axes, malformed and
// partially redundant constraints, and the virtual space of constraints. The sketch work is in
// src/cad/sketch-gaps.js; the drawing in src/view/sketcher.js (SKETCH_DISPLAY lives in sketcher-extra.js).
import { defineCommand, WORKBENCHES } from './registry.js';
import { byId } from '../cad/sketch.js';
import { SKETCH_DISPLAY, RENDER_KINDS } from '../view/sketcher-extra.js';
import { malformedConstraints, partiallyRedundantConstraints, ensureAxis, toggleInternalAlignment, AXIS_IDS } from '../cad/sketch-gaps.js';

const editing = (app) => app.isEditingSketch();
const ed = (app) => app.sketchEditor?.() ?? null;
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const redraw = (app) => { const e = ed(app); if (e) { e.render(); e.api.onState?.(); } };
function selectIds(app, ids) {
  const e = ed(app);
  if (!e) return [];
  e.selection = [...ids];
  e.render();
  e.api.onState?.();
  return e.selection;
}

// ───────────────────────── what the sketch view shows

defineCommand('sk.arcOverlay', {
  icon: 'skArcOverlay', ko: '호 겹쳐 보기', en: 'Arc overlay', tipKo: '모든 호의 전체 원을 점선으로 겹쳐 그립니다(켜기·끄기).', tipEn: 'Draws the whole circle of every arc as a dashed overlay (on / off).',
  enabled: editing, checked: () => SKETCH_DISPLAY.arcOverlay,
  run: (app) => { SKETCH_DISPLAY.arcOverlay = !SKETCH_DISPLAY.arcOverlay; redraw(app); return SKETCH_DISPLAY.arcOverlay; },
});
const BS_SWITCHES = [
  ['degree', 'sk.bsShowDegree', 'skBsShowDegree', 'B-스플라인 차수 보기', 'Show B-spline degree', '모든 B-스플라인 곁에 차수를 씁니다.', 'Writes the degree next to every B-spline.'],
  ['polygon', 'sk.bsShowPolygon', 'skBsShowPolygon', 'B-스플라인 조정 다각형 보기', 'Show B-spline control polygon', '조정점을 잇는 점선 다각형을 보이거나 숨깁니다.', 'Shows or hides the dashed polygon through the control points.'],
  ['comb', 'sk.bsShowComb', 'skBsShowComb', 'B-스플라인 곡률 빗 보기', 'Show B-spline curvature comb', '모든 B-스플라인에 곡률 빗(곡률에 비례한 가시)을 그립니다.', 'Draws the curvature comb (teeth as long as the curvature) on every B-spline.'],
  ['knots', 'sk.bsShowKnots', 'skBsShowKnots', 'B-스플라인 매듭 중복도 보기', 'Show B-spline knot multiplicity', '매듭마다 중복도를 (m) 으로 씁니다.', 'Writes each knot\'s multiplicity as (m).'],
  ['weights', 'sk.bsShowWeights', 'skBsShowWeights', 'B-스플라인 조정점 가중치 보기', 'Show B-spline control point weight', '조정점마다 가중치를 [w] 로 씁니다(조정점 가중치 정하기로 바꿉니다).', 'Writes each control point\'s weight as [w] (changed with Set control point weight).'],
];
for (const [key, id, icon, ko, en, tipKo, tipEn] of BS_SWITCHES) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: editing, checked: () => SKETCH_DISPLAY.bs[key],
    run: (app) => { SKETCH_DISPLAY.bs[key] = !SKETCH_DISPLAY.bs[key]; redraw(app); return SKETCH_DISPLAY.bs[key]; },
  });
}
defineCommand('sk.bsShowAll', {
  icon: 'skBsShowAll', ko: 'B-스플라인 정보 모두 보이기·숨기기', en: 'Show / hide all B-spline information', tipKo: '차수·조정 다각형·곡률 빗·매듭·가중치를 한꺼번에 켜거나 끕니다.', tipEn: 'Turns the degree, control polygon, comb, knots and weights on or off together.',
  enabled: editing, checked: () => Object.values(SKETCH_DISPLAY.bs).every(Boolean),
  run: (app) => { const on = !Object.values(SKETCH_DISPLAY.bs).every(Boolean); for (const k of Object.keys(SKETCH_DISPLAY.bs)) SKETCH_DISPLAY.bs[k] = on; redraw(app); return on; },
});

const KIND_WORDS = { normal: ['일반 형상', 'Normal geometry'], construction: ['보조선', 'Construction geometry'], external: ['외부 형상', 'External geometry'] };
defineCommand('sk.renderingOrder', {
  icon: 'skRenderOrder', ko: '그리는 순서', en: 'Rendering order', tipKo: '일반 형상·보조선·외부 형상 가운데 무엇을 맨 위에 그릴지 정합니다.', tipEn: 'Chooses which of normal, construction and external geometry is drawn on top.',
  enabled: editing,
  run: async (app) => {
    const opts = RENDER_KINDS.map((k) => ({ value: k, ko: KIND_WORDS[k][0], en: KIND_WORDS[k][1] }));
    const [a, b] = SKETCH_DISPLAY.order;
    const v = await app.form({ ko: '그리는 순서', en: 'Rendering order', icon: 'skRenderOrder', fields: [
      { key: 'top', kind: 'enum', ko: '맨 위', en: 'On top', value: a, options: opts },
      { key: 'middle', kind: 'enum', ko: '가운데', en: 'Middle', value: b, options: opts },
    ] });
    if (!v) return null;
    const order = [v.top, v.middle].filter((k, i, all) => RENDER_KINDS.includes(k) && all.indexOf(k) === i);
    for (const k of RENDER_KINDS) if (!order.includes(k)) order.push(k);
    SKETCH_DISPLAY.order = order;
    redraw(app);
    return order;
  },
});

defineCommand('sk.switchVirtualSpace', {
  icon: 'skVirtualSpace', ko: '가상 공간 전환', en: 'Switch virtual space', tipKo: '고른 구속을 다른 공간으로 옮깁니다. 아무것도 고르지 않으면 보이는 공간(실제·가상)을 바꿉니다.', tipEn: 'Moves the selected constraints to the other space; with nothing selected, switches which space (real or virtual) is shown.',
  enabled: editing,
  run: (app) => {
    const e = ed(app);
    const cons = e.selection.filter((id) => e.sketch.constraints.some((c) => c.id === id));
    if (cons.length) {
      for (const c of e.sketch.constraints) if (cons.includes(c.id)) { if (c.virtual) delete c.virtual; else c.virtual = true; }
      e.selection = e.selection.filter((id) => !cons.includes(id));
      app.sketchEdited('op.virtualSpace');
      return { moved: cons.length };
    }
    e.virtualSpace = !e.virtualSpace;
    app.notify?.('info', e.virtualSpace ? tr(app, '가상 공간의 구속을 보입니다.', 'Showing the constraints in the virtual space.') : tr(app, '실제 공간의 구속을 보입니다.', 'Showing the constraints in the real space.'));
    redraw(app);
    return { virtual: e.virtualSpace };
  },
});

// ───────────────────────── geometry

defineCommand('sk.splinePeriodic', {
  icon: 'skSplinePeriodic', ko: '닫힌 보간 스플라인', en: 'Periodic spline by interpolation', tipKo: '찍은 점을 모두 지나며 끊김 없이 닫히는 스플라인을 그립니다(Enter·Esc로 닫음).', tipEn: 'Draws a smooth closed spline through every clicked point (Enter or Esc closes it).',
  enabled: editing, checked: (app) => app.sketchTool() === 'splinePeriodic',
  run: (app) => app.setSketchTool('splinePeriodic'),
});

defineCommand('sk.restoreInternalAlignment', {
  icon: 'skRestoreAlignment', ko: '내부 정렬 형상 보이기·지우기', en: 'Show / hide internal geometry', tipKo: '고른 타원의 축·초점, B-스플라인의 조정점 원을 만듭니다. 이미 있으면 지웁니다.', tipEn: 'Adds the axes and foci of the selected ellipses and the pole circles of the selected B-splines; removes them when they are there.',
  enabled: (app) => { const e = ed(app); return Boolean(e?.selection.some((id) => ['ellipse', 'ellipseArc', 'spline'].includes(byId(e.sketch, id)?.type))); },
  run: (app) => {
    const e = ed(app);
    const ids = e.selection.filter((id) => ['ellipse', 'ellipseArc', 'spline'].includes(byId(e.sketch, id)?.type));
    const out = ids.map((id) => toggleInternalAlignment(e.sketch, id)).filter(Boolean);
    e.selection = ids;
    app.sketchEdited('op.internalAlignment');
    return out;
  },
});

// ───────────────────────── selection

for (const [which, id, icon, ko, en] of [
  ['h', 'sk.selectHorizontalAxis', 'skSelectHAxis', '가로축 고르기', 'Select horizontal axis'],
  ['v', 'sk.selectVerticalAxis', 'skSelectVAxis', '세로축 고르기', 'Select vertical axis'],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo: `스케치의 ${ko.replace(' 고르기', '')}을 고릅니다(구속을 걸 수 있는 고정된 보조선).`, tipEn: `Selects the sketch's ${en.replace('Select ', '')} (a fixed helper line you can constrain against).`,
    enabled: editing,
    run: (app) => {
      const e = ed(app);
      if (!byId(e.sketch, AXIS_IDS[which])) { ensureAxis(e.sketch, which); app.sketchEdited('op.axis'); }
      return selectIds(app, [AXIS_IDS[which]]);
    },
  });
}
defineCommand('sk.selectMalformed', {
  icon: 'skSelectMalformed', ko: '잘못된 구속 고르기', en: 'Select malformed constraints', tipKo: '없는 요소나 맞지 않는 종류를 가리키는 구속을 고릅니다(지우기만 할 수 있음).', tipEn: 'Selects constraints that point to missing elements or the wrong kind of element (they can only be deleted).',
  enabled: editing,
  run: (app) => {
    const ids = malformedConstraints(ed(app).sketch);
    if (!ids.length) app.notify?.('info', tr(app, '잘못된 구속이 없습니다.', 'There are no malformed constraints.'));
    return selectIds(app, ids);
  },
});
defineCommand('sk.selectPartiallyRedundant', {
  icon: 'skSelectPartialRedundant', ko: '일부 중복 구속 고르기', en: 'Select partially redundant constraints', tipKo: '말하는 것의 일부를 다른 구속이 이미 말하는 구속을 고릅니다.', tipEn: 'Selects constraints part of which other constraints already say.',
  enabled: editing,
  run: (app) => {
    const ids = partiallyRedundantConstraints(ed(app).sketch);
    if (!ids.length) app.notify?.('info', tr(app, '일부 중복 구속이 없습니다.', 'There are no partially redundant constraints.'));
    return selectIds(app, ids);
  },
});

// ───────────────────────── where the commands are

{
  const wb = WORKBENCHES.get('sketcher');
  const findSub = (items, en) => { for (const it of items ?? []) { if (it?.sub?.en === en) return it.sub; const deeper = it?.sub && findSub(it.sub.items, en); if (deeper) return deeper; } return null; };
  const menus = wb?.menus ?? [];
  const sub = (en) => menus.map((m) => findSub(m.items, en)).find(Boolean);
  const add = (s, ids) => { if (s) for (const id of ids) if (!s.items.includes(id)) s.items.push(id); };
  const bsTools = sub('B-spline tools');
  if (bsTools && !findSub(bsTools.items, 'Show / hide B-spline information')) {
    bsTools.items.push('-', { sub: { ko: 'B-스플라인 정보 보이기·숨기기', en: 'Show / hide B-spline information', icon: 'skBsShowAll', items: ['sk.bsShowDegree', 'sk.bsShowPolygon', 'sk.bsShowComb', 'sk.bsShowKnots', 'sk.bsShowWeights', '-', 'sk.bsShowAll'] } });
  }
  add(sub('More geometries'), ['sk.splinePeriodic']);
  add(sub('More constraints'), ['sk.restoreInternalAlignment']);
  add(sub('Select'), ['sk.selectHorizontalAxis', 'sk.selectVerticalAxis', 'sk.selectMalformed', 'sk.selectPartiallyRedundant']);
  const first = menus[0];
  if (first && !first.items.includes('sk.arcOverlay')) first.items.push('-', 'sk.arcOverlay', 'sk.renderingOrder', 'sk.switchVirtualSpace');
  // Toolbar: the new tools join the drop-down buttons, so the row keeps its width.
  const bars = wb?.toolbars ?? [];
  const flyout = (icon) => bars.flatMap((b) => b.items).find((it) => typeof it === 'object' && it.icon === icon && it.flyout);
  const grow = (icon, ids) => { const f = flyout(icon); if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id); };
  grow('skBSpline', ['sk.splinePeriodic', 'sk.bsShowDegree', 'sk.bsShowPolygon', 'sk.bsShowComb', 'sk.bsShowKnots', 'sk.bsShowWeights', 'sk.bsShowAll']);
  grow('skcConcentric', ['sk.restoreInternalAlignment']);
  grow('skMoveEntities', ['sk.selectHorizontalAxis', 'sk.selectVerticalAxis', 'sk.selectMalformed', 'sk.selectPartiallyRedundant', 'sk.arcOverlay', 'sk.renderingOrder', 'sk.switchVirtualSpace']);
}

export const SKETCHER_GAPS_LOADED = true;
