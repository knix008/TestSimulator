// The Movie Clip Editor: the clip with its markers, planes and masks over it, all moved with the mouse; a graph and a dopesheet of
// the tracks; and the side panel with everything else. Places are pixels of the clip as filmed; the view may show it undistorted
// and held still, and every marker goes with it.
import { activeMaskLayer, clipById, clipFrameAt, clipLength, maskById, reprojectTrack, selectedTracks } from '../../core/clipops.js';
import { clipCamera, distortImage, distortPoint, isDistorted, undistortPoint } from '../../core/lensdist.js';
import { rasterizeMask } from '../../core/mask.js';
import { markerAt, patternAt, setMarker, setPattern, setPlaneCorners, stabilizationAt, stabilizationPath, trackFrames, trackSettings, warpToCorners } from '../../core/tracktools.js';
import { clipFrame, heldClipFrame } from '../clipframes.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { openMenu, openMenuBelow } from '../menus.js';
import { getOp } from '../../core/ops.js';
import { button, select, sidePanel, toggle } from '../widgets.js';
import { chartRange, drawChart } from './clipcharts.js';
import { clipPanels } from './clippanels.js';
import { clipBusy, newTrack, stopClipJob, trackMarkers } from './cliptrack.js';
import { createMaskEditor } from './maskedit.js';

const DEFAULTS = { trackId: null, mode: 'TRACK', view: 'CLIP', zoom: 1, pan: [0, 0], stabilize: false, undistorted: false, grey: false, showPicture: true, showPattern: true, showSearch: false, showPath: true, showNames: false, showSolve: true, pathLength: 0, graphMode: 'SPEED', dopeSort: 'NAME', range: null, scroll: 0, distance: 1, maskView: 'OUTLINE', maskParent: null };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inside = (quad, [x, y]) => { let hit = false; quad.forEach((a, i) => { const b = quad[(i + 1) % quad.length]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit; }); return hit; };
const CORNERS = [[0, 1], [2, 1], [2, 3], [0, 3]]; // Which of [x0, y0, x1, y1] each corner of the search area is made of.

export function createClipEditor(app, el, area) {
  const state = area.state = { ...DEFAULTS, ...(area.state ?? {}) };
  const canvas = h('canvas', { className: 'clip-canvas', dataset: { testid: 'clip-canvas' } });
  const overlay = h('canvas', { className: 'clip-overlay', dataset: { testid: 'clip-overlay' } });
  const note = h('div', { className: 'empty-note clip-note' });
  const viewEl = h('div', { className: 'clip-view' }, canvas, overlay, note);
  const list = h('div', { className: 'clip-tracks', dataset: { testid: 'clip-tracks' } });
  const root = h('div', { className: 'clip-editor', dataset: { testid: 'clip-editor' } }, viewEl, sidePanel({ id: 'clip-tracks', side: 'right', icon: 'ed-clip', title: () => (state.mode === 'MASK' ? t('Masks', '마스크') : t('Tracks', '트랙')), body: list, store: state, onChange: () => app.invalidate() }));
  el.append(root);

  const clip = () => clipById(app.doc);
  const frameIndex = (c) => clipFrameAt(c, app.doc.frame);
  const size = () => { const c = clip(); return c ? [c.width || canvas.width, c.height || canvas.height] : [app.doc.render.width, app.doc.render.height]; };

  // ── Where things are: clip ↔ picture as shown ↔ screen
  let frame = { x: 0, y: 0, k: 1, ky: 1, lens: null, hold: null };
  let holdKey = '';
  let holdPath = null;
  const holdAt = (c, n) => {
    const key = JSON.stringify([c.id, c.stabilization ?? null, c.tracks.map((x) => { let sum = 0; let count = 0; for (const f in x.points) { sum += x.points[f][0] * (count + 1) + x.points[f][1]; count++; } return [x.id, count, sum, Object.keys(x.off ?? {}).length]; })]);
    if (key !== holdKey) { holdKey = key; holdPath = stabilizationPath(c); }
    return stabilizationAt(c, n, holdPath).matrix;
  };
  const measure = () => {
    const [w, h0] = size();
    const r = viewEl.getBoundingClientRect();
    const c = clip();
    const lens = c && clipCamera(c);
    const high = h0 / (lens?.aspect || 1);
    const k = Math.min(r.width / w, r.height / high) * state.zoom;
    const bent = state.undistorted && lens && (isDistorted(lens) || lens.cx != null || lens.cy != null);
    frame = { w, h: h0, k, ky: k / (lens?.aspect || 1), x: (r.width - w * k) / 2 + state.pan[0], y: (r.height - high * k) / 2 + state.pan[1], width: r.width, height: r.height, lens: bent ? lens : null, hold: state.stabilize && c?.tracks.length ? holdAt(c, frameIndex(c)) : null };
    Object.assign(canvas.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${w * k}px`, height: `${high * k}px` });
  };
  const toScreen = (p) => {
    let [x, y] = frame.lens ? undistortPoint(frame.lens, frame.w, frame.h, p) : p;
    const m = frame.hold;
    if (m) [x, y] = [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
    return [frame.x + x * frame.k, frame.y + y * frame.ky];
  };
  const fromScreen = ([sx, sy]) => {
    let [x, y] = [(sx - frame.x) / frame.k, (sy - frame.y) / frame.ky];
    const m = frame.hold;
    if (m) { const det = m[0] * m[4] - m[1] * m[3]; const [u, v] = [x - m[2], y - m[5]]; [x, y] = [(m[4] * u - m[1] * v) / det, (m[0] * v - m[3] * u) / det]; }
    return frame.lens ? distortPoint(frame.lens, frame.w, frame.h, [x, y]) : [x, y];
  };
  const masks = createMaskEditor(app, { toScreen, fromScreen, size, scale: () => frame.k * (frame.hold ? Math.hypot(frame.hold[0], frame.hold[3]) : 1) });

  // ── The picture
  let shownKey = '';
  let turn = 0;
  const copy = document.createElement('canvas');
  /** The clip's frame with pictures laid on its planes, its lens undone and its mask shown, as bytes. */
  const compose = (c, n, source, w, h0) => {
    let data = source && state.showPicture ? new Uint8ClampedArray(source.rgba) : new Uint8ClampedArray(w * h0 * 4);
    if (!source || !state.showPicture) for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = 24; data[i + 3] = 255; }
    if (state.grey) for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    for (const plane of c?.planes ?? []) {
      const picture = plane.image && !plane.hide && app.images[plane.image];
      const corners = plane.corners[n];
      if (!picture || !corners) continue;
      const { image } = warpToCorners({ width: picture.width, height: picture.height, data: Float32Array.from(picture.rgba, (v, i) => (i % 4 === 3 ? v / 255 : (v / 255) * (picture.rgba[i | 3] / 255))) }, corners, w, h0);
      const k = plane.opacity ?? 1;
      for (let i = 0; i < data.length; i += 4) { const a = image.data[i + 3] * k; if (a) for (let q = 0; q < 3; q++) data[i + q] = image.data[i + q] * k * 255 + data[i + q] * (1 - a); }
    }
    const mask = state.mode === 'MASK' && state.maskView !== 'OUTLINE' && maskById(app.doc);
    if (mask) {
      const { data: cover } = rasterizeMask(mask, w, h0, app.doc.frame, { clips: app.doc.clips });
      for (let i = 0; i < cover.length; i++) for (let q = 0; q < 3; q++) data[i * 4 + q] = cover[i] * (state.maskView === 'ALPHA' ? 255 : data[i * 4 + q]);
    }
    if (frame.lens) data = distortImage({ width: w, height: h0, data }, frame.lens, 'UNDISTORT', { width: frame.w, height: frame.h }).data;
    return new ImageData(data, w, h0);
  };
  const drawPicture = async () => {
    const c = clip();
    const masking = state.mode === 'MASK';
    const charting = state.view !== 'CLIP' && Boolean(c);
    note.style.display = c || (masking && maskById(app.doc)) ? 'none' : '';
    note.textContent = masking ? t('Click to draw a mask', '클릭해서 마스크를 그리세요') : t('Open a video or a run of pictures', '동영상이나 연속 이미지를 여세요');
    canvas.style.display = (c || masking) && !charting ? '' : 'none';
    if ((!c && !masking) || charting) return;
    const n = c ? frameIndex(c) : 0;
    const key = JSON.stringify([c?.id, n, frame.w, frame.h, frame.lens, frame.hold, state.grey, state.showPicture, (c?.planes ?? []).map((p) => [p.image, p.hide, p.opacity, p.image && p.corners[n], p.image && Boolean(app.images[p.image])]), masking && state.maskView !== 'OUTLINE' && [state.maskView, app.doc.activeMask, app.doc.frame, maskById(app.doc)?.layers, app.doc._rev]]);
    if (key === shownKey) return;
    const mine = ++turn;
    let source = null;
    if (c) {
      try { source = heldClipFrame(c, n) ?? await clipFrame(c, n); } catch (error) { app.status(`${c.name}: ${error.message || t('this frame cannot be read', '이 프레임을 읽을 수 없습니다')}`, true); }
      if (mine !== turn) return;
      if (source && (!c.width || !c.height)) { c.width = source.width; c.height = source.height; measure(); }
    }
    shownKey = key;
    const [w, h0] = source ? [source.width, source.height] : size().map(Math.round);
    const picture = compose(c, n, source, w, h0);
    if (canvas.width !== w || canvas.height !== h0) { canvas.width = w; canvas.height = h0; }
    const g = canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (!frame.hold) { g.putImageData(picture, 0, 0); return; }
    if (copy.width !== w || copy.height !== h0) { copy.width = w; copy.height = h0; }
    copy.getContext('2d').putImageData(picture, 0, 0);
    g.fillStyle = '#111';
    g.fillRect(0, 0, w, h0);
    const m = frame.hold;
    g.setTransform(m[0], m[3], m[1], m[4], m[2], m[5]);
    g.drawImage(copy, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
  };

  // ── What lies over it
  const corner = (p, q) => [p[0] + q[0], p[1] + q[1]];
  const searchCorner = (track, i) => { const s = trackSettings(track).search; return [s[CORNERS[i][0]], s[CORNERS[i][1]]]; };
  const activePlane = (c) => (c?.planes ?? []).find((p) => p.id === c.activePlane) ?? c?.planes?.[0] ?? null;
  let chart = null;
  let band = null; // The box being drawn: [x0, y0, x1, y1].
  const colours = () => { const css = getComputedStyle(root); return Object.fromEntries([['bg', '--panel'], ['line', '--line'], ['text', '--text'], ['muted', '--muted'], ['accent', '--accent']].map(([k, v]) => [k, css.getPropertyValue(v).trim()])); };
  const drawTracks = (g, c) => {
    const n = frameIndex(c);
    const line = (points, closed = false) => { g.beginPath(); points.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); if (closed) g.closePath(); g.stroke(); };
    for (const plane of c.planes ?? []) {
      const corners = !plane.hide && plane.corners[n]?.map(toScreen);
      if (!corners) continue;
      const own = plane === activePlane(c);
      g.strokeStyle = own ? '#f5a742' : '#b98a4a';
      g.lineWidth = own ? 1.6 : 1;
      line(corners, true);
      if (own) for (const p of corners) { g.fillStyle = plane.keys[n] ? '#f2c14e' : '#1c1c1c'; g.beginPath(); g.arc(...p, 4.5, 0, 7); g.fill(); g.stroke(); }
    }
    for (const track of c.tracks) {
      if (track.hide) continue;
      const active = track.id === state.trackId && track.sel;
      const colour = track.lock ? '#9b8fd0' : active ? '#ffd24d' : track.sel ? '#ffa64d' : '#6fe36f';
      if (state.showPath) {
        g.strokeStyle = colour;
        g.globalAlpha = 0.75;
        g.lineWidth = 1;
        let run = [];
        let last = null;
        for (const f of trackFrames(track)) {
          if (state.pathLength && Math.abs(f - n) > state.pathLength) continue;
          if (last != null && f !== last + 1) { line(run); run = []; }
          run.push(toScreen(track.points[f]));
          last = f;
        }
        if (run.length) line(run);
        if (track.sel) for (const f of Object.keys(track.keys ?? {}).map(Number)) if (track.points[f] && (!state.pathLength || Math.abs(f - n) <= state.pathLength)) { const p = toScreen(track.points[f]); g.fillStyle = '#f2c14e'; g.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3); }
        g.globalAlpha = 1;
      }
      const place = track.points[n];
      if (!place) continue;
      const off = Boolean(track.off?.[n]);
      const p = toScreen(place);
      g.globalAlpha = off ? 0.4 : 1;
      const quad = patternAt(track, n).map((q) => toScreen(corner(place, q)));
      const two = (points, closed) => { g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 3; line(points, closed); g.strokeStyle = colour; g.lineWidth = 1.3; line(points, closed); };
      if (state.showPattern || track.sel) { if (off) g.setLineDash([3, 3]); two(quad, true); g.setLineDash([]); }
      if (track.sel && !track.lock) { g.fillStyle = colour; for (const q of quad) g.fillRect(q[0] - 2.5, q[1] - 2.5, 5, 5); }
      if (state.showSearch && track.sel) { const s = [0, 1, 2, 3].map((i) => toScreen(corner(place, searchCorner(track, i)))); g.setLineDash([4, 3]); g.strokeStyle = colour; g.lineWidth = 1; line(s, true); g.setLineDash([]); g.fillStyle = colour; for (const q of s) g.fillRect(q[0] - 2.5, q[1] - 2.5, 5, 5); }
      g.strokeStyle = colour;
      g.lineWidth = 1.3;
      line([[p[0] - 3.5, p[1]], [p[0] + 3.5, p[1]]]);
      line([[p[0], p[1] - 3.5], [p[0], p[1] + 3.5]]);
      if (state.showSolve && c.solve) {
        const q = reprojectTrack(c, track, n);
        if (q) { const s = toScreen(q); const error = dist(q, place); g.strokeStyle = error < 1 ? '#56d1e0' : error < 3 ? '#f0c040' : '#f05040'; g.beginPath(); g.arc(...s, 4, 0, 7); g.stroke(); line([p, s]); }
      }
      if (state.showNames) { g.fillStyle = colour; g.font = '11px sans-serif'; g.textBaseline = 'top'; g.textAlign = 'left'; g.shadowColor = '#000'; g.shadowBlur = 3; g.fillText(track.name, p[0] + 6, Math.max(...quad.map((q) => q[1])) + 3); g.shadowBlur = 0; }
      g.globalAlpha = 1;
    }
  };
  const drawOverlay = () => {
    const dpr = window.devicePixelRatio || 1;
    const [w, h0] = [Math.max(1, Math.round(frame.width * dpr)), Math.max(1, Math.round(frame.height * dpr))];
    if (overlay.width !== w || overlay.height !== h0) { overlay.width = w; overlay.height = h0; }
    const g = overlay.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, frame.width, frame.height);
    const c = clip();
    chart = null;
    if (c && state.view !== 'CLIP') { chart = drawChart(g, { width: frame.width, height: frame.height, clip: c, state, frame: frameIndex(c), colours: colours(), dope: state.view === 'DOPESHEET' }); return; }
    if (state.mode === 'MASK') masks.draw(g); else if (c) drawTracks(g, c);
    if (band) { const [x0, y0, x1, y1] = band; g.setLineDash([4, 3]); g.strokeStyle = '#fff'; g.lineWidth = 1; g.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); g.setLineDash([]); }
  };
  const draw = () => { measure(); drawPicture(); drawOverlay(); };

  // ── The side panel
  let panelDirty = true;
  const selectTrack = (track, extend = false) => {
    const c = clip();
    if (extend) track.sel = !track.sel; else for (const x of c.tracks) x.sel = x === track;
    if (track.sel) { track.hide = false; state.trackId = track.id; }
    app.commitSelection();
  };
  const solve = () => {
    const c = clip();
    const work = () => { app.op('clip.solve', { clip: c?.id }); };
    // A long solve: the window says so before it goes quiet.
    if (c && c.tracks.reduce((s, x) => s + Object.keys(x.points).length, 0) > 4000) { app.status(t('Solving the camera...', '카메라를 푸는 중...')); setTimeout(work, 40); } else work();
  };
  const middle = () => { const [w, h0] = size(); const p = fromScreen([frame.width / 2, frame.height / 2]); return { x: Math.max(0, Math.min(1, p[0] / w)), y: Math.max(0, Math.min(1, p[1] / h0)) }; };
  const build = clipPanels(app, state, { refresh: () => app.invalidate(), selectTrack, solve, middle });
  const syncPanel = () => {
    if (state['clip-tracksCollapsed'] || app.widgetActive(list)) { panelDirty = true; return; }
    panelDirty = false;
    root.querySelector('.side-title').textContent = state.mode === 'MASK' ? t('Masks', '마스크') : t('Tracks', '트랙');
    const top = list.scrollTop;
    const inner = list.querySelector('.clip-list')?.scrollTop ?? 0;
    list.replaceChildren(...build(clip()));
    list.scrollTop = top;
    const again = list.querySelector('.clip-list');
    if (again) again.scrollTop = inner;
  };

  // ── The mouse
  const at = (e) => { const r = overlay.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hitTrack = (c, s) => {
    const n = frameIndex(c);
    const order = [...c.tracks].filter((x) => !x.hide && x.points[n]).sort((a, b) => Number(Boolean(b.sel)) - Number(Boolean(a.sel)));
    for (const track of order) {
      if (!track.sel || track.lock) continue;
      const place = track.points[n];
      for (const [i, q] of patternAt(track, n).entries()) if (dist(toScreen(corner(place, q)), s) < 6) return { kind: 'pattern', track, i };
      if (state.showSearch) for (let i = 0; i < 4; i++) if (dist(toScreen(corner(place, searchCorner(track, i))), s) < 6) return { kind: 'search', track, i };
    }
    let best = null;
    for (const track of order) {
      const place = track.points[n];
      const d = dist(toScreen(place), s);
      if ((d < 9 || ((state.showPattern || track.sel) && inside(patternAt(track, n).map((q) => toScreen(corner(place, q))), s))) && (!best || d < best.d)) best = { kind: 'marker', track, d };
    }
    if (best) return best;
    const plane = activePlane(c);
    const corners = plane && !plane.hide && plane.corners[n];
    if (corners) for (let i = 0; i < 4; i++) if (dist(toScreen(corners[i]), s) < 7) return { kind: 'plane', plane, i };
    return null;
  };
  /** Follows the pointer until it is let go: move(place, event), then end(moved). */
  const follow = (e, move, end) => {
    const from = at(e);
    let moved = false;
    overlay.setPointerCapture?.(e.pointerId);
    const onMove = (m) => { const p = at(m); if (!moved && dist(p, from) < 3) return; moved = true; move(p, m); draw(); };
    const onUp = () => { overlay.removeEventListener('pointermove', onMove); overlay.removeEventListener('pointerup', onUp); overlay.removeEventListener('pointercancel', onUp); end?.(moved); app.invalidate(); };
    overlay.addEventListener('pointermove', onMove);
    overlay.addEventListener('pointerup', onUp);
    overlay.addEventListener('pointercancel', onUp);
  };
  const boxOf = (s) => (p) => { band = [...s, ...p]; };
  const bandRect = () => [Math.min(band[0], band[2]), Math.min(band[1], band[3]), Math.max(band[0], band[2]), Math.max(band[1], band[3])];
  const dragTrack = (c, hit, e, s) => {
    const n = frameIndex(c);
    const { track } = hit;
    const start = fromScreen(s);
    const by = (p) => { const q = fromScreen(p); return [q[0] - start[0], q[1] - start[1]]; };
    if (hit.kind === 'marker') {
      if (e.shiftKey) { selectTrack(track, true); return; }
      if (!track.sel) selectTrack(track); else { state.trackId = track.id; app.invalidate(); }
      const moving = selectedTracks(c).filter((x) => !x.lock && x.points[n]).map((x) => [x, [...x.points[n]]]);
      follow(e, (p) => { const d = by(p); for (const [x, was] of moving) setMarker(x, n, [was[0] + d[0], was[1] + d[1]]); app.changed(t('Move Marker', '마커 이동'), false); }, (moved) => { if (moved) app.commit(t('Move Marker', '마커 이동')); });
    } else if (hit.kind === 'pattern') {
      const was = patternAt(track, n).map((q) => [...q]);
      // A corner bends the pattern; with Shift, or where only the place is followed, the whole of it grows.
      follow(e, (p, m) => {
        const d = by(p);
        const pulled = [was[hit.i][0] + d[0], was[hit.i][1] + d[1]];
        const whole = m.shiftKey || trackSettings(track).model === 'LOCATION';
        const k = Math.max(Math.hypot(...pulled) / Math.hypot(...was[hit.i]), 0.05);
        setPattern(track, n, was.map((q, i) => (whole ? [q[0] * k, q[1] * k] : i === hit.i ? pulled : q)));
        app.changed(t('Pattern Area', '패턴 영역'), false);
      }, (moved) => { if (moved) app.commit(t('Pattern Area', '패턴 영역')); });
    } else if (hit.kind === 'search') {
      const was = [...trackSettings(track).search];
      follow(e, (p) => {
        const d = by(p);
        const next = [...was];
        const quad = patternAt(track, n);
        const [xs, ys] = [0, 1].map((k) => quad.map((q) => q[k]));
        for (const [axis, k] of CORNERS[hit.i].entries()) next[k] = k < 2 ? Math.min(was[k] + d[axis], Math.min(...(axis ? ys : xs))) : Math.max(was[k] + d[axis], Math.max(...(axis ? ys : xs)));
        track.search = next;
        app.changed(t('Search Area', '검색 영역'), false);
      }, (moved) => { if (moved) app.commit(t('Search Area', '검색 영역')); });
    } else {
      const was = hit.plane.corners[n].map((q) => [...q]);
      follow(e, (p) => { const d = by(p); setPlaneCorners(c, hit.plane, n, was.map((q, i) => (i === hit.i ? [q[0] + d[0], q[1] + d[1]] : q))); app.changed(t('Plane Corner', '평면 모서리'), false); }, (moved) => { if (moved) app.commit(t('Plane Corner', '평면 모서리')); });
    }
  };
  const pickInChart = (c, s, e) => {
    const track = s[0] < chart.left || state.view === 'GRAPH' ? chart.trackAt(...s) : null;
    const hit = track ?? (state.view === 'DOPESHEET' && s[1] > 20 ? chart.trackAt(...s) : null);
    if (hit && (hit !== c.tracks.find((x) => x.id === state.trackId) || !hit.sel || e.shiftKey)) selectTrack(hit, e.shiftKey);
    if (s[0] < chart.left || track) return;
    const go = (p) => app.setFrame(Math.max(0, Math.min(clipLength(c) - 1, Math.round(chart.frameAt(p[0])))) + (c.start ?? 1));
    go(s);
    follow(e, go);
  };
  let modal = null; // Grab, scale or rotate of mask points: { move, end, cancel }.
  let pointer = [0, 0];
  overlay.addEventListener('pointermove', (e) => {
    pointer = at(e);
    if (modal) { modal.move(pointer); draw(); return; }
    if (e.buttons || state.view !== 'CLIP') { if (!e.buttons) overlay.style.cursor = 'default'; return; }
    const c = clip();
    const hit = state.mode === 'MASK' ? masks.hit(pointer) : c && hitTrack(c, pointer);
    overlay.style.cursor = !hit ? 'crosshair' : hit.kind === 'curve' ? 'copy' : hit.kind === 'marker' || hit.kind === 'point' ? 'move' : 'pointer';
  });
  overlay.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    document.activeElement?.blur?.();
    const s = at(e);
    if (modal) { if (e.button === 0) modal.end(); else modal.cancel(); modal = null; app.invalidate(); e.preventDefault(); return; }
    const c = clip();
    if (e.button === 1 && state.view === 'CLIP') { e.preventDefault(); const was = [...state.pan]; follow(e, (p) => { state.pan = [was[0] + p[0] - s[0], was[1] + p[1] - s[1]]; }); return; }
    if (e.button === 1 && c) { e.preventDefault(); const was = chartRange(c, state); const per = (was[1] - was[0]) / (frame.width - chart.left); follow(e, (p) => { const d = (s[0] - p[0]) * per; state.range = [was[0] + d, was[1] + d]; }); return; }
    if (e.button !== 0) return;
    if (chart && c) { pickInChart(c, s, e); return; }
    if (state.mode === 'MASK') {
      const drag = masks.down(s, e);
      if (drag) { follow(e, drag.move, drag.end); draw(); return; }
      follow(e, boxOf(s), (moved) => { if (moved) masks.boxSelect(bandRect(), e.shiftKey); else masks.click(s); band = null; });
      return;
    }
    if (!c) return;
    const hit = hitTrack(c, s);
    if (hit) { dragTrack(c, hit, e, s); return; }
    follow(e, boxOf(s), (moved) => {
      const n = frameIndex(c);
      if (moved) {
        const [x0, y0, x1, y1] = bandRect();
        for (const x of c.tracks) { const p = !x.hide && x.points[n] && toScreen(x.points[n]); const hitBox = p && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1; x.sel = Boolean(hitBox || (e.shiftKey && x.sel)); if (hitBox) state.trackId = x.id; }
        app.commitSelection();
      } else {
        const p = fromScreen(s);
        if (p[0] < 0 || p[1] < 0 || p[0] >= frame.w || p[1] >= frame.h) { for (const x of c.tracks) x.sel = false; app.commitSelection(); } else { state.trackId = newTrack(c, n, p).id; app.commit(t('Add Marker', '마커 추가')); }
      }
      band = null;
    });
  });
  overlay.addEventListener('wheel', (e) => {
    e.preventDefault();
    const s = at(e);
    const c = clip();
    const k = Math.exp(-e.deltaY * 0.0015);
    if (chart && c) {
      if (state.view === 'DOPESHEET' && !e.ctrlKey && s[0] < chart.left) state.scroll = (state.scroll ?? 0) + e.deltaY * 0.4;
      else { const [a, b] = chartRange(c, state); const f = chart.frameAt(Math.max(chart.left, s[0])); const span = Math.max(4, (b - a) / k); state.range = span >= clipLength(c) * 1.5 ? null : [f - ((f - a) / (b - a)) * span, f + ((b - f) / (b - a)) * span]; }
    } else {
      const zoom = Math.max(0.1, Math.min(60, state.zoom * k));
      const ratio = zoom / state.zoom;
      // The place under the pointer stays under it.
      const [mx, my] = [frame.width / 2 + state.pan[0], frame.height / 2 + state.pan[1]];
      state.pan = [s[0] - (s[0] - mx) * ratio - frame.width / 2, s[1] - (s[1] - my) * ratio - frame.height / 2];
      state.zoom = zoom;
    }
    draw();
  }, { passive: false });
  const fit = () => { state.zoom = 1; state.pan = [0, 0]; state.range = null; draw(); };

  // ── Menus and keys
  const item = (id, props, shortcut, label) => { const op = getOp(id); return { label: label ?? nameOf(op), icon: op.icon, shortcut, op: id, disabled: !app.canRun(id), onClick: () => app.op(id, props ?? {}) }; };
  const trackMenu = () => [
    item('clip.track_markers', {}, 'Ctrl T', t('Track Forward', '앞으로 추적')), item('clip.track_markers', { backwards: true }, 'Ctrl Shift T', t('Track Backward', '뒤로 추적')),
    item('clip.track_markers', { action: 'STEP' }, '.', t('One Frame Forward', '한 프레임 앞으로')), item('clip.track_markers', { action: 'STEP', backwards: true }, ',', t('One Frame Backward', '한 프레임 뒤로')),
    item('clip.refine_markers', {}), item('clip.detect_features', {}),
    null,
    item('clip.select_all', { action: 'SELECT' }, 'A'), item('clip.keyframe_insert', {}, 'I'), item('clip.keyframe_delete', {}, 'Alt I'), item('clip.disable_markers', {}, 'Shift D'),
    item('clip.clear_track_path', { action: 'UPTO' }, 'Alt T', t('Clear Path Before', '이전 경로 지우기')), item('clip.clear_track_path', { action: 'REMAINED' }, 'Shift T', t('Clear Path After', '이후 경로 지우기')),
    null,
    item('clip.hide_tracks', {}, 'H'), item('clip.hide_tracks_clear', {}, 'Alt H'), item('clip.lock_tracks', { action: 'LOCK' }, 'Ctrl L'), item('clip.lock_tracks', { action: 'UNLOCK' }, 'Alt L', t('Unlock Tracks', '트랙 잠금 해제')),
    item('clip.join_tracks', { active: state.trackId }, 'Ctrl J'), item('clip.create_plane_track', {}), item('clip.delete_marker', {}, 'Shift X'), item('clip.delete_track', {}, 'X'),
    null,
    item('clip.open_sequence', {}), { label: t('Fit in View', '화면에 맞추기'), icon: 'fullscreen', shortcut: 'Home', onClick: fit },
  ];
  const maskMenu = () => [
    { label: t('Add Circle', '원 추가'), icon: 'prim-circle', onClick: () => app.op('mask.primitive_add', { shape: 'CIRCLE', ...middle() }), disabled: !app.canRun('mask.primitive_add') }, { label: t('Add Square', '사각형 추가'), icon: 'prim-plane', onClick: () => app.op('mask.primitive_add', { shape: 'SQUARE', ...middle() }), disabled: !app.canRun('mask.primitive_add') },
    null,
    ...[['MOVE', 'G', t('Move', '이동'), 'tool-move'], ['SCALE', 'S', t('Scale', '크기'), 'tool-scale'], ['ROTATE', 'R', t('Rotate', '회전'), 'tool-rotate']].map(([mode, key, label, name]) => ({ label, icon: name, shortcut: key, disabled: !app.canRun('mask.point_delete'), onClick: () => begin(mode) })),
    null,
    item('mask.select_all', { action: 'SELECT' }, 'A'), item('mask.cyclic_toggle', {}, 'Alt C'), { label: t('Handle Type', '핸들 종류'), icon: 'curve', disabled: !app.canRun('mask.handle_type_set'), items: ['AUTO', 'VECTOR', 'ALIGNED', 'FREE'].map((type) => item('mask.handle_type_set', { type }, undefined, { AUTO: t('Automatic', '자동'), VECTOR: t('Straight', '직선'), ALIGNED: t('Aligned', '정렬'), FREE: t('Free', '자유') }[type])) },
    item('mask.feather_weight_clear', {}), item('mask.shape_key_insert', {}, 'I'), item('mask.shape_key_clear', {}, 'Alt I'), item('mask.parent_clear', {}, 'Alt P'), item('mask.point_delete', {}, 'X'),
    null,
    { label: t('Fit in View', '화면에 맞추기'), icon: 'fullscreen', shortcut: 'Home', onClick: fit },
  ];
  const menu = () => (state.mode === 'MASK' ? maskMenu() : trackMenu());
  const begin = (mode) => { modal = masks.transform(mode, pointer); if (modal) app.status(t('Move the mouse; click to keep, Esc or right click to cancel', '마우스를 움직이고 클릭하면 확정, Esc나 오른쪽 클릭은 취소')); };
  overlay.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (modal) return;
    const c = clip();
    const hit = state.mode === 'TRACK' && c && !chart && hitTrack(c, at(e));
    if (hit?.track && !hit.track.sel) selectTrack(hit.track);
    openMenu(menu(), e.clientX, e.clientY);
  });
  const setMode = (mode) => { state.mode = mode; if (mode === 'MASK') state.view = 'CLIP'; editor.syncHeader(); app.invalidate(); };
  const KEYS = {
    TRACK: { 'ctrl+t': ['clip.track_markers', {}], 'ctrl+shift+t': ['clip.track_markers', { backwards: true }], '.': ['clip.track_markers', { action: 'STEP' }], ',': ['clip.track_markers', { action: 'STEP', backwards: true }], a: ['clip.select_all', { action: 'TOGGLE' }], 'alt+a': ['clip.select_all', { action: 'DESELECT' }], 'ctrl+i': ['clip.select_all', { action: 'INVERT' }], x: ['clip.delete_track', {}], Delete: ['clip.delete_track', {}], 'shift+x': ['clip.delete_marker', {}], h: ['clip.hide_tracks', {}], 'shift+h': ['clip.hide_tracks', { unselected: true }], 'alt+h': ['clip.hide_tracks_clear', {}], 'ctrl+l': ['clip.lock_tracks', { action: 'LOCK' }], 'alt+l': ['clip.lock_tracks', { action: 'UNLOCK' }], i: ['clip.keyframe_insert', {}], 'alt+i': ['clip.keyframe_delete', {}], 'shift+d': ['clip.disable_markers', {}], 'alt+t': ['clip.clear_track_path', { action: 'UPTO' }], 'shift+t': ['clip.clear_track_path', { action: 'REMAINED' }] },
    MASK: { a: ['mask.select_all', { action: 'TOGGLE' }], 'alt+a': ['mask.select_all', { action: 'DESELECT' }], 'ctrl+i': ['mask.select_all', { action: 'INVERT' }], x: ['mask.point_delete', {}], Delete: ['mask.point_delete', {}], 'alt+c': ['mask.cyclic_toggle', {}], i: ['mask.shape_key_insert', {}], 'alt+i': ['mask.shape_key_clear', {}], 'alt+p': ['mask.parent_clear', {}] },
  };
  const onKey = (e) => {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const combo = `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`;
    if (modal) { if (key === 'Escape') modal.cancel(); else if (key === 'Enter') modal.end(); else return true; modal = null; app.invalidate(); return true; }
    if (key === 'Escape') return stopClipJob();
    if (clipBusy()) return true;
    if (combo === 'Home') { fit(); return true; }
    if (combo === 'Tab') { setMode(state.mode === 'MASK' ? 'TRACK' : 'MASK'); return true; }
    if (combo === 'ctrl+j' && state.mode === 'TRACK') { app.op('clip.join_tracks', { active: state.trackId }); return true; }
    if (state.mode === 'MASK' && ['g', 's', 'r'].includes(combo)) { begin({ g: 'MOVE', s: 'SCALE', r: 'ROTATE' }[combo]); return true; }
    const hit = KEYS[state.mode][combo];
    if (!hit) return false;
    if (app.canRun(hit[0])) app.op(...hit);
    return true;
  };

  const ro = new ResizeObserver(() => draw());
  ro.observe(viewEl);
  const editor = {
    update() { draw(); if (!app.playing) syncPanel(); this.syncHeader(); },
    frame() { if (panelDirty && !app.playing) syncPanel(); },
    onKey,
    header(hdr) {
      const holder = h('span', { className: 'clip-head' });
      let key = '';
      const choice = (value, options, onPick) => h('span', { className: 'hdr-group' }, options.map(([id, name, title]) => h('button', { type: 'button', className: `hdr-btn${value === id ? ' on' : ''}`, title, dataset: { testid: `clip-${id.toLowerCase()}` }, onClick: () => onPick(id) }, icon(name, 13))));
      const small = (name, title, testid, onClick) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid }, onClick }, icon(name, 13));
      const sync = () => {
        const next = JSON.stringify([clip()?.id, (app.doc.clips ?? []).map((c) => [c.id, c.name]), state.mode, state.view, state.stabilize]);
        if (next === key) return;
        key = next;
        const tracking = state.mode === 'TRACK';
        holder.replaceChildren(
          choice(state.mode, [['TRACK', 'tool-cursor', t('Tracking', '트래킹')], ['MASK', 'mod-mask', t('Masks', '마스크')]], setMode),
          ...(tracking ? [choice(state.view, [['CLIP', 'ed-clip', t('Clip', '클립')], ['GRAPH', 'ed-graph', t('Graph', '그래프')], ['DOPESHEET', 'ed-dopesheet', t('Dopesheet', '도프시트')]], (id) => { state.view = id; app.invalidate(); })] : []),
          select({ value: clip()?.id ?? '', options: (app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name]), testid: 'clip-pick', onChange: (v) => { app.doc.activeClip = v; app.commitSelection(); } }),
          small('open', t('Open...', '열기...'), 'clip-open', (e) => openMenuBelow(e.currentTarget, [item('clip.open', {}), item('clip.open_sequence', {})])),
          ...(tracking ? [h('span', { className: 'hdr-group' }, small('prev', t('Track backward', '뒤로 추적'), 'clip-track-back', () => trackMarkers(app, { backwards: true })), small('next', t('Track forward', '앞으로 추적'), 'clip-track-forward', () => trackMarkers(app, {}))),
            button(t('All', '모두'), () => trackMarkers(app, { all: true }), { icon: 'next', testid: 'clip-track-all', title: t('Track every marker forward', '모든 마커를 앞으로 추적') }),
            toggle({ value: state.stabilize, label: t('Stabilize', '안정화'), testid: 'clip-stabilize', onChange: (v) => { state.stabilize = v; app.invalidate(); } })] : []),
          h('button', { type: 'button', className: 'hdr-btn', title: t('More tools (also by right click)', '도구 더 보기 (오른쪽 클릭과 같음)'), dataset: { testid: 'clip-menu' }, onClick: (e) => openMenuBelow(e.currentTarget, menu()) }, h('span', null, tracking ? t('Track', '트랙') : t('Mask', '마스크')), icon('down', 10)),
          h('span', { className: 'hdr-fill' }),
          ...(tracking ? [button(t('Solve', '풀기'), solve, { testid: 'clip-solve', icon: 'camera', title: t('Solve Camera', '카메라 풀기') }), small('delete', t('Delete the selected tracks', '선택한 트랙 삭제'), 'clip-track-delete', () => app.op('clip.delete_track'))] : [small('delete', t('Delete the selected points', '선택한 점 삭제'), 'clip-track-delete', () => app.op('mask.point_delete'))]),
        );
      };
      this.syncHeader = sync;
      sync();
      hdr.append(holder);
    },
    syncHeader() {},
    dispose() { ro.disconnect(); root.remove(); },
    api: { state, clip, canvas, overlay, track: (direction, all = false) => trackMarkers(app, { backwards: direction < 0, all }), toScreen, fromScreen, draw, layer: () => activeMaskLayer(maskById(app.doc)), markerAt },
  };
  draw();
  syncPanel();
  return editor;
}
