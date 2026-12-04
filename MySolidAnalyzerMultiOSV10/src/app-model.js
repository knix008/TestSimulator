// The Model tab's 3D view: the meshed geometry for setting up (faces picked for boundary
// conditions, coloured by what is on them) and the results of a solved system (contours, deformed
// shape, animation, slices, streamlines, the optimised shape).
import { SimView } from './view/simview.js';
import { BCS, RESULTS, SYSTEMS } from './sim/catalog.js';
import { buildJob, UNIT } from './sim/project.js';
import { displayOf, rangeOf, argExtremes, stepView } from './sim/results.js';
import { materialById } from './sim/materials.js';
import { fmt, toDisplay, unitLabel } from './sim/units.js';
import { runJob } from './sim/engine.js';
import { cutRegions, cutTets, gridArrows, meshBox, nodalArrows, sectionPlane, valueAt } from './sim/section.js';
import { fluidSlices } from './sim/results.js';

/** The 3D view's background gradient (bottom bg, top bg2) for a light or dark theme; the page's backdrop layer uses it too. */
export const viewBackground = (dark) => (dark ? { bg: '#1b1f26', bg2: '#2b313b' } : { bg: '#e9edf2', bg2: '#fdfdfe' });

export function createModel(ctx) {
  const { state, t } = ctx;
  let view = null;
  // The page's background shows through the view (app.js applyBackdrop).
  let transparent = false;
  let shown = null; // { kind: 'setup' | 'result', meshInfo, sysId, item }
  let meshJob = null;

  function ensureView(host) {
    if (view && view.host === host) return view;
    view?.dispose();
    view = new SimView(host, { onPick, onHover });
    applyTheme();
    if (transparent) view.setTransparent(true);
    view.setStyle(state.settings.displayStyle === 'shadedEdges' ? 'shadedEdges' : state.settings.displayStyle);
    view.setPerspective(Boolean(state.settings.perspectiveView));
    return view;
  }

  function applyTheme() {
    if (!view) return;
    const css = getComputedStyle(document.documentElement);
    const dark = document.documentElement.classList.contains('dark');
    view.setTheme({ ...viewBackground(dark), text: css.getPropertyValue('--text').trim() || '#222' });
    view.guides.setColors({ minor: dark ? '#56606e' : '#8b95a3', major: dark ? '#7c8696' : '#5d6775', ruler: css.getPropertyValue('--panel').trim() || (dark ? '#22272f' : '#f3f5f8'), rulerLine: css.getPropertyValue('--border').trim() || '#c5ccd6', text: css.getPropertyValue('--muted').trim() || '#505a66', mark: '#e5484d' });
    view.setGuides({ grid: state.settings.showGrid !== false, rulers: state.settings.showRulers !== false });
  }

  function setTransparent(on) {
    transparent = Boolean(on);
    view?.setTransparent(transparent);
  }

  const bodiesForView = () => (state.project?.bodies ?? []).map((b) => ({ id: b.id, color: materialById(b.material, state.project.materials).color ?? '#9aa4b1' }));

  /** Key of what the setup mesh depends on (geometry and the active system's mesh controls). */
  function setupKey() {
    const p = state.project;
    if (!p) return '';
    return JSON.stringify(p.bodies.map((b) => [b.template, b.params, b.position, b.rotation, b.suppressed, b.stl?.length ?? 0, b.profile ?? null, b.ops ?? null, Boolean(b.tool), b.cad?.length ?? 0]));
  }

  /** Meshes the geometry (coarse, for display and picking) if it changed. */
  async function refreshSetupMesh({ force = false } = {}) {
    const p = state.project;
    if (!p || !p.bodies.some((b) => !b.suppressed && !b.tool)) { state.setupMesh = null; if (view && !shownResult()) view.setMesh(null); return; }
    const key = setupKey();
    if (!force && state.setupMesh?.key === key) return;
    const sys = ctx.activeSystem() ?? { type: 'static', settings: {}, bcs: [], mesh: { size: 0, order: 1 }, enclosure: {} };
    const job = buildJob(p, sys, { analysis: 'mesh', preview: true });
    const mine = (meshJob = Symbol('mesh'));
    try {
      // Only the newest preview matters: older ones not started yet are skipped (rapid edits do not queue up).
      const r = await runJob(job, { supersede: 'setup-mesh' });
      if (mine !== meshJob) return;
      state.setupMesh = { key, info: r.mesh };
      if (!shownResult()) showSetup();
      ctx.renderSome(['outline', 'status', 'bottom']);
    } catch (error) {
      if (mine === meshJob) ctx.showError('error.mesh', error);
    }
  }

  function shownResult() { return shown?.kind === 'result'; }

  function showSetup() {
    if (!view) return;
    view.stopAnimation();
    const info = state.setupMesh?.info ?? null;
    // Fit the view to a newly opened model: its first mesh (also when an empty view came first).
    if (shown?.meshInfo !== info) { view.setMesh(info, bodiesForView()); if (!shown || (!shown.meshInfo && info)) view.setView('iso', false); }
    shown = { kind: 'setup', meshInfo: info };
    view.setContour(null);
    view.setDeformation(null);
    view.showUndeformed(false);
    view.setSlices(null);
    view.setStreamlines(null);
    view.setSurface(null);
    view.setLabels([]);
    view.setArrows(null);
    applySection(null);
    paintSetup();
    showProbes();
  }

  /** Mesh face of a picked-face signature (the same scoring as the solver's find_face). */
  function faceOf(sig, info) {
    if (!info || !sig) return -1;
    let best = [Infinity, -1];
    const size = info.positions ? meshSize(info) : 1;
    const n = norm(sig.n);
    const outside = (o) => o === null || o === undefined || o === 'air';
    info.faces.forEach((f, i) => {
      if (f.body !== sig.body) return;
      if (!(f.other === sig.other || (outside(f.other) && outside(sig.other)))) return;
      const dc = Math.hypot(f.c[0] - sig.c[0], f.c[1] - sig.c[1], f.c[2] - sig.c[2]) / size;
      const dn = 1 - (f.n[0] * n[0] + f.n[1] * n[1] + f.n[2] * n[2]);
      const da = Math.abs(f.a - sig.a) / Math.max(f.a, sig.a, 1e-300);
      const score = dc + 0.5 * dn + 0.3 * da;
      if (score < best[0]) best = [score, i];
    });
    return best[1];
  }

  function meshSize(info) {
    if (info._size) return info._size;
    const p = info.positions;
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
    info._size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    return info._size;
  }

  const norm = (v) => { const l = Math.hypot(...(v ?? [0, 0, 0])); return l > 0 ? v.map((x) => x / l) : [0, 0, 0]; };

  function sigOf(faceId, info) {
    const f = info?.faces?.[faceId];
    if (!f) return null;
    return { body: f.body, other: f.other === 'air' ? null : f.other, c: f.c.map((v) => Number(v.toFixed(4))), n: f.n.map((v) => Number(v.toFixed(5))), a: Number(f.a.toPrecision(6)) };
  }

  /** Face colours: each condition of the active system on its faces; the selected one stronger. */
  function paintSetup() {
    if (!view || shownResult()) return;
    const info = shown?.meshInfo;
    const sys = ctx.activeSystem();
    const colors = new Map();
    let seeInside = false;
    let zoneSurface = null;
    if (info && sys) {
      const sel = ctx.selected();
      for (const bc of sys.bcs) {
        if (bc.suppressed) continue;
        const cat = BCS[bc.type]?.cat ?? 'load';
        const isSel = sel?.kind === 'bc' && sel.id === bc.id;
        if (!isSel && state.settings.showAllBcs === false) continue;
        for (const sig of bc.faces ?? []) { const f = faceOf(sig, info); if (f >= 0) colors.set(f, isSel ? 'pick' : cat); }
        if (bc.bodies?.length) {
          // A zone body (porous, rotating, the liquid at the start) inside another body: the selected one
          // shows all its faces, and the bodies around it turn translucent so it can be seen.
          const zone = BCS[bc.type]?.cat === 'fluid';
          info.faces.forEach((f, i) => {
            if (!bc.bodies.includes(f.body)) return;
            if (f.other === null || f.other === 'air') colors.set(i, isSel ? 'pick' : cat);
            else if (zone && isSel) { colors.set(i, 'pick'); seeInside = true; }
          });
          // A zone merged into the body around it (the same fluid) has no faces of its own: its
          // elements' outer surface is drawn instead.
          if (zone && isSel) {
            const parts = (info.merged ?? []).filter((m) => bc.bodies.includes(m.body)).map((m) => m.positions);
            if (parts.length) {
              zoneSurface = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
              let at = 0;
              for (const a of parts) { zoneSurface.set(a, at); at += a.length; }
              seeInside = true;
            }
          }
        }
      }
      const c = sel?.kind === 'contact' ? sys.contacts.find((x) => x.id === sel.id) : null;
      if (c) info.faces.forEach((f, i) => { if ((f.body === c.a && f.other === c.b) || (f.body === c.b && f.other === c.a)) colors.set(i, 'pick'); });
    }
    // A sizing control: its faces picked, its edges drawn as lines.
    const picked = ctx.selected();
    const z = picked?.kind === 'sizing' ? sys?.mesh?.sizings?.find((x) => x.id === picked.id) : null;
    let lines = null;
    if (z && info) {
      if (z.kind === 'edges') {
        const segs = [];
        for (const pair of z.edges ?? []) { const [a, b] = pair.map((s) => faceOf(s, info)); if (a >= 0 && b >= 0) segs.push(...edgeSegments(info, a, b)); }
        lines = segs.length ? new Float32Array(segs) : null;
      } else for (const sig of z.faces ?? []) { const f = faceOf(sig, info); if (f >= 0) colors.set(f, 'pick'); }
    }
    view.setHighlightLines(lines, '#e5484d');
    view.setFaceColors(colors);
    // The style the settings name (a result may have left the view translucent).
    view.setStyle(seeInside ? 'translucent' : state.settings.displayStyle ?? 'shadedEdges');
    view.setSurface(zoneSurface, { color: '#2f7de1' });
    showMover();
    const hidden = (state.project?.bodies ?? []).filter((b) => b.hidden).map((b) => b.id);
    view.setHiddenBodies(hidden);
  }

  /** Mesh edges (node pairs) of each face against the faces next to it: info._edgeFaces, [a, b] → faces. */
  function edgeFaces(info) {
    if (info._edgeFaces) return info._edgeFaces;
    const map = new Map();
    const tris = info.tris; const tf = info.triFace;
    for (let t = 0; t < tf.length; t++) {
      for (let k = 0; k < 3; k++) {
        const a = tris[3 * t + k]; const b = tris[3 * t + ((k + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let s = map.get(key);
        if (!s) { s = new Set(); map.set(key, s); }
        s.add(tf[t]);
      }
    }
    info._edgeFaces = map;
    return map;
  }

  /** Segments (xyz pairs, flat) where faces a and b meet. */
  function edgeSegments(info, a, b) {
    const out = [];
    const p = info.positions;
    for (const [key, set] of edgeFaces(info)) {
      if (!(set.has(a) && set.has(b))) continue;
      const [i, j] = key.split(',').map(Number);
      out.push(p[3 * i], p[3 * i + 1], p[3 * i + 2], p[3 * j], p[3 * j + 1], p[3 * j + 2]);
    }
    return out;
  }

  /** The face of the same body meeting face f along the edge nearest to a point (-1: none). */
  function edgeNear(f, point, info) {
    const body = info.faces[f]?.body;
    const p = info.positions;
    let best = [Infinity, -1];
    for (const [key, set] of edgeFaces(info)) {
      if (!set.has(f) || set.size < 2) continue;
      const [i, j] = key.split(',').map(Number);
      const a = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]; const b = [p[3 * j], p[3 * j + 1], p[3 * j + 2]];
      const ab = b.map((v, k) => v - a[k]); const ap = point.map((v, k) => v - a[k]);
      const tt = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / Math.max(1e-30, ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
      const d = Math.hypot(...ap.map((v, k) => v - tt * ab[k]));
      if (d >= best[0]) continue;
      for (const g of set) if (g !== f && info.faces[g]?.body === body && (info.faces[g].other === info.faces[f].other)) { best = [d, g]; break; }
    }
    return best[1];
  }

  function onPick(hit, event) {
    if (state.pickProbe && hit) { state.pickProbe = false; ctx.addProbeAt(hit.point); return; }
    // A path: its start, then its end, clicked on the model.
    if (state.pickPath && hit) {
      if (!state.pickPath.start) { state.pickPath = { start: hit.point }; showProbes(); ctx.notifyKey?.('info', 'notice.pickPathEnd'); return; }
      const start = state.pickPath.start;
      state.pickPath = null;
      ctx.addPathAt(start, hit.point);
      return;
    }
    if (shownResult()) {
      if (hit?.value !== null && hit?.value !== undefined) {
        const r = shown.display;
        const kind = r?.kind ?? 'ratio';
        state.probe = { point: hit.point, value: hit.value, kind };
        view.setLabels([...extremeLabels(), ...probeLabels(), ...pathLabels(state.settings.showPaths === false ? [] : ctx.systemById(shown.sysId)?.paths ?? []), { p: hit.point, text: `${fmt(toDisplay(kind, hit.value, unitSystem()))} ${unitLabel(kind, unitSystem())}`, cls: 'probe' }]);
        ctx.renderSome(['status']);
      }
      return;
    }
    ctx.facePicked(hit ? { face: hit.face, body: hit.body, sig: sigOf(hit.face, shown?.meshInfo), point: hit.point } : null, event);
  }

  function onHover(hit) {
    state.hoverPoint = hit?.point ?? null;
    ctx.hovered?.(hit);
  }

  const unitSystem = () => state.settings.unitSystem ?? 'mm';

  // ───────────────────────── results

  function extremeLabels() {
    const d = shown?.display;
    if (!d?.values || !state.settings.showMaxMin || !shown.meshInfo) return [];
    const { imin, imax } = argExtremes(d.values);
    const p = shown.meshInfo.positions;
    const at = (i) => { const base = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]; const v = d.vector && shown.scale ? [d.vector[3 * i], d.vector[3 * i + 1], d.vector[3 * i + 2]] : [0, 0, 0]; return base.map((b, k) => b + v[k] * (shown.scale ?? 0)); };
    const lab = (i, tag) => ({ p: at(i), text: `${tag} ${fmt(toDisplay(d.kind, d.values[i], unitSystem()))}`, cls: tag === 'Max' ? 'max' : 'min' });
    return [imax >= 0 ? lab(imax, 'Max') : null, imin >= 0 && imin !== imax ? lab(imin, 'Min') : null].filter(Boolean);
  }

  function deformScale(d) {
    const s = state.settings.deformScale ?? 'auto';
    if (!d.vector) return 0;
    if (s === 'undeformed') return 0;
    if (s === 'true') return 1;
    if (s === 'auto') return d.autoScale ?? 1;
    const n = Number(s);
    return Number.isFinite(n) ? n : d.autoScale ?? 1;
  }

  function showResult(sys, item) {
    if (!view || !sys?.result) return;
    const r = stepView(sys.result, state.loadStep?.[sys.id]);
    view.stopAnimation();
    const info = r.mesh;
    if (shown?.meshInfo !== info) view.setMesh(info, bodiesForView());
    const d = displayOf(item, r, meshSize(info));
    shown = { kind: 'result', meshInfo: info, sysId: sys.id, item, display: d, scale: 0 };
    view.setFaceColors(new Map());
    view.setHighlightLines(null);
    view.setMoveTarget(null);
    view.setHiddenBodies((state.project?.bodies ?? []).filter((b) => b.hidden).map((b) => b.id));
    const us = unitSystem();
    const spec = RESULTS[item.quantity];
    const title = ctx.resultTitle(sys, item);
    const unit = unitLabel(d.kind, us);
    const format = (v) => fmt(toDisplay(d.kind, v, us));
    const cm = d.signed && state.settings.colormap === 'rainbow' ? 'rainbow' : state.settings.colormap ?? 'rainbow';
    const bands = Number(state.settings.contourBands) || 0;
    if (d.values) {
      const [lo, hi] = d.range ?? rangeOf(d.values);
      shown.contour = { colormap: cm, bands, log: d.log, reverse: d.reverse, title, unit, format, note: noteOf(sys, item) };
      view.setContour(d.values, { min: lo, max: hi, ...shown.contour });
    } else view.setContour(null);
    // Slices (air, flow): their own range.
    if (d.slices) {
      let lo = Infinity; let hi = -Infinity;
      for (const s of d.slices) for (const v of s.values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      view.setSlices(d.slices, { min: lo, max: hi, colormap: cm, bands, opacity: (state.settings.sliceOpacity ?? 85) / 100 });
      if (!d.values) view.setContour(new Float32Array(info.positions.length / 3).fill(NaN), { min: lo, max: hi, colormap: cm, bands, title, unit, format });
      if (!d.values) view.setContour(null);
      legendOnly(lo, hi, cm, bands, title, unit, format);
    } else view.setSlices(null);
    if (d.streamlines && (item.quantity === 'streamlines' || state.settings.showStreamlines !== false)) {
      const [lo, hi] = rangeOf(d.streamlines.speed);
      view.setStreamlines(d.streamlines, { min: lo, max: hi, colormap: cm });
      if (item.quantity === 'streamlines' || d.seeThrough) legendOnly(lo, hi, cm, 0, title, unitLabel('velocity', us), (v) => fmt(v));
    } else view.setStreamlines(null);
    if (d.surface) {
      view.setSurface(d.surface, { color: d.surfaceColor ?? '#3d8bd9' });
      view.setStyle('translucent');
    } else { view.setSurface(null); view.setStyle(d.seeThrough ? 'translucent' : state.settings.displayStyle ?? 'shadedEdges'); }
    const scale = deformScale(d);
    shown.scale = scale;
    view.setDeformation(d.vector, scale);
    view.showUndeformed(Boolean(d.vector && scale && state.settings.showUndeformed));
    applyOverlays();
    if (state.animate && (d.frames || d.stepFrames || d.animate || d.surfaceFrames)) startAnimation();
    ctx.renderSome(['status']);
  }

  // ───────────────────────── section plane, arrows, probes

  /** The plane of the current section settings over a mesh (null when off). */
  function planeFor(info) {
    const sec = state.section;
    if (!sec?.enabled || !info?.positions) return null;
    return sectionPlane(meshBox(info), sec);
  }

  /** Nodal values behind a slice result (the same quantity on the mesh nodes). */
  function nodalOfSlice(r, field) {
    const f = r.result?.fields ?? {};
    return { field: f.field, potential: f.potential, flux: f.flux }[field] ?? null;
  }

  function slicesRange(slices) {
    let lo = Infinity; let hi = -Infinity;
    for (const sl of slices) for (const v of sl.values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [lo, hi];
  }

  function drawSlices(slices) {
    const [lo, hi] = slicesRange(slices);
    view.setSlices(slices, { min: lo, max: hi, colormap: state.settings.colormap ?? 'rainbow', bands: Number(state.settings.contourBands) || 0, opacity: (state.settings.sliceOpacity ?? 85) / 100 });
  }

  /** Section, arrows and probe labels for what is shown now (results) — after any change of them. */
  function applyOverlays() {
    if (!view || !shownResult()) return;
    const sys = ctx.systemById(shown.sysId);
    const r = stepView(sys?.result, state.loadStep?.[sys?.id]);
    const d = shown.display;
    const info = shown.meshInfo;
    const spec = RESULTS[shown.item.quantity];
    const plane = planeFor(info);
    if (d.fluidField && r?.fluid) {
      // Flow: the grid plane moves with the section (one plane on its axis); otherwise the two mid-planes.
      const slices = plane ? fluidSlices(r.fluid, d.fluidField, [plane.axis], state.section.offset) : d.slices;
      if (slices) drawSlices(slices);
      applySection(plane ? { ...plane, clip: Boolean(state.section.clip), cap: null } : null);
    } else if (spec?.source === 'slice') {
      // Electromagnetic fields: the tetrahedra of the bodies and the air cut by the plane.
      const values = nodalOfSlice(r, spec.field);
      if (plane && values) {
        view.setSlices(null);
        applySection({ ...plane, clip: Boolean(state.section.clip), cap: cutTets(info, values, plane, { regions: cutRegions(info, true) }) });
      } else {
        if (d.slices) drawSlices(d.slices);
        applySection(null);
      }
    } else if (plane) {
      const withAir = Boolean(spec?.vector && ['efield', 'flux'].includes(spec.kind));
      applySection({ ...plane, clip: Boolean(state.section.clip), cap: cutTets(info, d.values, plane, { vector: d.vector, scale: shown.scale, regions: cutRegions(info, withAir) }) });
    } else applySection(null);
    // Vector arrows: nodal vector fields, or the flow velocity on a grid plane.
    const size = meshSize(info);
    let arrows = null;
    if (state.settings.showArrows !== false) {
      const count = state.settings.arrowCount ?? 300;
      if (spec?.vector && r?.result?.fields?.[spec.vector]) {
        const band = plane ? 0.6 * (r.mesh?.size ?? size / 25) : 0;
        arrows = nodalArrows(info, r.result.fields[spec.vector], { count, plane, band });
      } else if (d.fluidField === 'speed' && r?.fluid?.fields?.ux) {
        arrows = gridArrows(r.fluid, plane ? { axis: plane.axis, offset: state.section.offset, count } : { axis: 2, offset: 0.5, count });
      }
    }
    shown.arrows = arrows;
    view.setArrows(arrows, 0.07 * size, { color: '#111418' });
    showProbes();
  }

  function applySection(sec) { view.setSection(sec); }

  /** Move handles on the selected body (setup view): dragging moves it; release commits the move. */
  function showMover() {
    if (!view) return;
    const sel = ctx.selected();
    const info = shown?.meshInfo;
    const b = sel?.kind === 'body' && !shownResult() ? state.project?.bodies.find((x) => x.id === sel.id && !x.tool) : null;
    if (!b || !info?.positions) { view.setMoveTarget(null); return; }
    // The body's box from its surface nodes.
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    const tris = info.tris; const tf = info.triFace; const pos = info.positions;
    for (let t = 0; t < tf.length; t++) {
      if (info.faces[tf[t]]?.body !== b.id) continue;
      for (let k = 0; k < 3; k++) { const n = tris[3 * t + k]; for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos[3 * n + c]); hi[c] = Math.max(hi[c], pos[3 * n + c]); } }
    }
    if (!Number.isFinite(lo[0])) { view.setMoveTarget(null); return; }
    const center = lo.map((v, k) => (v + hi[k]) / 2);
    view.setMoveTarget({ body: b.id, center, box: [lo, hi], snap: state.settings.moveSnap ?? 1, onCommit: (d) => ctx.moveBody?.(b.id, d) });
  }

  /** The project's lights (and their sun markers) in the view. */
  function showLights() {
    if (!view) return;
    const info = shown?.meshInfo;
    view.setLights(state.project?.lights ?? [], info?.positions ? meshSize(info) : 100, { showGizmos: state.settings.showLightGizmos !== false });
  }

  /** Probe markers (and their values on a result). */
  function showProbes() {
    if (!view) return;
    showLights();
    showMover();
    const sys = shownResult() ? ctx.systemById(shown.sysId) : ctx.activeSystem();
    const probes = state.settings.showProbes === false ? [] : sys?.probes ?? [];
    const info = shown?.meshInfo;
    view.setMarkers(probes.map((q) => q.point), info?.positions ? 0.012 * meshSize(info) : 1);
    // Paths: their lines, and the start of one being picked.
    const paths = state.settings.showPaths === false ? [] : sys?.paths ?? [];
    const segs = [];
    for (const q of paths) segs.push(...q.start, ...q.end);
    view.setPathLines(segs.length ? segs : null, info?.positions ? 0.008 * meshSize(info) : 1, state.pickPath?.start ?? null);
    view.setLabels([...extremeLabels(), ...probeLabels(), ...pathLabels(paths)]);
  }

  /** The ends of each path: A and B with its name. */
  function pathLabels(paths) {
    return paths.flatMap((q, i) => { const name = q.name || `L${i + 1}`; return [{ p: q.start, text: `${name} A`, cls: 'path' }, { p: q.end, text: `${name} B`, cls: 'path' }]; });
  }

  function probeLabels() {
    if (!shownResult() || state.settings.showProbes === false) return [];
    return probeValues().map((v, i) => ({ p: v.probe.point, text: `${v.probe.name || `P${i + 1}`}: ${fmt(toDisplay(v.kind, v.value, unitSystem()))} ${unitLabel(v.kind, unitSystem())}`, cls: 'probe' }));
  }

  /** Probe values of the shown result: [{ probe, node, value, distance, kind }]. */
  function probeValues() {
    if (!shownResult()) return [];
    const sys = ctx.systemById(shown.sysId);
    const d = shown.display;
    if (!sys?.probes?.length || !d?.values) return [];
    return sys.probes.map((q) => ({ probe: q, ...valueAt(shown.meshInfo, d.values, q.point), kind: d.kind }));
  }

  // The section cap follows animations (its values and the deformed shape), at most ~10 times a second.
  let capAt = 0;
  function capFrame(values, vector, phase = 1) {
    if (!state.section?.enabled || !shownResult()) return;
    const now = performance.now();
    if (now - capAt < 100) return;
    capAt = now;
    const info = shown.meshInfo;
    const plane = planeFor(info);
    const spec = RESULTS[shown.item.quantity];
    if (!plane || spec?.source === 'slice' || shown.display.fluidField) return;
    view.setSection({ ...plane, clip: Boolean(state.section.clip), cap: cutTets(info, values ?? shown.display.values, plane, { vector: vector ?? shown.display.vector, scale: shown.scale * phase, regions: cutRegions(info, false) }) });
  }


  function legendOnly(lo, hi, colormap, bands, title, unit, format) {
    view.contour = { nodeValues: null, min: lo, max: hi, norm: (v) => (v - lo) / (hi - lo || 1), colormap, bands, log: false };
    view.drawLegend({ title, unit, format });
  }

  function noteOf(sys, item) {
    const r = sys.result;
    if (item.mode) {
      if (item.mode.frequency !== undefined) return `${t('res.frequency')}: ${fmt(item.mode.frequency)} Hz`;
      if (item.mode.factor !== undefined && item.mode.factor !== null) return `${t('res.loadFactor')}: ${fmt(item.mode.factor)}`;
    }
    if (item.quantity === 'harmonicAnimation') return `${fmt(r.harmonic.frequency)} Hz`;
    const n = r.loadSteps?.steps?.length ?? 0;
    if (n > 1 && RESULTS[item.quantity]?.source === 'result') {
      const k = Math.min(n - 1, state.loadStep?.[sys.id] ?? n - 1);
      return t('res.stepOf', { step: k + 1, count: n });
    }
    return '';
  }

  function startAnimation() {
    const d = shown?.display;
    if (!view || !d) return;
    state.animate = true;
    const fps = state.settings.animFps ?? 18;
    if (d.surfaceFrames) {
      // The free surface over time: a new surface each frame (only when the frame changes).
      let last = -1;
      view.animate({ frames: d.surfaceFrames, fps: Math.max(2, fps / 2), onFrame: (i, f) => { if (i !== last) { last = i; view.setSurface(f.surface, { color: d.surfaceColor ?? '#3d8bd9' }); state.frameIndex = i; ctx.renderSome(['status']); } } });
      ctx.renderSome(['toolbar']);
      return;
    }
    if (d.frames || d.stepFrames) {
      // Load steps: one frame a step, slower (a step is a state, not a moment).
      if (!d.frames) {
        const frames = d.stepFrames.map((f) => ({ vector: f.vector, values: f.values }));
        const [lo, hi] = d.stepRange;
        if (shown.contour) view.setContour(frames.at(-1).values, { min: lo, max: hi, ...shown.contour });
        // One deformation scale for every step (the largest step sets it).
        if ((state.settings.deformScale ?? 'auto') === 'auto' && d.stepAutoScale) { shown.scale = d.stepAutoScale; view.setDeformation(frames.at(-1).vector, shown.scale); }
        view.animate({ frames, fps: Math.max(1, Math.min(4, fps / 6)), onFrame: (i, f) => { state.frameIndex = i; capFrame(f.values, f.vector); ctx.renderSome(['status']); } });
        ctx.renderSome(['toolbar']);
        return;
      }
      const frames = d.frames.map((f) => ({ vector: f.vector ?? null, values: f.values ?? null }));
      view.animate({ frames, fps, onFrame: (i, f) => { state.frameIndex = i; capFrame(f.values, f.vector); ctx.renderSome(['status']); } });
    } else if (d.vector) {
      view.animate({ onPhase: (ph) => capFrame(null, null, ph) });
    }
    ctx.renderSome(['toolbar']);
  }

  function stopAnimation() {
    state.animate = false;
    view?.stopAnimation();
    if (shown?.kind === 'result' && shown.display.stepFrames && !shown.display.frames) { const sys = ctx.systemById(shown.sysId); if (sys) showResult(sys, shown.item); }
    else if (shown?.kind === 'result' && shown.display.surfaceFrames) view.setSurface(shown.display.surface, { color: shown.display.surfaceColor ?? '#3d8bd9' });
    else if (shown?.kind === 'result') { view.setDeformation(shown.display.vector, shown.scale); applyOverlays(); }
    ctx.renderSome(['toolbar']);
  }

  return {
    setTransparent,
    ensureView, applyTheme, refreshSetupMesh, showSetup, showResult, paintSetup, startAnimation, stopAnimation, faceOf, sigOf, edgeNear,
    get view() { return view; }, get shown() { return shown; }, setupKey, applyOverlays, showProbes, probeValues,
    /** Section, arrows or probes changed: redraw them only. */
    overlays() { if (shownResult()) applyOverlays(); else showProbes(); },
    resetSetup() { state.setupMesh = null; shown = null; },
    rescale() { if (shown?.kind === 'result') { const sys = ctx.systemById(shown.sysId); if (sys) showResult(sys, shown.item); } },
  };
}

export { UNIT, SYSTEMS };
