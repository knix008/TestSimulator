// Part Design workbench: feature-based solid modelling in a body. A body holds an ordered chain of features;
// each solid feature builds on the one before it (pad, pocket, revolution, groove, hole, loft, pipe, helix,
// primitives, dress-ups, patterns, body booleans). Datums, shape binders and clones give references.
// Types live in partdesign-core.js (body, chain), partdesign-sketch.js (sketch-based) and partdesign-more.js
// (primitives, dress-ups, transformations, datums); this file adds the commands and the workbench.
import { typeOf } from '../core/types.js';
import { defineCommand, defineWorkbench } from './registry.js';
import { addFeature, addToBody, activeBody, setActiveBody, createBody, bodyOf, isSolidFeature, bodyFeatures, SOLID_FEATURES } from './partdesign-core.js';
import { PRIMITIVES } from './partdesign-more.js';
import './partdesign-sketch.js';

export { addFeature, addToBody, activeBody, setActiveBody, createBody, bodyOf, isSolidFeature, bodyFeatures, SOLID_FEATURES };
export { PAD_TYPES, METRIC_COARSE, threadSpec, holeCentres, holeSection, helixSize } from './partdesign-sketch.js';
export { PRIMITIVES, stepTransforms } from './partdesign-more.js';
export { resolveAxis, resolvePlane, AXIS_KINDS, PLANE_KINDS } from './partdesign-core.js';

// ───────────────────────── selection helpers

const doc = (app) => app.doc();
const typeOfName = (app, n) => doc(app)?.get(n)?.type ?? null;
/** The selected sketches, in selection order. */
const selSketches = (app) => app.selectedObjects().filter((n) => typeOfName(app, n) === 'sketch');
/** Picked sub-elements of a kind ('Edge', 'Face', 'Vertex') as linkSub entries [{ obj, subs }]. */
const selSubs = (app, kind) => {
  const out = [];
  for (const s of app.selection()) {
    const sub = s.sub ?? '';
    if (kind && !sub.startsWith(kind)) continue;
    let e = out.find((x) => x.obj === s.obj);
    if (!e) { e = { obj: s.obj, subs: [] }; out.push(e); }
    if (sub) e.subs.push(sub);
  }
  return out;
};
const hasSub = (app, kind) => app.selection().some((s) => (s.sub ?? '').startsWith(kind));
/** The selected features that left a tool (pads, pockets, holes, primitives …), for patterns. */
const selPatternable = (app) => app.selectedObjects().filter((n) => isSolidFeature(typeOfName(app, n)) && !['pd.fillet', 'pd.chamfer', 'pd.draft', 'pd.thickness', 'pd.boolean'].includes(typeOfName(app, n)));
const selBodies = (app) => app.selectedObjects().filter((n) => typeOfName(app, n) === 'pd.body');
/** True when the active body (or the only body) has a solid to work on. */
const hasTip = (app) => {
  const d = doc(app);
  if (!d) return false;
  const b = activeBody(d) ?? d.ofType('pd.body').at(-1)?.name;
  return Boolean(b && (d.get(b).props.Tip || d.get(b).props.BaseFeature));
};

/**
 * A command that adds a feature to the active body: props from the selection (`from` → props, or null to stop),
 * one undo step, recompute, select the new feature and open its task panel.
 */
function featureCommand(id, type, { from = null, needs = null, task = true, tipKo, tipEn } = {}) {
  const def = typeOf(type);
  return defineCommand(id, {
    icon: def?.icon ?? 'cube', ko: def?.ko ?? type, en: def?.en ?? type,
    tipKo: tipKo ?? def?.tipKo, tipEn: tipEn ?? def?.tipEn,
    enabled: (app) => app.hasDoc() && (!needs || needs(app)),
    run: async (app) => {
      const props = from ? from(app) : {};
      if (props === null) return null;
      let name = null;
      app.transact(id, () => { name = addFeature(app.doc(), type, props).name; });
      await app.recompute();
      app.select([{ obj: name }]);
      if (task) app.openTask?.(name);
      return name;
    },
  });
}

// ───────────────────────── body commands

defineCommand('pd.body', {
  icon: 'pdBody', ko: '바디 만들기', en: 'Create body',
  tipKo: '새 바디를 만들고 활성화합니다. 입체를 선택했으면 그것을 기준 모양으로 씁니다.', tipEn: 'Creates a body and makes it active; a selected solid becomes its base feature.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const base = app.selectedObjects().find((n) => app.hasShape(n) && !typeOf(typeOfName(app, n))?.wb?.startsWith('partdesign') && typeOfName(app, n) !== 'sketch') ?? null;
    let name = null;
    app.transact('pd.body', () => { name = createBody(app.doc(), { base }).name; });
    await app.recompute();
    app.select([{ obj: name }]);
    return name;
  },
});

defineCommand('pd.setActive', {
  icon: 'pdSetActive', ko: '활성 바디 전환', en: 'Toggle active body',
  tipKo: '선택한 바디를 활성 바디로 만들거나 해제합니다. 새 피처는 활성 바디에 들어갑니다.', tipEn: 'Makes the selected body active, or deactivates it. New features go into the active body.',
  enabled: (app) => app.hasDoc() && (selBodies(app).length === 1 || Boolean(activeBody(doc(app)))),
  checked: (app) => { const b = selBodies(app)[0]; return Boolean(b && activeBody(doc(app)) === b); },
  run: (app) => {
    const d = doc(app);
    const b = selBodies(app)[0] ?? null;
    const next = b && activeBody(d) !== b ? b : null;
    app.transact('pd.setActive', () => { d.meta.activeBody = next; });
    return next;
  },
});

// ───────────────────────── sketch-based features

const firstSketch = (app) => { const s = selSketches(app)[0]; return s ? { Profile: s } : null; };
const needSketch = (app) => selSketches(app).length >= 1;
featureCommand('pd.pad', 'pd.pad', { from: firstSketch, needs: needSketch });
featureCommand('pd.pocket', 'pd.pocket', { from: firstSketch, needs: (app) => needSketch(app) && hasTip(app) });
featureCommand('pd.revolution', 'pd.revolution', { from: firstSketch, needs: needSketch });
featureCommand('pd.groove', 'pd.groove', { from: firstSketch, needs: (app) => needSketch(app) && hasTip(app) });
featureCommand('pd.hole', 'pd.hole', { from: firstSketch, needs: (app) => needSketch(app) && hasTip(app) });

/** Loft: the first selected sketch is the profile, the others the sections. */
const loftFrom = (app) => { const s = app.selectedObjects().filter((n) => app.hasShape(n) || typeOfName(app, n) === 'sketch'); return s.length >= 2 ? { Profile: s[0], Sections: s.slice(1) } : null; };
featureCommand('pd.additiveLoft', 'pd.additiveLoft', { from: loftFrom, needs: (app) => app.selectedObjects().length >= 2 });
featureCommand('pd.subtractiveLoft', 'pd.subtractiveLoft', { from: loftFrom, needs: (app) => app.selectedObjects().length >= 2 && hasTip(app) });

/** Pipe: the first selected sketch is the profile; the path is the picked edges, else the second selected object. */
const pipeFrom = (app) => {
  const sk = selSketches(app);
  const profile = sk[0];
  if (!profile) return null;
  const edges = selSubs(app, 'Edge').filter((e) => e.obj !== profile);
  if (edges.length) return { Profile: profile, Spine: edges[0] };
  const other = app.selectedObjects().find((n) => n !== profile);
  return other ? { Profile: profile, Spine: { obj: other, subs: [] } } : null;
};
featureCommand('pd.additivePipe', 'pd.additivePipe', { from: pipeFrom, needs: (app) => needSketch(app) && app.selectedObjects().length >= 2 });
featureCommand('pd.subtractivePipe', 'pd.subtractivePipe', { from: pipeFrom, needs: (app) => needSketch(app) && app.selectedObjects().length >= 2 && hasTip(app) });
featureCommand('pd.additiveHelix', 'pd.additiveHelix', { from: firstSketch, needs: needSketch });
featureCommand('pd.subtractiveHelix', 'pd.subtractiveHelix', { from: firstSketch, needs: (app) => needSketch(app) && hasTip(app) });

// ───────────────────────── primitives

for (const [kind] of PRIMITIVES) {
  featureCommand(`pd.additive${kind}`, `pd.additive${kind}`);
  featureCommand(`pd.subtractive${kind}`, `pd.subtractive${kind}`, { needs: hasTip });
}

// ───────────────────────── dress-ups

/** Edges or faces picked on a body are those of its tip: the new feature goes into that body, so it must hang on
 *  the tip (the body's shape would depend on the feature itself: a cycle). */
const onTip = (app, l) => {
  const o = l?.obj ? doc(app)?.get(l.obj) : null;
  return o?.type === 'pd.body' && o.props.Tip ? { ...l, obj: o.props.Tip } : l;
};
const edgeFrom = (app) => { const l = onTip(app, app.selectionLink('Edge')); return l?.obj ? { Base: l } : null; };
const faceFrom = (app) => { const l = onTip(app, app.selectionLink('Face')); return l?.obj ? { Base: l } : null; };
featureCommand('pd.fillet', 'pd.fillet', { from: edgeFrom, needs: (app) => hasSub(app, 'Edge') });
featureCommand('pd.chamfer', 'pd.chamfer', { from: edgeFrom, needs: (app) => hasSub(app, 'Edge') });
featureCommand('pd.draft', 'pd.draft', { from: faceFrom, needs: (app) => hasSub(app, 'Face') });
featureCommand('pd.thickness', 'pd.thickness', { from: faceFrom, needs: (app) => hasSub(app, 'Face') });

// ───────────────────────── transformations

const originalsFrom = (app) => { const s = selPatternable(app); return s.length ? { Originals: s } : null; };
const needOriginals = (app) => selPatternable(app).length >= 1;
featureCommand('pd.mirrored', 'pd.mirrored', { from: originalsFrom, needs: needOriginals });
featureCommand('pd.linearPattern', 'pd.linearPattern', { from: originalsFrom, needs: needOriginals });
featureCommand('pd.polarPattern', 'pd.polarPattern', { from: originalsFrom, needs: needOriginals });
featureCommand('pd.multiTransform', 'pd.multiTransform', {
  needs: needOriginals,
  from: (app) => { const o = originalsFrom(app); return o ? { ...o, Transformations: [{ type: 'linear', direction: 'X', length: 20, occurrences: 2 }] } : null; },
});

// ───────────────────────── datums and references

/** Datum attachment from the selection: a face → FlatFace, three vertices → ThreePoints, else the XY plane. */
const datumPlaneFrom = (app) => {
  const faces = selSubs(app, 'Face');
  if (faces.length) return { MapMode: 'FlatFace', Support: [{ obj: faces[0].obj, subs: [faces[0].subs[0]] }] };
  const verts = selSubs(app, 'Vertex').flatMap((e) => e.subs.map((s) => ({ obj: e.obj, subs: [s] })));
  if (verts.length >= 3) return { MapMode: 'ThreePoints', Support: verts.slice(0, 3) };
  return {};
};
featureCommand('pd.datumPlane', 'pd.datumPlane', { from: datumPlaneFrom });
featureCommand('pd.datumLine', 'pd.datumLine', {
  from: (app) => {
    const edges = selSubs(app, 'Edge');
    if (edges.length) return { MapMode: 'Edge', Support: [{ obj: edges[0].obj, subs: [edges[0].subs[0]] }] };
    const verts = selSubs(app, 'Vertex').flatMap((e) => e.subs.map((s) => ({ obj: e.obj, subs: [s] })));
    if (verts.length >= 2) return { MapMode: 'TwoPoints', Support: verts.slice(0, 2) };
    return {};
  },
});
featureCommand('pd.datumPoint', 'pd.datumPoint', {
  from: (app) => {
    const verts = selSubs(app, 'Vertex');
    if (verts.length) return { MapMode: 'Vertex', Support: [{ obj: verts[0].obj, subs: [verts[0].subs[0]] }] };
    const any = selSubs(app, '');
    if (any.length) return { MapMode: 'Center', Support: any };
    return {};
  },
});
featureCommand('pd.localCS', 'pd.localCS', { from: datumPlaneFrom });
featureCommand('pd.shapeBinder', 'pd.shapeBinder', {
  needs: (app) => app.selection().length >= 1,
  from: (app) => { const s = selSubs(app, ''); return s.length ? { Support: s } : null; },
});

defineCommand('pd.clone', {
  icon: 'pdClone', ko: '복제', en: 'Clone',
  tipKo: '선택한 바디의 모양을 따라가는 복제본과 그것을 기준으로 하는 새 바디를 만듭니다.', tipEn: 'Makes a clone of the selected body and a new body based on it.',
  enabled: (app) => app.hasDoc() && app.selectedObjects().some((n) => app.hasShape(n)),
  run: async (app) => {
    const src = selBodies(app)[0] ?? app.selectedObjects().find((n) => app.hasShape(n));
    if (!src) return null;
    let name = null;
    app.transact('pd.clone', () => {
      const d = app.doc();
      const clone = d.addObject('pd.clone', { props: { Source: src } });
      createBody(d, { base: clone.name });
      name = clone.name;
    });
    await app.recompute();
    app.select([{ obj: name }]);
    app.openTask?.(name);
    return name;
  },
});

featureCommand('pd.boolean', 'pd.boolean', {
  needs: (app) => selBodies(app).some((b) => b !== activeBody(doc(app))),
  from: (app) => { const b = selBodies(app).filter((n) => n !== activeBody(doc(app))); return b.length ? { Bodies: b } : null; },
});

// ───────────────────────── workbench

const ADD_PRIMS = PRIMITIVES.map(([k]) => `pd.additive${k}`);
const SUB_PRIMS = PRIMITIVES.map(([k]) => `pd.subtractive${k}`);
const DATUMS = ['pd.datumPlane', 'pd.datumLine', 'pd.datumPoint', 'pd.localCS'];

defineWorkbench('partdesign', {
  icon: 'wbPartDesign', ko: '파트 디자인', en: 'Part Design', order: 10,
  toolbars: [
    { id: 'pd.helper', ko: '보조 도구', en: 'Helper', items: ['pd.body', 'pd.setActive', 'sketch.new', { flyout: DATUMS, icon: 'pdDatumPlane', ko: '기준 요소', en: 'Datums' }, { flyout: ['pd.shapeBinder', 'pd.clone'], icon: 'pdShapeBinder', ko: '참조', en: 'References' }] },
    { id: 'pd.additive', ko: '더하기 모델링', en: 'Modeling additive', items: ['pd.pad', 'pd.revolution', { flyout: ['pd.additiveLoft', 'pd.additivePipe', 'pd.additiveHelix'], icon: 'pdAdditiveLoft', ko: '로프트·파이프·나선', en: 'Loft, pipe, helix' }, { flyout: ADD_PRIMS, icon: 'pdAdditiveBox', ko: '더하기 기본 요소', en: 'Additive primitives' }] },
    { id: 'pd.subtractive', ko: '빼기 모델링', en: 'Modeling subtractive', items: ['pd.pocket', 'pd.hole', 'pd.groove', { flyout: ['pd.subtractiveLoft', 'pd.subtractivePipe', 'pd.subtractiveHelix'], icon: 'pdSubtractiveLoft', ko: '로프트·파이프·나선', en: 'Loft, pipe, helix' }, { flyout: SUB_PRIMS, icon: 'pdSubtractiveBox', ko: '빼기 기본 요소', en: 'Subtractive primitives' }] },
    { id: 'pd.dressup', ko: '마무리', en: 'Dress-up', items: ['pd.fillet', 'pd.chamfer', 'pd.draft', 'pd.thickness'] },
    { id: 'pd.transformation', ko: '변환', en: 'Transformation', items: ['pd.mirrored', 'pd.linearPattern', 'pd.polarPattern', 'pd.multiTransform'] },
    { id: 'pd.booleanBar', ko: '불리언', en: 'Boolean', items: ['pd.boolean'] },
  ],
  menus: [{
    id: 'partdesign', ko: '파트 디자인', en: 'Part Design', items: [
      'pd.body', 'pd.setActive', 'sketch.new', '-',
      { sub: { ko: '기준 요소', en: 'Datums', icon: 'pdDatumPlane', items: [...DATUMS, '-', 'pd.shapeBinder', 'pd.clone'] } },
      { sub: { ko: '더하기 피처', en: 'Additive features', icon: 'pdPad', items: ['pd.pad', 'pd.revolution', 'pd.additiveLoft', 'pd.additivePipe', 'pd.additiveHelix', '-', ...ADD_PRIMS] } },
      { sub: { ko: '빼기 피처', en: 'Subtractive features', icon: 'pdPocket', items: ['pd.pocket', 'pd.hole', 'pd.groove', 'pd.subtractiveLoft', 'pd.subtractivePipe', 'pd.subtractiveHelix', '-', ...SUB_PRIMS] } },
      { sub: { ko: '마무리', en: 'Dress-up', icon: 'pdFillet', items: ['pd.fillet', 'pd.chamfer', 'pd.draft', 'pd.thickness'] } },
      { sub: { ko: '변환', en: 'Transformation', icon: 'pdLinearPattern', items: ['pd.mirrored', 'pd.linearPattern', 'pd.polarPattern', 'pd.multiTransform'] } },
      '-', 'pd.boolean',
    ],
  }],
});

export const PARTDESIGN_LOADED = true;
