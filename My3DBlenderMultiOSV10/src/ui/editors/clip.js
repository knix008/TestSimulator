// The Movie Clip Editor: the clip with its markers, planes and masks over it, all moved with the mouse; a graph and a dopesheet of
// the tracks; and the side panel with everything else. Places are pixels of the clip as filmed; the view may show it undistorted
// and held still, and every marker goes with it. Operators see it as ctx.clipView() (src/core/clipview.js).
import { activeMaskLayer, activeTrack, clipById, clipFrameAt, clipLength, maskById, reprojectTrack } from '../../core/clipops.js';
import { boxRound, setViewScale, viewScale } from '../../core/clipview.js';
import { clipCamera, distortImage, distortPoint, isDistorted, undistortPoint } from '../../core/lensdist.js';
import { rasterizeMask } from '../../core/mask.js';
import { toMaskSquare } from '../../core/maskops.js';
import { wholeClip } from '../../core/trackobjects.js';
import { chosenPlaces } from '../../core/trackops.js';
import { markerAt, patternAt, stabilizationAt, stabilizationPath, trackFrames, trackSettings, warpToCorners } from '../../core/tracktools.js';
import { clipFrame, heldClipFrame, heldClipFrames } from '../clipframes.js';
import { clipProxyFrame, clipProxyRevision, clipProxySettings } from '../clipproxies.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { openMenu, openMenuBelow } from '../menus.js';
import { getOp } from '../../core/ops.js';
import { attachNotes } from '../annotationsui.js';
import { button, row, select, sidePanel, toggle } from '../widgets.js';
import { addonPanelSections } from '../addonui.js';
import { chartRange, drawChart } from './clipcharts.js';
import { clipPanels } from './clippanels.js';
import { CLIP_KEYS, clipMenus, keyCombo, leaveClipView, useClipView } from './cliptools.js';
import { clipBusy, newTrack, stopClipJob, trackMarkers } from './cliptrack.js';
import { clipTools, withFineMoves } from './cliptransform.js';
import { createMaskEditor } from './maskedit.js';

const DEFAULTS = { mode: 'TRACK', view: 'CLIP', zoom: 1, pan: [0, 0], lockSelection: false, lockPan: [0, 0], lockTime: false, cursor: [0.5, 0.5], pivot: 'MEDIAN', radius: 25, stabilize: false, undistorted: false, grey: false, showPicture: true, showPattern: true, showSearch: false, showPath: true, showNames: false, showSolve: true, showDisabled: true, showStrip: true, pathLength: 0, graphMode: 'SPEED', dopeSort: 'NAME', dopeInvert: false, dopeSelected: false, dopeHidden: false, range: null, values: null, scroll: 0, distance: 1, maskView: 'OUTLINE', maskParent: null };
const STRIP = 11; // How high the strip of frames under the picture is.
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
  let modal = null; // The tool that follows the pointer, see cliptransform.js.
  let frame = { x: 0, y: 0, k: 1, ky: 1, lens: null, hold: null };
  let holdKey = '';
  let holdPath = null;
  const holdAt = (c, n) => {
    const key = JSON.stringify([c.id, c.stabilization ?? null, c.tracks.map((x) => { let sum = 0; let count = 0; for (const f in x.points) { sum += x.points[f][0] * (count + 1) + x.points[f][1]; count++; } return [x.id, count, sum, Object.keys(x.off ?? {}).length]; })]);
    if (key !== holdKey) { holdKey = key; holdPath = stabilizationPath(c); }
    return stabilizationAt(c, n, holdPath).matrix;
  };
  const measure = (locked = state.lockSelection) => {
    const [w, h0] = size();
    const r = viewEl.getBoundingClientRect();
    const c = clip();
    const whole = c && wholeClip(c); // The picture is held still by the camera's tracks, whatever is being tracked.
    const lens = c && clipCamera(c);
    const high = h0 / (lens?.aspect || 1);
    const bent = state.undistorted && lens && (isDistorted(lens) || lens.cx != null || lens.cy != null);
    const lay = () => {
      const k = Math.min(r.width / w, r.height / high) * state.zoom;
      frame = { ...frame, k, ky: k / (lens?.aspect || 1), x: (r.width - w * k) / 2 + state.pan[0], y: (r.height - high * k) / 2 + state.pan[1], zoom: state.zoom, pan: state.pan };
    };
    frame = { w, h: h0, width: r.width, height: r.height, lens: bent ? lens : null, hold: state.stabilize && whole?.tracks.length ? holdAt(whole, frameIndex(whole)) : null };
    lay();
    // While something is being moved the view waits, or it would run away under the pointer.
    const held = locked && !modal?.moving && boxRound(chosenPlaces({ state }, app.ctx));
    if (held) {
      const [x, y] = toScreen(held.map(([a, b]) => (a + b) / 2));
      const by = [r.width / 2 + state.lockPan[0] - x, r.height / 2 + state.lockPan[1] - y];
      if (Math.abs(by[0]) > 1e-3 || Math.abs(by[1]) > 1e-3) { state.pan = [state.pan[0] + by[0], state.pan[1] + by[1]]; lay(); }
    }
    Object.assign(canvas.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${w * frame.k}px`, height: `${high * frame.k}px` });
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
  const square = (s) => { const [w, h0] = size(); const p = fromScreen(s); return toMaskSquare([w, h0], [p[0] / w, p[1] / h0]); };
  const masks = createMaskEditor(app, {
    toScreen, fromScreen, size, square, scale: () => frame.k * (frame.hold ? Math.hypot(frame.hold[0], frame.hold[3]) : 1),
    pivot: () => { if (state.pivot === 'CURSOR') return toScreen(region.cursor()); const box = state.pivot === 'BOUNDS' && boxRound(chosenPlaces(region, app.ctx)); return box ? toScreen(box.map(([a, b]) => (a + b) / 2)) : null; },
  });

  // ── What operators see of it
  let pointer = null;
  let stale = true; // The pointer went elsewhere, to a menu say: a tool starts from where it comes back.
  let waiting = null; // Such a tool: a function of the place.
  let pressed = false;
  const region = {
    state,
    get size() { return [frame.width || 1, frame.height || 1]; },
    get picture() { return size(); },
    get aspect() { const c = clip(); return (c && clipCamera(c).aspect) || 1; },
    toRegion(p) { if (frame.zoom !== state.zoom || frame.pan !== state.pan) measure(false); const s = toScreen(p); return [s[0], frame.height - s[1]]; },
    fromRegion: ([x, y]) => fromScreen([x, frame.height - y]),
    get chart() { return chart; },
    pointer: () => fromScreen(pointer ?? [frame.width / 2, frame.height / 2]),
    cursor: () => { const [w, h0] = size(); return [state.cursor[0] * w, state.cursor[1] * h0]; },
    start: (kind, settings = {}) => start(kind, settings),
    refresh: () => app.invalidate(),
  };
  const frameAtX = (x) => {
    const c = clip();
    const n = chart ? chart.frameAt(x) : (x / frame.width) * clipLength(c) - 0.5;
    return Math.max(0, Math.min(clipLength(c) - 1, Math.round(n))) + (c.start ?? 1);
  };
  const tools = clipTools(app, { state, region, toScreen, fromScreen, clip, frameOf: frameIndex, chart: () => chart, frameAtX });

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
      const { image } = warpToCorners({ width: picture.width, height: picture.height, data: Float32Array.from(picture.rgba, (v, i) => (i % 4 === 3 ? v / 255 : (v / 255) * (picture.rgba[i | 3] / 255))) }, corners.map(([x, y]) => [(x * w) / frame.w, (y * h0) / frame.h]), w, h0);
      const k = plane.opacity ?? 1;
      for (let i = 0; i < data.length; i += 4) { const a = image.data[i + 3] * k; if (a) for (let q = 0; q < 3; q++) data[i + q] = image.data[i + q] * k * 255 + data[i + q] * (1 - a); }
    }
    const mask = state.mode === 'MASK' && state.maskView !== 'OUTLINE' && maskById(app.doc);
    if (mask) {
      const { data: cover } = rasterizeMask(mask, w, h0, app.doc.frame, { clips: app.doc.clips });
      for (let i = 0; i < cover.length; i++) for (let q = 0; q < 3; q++) data[i * 4 + q] = cover[i] * (state.maskView === 'ALPHA' ? 255 : data[i * 4 + q]);
    }
    if (frame.lens && !source?.flat) data = distortImage({ width: w, height: h0, data }, frame.lens, 'UNDISTORT', { width: frame.w, height: frame.h }).data;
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
    const key = JSON.stringify([c?.id, n, (c?.frames?.[n]?.dataUrl ?? c?.dataUrl)?.length, frame.w, frame.h, frame.lens, frame.hold, state.grey, state.showPicture, c?.proxy?.use && [clipProxySettings(c), clipProxyRevision()], (c?.planes ?? []).map((p) => [p.image, p.hide, p.opacity, p.image && p.corners[n], p.image && Boolean(app.images[p.image])]), masking && state.maskView !== 'OUTLINE' && [state.maskView, app.doc.activeMask, app.doc.frame, maskById(app.doc)?.layers, app.doc._rev]]);
    if (key === shownKey) return;
    const mine = ++turn;
    let source = null;
    // A proxy with the lens undone already will do where nothing has to be laid into the picture before that.
    const flat = Boolean(frame.lens && !(masking && state.maskView !== 'OUTLINE') && !(c?.planes ?? []).some((p) => p.image && !p.hide && p.corners[n]));
    if (c) {
      try { source = (c.proxy?.use ? await clipProxyFrame(app, c, n, flat) : null) ?? heldClipFrame(c, n) ?? await clipFrame(c, n); } catch (error) { app.status(`${c.name}: ${error.message || t('this frame cannot be read', '이 프레임을 읽을 수 없습니다')}`, true); }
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
    const [kx, ky] = [w / frame.w, h0 / frame.h]; // A proxy is smaller than the clip.
    g.setTransform(m[0], (m[3] * ky) / kx, (m[1] * kx) / ky, m[4], m[2] * kx, m[5] * ky);
    g.drawImage(copy, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
  };

  // ── What lies over it
  const corner = (p, q) => [p[0] + q[0], p[1] + q[1]];
  const searchCorner = (track, i) => { const s = trackSettings(track).search; return [s[CORNERS[i][0]], s[CORNERS[i][1]]]; };
  const activePlane = (c) => (c?.planes ?? []).find((p) => p.id === c.activePlane) ?? c?.planes?.[0] ?? null;
  let chart = null;
  const colours = () => { const css = getComputedStyle(root); return Object.fromEntries([['bg', '--panel'], ['line', '--line'], ['text', '--text'], ['muted', '--muted'], ['accent', '--accent']].map(([k, v]) => [k, css.getPropertyValue(v).trim()])); };
  const drawTracks = (g, c) => {
    const n = frameIndex(c);
    const line = (points, closed = false) => { g.beginPath(); points.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); if (closed) g.closePath(); g.stroke(); };
    for (const plane of c.planes ?? []) {
      const corners = !plane.hide && plane.corners[n]?.map(toScreen);
      if (!corners) continue;
      const own = plane === activePlane(c);
      g.strokeStyle = own ? '#f5a742' : '#b98a4a';
      g.lineWidth = own ? (plane.sel ? 2.2 : 1.6) : 1;
      line(corners, true);
      if (own) for (const p of corners) { g.fillStyle = plane.keys[n] ? '#f2c14e' : '#1c1c1c'; g.beginPath(); g.arc(...p, 4.5, 0, 7); g.fill(); g.stroke(); }
    }
    g.setLineDash([2, 3]);
    g.lineWidth = 1.2;
    g.strokeStyle = '#7fd0ff';
    for (const path of c.areas ?? []) line(path.map(toScreen), true);
    for (const track of c.tracks) if (track.sel && !track.hide && track.points[n]) { g.globalAlpha = track.useMask ? 1 : 0.4; for (const path of track.areas ?? []) line(path.map((q) => toScreen(corner(track.points[n], q))), true); }
    g.globalAlpha = 1;
    g.setLineDash([]);
    const first = activeTrack(c);
    for (const track of c.tracks) {
      if (track.hide) continue;
      const active = track === first && track.sel;
      const colour = track.lock ? '#9b8fd0' : active ? '#ffd24d' : track.sel ? '#ffa64d' : track.color ? `rgb(${track.color.map((v) => Math.round(v * 255)).join()})` : '#6fe36f';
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
      if (off && !state.showDisabled) continue;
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
  const drawCursor = (g) => {
    if (state.mode !== 'MASK' && state.pivot !== 'CURSOR' && state.cursor[0] === 0.5 && state.cursor[1] === 0.5) return;
    const [x, y] = toScreen(region.cursor());
    g.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) { g.strokeStyle = i % 2 ? '#fff' : '#e0403a'; g.beginPath(); g.arc(x, y, 7, (i * Math.PI) / 6, ((i + 1) * Math.PI) / 6); g.stroke(); }
    g.strokeStyle = '#111';
    g.lineWidth = 1;
    g.beginPath();
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + a * 4, y + b * 4); g.lineTo(x + a * 12, y + b * 12); }
    g.stroke();
  };
  /** The clip's frames along the bottom: which are decoded, where the active track has markers or the solve a camera, and which one is shown. */
  const drawStrip = (g, c) => {
    const count = Math.max(1, clipLength(c));
    const X = (f) => (f / count) * frame.width;
    const top = frame.height - STRIP;
    const runs = (colour, frames, y, high) => { g.fillStyle = colour; for (let a = 0, b; a < frames.length; a = b + 1) { for (b = a; b + 1 < frames.length && frames[b + 1] === frames[b] + 1;) b++; g.fillRect(X(frames[a]), y, Math.max(1, X(frames[b] + 1) - X(frames[a])), high); } };
    g.fillStyle = 'rgba(20,20,22,.82)';
    g.fillRect(0, top, frame.width, STRIP);
    runs('#5b7fd6', heldClipFrames(c, count), top + 1, 3);
    const track = state.mode === 'TRACK' && activeTrack(c);
    if (track?.sel) {
      const frames = trackFrames(track);
      runs('#c9a23c', frames.filter((f) => !track.off?.[f]), top + 5, 5);
      runs('#6b6048', frames.filter((f) => track.off?.[f]), top + 5, 5);
      g.fillStyle = '#ffe9a8';
      for (const f of Object.keys(track.keys ?? {}).map(Number)) if (track.points[f]) g.fillRect(X(f), top + 5, Math.max(2, Math.min(4, X(1))), 5);
    } else if (c.solve?.camera?.length && state.mode === 'TRACK') { const from = c.start ?? 1; runs('#56b06a', c.solve.camera.map((x) => x.frame - from).filter((f) => f >= 0 && f < count).sort((a, b) => a - b), top + 5, 5); }
    g.fillStyle = '#fff';
    g.fillRect(X(frameIndex(c) + 0.5) - 1, top, 2, STRIP);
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
    if (c && state.view !== 'CLIP') {
      if (state.lockTime) { const [a, b] = chartRange(c, state); const n = frameIndex(c); state.range = [n - (b - a) / 2, n + (b - a) / 2]; }
      chart = drawChart(g, { width: frame.width, height: frame.height, clip: c, state, frame: frameIndex(c), colours: colours(), dope: state.view === 'DOPESHEET' });
      modal?.draw?.(g);
      return;
    }
    if (state.mode === 'MASK') masks.draw(g); else if (c) drawTracks(g, c);
    drawCursor(g);
    if (c && state.showStrip) drawStrip(g, c);
    modal?.draw?.(g);
  };
  // Notes on the clip, or on its active track: those go with the marker.
  const noteTrack = () => { const c = clip(); return c && state.noteSource === 'TRACK' ? activeTrack(c) : null; };
  const noteFrom = () => { const track = noteTrack(); return (track && markerAt(track, frameIndex(clip()))) || [0, 0]; };
  const notes = attachNotes(app, {
    root: viewEl, where: () => { const track = noteTrack(); return track ? `track:${clip().id}:${track.id}` : `clip:${clip()?.id ?? ''}`; }, title: () => t('Clip', '클립'), visible: () => Boolean(clip()) && (state.mode === 'MASK' || state.view === 'CLIP') && (!noteTrack() || Boolean(markerAt(noteTrack(), frameIndex(clip())))),
    project: ([x, y]) => { const from = noteFrom(); return toScreen([x + from[0], y + from[1]]); }, back: (s) => { const from = noteFrom(); const p = fromScreen(s); return [p[0] - from[0], p[1] - from[1]]; },
    rows: () => [row(t('Source', '대상'), select({ value: state.noteSource ?? 'CLIP', options: [['CLIP', t('Clip', '클립')], ['TRACK', t('Active Track', '활성 트랙')]], testid: 'clip-note-source', onChange: (v) => { state.noteSource = v; app.invalidate(); } }))],
  });
  const draw = () => { measure(); drawPicture(); drawOverlay(); notes.sync(); };

  // ── The side panel
  let panelDirty = true;
  const selectTrack = (track, extend = false) => {
    const c = clip();
    if (extend) track.sel = !track.sel; else for (const x of [...c.tracks, ...(c.planes ?? [])]) x.sel = x === track;
    if (track.sel) { track.hide = false; c.activeTrack = track.id; }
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
    const at = document.activeElement;
    if (at?.type === 'checkbox' && list.contains(at)) at.blur(); // Nothing is being typed there, and its rows follow it.
    if (state['clip-tracksCollapsed'] || app.widgetActive(list)) { panelDirty = true; return; }
    panelDirty = false;
    root.querySelector('.side-title').textContent = state.mode === 'MASK' ? t('Masks', '마스크') : t('Tracks', '트랙');
    const top = list.scrollTop;
    const inner = list.querySelector('.clip-list')?.scrollTop ?? 0;
    list.replaceChildren(...build(clip()), ...notes.panels(), ...addonPanelSections(app, 'CLIP_EDITOR'));
    list.scrollTop = top;
    const again = list.querySelector('.clip-list');
    if (again) again.scrollTop = inner;
  };

  // ── What is under the pointer
  const at = (e) => { const r = overlay.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const planeCorner = (c, n, s) => {
    const plane = activePlane(c);
    const corners = plane && !plane.hide && plane.corners[n];
    if (corners) for (let i = 0; i < 4; i++) if (dist(toScreen(corners[i]), s) < 7) return { kind: 'plane', plane, i };
    return null;
  };
  const hitTrack = (c, s) => {
    const n = frameIndex(c);
    // A selected plane's corners come before the markers they were made on.
    const first = activePlane(c)?.sel && planeCorner(c, n, s);
    if (first) return first;
    const order = c.tracks.filter((x) => !x.hide && x.points[n] && (state.showDisabled || !x.off?.[n])).sort((a, b) => Number(Boolean(b.sel)) - Number(Boolean(a.sel)));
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
    return planeCorner(c, n, s);
  };
  const inStrip = (s) => state.view === 'CLIP' && state.showStrip && Boolean(clip()) && s[1] >= frame.height - STRIP;

  // ── Tools. One started by a press ends when it is let go; one started by a key or a menu goes on until a click.
  const run = (tool, hold = pressed) => {
    modal = tool && { moving: true, ...tool, hold, from: pointer, moved: false };
    if (!modal) return;
    const { fine } = modal;
    if (!hold) queueMicrotask(() => app.status(fine ? t('Move the mouse; click to keep, Esc or right click to cancel. Shift: finely; X or Y: one way only', '마우스를 움직이고 클릭하면 확정, Esc나 오른쪽 클릭은 취소. Shift: 정밀하게, X/Y: 한 축만') : t('Drag with the mouse; Esc or right click ends it', '마우스로 끌어서 쓰고, Esc나 오른쪽 클릭으로 끝냅니다')));
    app.invalidate();
  };
  const finish = (keep) => {
    const tool = modal;
    modal = null;
    if (!tool) return;
    if (!keep) tool.cancel(); else if (tool.hold && !tool.moved && tool.tap) tool.tap(); else tool.end();
    if (!tool.hold) app.status('');
    app.invalidate();
  };
  const start = (kind, settings) => {
    if (clipBusy()) return;
    finish(false);
    if (tools.select[kind]) { run({ ...tools.select[kind](settings), moving: false }, false); if (pointer && !stale) modal.move(pointer, {}); return; }
    const ofMask = (make, straight = false) => (s) => { const tool = make(s); return tool && withFineMoves({ ...tool, straight }, s); };
    const tool = (state.mode === 'MASK' ? {
      MOVE: ofMask((s) => masks.transform('MOVE', s, settings), true), SCALE: ofMask((s) => masks.transform('SCALE', s)), ROTATE: ofMask((s) => masks.transform('ROTATE', s)), FEATHER: ofMask((s) => masks.transform('FEATHER', s)),
      SLIDE: ofMask((s) => masks.slide(s, settings), true), CURVATURE: ofMask((s) => masks.curvature(s), true),
    } : { MOVE: (s) => tools.transform('MOVE', s, settings), SCALE: (s) => tools.transform('SCALE', s), ROTATE: (s) => tools.transform('ROTATE', s), SLIDE: (s) => tools.transform('MOVE', s, settings), SLIDE_PLANE: tools.slidePlane })[kind]
      ?? { FRAME: tools.scrub, PAN: (s) => ({ ...tools.pan(s), moving: false }), ZOOM: (s) => ({ ...tools.zoom(s), moving: false }) }[kind];
    if (!tool) return;
    if (stale) { waiting = tool; queueMicrotask(() => app.status(t('Move the mouse into the clip', '마우스를 클립 위로 옮기세요'))); } else run(tool(pointer));
  };

  // ── The mouse
  const pressTrack = (c, hit, s, e) => {
    const { track } = hit;
    if (hit.kind === 'plane') { if (c.activePlane !== hit.plane.id || !hit.plane.sel) { c.activePlane = hit.plane.id; for (const x of c.planes) x.sel = x === hit.plane; app.commitSelection(); } return tools.pullPlane(c, hit.plane, hit.i, s); }
    if (hit.kind !== 'marker') return tools.pullCorner(hit, s);
    if (e.shiftKey) { selectTrack(track, true); return null; }
    if (!track.sel) selectTrack(track); else if (c.activeTrack !== track.id) { c.activeTrack = track.id; app.commitSelection(); }
    return tools.transform('MOVE', s);
  };
  const scrubFrom = (s) => { const tool = tools.scrub(); tool.move(s); return { ...tool, now: true }; };
  const pressChart = (s, e) => {
    const track = chart.trackAt(...s);
    if (state.view === 'DOPESHEET') {
      if (track && (s[0] < chart.left || !track.sel || e.shiftKey)) app.op('clip.dopesheet_select_channel', { row: chart.rowAt(...s), extend: e.shiftKey });
      if (e.shiftKey) return null;
    } else if (track) { app.op('clip.graph_select', { region: [s[0], frame.height - s[1]], extend: e.shiftKey }); return null; }
    return s[0] < chart.left ? null : scrubFrom(s);
  };
  const pressEmpty = (c, s, e) => {
    const masking = state.mode === 'MASK';
    const tap = () => {
      if (masking) { if (!e.shiftKey) app.op('mask.add_vertex', { location: square(s) }); return; }
      const p = fromScreen(s);
      if (p[0] < 0 || p[1] < 0 || p[0] >= frame.w || p[1] >= frame.h) { for (const x of c.tracks) x.sel = false; app.commitSelection(); } else { c.activeTrack = newTrack(c, frameIndex(c), p).id; app.commit(t('Add Marker', '마커 추가')); }
    };
    return { ...tools.select.BOX({ mode: e.shiftKey ? 'ADD' : 'SET', id: masking ? 'mask.select_box' : 'clip.select_box' }, s), tap, moving: false };
  };
  let cancelled = false; // The right press that ends a tool opens no menu.
  overlay.addEventListener('pointerenter', () => useClipView(region));
  overlay.addEventListener('pointerleave', () => { if (!pressed) stale = true; });
  overlay.addEventListener('pointermove', (e) => {
    pointer = at(e);
    stale = false;
    if (waiting) { const make = waiting; waiting = null; app.status(''); run(make(pointer), false); }
    if (modal) {
      if (modal.hold && !modal.moved && !modal.now && dist(pointer, modal.from) < 3) return;
      modal.moved = true;
      modal.move(pointer, e);
      draw();
      return;
    }
    if (e.buttons || state.view !== 'CLIP') { if (!e.buttons) overlay.style.cursor = 'default'; return; }
    const c = clip();
    const strip = inStrip(pointer);
    const hit = strip ? null : state.mode === 'MASK' ? masks.hit(pointer) : c && hitTrack(c, pointer);
    overlay.style.cursor = strip ? 'ew-resize' : !hit ? 'crosshair' : hit.kind === 'curve' ? 'copy' : hit.kind === 'marker' || hit.kind === 'point' ? 'move' : 'pointer';
  });
  overlay.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    useClipView(region);
    document.activeElement?.blur?.();
    const s = pointer = at(e);
    stale = false;
    waiting = null;
    cancelled = false;
    const press = () => { pressed = true; overlay.setPointerCapture?.(e.pointerId); };
    if (modal) {
      e.preventDefault();
      if (e.button === 2) { cancelled = true; finish(false); } else if (e.button === 0) { if (modal.down) { press(); modal.down(s, e); modal.moved = true; draw(); } else finish(true); }
      return;
    }
    if (clipBusy()) return;
    const c = clip();
    if (e.button === 1) { e.preventDefault(); press(); run({ ...(e.ctrlKey && !chart ? tools.zoom(s) : tools.pan(s)), moving: false }); return; }
    if (e.button !== 0) return;
    press();
    if (chart && c) { run(pressChart(s, e)); return; }
    if (inStrip(s)) { run(scrubFrom(s)); return; }
    const masking = state.mode === 'MASK';
    if (e.ctrlKey && e.altKey) { run({ ...tools.select.LASSO({ mode: e.shiftKey ? 'SUB' : 'SET', id: `${masking ? 'mask' : 'clip'}.select_lasso` }, s), moving: false }); return; }
    if (e.ctrlKey) { const id = !masking ? 'clip.add_marker_slide' : e.shiftKey ? 'mask.add_feather_vertex_slide' : 'mask.add_vertex_slide'; if (app.canRun(id)) app.op(id, {}); return; }
    if (masking) { run(masks.down(s, e) ?? pressEmpty(c, s, e)); return; }
    if (!c) return;
    const hit = hitTrack(c, s);
    run(hit ? pressTrack(c, hit, s, e) : pressEmpty(c, s, e));
  });
  overlay.addEventListener('pointerup', (e) => {
    if (!pressed) return;
    pressed = false;
    if (!modal) return;
    if (modal.up && (!modal.hold || modal.moved)) { if (modal.up(at(e), e)) { modal = null; app.invalidate(); } else draw(); } else if (modal.hold) finish(true);
  });
  overlay.addEventListener('pointercancel', () => { pressed = false; if (modal?.hold) finish(false); });
  overlay.addEventListener('wheel', (e) => {
    e.preventDefault();
    const s = at(e);
    const c = clip();
    if (modal?.wheel) { modal.wheel(e); draw(); return; }
    const k = Math.exp(-e.deltaY * 0.0015);
    if (chart && c) {
      if (state.view === 'DOPESHEET' && !e.ctrlKey && s[0] < chart.left) state.scroll = (state.scroll ?? 0) + e.deltaY * 0.4;
      else if (chart.values && (e.ctrlKey || s[0] < chart.left)) { const [a, b] = chart.values; const v = b - (s[1] - 24) * chart.perValue; state.values = [v - (v - a) / k, v + (b - v) / k]; }
      else { const [a, b] = chartRange(c, state); const f = chart.frameAt(Math.max(chart.left, s[0])); const span = Math.max(4, (b - a) / k); state.range = span >= clipLength(c) * 1.5 ? null : [f - ((f - a) / (b - a)) * span, f + ((b - f) / (b - a)) * span]; }
    } else setViewScale(region, viewScale(region) * k, s);
    draw();
  }, { passive: false });

  // ── Menus and keys
  const menus = clipMenus(app, { state, middle, solve });
  const item = (id, props, shortcut) => { const op = getOp(id); return { label: nameOf(op), icon: op.icon, shortcut, op: id, disabled: !app.canRun(id), onClick: () => app.op(id, props ?? {}) }; };
  overlay.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (modal || cancelled || clipBusy()) { cancelled = false; return; }
    const s = pointer = at(e);
    useClipView(region);
    if (e.shiftKey && state.view === 'CLIP') { app.op('clip.cursor_set'); return; }
    const c = clip();
    let hit = null;
    if (chart && c) { const track = chart.trackAt(...s); if (track && !track.sel) selectTrack(track); } else if (state.mode === 'MASK') {
      hit = masks.hit(s);
      const point = hit?.kind === 'point' && hit.layer.splines[hit.si].points[hit.i];
      if (point && !point.sel) app.op('mask.select', { location: square(s) });
    } else if (c) {
      hit = hitTrack(c, s);
      const plane = !hit && (c.planes ?? []).find((x) => !x.hide && x.corners[frameIndex(c)] && inside(x.corners[frameIndex(c)].map(toScreen), s));
      if (plane) hit = { kind: 'plane', plane };
      if (hit?.kind === 'plane' && c.activePlane !== hit.plane.id) { c.activePlane = hit.plane.id; app.commitSelection(); }
      if (hit?.track && !hit.track.sel) selectTrack(hit.track);
    }
    openMenu(menus.context(hit), e.clientX, e.clientY);
  });
  const setMode = (mode) => { finish(false); state.mode = mode; if (mode === 'MASK') state.view = 'CLIP'; editor.syncHeader(); app.invalidate(); };
  const FLIPS = { TRACK: { 'alt+d': 'showDisabled', 'alt+s': 'showSearch', m: 'showPicture' }, MASK: { m: 'showPicture' }, GRAPH: { l: 'lockTime' }, DOPESHEET: { l: 'lockTime' } };
  const act = (combo) => {
    const table = state.mode === 'MASK' ? 'MASK' : state.view === 'CLIP' ? 'TRACK' : state.view;
    const flip = FLIPS[table][combo];
    if (flip) { state[flip] = !state[flip]; app.invalidate(); return true; }
    let hit = CLIP_KEYS[table][combo];
    // Beside a chart, the keys that work on tracks and on the clip go on working.
    if (!hit && state.view !== 'CLIP') { hit = CLIP_KEYS.TRACK[combo]; if (typeof hit === 'string' || /^clip\.(view_|select_(box|circle))/.test(hit?.[0] ?? '')) hit = null; }
    if (!hit) return false;
    if (typeof hit === 'string') start(hit, {}); else if (app.canRun(hit[0])) app.op(hit[0], hit[0] === 'clip.join_tracks' ? { active: clip()?.activeTrack } : hit[1]);
    return true;
  };
  const onKey = (e) => {
    const combo = keyCombo(e);
    useClipView(region);
    if (waiting && combo === 'Escape') { waiting = null; app.status(''); return true; }
    if (modal) {
      if (combo === 'Escape') finish(false); else if (combo === 'Enter') finish(true); else if (modal.key?.(combo.replace('shift+', ''), pointer, e)) draw();
      return true;
    }
    if (combo === 'Escape') return stopClipJob();
    if (clipBusy()) return true;
    if (combo === 'Tab') { setMode(state.mode === 'MASK' ? 'TRACK' : 'MASK'); return true; }
    return act(combo);
  };

  const ro = new ResizeObserver(() => draw());
  ro.observe(viewEl);
  const editor = {
    update() { draw(); if (!app.playing) syncPanel(); this.syncHeader(); },
    frame() { if (panelDirty && !app.playing) syncPanel(); },
    onKey,
    onArrow: (e) => !modal && !clipBusy() && act(keyCombo(e)),
    view: region,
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
          ...(tracking ? [choice(state.view, [['CLIP', 'ed-clip', t('Clip', '클립')], ['GRAPH', 'ed-graph', t('Graph', '그래프')], ['DOPESHEET', 'ed-dopesheet', t('Dopesheet', '도프시트')]], (id) => { finish(false); state.view = id; app.invalidate(); })] : []),
          select({ value: clip()?.id ?? '', options: (app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name]), testid: 'clip-pick', onChange: (v) => { app.doc.activeClip = v; app.commitSelection(); } }),
          small('open', t('Open...', '열기...'), 'clip-open', (e) => openMenuBelow(e.currentTarget, [item('clip.open', {}), item('clip.open_sequence', {})])),
          ...(tracking ? [h('span', { className: 'hdr-group' }, small('prev', t('Track backward', '뒤로 추적'), 'clip-track-back', () => trackMarkers(app, { backwards: true })), small('next', t('Track forward', '앞으로 추적'), 'clip-track-forward', () => trackMarkers(app, {}))),
            button(t('All', '모두'), () => trackMarkers(app, { all: true }), { icon: 'next', testid: 'clip-track-all', title: t('Track every marker forward', '모든 마커를 앞으로 추적') }),
            toggle({ value: state.stabilize, label: t('Stabilize', '안정화'), testid: 'clip-stabilize', onChange: (v) => { state.stabilize = v; app.invalidate(); } })] : []),
          h('button', { type: 'button', className: 'hdr-btn', title: t('More tools (also by right click)', '도구 더 보기 (오른쪽 클릭과 같음)'), dataset: { testid: 'clip-menu' }, onClick: (e) => openMenuBelow(e.currentTarget, menus.main()) }, h('span', null, tracking ? t('Track', '트랙') : t('Mask', '마스크')), icon('down', 10)),
          h('span', { className: 'hdr-fill' }),
          ...(tracking ? [button(t('Solve', '풀기'), solve, { testid: 'clip-solve', icon: 'camera', title: t('Solve Camera', '카메라 풀기') }), small('delete', t('Delete the selected tracks', '선택한 트랙 삭제'), 'clip-track-delete', () => app.op('clip.delete_track'))] : [small('delete', t('Delete the selected points', '선택한 점 삭제'), 'clip-track-delete', () => app.op('mask.delete'))]),
        );
      };
      this.syncHeader = sync;
      sync();
      hdr.append(holder);
    },
    syncHeader() {},
    dispose() { notes.dispose(); ro.disconnect(); leaveClipView(region); root.remove(); },
    api: { state, clip, canvas, overlay, track: (direction, all = false) => trackMarkers(app, { backwards: direction < 0, all }), toScreen, fromScreen, draw, layer: () => activeMaskLayer(maskById(app.doc)), markerAt, modal: () => modal },
  };
  draw();
  syncPanel();
  return editor;
}
