// Drawing and bending masks by hand over the clip: what is under the pointer, what a drag does, and how the curves look.
import { activeMaskLayer, maskById } from '../../core/clipops.js';
import { createMask, createMaskSpline, editMaskShape, extendMaskSpline, fixMaskHandles, insertMaskPoint, maskPlaceBeforeParent, maskPolyline, maskSplinesAt, nearestOnMask, poseMaskLayer } from '../../core/mask.js';
import { t } from '../i18n.js';

const KNOB = 16; // Screen pixels between a point and the knob of a feather of 0.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * `view` gives toScreen([x, y]) and fromScreen([x, y]) between pixels of the picture and of the screen, and size() of the picture.
 * Mask places run from 0 to 1 over the picture.
 */
export function createMaskEditor(app, view) {
  const layerNow = () => activeMaskLayer(maskById(app.doc));
  const seen = (layer) => maskSplinesAt(layer, app.doc.frame, app.doc.clips);
  const screen = (p) => { const [w, h] = view.size(); return view.toScreen([p[0] * w, p[1] * h]); };
  const place = (s) => { const [w, h] = view.size(); const p = view.fromScreen(s); return [p[0] / w, p[1] / h]; };
  const stored = (spline, s) => maskPlaceBeforeParent(spline, app.doc.frame, app.doc.clips, place(s));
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

  /** What is under a place of the screen. */
  const hit = (s) => {
    const layer = layerNow();
    if (!layer || layer.hide || layer.lock) return null;
    const splines = seen(layer);
    let best = null;
    const near = (kind, p, reach, extra) => { const d = dist(p, s); if (d <= reach && (!best || d < best.d)) best = { kind, d, ...extra }; };
    splines.forEach((spline, si) => spline.points.forEach((p, i) => { near('point', screen(p.co), 8, { si, i }); }));
    if (best) return best;
    splines.forEach((spline, si) => spline.points.forEach((p, i) => {
      if (!p.sel) return;
      if (p.type !== 'VECTOR') for (const side of ['hl', 'hr']) near('handle', screen(p[side]), 7, { si, i, side });
      near('feather', featherKnob(spline, i), 7, { si, i });
    }));
    if (best) return best;
    const [w, h] = view.size();
    const on = nearestOnMask(splines, place(s), w, h);
    return on && on.distance * view.scale() < 7 ? { kind: 'curve', si: on.index, segment: on.segment, t: on.t } : null;
  };
  const points = (layer) => layer.splines.flatMap((x) => x.points);
  const selectOnly = (layer, point) => { for (const p of points(layer)) p.sel = p === point; };

  /** A drag that edits the shape seen when it began; `change(splines, at)` gets fresh copies of it each time. */
  const shapeDrag = (layer, label, change) => {
    poseMaskLayer(layer, app.doc.frame);
    const before = structuredClone(layer.splines.map((x) => x.points));
    const redo = (at) => editMaskShape(layer, app.doc.frame, (splines) => { splines.forEach((x, i) => { x.points = structuredClone(before[i]); }); if (at) change(splines, at); });
    let moved = false;
    return { move: (at) => { moved = true; redo(at); app.changed(label, false); }, end: () => { if (moved) app.changed(label, true); }, cancel: () => { redo(null); app.changed(label, false); } };
  };
  const down = (s, e) => {
    const layer = layerNow();
    const found = hit(s);
    if (!found) return null;
    const spline = layer.splines[found.si];
    if (found.kind === 'curve') {
      poseMaskLayer(layer, app.doc.frame);
      const i = insertMaskPoint(layer, spline, found.segment, found.t);
      selectOnly(layer, spline.points[i]);
      app.commit(t('Insert Mask Point', '마스크 점 삽입'));
      Object.assign(found, { kind: 'point', i });
    } else if (found.kind === 'point') {
      const p = spline.points[found.i];
      // A click on the other end of an open curve whose end is selected closes it.
      const last = spline.points.length - 1;
      const other = found.i === 0 ? last : found.i === last ? 0 : -1;
      const chosen = points(layer).filter((x) => x.sel);
      if (!e.shiftKey && !spline.cyclic && last >= 2 && other >= 0 && chosen.length === 1 && chosen[0] === spline.points[other]) {
        poseMaskLayer(layer, app.doc.frame);
        spline.cyclic = true;
        fixMaskHandles(spline);
        if (layer.keys?.length) editMaskShape(layer, app.doc.frame, () => {});
        app.commit(t('Close Mask Curve', '마스크 곡선 닫기'));
        return { move() {}, end() {}, cancel() {} };
      }
      if (e.shiftKey) { p.sel = !p.sel; app.commitSelection(); if (!p.sel) return { move() {}, end() {}, cancel() {} }; } else if (!p.sel) { selectOnly(layer, p); app.commitSelection(); }
    }
    const origin = stored(spline, s);
    if (found.kind === 'point') return shapeDrag(layer, t('Move Mask Points', '마스크 점 이동'), (splines, at) => {
      for (const x of splines) {
        if (!x.points.some((p) => p.sel)) continue;
        const [a, b] = [stored(x, s), stored(x, at)];
        for (const p of x.points) if (p.sel) for (const key of ['co', 'hl', 'hr']) p[key] = [p[key][0] + b[0] - a[0], p[key][1] + b[1] - a[1]];
        fixMaskHandles(x);
      }
    });
    if (found.kind === 'handle') return shapeDrag(layer, t('Move Mask Handle', '마스크 핸들 이동'), (splines, at) => {
      const x = splines[found.si];
      const p = x.points[found.i];
      if (p.type === 'AUTO') p.type = 'ALIGNED'; // A handle pulled by hand no longer finds its own place.
      const b = stored(x, at);
      p[found.side] = [p[found.side][0] + b[0] - origin[0], p[found.side][1] + b[1] - origin[1]];
      fixMaskHandles(x, { point: p, side: found.side });
    });
    const out = outward(seen(layer)[found.si], found.i);
    const was = spline.points[found.i].feather ?? 0;
    return shapeDrag(layer, t('Mask Feather', '마스크 페더'), (splines, at) => {
      const by = ((at[0] - s[0]) * out[0] + (at[1] - s[1]) * out[1]) / perFeather();
      const now = Math.abs(was + by) * perFeather() > 1.5 ? was + by : 0;
      for (const x of splines) for (const p of x.points) if (p.sel) p.feather = Math.max(-1, Math.min(1, (p.feather ?? 0) + now - was));
    });
  };
  /** A click where nothing is: a new point, going on from the selected end of an open curve, or beginning a curve. */
  const click = (s) => {
    let layer = layerNow();
    if (!layer) { const mask = createMask(app.doc); app.doc.activeMask = mask.id; [layer] = mask.layers; mask.active = layer.id; }
    if (layer.lock || layer.hide) { app.status(t('This mask layer is locked or hidden', '이 마스크 레이어는 잠겨 있거나 숨겨져 있습니다'), true); return; }
    const chosen = points(layer).filter((p) => p.sel);
    const spline = chosen.length === 1 ? layer.splines.find((x) => !x.cyclic && (x.points[0] === chosen[0] || x.points.at(-1) === chosen[0])) : null;
    let point;
    if (spline) {
      const atStart = spline.points.length > 1 && spline.points[0] === chosen[0];
      poseMaskLayer(layer, app.doc.frame);
      extendMaskSpline(layer, spline, stored(spline, s), { atStart });
      if (layer.keys?.length) editMaskShape(layer, app.doc.frame, () => {});
      point = atStart ? spline.points[0] : spline.points.at(-1);
    } else [point] = createMaskSpline(layer, [place(s)]).points;
    selectOnly(layer, point);
    app.commit(t('Add Mask Point', '마스크 점 추가'));
  };
  /** Selects the points inside a box of the screen. */
  const boxSelect = ([x0, y0, x1, y1], extend) => {
    const layer = layerNow();
    if (!layer) return;
    seen(layer).forEach((spline, si) => spline.points.forEach((p, i) => { const [x, y] = screen(p.co); const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1; const own = layer.splines[si].points[i]; own.sel = inside || (extend && own.sel); }));
    app.commitSelection();
  };
  /** Grab, scale or turn the selected points with the pointer until a click. */
  const transform = (mode, s) => {
    const layer = layerNow();
    if (!layer || layer.lock || !points(layer).some((p) => p.sel)) return null;
    const chosen = seen(layer).flatMap((x) => x.points.filter((p) => p.sel).map((p) => screen(p.co)));
    const mid = [0, 1].map((k) => chosen.reduce((a, p) => a + p[k], 0) / chosen.length);
    const angle = (p) => Math.atan2(p[1] - mid[1], p[0] - mid[0]);
    return shapeDrag(layer, { MOVE: t('Move Mask Points', '마스크 점 이동'), SCALE: t('Scale Mask Points', '마스크 점 크기'), ROTATE: t('Rotate Mask Points', '마스크 점 회전') }[mode], (splines, at) => {
      const k = mode === 'SCALE' ? dist(at, mid) / Math.max(1, dist(s, mid)) : 1;
      const a = mode === 'ROTATE' ? angle(at) - angle(s) : 0;
      const by = mode === 'MOVE' ? [at[0] - s[0], at[1] - s[1]] : [0, 0];
      const turn = (p) => { const [x, y] = [p[0] - mid[0], p[1] - mid[1]]; return [mid[0] + (x * Math.cos(a) - y * Math.sin(a)) * k + by[0], mid[1] + (x * Math.sin(a) + y * Math.cos(a)) * k + by[1]]; };
      const posed = seen({ ...layer, splines });
      splines.forEach((x, si) => {
        if (!x.points.some((p) => p.sel)) return;
        x.points.forEach((p, i) => { if (p.sel) for (const key of ['co', 'hl', 'hr']) p[key] = stored(x, turn(screen(posed[si].points[i][key]))); });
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
        const sign = spline.cyclic && line.reduce((s, u, k) => { const v = line[(k + 1) % line.length]; return s + u[0] * v[1] - v[0] * u[1]; }, 0) < 0 ? -1 : 1;
        const path = (inset) => {
          g.beginPath();
          line.forEach(([x, y, f], i) => {
            let p = view.toScreen([x, y]);
            if (inset) {
              const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]].map((q) => view.toScreen(q));
              const size = dist(a, b) || 1;
              p = [p[0] + ((b[1] - a[1]) / size) * f * view.scale() * sign, p[1] - ((b[0] - a[0]) / size) * f * view.scale() * sign];
            }
            if (i) g.lineTo(...p); else g.moveTo(...p);
          });
        };
        if (spline.points.some((p) => p.feather)) { path(true); g.strokeStyle = '#6fd36f'; g.globalAlpha = 0.7; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1; }
        path(false);
        g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 3; g.stroke();
        g.strokeStyle = own ? (layer.lock ? '#9b8fd0' : '#ff5c4d') : '#b98a86'; g.lineWidth = 1.5; g.stroke();
        if (!own || layer.lock) continue;
        spline.points.forEach((p, i) => {
          const c = screen(p.co);
          if (p.sel) {
            const knob = featherKnob(spline, i);
            g.strokeStyle = '#6fd36f'; g.lineWidth = 1;
            g.beginPath(); g.moveTo(...c); g.lineTo(...knob); g.stroke();
            g.beginPath(); g.arc(...knob, 3.5, 0, 7); g.fillStyle = '#1c1c1c'; g.fill(); g.stroke();
            if (p.type !== 'VECTOR') for (const side of ['hl', 'hr']) {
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
  return { hit, down, click, boxSelect, transform, draw, layer: layerNow };
}
