// The tools of the Movie Clip Editor that follow the pointer: choosing by a box, a circle or a loop, moving, sizing and turning what is chosen,
// pulling plane corners, scrubbing, panning and zooming. Each is { move(place, event), end(), cancel() } and, as it needs them, down, up, wheel,
// draw(g), tap (a press let go without moving), key(name) and `fine`: how far it goes is measured by a pointer that Shift slows down.
import { selectedTracks } from '../../core/clipops.js';
import { boxRound, setViewScale, viewScale } from '../../core/clipview.js';
import { holdMarkers, transformMarkers } from '../../core/trackops.js';
import { patternAt, setPattern, setPlaneCorners, solvePlane, trackSettings } from '../../core/tracktools.js';
import { t } from '../i18n.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const SIDES = [[0, 1], [2, 1], [2, 3], [0, 3]]; // Which of [x0, y0, x1, y1] each corner of the search area is made of.

/** Slows a tool's pointer to a tenth while Shift is held. X or Y keep a move along one axis. */
export function withFineMoves(tool, from) {
  let [last, at, only] = [from, from, -1];
  return {
    ...tool, fine: true,
    move(p, e) {
      const k = e?.shiftKey ? 0.1 : 1;
      at = [at[0] + (p[0] - last[0]) * k, at[1] + (p[1] - last[1]) * k];
      last = p;
      tool.move(only < 0 ? at : [0, 1].map((i) => (i === only ? at[i] : from[i])), e);
    },
    key(name, pointer, e) {
      if (!tool.straight || !['x', 'y'].includes(name)) return false;
      only = only === (name === 'x' ? 0 : 1) ? -1 : name === 'x' ? 0 : 1;
      this.move(pointer, e);
      return true;
    },
  };
}

/** `ed`: { state, region, toScreen, fromScreen, clip(), frameOf(clip), chart(), frameAtX(x) }. */
export function clipTools(app, ed) {
  const { state, region } = ed;
  const height = () => region.size[1];
  /** A change of markers or planes that a cancel takes back. */
  const change = (label, apply, restore, { fresh = false, done = null, ...more } = {}) => {
    let moved = false;
    return {
      ...more,
      move(p, e) { restore(); apply(p, e); moved = true; app.changed(label, false); },
      end() { if (!moved) return; done?.(); if (fresh) app.commitSelection(); else app.commit(label); },
      cancel() { restore(); if (moved) app.changed(label, false); },
    };
  };

  // ─────────────── choosing by an area
  const select = {
    BOX({ mode = 'SET', id }, from = null) {
      let to = from;
      return {
        move(p) { if (from) to = p; },
        down(p) { from = to = p; },
        up() {
          if (!from) return false;
          const [[x0, x1], [y0, y1]] = boxRound([from, to]);
          const props = { xmin: x0, xmax: x1, ymin: height() - y1, ymax: height() - y0, wait_for_input: false };
          app.op(id, id.startsWith('clip.graph') ? { ...props, deselect: mode === 'SUB', extend: mode === 'ADD' } : { ...props, mode });
          return true;
        },
        end() {}, cancel() {},
        draw(g) { if (!from) return; g.setLineDash([4, 3]); g.strokeStyle = '#fff'; g.lineWidth = 1; g.strokeRect(Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])); g.setLineDash([]); },
      };
    },
    LASSO({ mode = 'SET', id, steady = null }, from = null) {
      let path = from && [from];
      const follow = (p) => { const last = path.at(-1); if (!steady) return dist(p, last) > 2 ? p : null; return dist(p, last) > steady.radius ? [0, 1].map((k) => p[k] + (last[k] - p[k]) * steady.factor) : null; };
      return {
        move(p) { const next = path && follow(p); if (next) path.push(next); },
        down(p) { path = [p]; },
        up() { if (!path) return false; if (path.length > 2) app.op(id, { path: path.map(([x, y]) => [x, height() - y]), mode }); return true; },
        end() {}, cancel() {},
        draw(g) { if (!path) return; g.setLineDash([4, 3]); g.strokeStyle = '#fff'; g.lineWidth = 1; g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.stroke(); g.setLineDash([]); },
      };
    },
    CIRCLE({ mode = 'SET', id }) {
      let [on, at, last, begun] = [false, null, null, false];
      const dab = (e) => { if (last && dist(at, last) < state.radius / 6) return; last = at; app.op(id, { x: Math.round(at[0]), y: Math.round(height() - at[1]), radius: state.radius, wait_for_input: false, mode: e.shiftKey ? 'SUB' : mode === 'SET' && begun ? 'ADD' : mode }); begun = true; };
      return {
        move(p, e) { at = p; if (on) dab(e); },
        down(p, e) { on = true; at = p; last = null; dab(e); },
        up() { on = false; return false; },
        wheel(e) { state.radius = Math.max(3, Math.min(1000, state.radius * (e.deltaY > 0 ? 1 / 1.15 : 1.15))); },
        end() {}, cancel() {},
        draw(g) { if (!at) return; g.strokeStyle = '#fff'; g.lineWidth = 1; g.setLineDash([4, 3]); g.beginPath(); g.arc(...at, state.radius, 0, 7); g.stroke(); g.setLineDash([]); },
      };
    },
  };

  // ─────────────── markers and planes
  const transform = (mode, s, { fresh = false } = {}) => {
    const c = ed.clip();
    const n = c && ed.frameOf(c);
    const tracks = c ? selectedTracks(c).filter((x) => !x.lock && x.points[n]) : [];
    if (!tracks.length) return null;
    const places = tracks.map((x) => x.points[n]);
    const box = boxRound(places);
    const mid = { CURSOR: () => region.cursor(), BOUNDS: () => box.map(([a, b]) => (a + b) / 2), INDIVIDUAL: () => null, MEDIAN: () => [0, 1].map((k) => places.reduce((sum, p) => sum + p[k], 0) / places.length) }[state.pivot]();
    const about = ed.toScreen(mid ?? [0, 1].map((k) => places.reduce((sum, p) => sum + p[k], 0) / places.length));
    const angle = (p) => Math.atan2(p[1] - about[1], p[0] - about[0]);
    const apply = {
      MOVE: (p) => { const [a, b] = [ed.fromScreen(s), ed.fromScreen(p)]; return { move: [b[0] - a[0], b[1] - a[1]] }; },
      SCALE: (p) => ({ scale: Math.max(0.01, dist(p, about) / Math.max(4, dist(s, about))), about: mid }),
      ROTATE: (p) => ({ angle: angle(p) - angle(s), about: mid }),
    }[mode];
    const label = { MOVE: t('Move Marker', '마커 이동'), SCALE: t('Scale Markers', '마커 크기'), ROTATE: t('Rotate Markers', '마커 회전') }[mode];
    // Planes go along with the tracks that carry them.
    const done = () => { for (const plane of c.planes ?? []) if (plane.tracks.some((id) => tracks.some((x) => x.id === id))) solvePlane(c, plane); };
    return withFineMoves(change(label, (p) => transformMarkers(tracks, n, apply(p)), holdMarkers(tracks, n), { fresh, done, straight: mode === 'MOVE' }), s);
  };
  /** Pulls a corner of a marker's pattern (Shift sizes it, as does a track that is only followed for its place) or search area. */
  const pullCorner = ({ kind, track, i }, s) => {
    const n = ed.frameOf(ed.clip());
    const start = ed.fromScreen(s);
    const by = (p) => { const q = ed.fromScreen(p); return [q[0] - start[0], q[1] - start[1]]; };
    const restore = holdMarkers([track], n);
    const quad = patternAt(track, n).map((q) => [...q]);
    if (kind === 'pattern') {
      return change(t('Pattern Area', '패턴 영역'), (p, e) => {
        const d = by(p);
        const pulled = [quad[i][0] + d[0], quad[i][1] + d[1]];
        const whole = e?.shiftKey || trackSettings(track).model === 'LOCATION';
        const k = Math.max(Math.hypot(...pulled) / Math.hypot(...quad[i]), 0.05);
        setPattern(track, n, quad.map((q, j) => (whole ? [q[0] * k, q[1] * k] : j === i ? pulled : q)));
      }, restore);
    }
    const was = [...trackSettings(track).search];
    const box = boxRound(quad);
    return change(t('Search Area', '검색 영역'), (p) => {
      const d = by(p);
      const next = [...was];
      for (const [axis, k] of SIDES[i].entries()) next[k] = k < 2 ? Math.min(was[k] + d[axis], box[axis][0]) : Math.max(was[k] + d[axis], box[axis][1]);
      track.search = next;
    }, restore);
  };
  const pullPlane = (c, plane, i, s) => {
    const n = ed.frameOf(c);
    const was = structuredClone({ corners: plane.corners, keys: plane.keys });
    const start = ed.fromScreen(s);
    return withFineMoves(change(t('Plane Corner', '평면 모서리'), (p) => { const q = ed.fromScreen(p); setPlaneCorners(c, plane, n, was.corners[n].map((o, k) => (k === i ? [o[0] + q[0] - start[0], o[1] + q[1] - start[1]] : o))); }, () => Object.assign(plane, structuredClone(was)), { straight: true }), s);
  };
  const slidePlane = (s) => {
    const c = ed.clip();
    const plane = (c?.planes ?? []).find((x) => x.id === c.activePlane) ?? c?.planes?.[0];
    const corners = plane?.corners[ed.frameOf(c)];
    if (!corners || plane.hide) return null;
    const far = corners.map((q) => dist(ed.toScreen(q), s));
    return pullPlane(c, plane, far.indexOf(Math.min(...far)), s);
  };

  // ─────────────── frames and the view
  const scrub = () => { const was = app.doc.frame; return { move: (p) => app.setFrame(ed.frameAtX(p[0])), end() {}, cancel: () => app.setFrame(was) }; };
  const pan = (s) => {
    const key = state.lockSelection ? 'lockPan' : 'pan';
    const chart = ed.chart();
    if (chart) {
      const [from, to] = [chart.frameAt(chart.left), chart.frameAt(region.size[0])];
      const was = [state.range, state.values, state.scroll];
      const per = (to - from) / (region.size[0] - chart.left);
      return { move: (p) => { const [dx, dy] = [(s[0] - p[0]) * per, p[1] - s[1]]; state.range = [from + dx, to + dx]; if (chart.values) { const up = dy * chart.perValue; if (state.values || Math.abs(dy) > 8) state.values = chart.values.map((v) => v + up); } else state.scroll = (was[2] ?? 0) - dy; app.invalidate(); }, end() {}, cancel() { [state.range, state.values, state.scroll] = was; app.invalidate(); } };
    }
    const was = [...state[key]];
    return { move: (p) => { state[key] = [was[0] + p[0] - s[0], was[1] + p[1] - s[1]]; }, end() {}, cancel: () => { state[key] = was; } };
  };
  const zoom = (s) => {
    const was = [state.zoom, [...state.pan]];
    const scale = viewScale(region);
    return { move(p) { [state.zoom, state.pan] = [was[0], [...was[1]]]; setViewScale(region, scale * Math.exp((p[0] - s[0] + s[1] - p[1]) * 0.006), s); }, end() {}, cancel() { [state.zoom, state.pan] = was; } };
  };
  return { select, transform, pullCorner, pullPlane, slidePlane, scrub, pan, zoom };
}
