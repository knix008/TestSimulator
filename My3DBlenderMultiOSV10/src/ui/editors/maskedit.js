// Drawing and bending masks by hand over the clip: what is under the pointer, what a drag does, and how the curves look.
import { activeMaskLayer, maskById } from '../../core/clipops.js';
import { editMaskShape, fixMaskHandles, maskFeatherLine, maskPlaceBeforeParent, maskPolyline, maskSplinesAt, nearestOnMask, plainFeather, poseMaskLayer } from '../../core/mask.js';
import { bendMaskCurve, deselectMask, editableLayers, pointsOf, pullMaskHandle } from '../../core/maskops.js';
import { t } from '../i18n.js';

const KNOB = 16; // Screen pixels between a point and the knob of a feather of 0.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * `view` gives toScreen([x, y]) and fromScreen([x, y]) between pixels of the picture and of the screen, and size() of the picture.
 * Mask places run from 0 to 1 over the picture.
 */
export function createMaskEditor(app, view) {
  const maskNow = () => maskById(app.doc);
  const layerNow = () => activeMaskLayer(maskNow());
  const layersNow = () => editableLayers(maskNow());
  const chosenIn = (layer) => layer.splines.some((x) => x.points.some((p) => p.sel));
  const seen = (layer) => maskSplinesAt(layer, app.doc.frame, app.doc.clips);
  const screen = (p) => { const [w, h] = view.size(); return view.toScreen([p[0] * w, p[1] * h]); };
  const place = (s) => { const [w, h] = view.size(); const p = view.fromScreen(s); return [p[0] / w, p[1] / h]; };
  const stored = (spline, s, point = null) => maskPlaceBeforeParent(spline, app.doc.frame, app.doc.clips, place(s), point);
  /** Out of the curve at a point, on the screen: from the line of its handles, away from a closed shape's middle. */
  const outward = (spline, i) => {
    const p = spline.points[i];
    const n = spline.points.length;
    let [a, b] = [screen(p.hl), screen(p.hr)];
    if (dist(a, b) < 1) [a, b] = [screen(spline.points[(i + n - 1) % n].co), screen(spline.points[(i + 1) % n].co)];
    const size = dist(a, b) || 1;
    let out = [(b[1] - a[1]) / size, (a[0] - b[0]) / size];
    if (spline.cyclic) {
      // The area's sign says which side is out.
      const q = spline.points.map((x) => screen(x.co));
      if (q.reduce((s, u, k) => { const v = q[(k + 1) % n]; return s + u[0] * v[1] - v[0] * u[1]; }, 0) < 0) out = [-out[0], -out[1]];
    }
    return dist(a, b) ? out : [0, -1];
  };
  const perFeather = () => { const [w] = view.size(); return w * view.scale(); };
  const featherKnob = (spline, i) => { const p = spline.points[i]; const [c, o] = [screen(p.co), outward(spline, i)]; const away = (p.feather ?? 0) * perFeather(); const far = away + (away < 0 ? -KNOB : KNOB); return [c[0] + o[0] * far, c[1] + o[1] * far]; };

  const beside = () => Math.max(1, 4 / view.scale());
  /** The feather points of a curve as seen: [{ i, f, at: on the screen, base: the curve there, point }]. */
  const featherPoints = (spline) => {
    if (!spline.points.some((p) => p.feathers?.length)) return [];
    const [w, h] = view.size();
    const line = maskPolyline(spline, w, h, beside());
    const ends = maskFeatherLine(spline, w, h, beside());
    return spline.points.flatMap((p, i) => (p.feathers ?? []).map((point, f) => {
      const nearest = (list, segment, t) => { let best = -1; list.forEach((q, k) => { if (segment(q) === i && (best < 0 || Math.abs(t(q) - point.u) < Math.abs(t(list[best]) - point.u))) best = k; }); return best; };
      const best = nearest(line, (q) => q[3], (q) => q[4]);
      return { i, f, point, at: view.toScreen(ends[nearest(ends, (q) => q.segment, (q) => q.t)].p), base: view.toScreen(line[best]), beside: [line[Math.max(0, best - 1)], line[Math.min(line.length - 1, best + 1)]].map((q) => view.toScreen(q)) };
    }));
  };

  /** What is under a place of the screen: { kind, layer, si, i … }. */
  const hit = (s) => {
    const all = layersNow().map((layer) => [layer, seen(layer)]);
    let best = null;
    const near = (kind, p, reach, extra) => { const d = dist(p, s); if (d <= reach && (!best || d < best.d)) best = { kind, d, ...extra }; };
    const each = (fn) => { for (const [layer, splines] of all) splines.forEach((spline, si) => fn(layer, spline, si)); };
    each((layer, spline, si) => spline.points.forEach((p, i) => near('point', screen(p.co), 8, { layer, si, i })));
    if (best) return best;
    each((layer, spline, si) => {
      for (const q of featherPoints(spline)) near('featherPoint', q.at, 7, { layer, si, i: q.i, f: q.f });
      spline.points.forEach((p, i) => {
        if (!p.sel) return;
        if (p.type !== 'VECTOR') for (const side of p.type === 'ALIGNED' ? ['hl'] : ['hl', 'hr']) near('handle', screen(p[side]), 7, { layer, si, i, side });
        near('feather', featherKnob(spline, i), 7, { layer, si, i });
      });
    });
    if (best) return best;
    const [w, h] = view.size();
    for (const [layer, splines] of all) { const on = nearestOnMask(splines, place(s), w, h); if (on && (!best || on.distance < best.d)) best = { kind: 'curve', d: on.distance, layer, si: on.index, segment: on.segment, t: on.t }; }
    return best && best.d * view.scale() < 7 ? best : null;
  };
  const selectOnly = (point) => { deselectMask(maskNow()); point.sel = true; };
  const STILL = { move() {}, end() {}, cancel() {} };

  /** A drag that edits shapes seen when it began; `change(splines, at, layer)` gets fresh copies of them each time. `fresh`: it goes on from what was just added. */
  const shapeDrag = (layers, label, change, { fresh = false } = {}) => {
    const held = layers.map((layer) => { poseMaskLayer(layer, app.doc.frame); return [layer, structuredClone(layer.splines.map((x) => x.points))]; });
    const redo = (at) => { for (const [layer, before] of held) editMaskShape(layer, app.doc.frame, (splines) => { splines.forEach((x, i) => { x.points = structuredClone(before[i]); }); if (at) change(splines, at, layer); }); };
    let moved = false;
    return { move: (at) => { moved = true; redo(at); app.changed(label, false); }, end: () => { if (moved) { if (fresh) app.commitSelection(); else app.changed(label, true); } }, cancel: () => { if (moved) redo(null); app.changed(label, false); } };
  };
  const moving = (s, how) => shapeDrag(layersNow().filter(chosenIn), t('Move Mask Points', '마스크 점 이동'), (splines, at) => {
    for (const x of splines) {
      if (!x.points.some((p) => p.sel)) continue;
      for (const p of x.points) if (p.sel) { const [a, b] = [stored(x, s, p), stored(x, at, p)]; for (const key of ['co', 'hl', 'hr']) p[key] = [p[key][0] + b[0] - a[0], p[key][1] + b[1] - a[1]]; }
      fixMaskHandles(x);
    }
  }, how);
  const bending = (found) => shapeDrag([found.layer], t('Slide Curvature', '곡률 끌기'), (splines, at) => { const x = splines[found.si]; bendMaskCurve(x, found.segment, found.t, stored(x, at, x.points[found.segment])); });
  /** Pulls the end of the feather at one feather point. */
  const pullingFeather = ({ layer, si, i, f }, how) => {
    const spline = seen(layer)[si];
    const q = featherPoints(spline).find((x) => x.i === i && x.f === f);
    const plain = plainFeather(spline, spline.points[i].feather ?? 0, spline.points[(i + 1) % spline.points.length].feather ?? 0, q.point.u);
    const size = dist(...q.beside) || 1;
    let out = [(q.beside[1][1] - q.beside[0][1]) / size, (q.beside[0][0] - q.beside[1][0]) / size];
    const reach = (p) => (p[0] - q.base[0]) * out[0] + (p[1] - q.base[1]) * out[1];
    if (dist(q.at, q.base) > 0.5 && reach(q.at) * plain * q.point.w < 0) out = [-out[0], -out[1]];
    return shapeDrag([layer], t('Mask Feather', '마스크 페더'), (splines, at) => { if (Math.abs(plain) > 1e-9) splines[si].points[i].feathers[f].w = reach(at) / perFeather() / plain; }, how);
  };
  const featherDrag = (found, s) => {
    const out = outward(seen(found.layer)[found.si], found.i);
    const was = found.layer.splines[found.si].points[found.i].feather ?? 0;
    return shapeDrag(layersNow().filter(chosenIn), t('Mask Feather', '마스크 페더'), (splines, at) => {
      const by = ((at[0] - s[0]) * out[0] + (at[1] - s[1]) * out[1]) / perFeather();
      const now = Math.abs(was + by) * perFeather() > 1.5 ? was + by : 0;
      for (const x of splines) for (const p of x.points) if (p.sel) p.feather = Math.max(-1, Math.min(1, (p.feather ?? 0) + now - was));
    });
  };
  /** What a press does: a drag to follow, or null where nothing is. `tap` of a drag is for a press let go without moving. */
  const down = (s, e) => {
    const found = hit(s);
    if (!found) return null;
    const { layer } = found;
    const mask = maskNow();
    const spline = layer.splines[found.si];
    if (mask.active !== layer.id) { mask.active = layer.id; app.commitSelection(); }
    if (found.kind === 'curve') return { ...bending(found), tap: () => app.op('mask.add_vertex', { location: view.square(s) }) };
    if (found.kind === 'point') {
      const p = spline.points[found.i];
      // A click on the other end of an open curve whose end is selected closes it.
      const last = spline.points.length - 1;
      const other = found.i === 0 ? last : found.i === last ? 0 : -1;
      const chosen = layersNow().flatMap(pointsOf).filter((x) => x.sel);
      if (!e.shiftKey && !spline.cyclic && last >= 2 && other >= 0 && chosen.length === 1 && chosen[0] === spline.points[other]) {
        poseMaskLayer(layer, app.doc.frame);
        spline.cyclic = true;
        fixMaskHandles(spline);
        if (layer.keys?.length) editMaskShape(layer, app.doc.frame, () => {});
        app.commit(t('Close Mask Curve', '마스크 곡선 닫기'));
        return STILL;
      }
      if (e.shiftKey) { p.sel = !p.sel; app.commitSelection(); if (!p.sel) return STILL; } else if (!p.sel) { selectOnly(p); app.commitSelection(); }
      return moving(s);
    }
    if (found.kind === 'featherPoint') {
      const point = spline.points[found.i].feathers[found.f];
      if (e.shiftKey) { point.sel = !point.sel; app.commitSelection(); return STILL; }
      if (!point.sel) { selectOnly(point); app.commitSelection(); }
      return pullingFeather(found);
    }
    if (found.kind === 'handle') {
      const origin = stored(spline, s, spline.points[found.i]);
      return shapeDrag([layer], t('Move Mask Handle', '마스크 핸들 이동'), (splines, at) => { const x = splines[found.si]; const b = stored(x, at, x.points[found.i]); pullMaskHandle(x, x.points[found.i], found.side, [b[0] - origin[0], b[1] - origin[1]]); });
    }
    return featherDrag(found, s);
  };
  /** Goes on dragging what is chosen, with the pointer at `s`; null where there is nothing to drag. */
  const slide = (s, { feather = false, fresh = false } = {}) => {
    for (const layer of layersNow()) for (const [si, x] of layer.splines.entries()) for (const [i, p] of x.points.entries()) {
      const f = (p.feathers ?? []).findIndex((q) => q.sel);
      if (f >= 0) return pullingFeather({ layer, si, i, f }, { fresh });
      if (feather && p.sel) return featherDrag({ layer, si, i }, s);
    }
    return layersNow().some(chosenIn) ? moving(s, { fresh }) : null;
  };
  /** Bends the curve under the pointer. */
  const curvature = (s) => {
    const [w, h] = view.size();
    let best = null;
    for (const layer of layersNow()) { const on = nearestOnMask(seen(layer), place(s), w, h); if (on && (!best || on.distance < best.d)) best = { d: on.distance, layer, si: on.index, segment: on.segment, t: on.t }; }
    return best && best.d * view.scale() < 20 ? bending(best) : null;
  };
  /** Grab, scale or turn the selected points with the pointer until a click. */
  const transform = (mode, s, how) => {
    const layers = layersNow().filter(chosenIn);
    if (!layers.length) return null;
    if (mode === 'MOVE') return moving(s, how);
    const chosen = layers.flatMap((layer) => seen(layer).flatMap((x) => x.points.filter((p) => p.sel).map((p) => screen(p.co))));
    const mid = view.pivot?.() ?? [0, 1].map((k) => chosen.reduce((a, p) => a + p[k], 0) / chosen.length);
    const angle = (p) => Math.atan2(p[1] - mid[1], p[0] - mid[0]);
    return shapeDrag(layers, { SCALE: t('Scale Mask Points', '마스크 점 크기'), ROTATE: t('Rotate Mask Points', '마스크 점 회전'), FEATHER: t('Mask Feather', '마스크 페더') }[mode], (splines, at, layer) => {
      const k = mode === 'ROTATE' ? 1 : dist(at, mid) / Math.max(1, dist(s, mid));
      if (mode === 'FEATHER') { for (const x of splines) for (const p of x.points) if (p.sel) p.feather = Math.max(-1, Math.min(1, p.feather ? p.feather * k : (k - 1) * 0.1)); return; }
      const a = mode === 'ROTATE' ? angle(at) - angle(s) : 0;
      const turn = (p) => { const [x, y] = [p[0] - mid[0], p[1] - mid[1]]; return [mid[0] + (x * Math.cos(a) - y * Math.sin(a)) * k, mid[1] + (x * Math.sin(a) + y * Math.cos(a)) * k]; };
      const posed = seen({ ...layer, splines });
      splines.forEach((x, si) => {
        if (!x.points.some((p) => p.sel)) return;
        x.points.forEach((p, i) => { if (p.sel) for (const key of ['co', 'hl', 'hr']) p[key] = stored(x, turn(screen(posed[si].points[i][key])), p); });
        fixMaskHandles(x);
      });
    });
  };
  const draw = (g) => {
    const mask = maskById(app.doc);
    const active = activeMaskLayer(mask);
    const [w, h] = view.size();
    for (const layer of mask?.layers ?? []) {
      if (layer.hide) continue;
      const own = layer === active;
      const splines = seen(layer);
      for (const spline of splines) {
        const line = maskPolyline(spline, w, h, Math.max(1, 4 / view.scale()));
        const path = (places) => { g.beginPath(); places.forEach((place, i) => { const p = view.toScreen(place); if (i) g.lineTo(...p); else g.moveTo(...p); }); };
        if (spline.points.some((p) => p.feather)) { path(maskFeatherLine(spline, w, h, beside()).map((q) => q.p)); g.strokeStyle = '#6fd36f'; g.globalAlpha = 0.7; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1; }
        path(line);
        g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 3; g.stroke();
        g.strokeStyle = own ? (layer.lock ? '#9b8fd0' : '#ff5c4d') : '#b98a86'; g.lineWidth = 1.5; g.stroke();
        if (layer.lock) continue;
        for (const q of featherPoints(spline)) { g.beginPath(); g.arc(...q.at, 3.5, 0, 7); g.fillStyle = q.point.sel ? '#ffd24d' : '#6fd36f'; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke(); }
        spline.points.forEach((p, i) => {
          const c = screen(p.co);
          if (p.sel) {
            const knob = featherKnob(spline, i);
            g.strokeStyle = '#6fd36f'; g.lineWidth = 1;
            g.beginPath(); g.moveTo(...c); g.lineTo(...knob); g.stroke();
            g.beginPath(); g.arc(...knob, 3.5, 0, 7); g.fillStyle = '#1c1c1c'; g.fill(); g.stroke();
            if (p.type !== 'VECTOR') for (const side of p.type === 'ALIGNED' ? ['hl'] : ['hl', 'hr']) {
              const q = screen(p[side]);
              g.strokeStyle = '#d9d9d9';
              g.beginPath(); g.moveTo(...c); g.lineTo(...q); g.stroke();
              g.beginPath(); g.arc(...q, 3, 0, 7); g.fillStyle = '#d9d9d9'; g.fill();
            }
          }
          g.fillStyle = p.sel ? '#ffd24d' : '#ffffff';
          g.strokeStyle = '#000'; g.lineWidth = 1;
          g.fillRect(c[0] - 3, c[1] - 3, 6, 6);
          g.strokeRect(c[0] - 3, c[1] - 3, 6, 6);
        });
      }
    }
  };
  return { hit, down, slide, curvature, transform, draw, layer: layerNow };
}
