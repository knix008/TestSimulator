// The sequencer's preview: finished frames and the cache of them, the scopes, handles to move, scale, turn and crop strips on the picture, and writing
// in text strips right where they show.
import { insertKey } from '../../core/anim.js';
import { EFFECT_INPUTS, keyedValue, laneOf, stripAtFrame, upgradeStrip } from '../../core/stripcomp.js';
import { fitScale } from '../../core/stripsample.js';
import { inputsOf, stripsAt } from '../../core/sequencer.js';
import { modernize, openSequence } from '../../core/stripops.js';
import { selectStrips } from '../../core/stripedit.js';
import { caretAt, indexAt, layoutText } from '../../core/striptext.js';
import { markedText, placeCaret, textCaret, textLayout, textStep, textStrip } from '../../core/striptyping.js';
import { histogramOf, vectorscopeOf, waveformOf, zebraInto, chromaOf, VECTOR_REACH } from '../../core/stripscopes.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { createFlatView } from '../flatview.js';

const SKIP = new Set(['sel', 'selL', 'selR', 'tag', 'name', 'link', 'lock', 'showWaveform']);
const HANDLE = 5;

export function createPreview(app, area, view, api) {
  const { state, frames, redraw } = api;
  const canvas = h('canvas', { className: 'seq-preview', dataset: { testid: 'seq-preview' } });
  const scope = h('canvas', { className: 'seq-scope', hidden: true, dataset: { testid: 'seq-scope' } });
  const over = h('canvas', { className: 'seq-overlay', tabIndex: 0, dataset: { testid: 'seq-overlay' } });
  // What is written goes through a field of its own, so that every way of typing works in it.
  const keys = h('textarea', { className: 'seq-writer', tabIndex: -1, spellcheck: false, dataset: { testid: 'seq-writer' } });
  view.append(canvas, scope, over, keys);
  const root = () => app.doc.sequence;
  const win = () => over.ownerDocument.defaultView;

  // ─────────────── sizes
  const fullSize = () => { const r = app.doc.render; return [r.width, r.height].map((x) => Math.max(16, Math.round((x * r.percent) / 100))); };
  const previewSize = () => {
    const [w, hh] = fullSize();
    const k = state.size === 'AUTO' ? Math.min(1, 640 / w) : Number(state.size) / 100;
    return [w, hh].map((x) => Math.max(8, Math.round(x * k)));
  };
  let box = { x: 0, y: 0, k: 1 };
  const layout = () => {
    const r = view.getBoundingClientRect();
    const [w, hh] = fullSize();
    const fit = Math.min(r.width / w, r.height / hh) || 1;
    const k = state.previewZoom ? state.previewZoom : fit;
    const pan = state.previewZoom ? state.previewPan ?? [0, 0] : [0, 0];
    box = { k, x: (r.width - w * k) / 2 + pan[0], y: (r.height - hh * k) / 2 + pan[1], w: r.width, h: r.height };
    Object.assign(canvas.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${w * k}px`, height: `${hh * k}px` });
  };
  const toPicture = (e) => { const r = over.getBoundingClientRect(); return [(e.clientX - r.left - box.x) / box.k, (e.clientY - r.top - box.y) / box.k]; };
  const toScreen = ([x, y]) => [box.x + x * box.k, box.y + y * box.k];

  // ─────────────── finished frames, kept
  const held = new Map(); // frame → { key, rgba, bytes }
  let bytes = 0;
  let heldFor = -1;
  let texts = null;
  const ids = new WeakMap();
  let nextId = 1;
  const idOf = (o) => { if (!o) return 0; if (!ids.has(o)) ids.set(o, nextId++); return ids.get(o); };
  const settingsKey = () => { const [w, hh] = previewSize(); return [w, hh, state.channel, state.missing, state.proxies, state.channels, app.doc.fps, root().colorSpace, JSON.stringify(root().lanes ?? null)].join('|'); };
  /** What a frame is made from, as text: the strips at it and all they work with. */
  const frameKey = (frame) => {
    texts ??= new Map();
    const list = root().strips;
    const want = new Set(stripsAt(root(), frame));
    for (const s of want) for (const id of [...inputsOf(s), ...(s.modifiers ?? []).map((m) => m.maskStrip)]) { const o = id && list.find((x) => x.id === id); if (o) want.add(o); }
    let key = '';
    for (const s of want) {
      if (s.type === 'SOUND') continue;
      let text = texts.get(s);
      if (!text) {
        text = JSON.stringify(s, (k, v) => (SKIP.has(k) ? undefined : v));
        if (s.type === 'IMAGE') { const e = app.imageCache()[s.image]; text += `${idOf(e)}:${e?.version ?? 0}`; }
        if (frames.hasScene({ strips: [s] })) text += `#${frames.changes()}`;
        texts.set(s, text);
      }
      key += text;
    }
    return key;
  };
  const drop = (frame) => { const e = held.get(frame); if (e) { bytes -= e.rgba.length; held.delete(frame); } };
  /** Drops what no longer holds. */
  const review = () => {
    const now = frames.changes();
    if (now === heldFor) return;
    heldFor = now;
    texts = null;
    const set = settingsKey();
    for (const [f, e] of held) if (e.set !== set || e.key !== frameKey(f)) drop(f);
  };
  const keep = (frame, rgba) => {
    if (!state.cache) return;
    drop(frame);
    const room = state.cacheLimit * 1048576;
    while (bytes + rgba.length > room && held.size) {
      // The frames farthest from the playhead go first.
      let far = null;
      for (const f of held.keys()) if (far === null || Math.abs(f - app.doc.frame) > Math.abs(far - app.doc.frame)) far = f;
      drop(far);
    }
    if (rgba.length > room) return;
    held.set(frame, { set: settingsKey(), key: frameKey(frame), rgba });
    bytes += rgba.length;
  };
  const options = () => {
    const [w] = previewSize();
    const full = fullSize();
    const share = Math.ceil((w / full[0]) * 100);
    return { full, channel: state.channel || 0, missing: state.missing, clear: state.channels === 'COLOR_ALPHA', proxy: state.proxies ? Math.min(100, share) : 0 };
  };
  /** The frame as it should look, or as near as it can be had at once. */
  const picture = (frame) => {
    review();
    const had = held.get(frame);
    if (had && had.set === settingsKey()) return { rgba: had.rgba, whole: true };
    const [w, hh] = previewSize();
    const made = frames.now(root(), frame, w, hh, options());
    if (made.whole) keep(frame, made.rgba);
    return made;
  };
  let ahead = 0;
  /** Makes the frames after the playhead while nothing else goes on. */
  const prefetch = () => {
    if (!state.prefetch || !state.cache || app.playing || ahead) return;
    const mine = ahead = Math.random();
    const serial = frames.changes();
    const [w, hh] = previewSize();
    const at = app.doc.frame;
    (async () => {
      for (let f = at; f <= app.doc.frameEnd; f++) {
        if (ahead !== mine || app.playing || app.doc.frame !== at || frames.changes() !== serial || bytes + w * hh * 4 > state.cacheLimit * 1048576) break;
        if (held.has(f)) continue;
        const rgba = await frames.full(root(), f, w, hh, options());
        if (frames.changes() !== serial) break;
        keep(f, rgba);
        api.timelineChanged();
        await new Promise((r) => { setTimeout(r, 4); });
      }
    })().catch((error) => console.warn(error)).finally(() => { if (ahead === mine) ahead = 0; });
  };

  // ─────────────── drawing the picture
  const drawScope = (pic) => {
    const r = view.getBoundingClientRect();
    const [W, H] = [Math.max(64, Math.round(r.width)), Math.max(64, Math.round(r.height))];
    if (scope.width !== W || scope.height !== H) { scope.width = W; scope.height = H; }
    const g = scope.getContext('2d');
    g.fillStyle = '#101010';
    g.fillRect(0, 0, W, H);
    g.font = '10px sans-serif';
    const [x0, y0, w, hh] = [34, 10, W - 44, H - 20];
    const put = (image, x, y, iw, ih) => { const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }); c.getContext('2d').putImageData(new ImageData(image.rgba, image.width, image.height), 0, 0); g.drawImage(c, x, y, iw, ih); };
    if (state.display === 'VECTOR_SCOPE') {
      const side = Math.min(W, H) - 20;
      const [x, y] = [(W - side) / 2, (H - side) / 2];
      put(vectorscopeOf(pic), x, y, side, side);
      g.strokeStyle = 'rgba(255,255,255,.25)';
      g.beginPath(); g.arc(x + side / 2, y + side / 2, side / 2, 0, 7); g.moveTo(x + side / 2, y); g.lineTo(x + side / 2, y + side); g.moveTo(x, y + side / 2); g.lineTo(x + side, y + side / 2); g.stroke();
      const place = ([u, v]) => [x + side / 2 + (u / VECTOR_REACH) * (side / 2), y + side / 2 - (v / VECTOR_REACH) * (side / 2)];
      for (const [name, c] of [['R', [1, 0, 0]], ['Y', [1, 1, 0]], ['G', [0, 1, 0]], ['C', [0, 1, 1]], ['B', [0, 0, 1]], ['M', [1, 0, 1]]]) { const [px, py] = place(chromaOf(...c).map((v) => v * 0.75)); g.strokeRect(px - 5, py - 5, 10, 10); g.fillStyle = '#ccc'; g.fillText(name, px + 8, py + 3); }
      // Skin of every shade lies near this line.
      const [sx, sy] = place([-0.32, 0.45]);
      g.strokeStyle = 'rgba(255,190,140,.6)'; g.beginPath(); g.moveTo(x + side / 2, y + side / 2); g.lineTo(sx, sy); g.stroke();
      return;
    }
    if (state.display === 'HISTOGRAM') {
      const counts = histogramOf(pic);
      const top = Math.max(1, ...counts.map((c) => Math.max(...c.subarray(1, 255)))) * 1.05;
      g.globalCompositeOperation = 'lighter';
      counts.forEach((c, i) => { g.fillStyle = ['rgba(255,60,60,.65)', 'rgba(60,255,60,.65)', 'rgba(80,110,255,.75)'][i]; g.beginPath(); g.moveTo(x0, y0 + hh); c.forEach((n, v) => g.lineTo(x0 + (v / 255) * w, y0 + hh - Math.min(1, n / top) * hh)); g.lineTo(x0 + w, y0 + hh); g.fill(); });
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#aaa';
      for (const v of [0, 25, 50, 75, 100]) g.fillText(String(v), x0 + (v / 100) * w - 6, H - 1);
      g.strokeStyle = 'rgba(255,255,255,.2)'; g.strokeRect(x0, y0, w, hh);
      return;
    }
    put(waveformOf(pic, { parade: state.display === 'RGB_PARADE', columns: 400 }), x0, y0, w, hh);
    g.fillStyle = '#aaa'; g.strokeStyle = 'rgba(255,255,255,.18)';
    for (const v of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) { const y = y0 + (1 - v) * hh; g.fillText(v.toFixed(1), 8, y + 4); g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke(); }
  };
  const draw = () => {
    const [w, hh] = previewSize();
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
    layout();
    const made = picture(app.doc.frame);
    let { rgba } = made;
    if (state.overlay !== 'OFF') {
      const other = state.overlayLock ? state.overlayFrame : app.doc.frame + state.overlayFrame;
      if (state.overlay !== 'CURRENT' && other !== app.doc.frame) {
        const there = picture(other).rgba;
        if (state.overlay === 'REFERENCE') rgba = there;
        else {
          rgba = rgba.slice();
          const [l, r] = [state.overlayL, state.overlayR].map((v) => Math.round(v * w));
          const [top, b] = [1 - state.overlayT, 1 - state.overlayB].map((v) => Math.round(v * hh));
          for (let y = Math.max(0, top); y < Math.min(hh, b); y++) if (r > l) rgba.set(there.subarray((y * w + l) * 4, (y * w + r) * 4), (y * w + l) * 4);
        }
      }
    }
    if (state.display !== 'IMAGE') drawScope({ width: w, height: hh, rgba });
    scope.hidden = state.display === 'IMAGE';
    if (state.zebra > 0) { rgba = rgba === made.rgba ? rgba.slice() : rgba; zebraInto(rgba, w, state.zebra); }
    canvas.classList.toggle('see-through', state.channels === 'COLOR_ALPHA');
    canvas.getContext('2d').putImageData(new ImageData(rgba, w, hh), 0, 0);
    syncWriting();
    drawOver();
    if (made.whole) prefetch();
    return made.whole;
  };

  // ─────────────── where a strip is on the picture
  const WHOLE = new Set(['COLOR', 'META', 'MULTICAM', 'MASK', 'TEXT', 'ADJUSTMENT']);
  const at = () => api.now();
  const visible = () => { const seq = openSequence(app.doc); const used = new Set(stripsAt(seq, at()).flatMap(inputsOf)); return stripsAt(seq, at()).filter((s) => s.type !== 'SOUND' && s.type !== 'ADJUSTMENT' && !s.mute && !laneOf(seq, s.channel)?.mute && !used.has(s.id)); };
  const sourceSize = (s) => (WHOLE.has(s.type) || EFFECT_INPUTS[s.type] ? fullSize() : frames.sizeOf(s) ?? fullSize());
  /** A strip's picture: { go(u, v) from its own pixels to the canvas, box [l, t, r, b] of what shows of it, origin }. */
  const placeOf = (strip) => {
    const s = stripAtFrame(upgradeStrip(strip), at());
    const [W, H] = fullSize();
    const [sw, sh] = sourceSize(s);
    const whole = WHOLE.has(s.type) || EFFECT_INPUTS[s.type];
    const [fx, fy] = whole ? [1, 1] : fitScale(s.fit ?? 'FIT', W, H, sw, sh);
    const [kx, ky] = [fx * (s.scale ?? 1) * (s.scaleX ?? 1), fy * (s.scale ?? 1) * (s.scaleY ?? 1)];
    const turn = ((s.rotation ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const pivot = s.pivot ?? [0.5, 0.5];
    const [ox, oy] = [pivot[0] * sw, (1 - pivot[1]) * sh];
    const origin = [W / 2 + (s.x ?? 0) * W + ox - sw / 2, H / 2 - (s.y ?? 0) * H + oy - sh / 2];
    const go = (u, v) => { const [a, b] = [(u - ox) * kx, (v - oy) * ky]; return [origin[0] + cos * a + sin * b, origin[1] - sin * a + cos * b]; };
    const back = (x, y) => { const [dx, dy] = [x - origin[0], y - origin[1]]; return [ox + (cos * dx - sin * dy) / (kx || 1e-9), oy + (sin * dx + cos * dy) / (ky || 1e-9)]; };
    const [cl, cr, ct, cb] = s.crop ?? [0, 0, 0, 0];
    let rect = [cl * sw, ct * sh, sw - cr * sw, sh - cb * sh];
    if (s.type === 'TEXT' && !s.plain) { const l = layoutText(s, W, H, 1); if (l.glyphs.length) rect = l.box; }
    return { s, go, back, rect, origin, turn, size: [sw, sh], scale: [kx, ky] };
  };
  const corners = (p) => { const [l, top, r, b] = p.rect; return [p.go(l, top), p.go(r, top), p.go(r, b), p.go(l, b)]; };
  const holds = (p, [x, y]) => { const [u, v] = p.back(x, y); const [l, top, r, b] = p.rect; return u >= Math.min(l, r) && u <= Math.max(l, r) && v >= Math.min(top, b) && v <= Math.max(top, b); };
  const movable = () => openSequence(app.doc).strips.filter((s) => s.sel && !s.lock && visible().includes(s));
  const around = (list) => { const all = list.flatMap((s) => corners(placeOf(s))); return [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))]; };

  // ─────────────── handles and guides
  let guides = [];
  let cropping = false;
  const handlesOf = (p) => {
    const q = corners(p).map(toScreen);
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const top = mid(q[0], q[1]);
    const middle = mid(q[0], q[2]);
    const len = Math.hypot(top[0] - middle[0], top[1] - middle[1]) || 1;
    return { corners: q, sides: [mid(q[3], q[0]), mid(q[1], q[2]), mid(q[0], q[1]), mid(q[2], q[3])], turn: [top[0] + ((top[0] - middle[0]) / len) * 22, top[1] + ((top[1] - middle[1]) / len) * 22] };
  };
  const handleAt = (e) => {
    const s = api.selected();
    if (!state.gizmo || writing() || !s || !movable().includes(s)) return null;
    const r = over.getBoundingClientRect();
    const near = ([x, y]) => Math.hypot(e.clientX - r.left - x, e.clientY - r.top - y) <= HANDLE + 3;
    const g = handlesOf(placeOf(s));
    if (!cropping && near(g.turn)) return { kind: 'TURN', s };
    if (!cropping) { const c = g.corners.findIndex(near); if (c >= 0) return { kind: 'SCALE', s, index: c }; }
    const side = g.sides.findIndex(near);
    return side >= 0 ? { kind: cropping ? 'CROP' : 'SIDE', s, index: side } : null;
  };
  const drawOver = () => {
    const r = view.getBoundingClientRect();
    const dpr = win()?.devicePixelRatio || 1;
    const size = [r.width, r.height].map((x) => Math.round(x * dpr));
    if (over.width !== size[0] || over.height !== size[1]) { over.width = size[0]; over.height = size[1]; }
    const g = over.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    if (state.display !== 'IMAGE') return;
    const [W, H] = fullSize();
    const line = (points, closed = true) => { g.beginPath(); points.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); if (closed) g.closePath(); g.stroke(); };
    const frame = (x, y) => { const [a, b] = [toScreen([W * x, H * y]), toScreen([W * (1 - x), H * (1 - y)])]; g.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); };
    if (state.safe) { g.strokeStyle = 'rgba(255,255,255,.55)'; frame(0.035, 0.035); g.setLineDash([4, 4]); frame(0.1, 0.05); g.setLineDash([]); }
    if (state.safeCenter) { g.strokeStyle = 'rgba(255,220,120,.6)'; frame(0.1625, 0.05); g.setLineDash([4, 4]); frame(0.175, 0.15); g.setLineDash([]); }
    if (state.overlay === 'RECTANGLE') { const [a, b] = [toScreen([W * state.overlayL, H * (1 - state.overlayT)]), toScreen([W * state.overlayR, H * (1 - state.overlayB)])]; g.strokeStyle = 'rgba(120,200,255,.8)'; g.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    if (!app.playing) {
      const act = api.selected();
      const shown = movable();
      if (state.outline) for (const s of shown) { g.strokeStyle = s === act ? '#f5a03a' : '#d9772b'; g.lineWidth = s === act ? 1.5 : 1; line(corners(placeOf(s)).map(toScreen)); }
      g.lineWidth = 1;
      if (state.gizmo && act && shown.includes(act) && !writing()) {
        const p = placeOf(act);
        const at_ = handlesOf(p);
        const dot = ([x, y], round) => { g.beginPath(); if (round) g.arc(x, y, HANDLE, 0, 7); else g.rect(x - HANDLE + 1, y - HANDLE + 1, HANDLE * 2 - 2, HANDLE * 2 - 2); g.fill(); g.stroke(); };
        g.fillStyle = cropping ? '#59b4ff' : '#fff';
        g.strokeStyle = '#222';
        at_.sides.forEach((q) => dot(q, false));
        if (!cropping) {
          at_.corners.forEach((q) => dot(q, false));
          g.fillStyle = '#ffd25e';
          dot(at_.turn, true);
          const o = toScreen(p.origin);
          g.strokeStyle = '#fff'; g.beginPath(); g.arc(o[0], o[1], 4, 0, 7); g.moveTo(o[0] - 8, o[1]); g.lineTo(o[0] + 8, o[1]); g.moveTo(o[0], o[1] - 8); g.lineTo(o[0], o[1] + 8); g.stroke();
        }
      }
      g.strokeStyle = '#4fd1ff';
      for (const [way, v] of guides) { const p = way === 'x' ? [toScreen([v, 0]), toScreen([v, H])] : [toScreen([0, v]), toScreen([W, v])]; line(p, false); }
      if (state.cursor && root()?.cursor2d) { const c = toScreen([W / 2 + root().cursor2d[0] * W, H / 2 - root().cursor2d[1] * H]); g.strokeStyle = '#f55'; g.beginPath(); g.arc(c[0], c[1], 6, 0, 7); g.moveTo(c[0] - 10, c[1]); g.lineTo(c[0] + 10, c[1]); g.moveTo(c[0], c[1] - 10); g.lineTo(c[0], c[1] + 10); g.stroke(); }
    }
    if (writing()) drawCaret(g);
    if (drawn) { g.strokeStyle = '#fff'; g.setLineDash([4, 3]); g.strokeRect(Math.min(drawn[0], drawn[2]), Math.min(drawn[1], drawn[3]), Math.abs(drawn[2] - drawn[0]), Math.abs(drawn[3] - drawn[1])); g.setLineDash([]); }
    if (sampled) drawSample(g, r);
    if (modal) { g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(6, 6, 190, 20); g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.fillText(modal.says, 12, 20); }
  };

  // ─────────────── moving, scaling, turning
  const put = (s, path, value) => {
    const parts = path.split('.');
    const last = parts.pop();
    if (s.anim?.fcurves?.[path]?.length) insertKey(s, path, at() - s.start + (s.animOffset ?? 0), value); else parts.reduce((v, k) => v[k], s)[last] = value;
  };
  const value = (s, path, def) => keyedValue(s, path, at(), path.split('.').reduce((v, k) => v?.[k], s) ?? def);
  const note = (list) => list.map((s) => ({ s, x: value(s, 'x', 0), y: value(s, 'y', 0), scale: value(s, 'scale', 1), scaleX: value(s, 'scaleX', 1), scaleY: value(s, 'scaleY', 1), rotation: value(s, 'rotation', 0), crop: [...(s.crop ?? [0, 0, 0, 0])].map((v, i) => value(s, `crop.${i}`, v)), place: placeOf(s) }));
  const around0 = (from) => {
    if (state.pivotPoint === 'CURSOR') { const [W, H] = fullSize(); const c = root().cursor2d ?? [0, 0]; return [W / 2 + c[0] * W, H / 2 - c[1] * H]; }
    if (state.pivotPoint === 'MEDIAN') return [0, 1].map((i) => from.reduce((sum, f) => sum + f.place.origin[i], 0) / from.length);
    if (state.pivotPoint === 'INDIVIDUAL') return null;
    if (from.length === 1) return from[0].place.origin;
    const b = around(from.map((f) => f.s));
    return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  };
  const setOrigin = (f, to) => { const [W, H] = fullSize(); put(f.s, 'x', f.x + (to[0] - f.place.origin[0]) / W); put(f.s, 'y', f.y - (to[1] - f.place.origin[1]) / H); };
  const snapMove = (start, dx, dy, others) => {
    guides = [];
    if (!state.snapPreview) return [dx, dy];
    const [W, H] = fullSize();
    const lines = { x: [], y: [] };
    if (state.snapBorders) { lines.x.push(0, W); lines.y.push(0, H); }
    if (state.snapCenter) { lines.x.push(W / 2); lines.y.push(H / 2); }
    if (state.snapOthers) for (const s of others) { const b = around([s]); lines.x.push(b[0], (b[0] + b[2]) / 2, b[2]); lines.y.push(b[1], (b[1] + b[3]) / 2, b[3]); }
    const reach = 8 / box.k;
    const stick = (way, own, d) => {
      let best = null;
      for (const p of own) for (const l of lines[way]) { const by = l - (p + d); if (Math.abs(by) < reach && (!best || Math.abs(by) < Math.abs(best[0]))) best = [by, l]; }
      if (best) guides.push([way, best[1]]);
      return d + (best?.[0] ?? 0);
    };
    return [stick('x', [start[0], (start[0] + start[2]) / 2, start[2]], dx), stick('y', [start[1], (start[1] + start[3]) / 2, start[3]], dy)];
  };
  /** Puts the strips noted in `from` where a move, scale or turn takes them. */
  const apply = (kind, from, how) => {
    if (kind === 'MOVE') for (const f of from) setOrigin(f, [f.place.origin[0] + how.dx, f.place.origin[1] + how.dy]);
    for (const f of kind === 'MOVE' ? [] : from) {
      const c = how.about ?? f.place.origin;
      const rel = [f.place.origin[0] - c[0], f.place.origin[1] - c[1]];
      if (kind === 'TURN') {
        const a = (how.angle * Math.PI) / 180;
        put(f.s, 'rotation', f.rotation + how.angle);
        if (rel[0] || rel[1]) setOrigin(f, [c[0] + rel[0] * Math.cos(a) + rel[1] * Math.sin(a), c[1] - rel[0] * Math.sin(a) + rel[1] * Math.cos(a)]);
      } else {
        if (f.s.v === 2) { put(f.s, 'scaleX', f.scaleX * how.kx); put(f.s, 'scaleY', f.scaleY * how.ky); } else put(f.s, 'scale', Math.max(0.01, f.scale * (how.kx === 1 ? how.ky : how.kx)));
        if (rel[0] || rel[1]) setOrigin(f, [c[0] + rel[0] * how.kx, c[1] + rel[1] * how.ky]);
      }
    }
  };
  const NAMES = () => ({ MOVE: t('Move on the Picture', '화면에서 옮기기'), SCALE: t('Scale on the Picture', '화면에서 크기 바꾸기'), SIDE: t('Scale on the Picture', '화면에서 크기 바꾸기'), TURN: t('Rotate on the Picture', '화면에서 돌리기'), CROP: t('Crop', '잘라내기') });
  const follow = (onMove, onUp) => {
    const w = win();
    const move = (m) => onMove(m);
    const up = (m) => { w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); onUp(m); };
    w.addEventListener('pointermove', move);
    w.addEventListener('pointerup', up);
  };
  const drag = (e, kind, list, index = 0, still = null) => {
    const from = note(list);
    const start = toPicture(e);
    const whole = around(list);
    const others = visible().filter((s) => !list.includes(s));
    const [f] = from;
    let moved = false;
    follow((m) => {
      const p = toPicture(m);
      if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return;
      moved = true;
      if (kind === 'MOVE') { let [dx, dy] = [p[0] - start[0], p[1] - start[1]]; if (m.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } [dx, dy] = m.ctrlKey ? [dx, dy] : snapMove(whole, dx, dy, others); apply('MOVE', from, { dx, dy }); } else if (kind === 'TURN') {
        const way = (q) => Math.atan2(q[1] - f.place.origin[1], q[0] - f.place.origin[0]);
        let angle = (-(way(p) - way(start)) * 180) / Math.PI;
        if (m.ctrlKey) angle = Math.round((f.rotation + angle) / 5) * 5 - f.rotation;
        apply('TURN', from, { angle, about: null });
      } else if (kind === 'CROP') {
        const [u0, v0] = f.place.back(...start);
        const [u1, v1] = f.place.back(...p);
        const by = [(u1 - u0) / f.place.size[0], (u0 - u1) / f.place.size[0], (v1 - v0) / f.place.size[1], (v0 - v1) / f.place.size[1]][index];
        f.s.crop ??= [0, 0, 0, 0];
        const other = f.crop[index ^ 1];
        put(f.s, `crop.${index}`, Math.max(0, Math.min(1 - other - 1e-3, f.crop[index] + by)));
      } else {
        // How much farther from the origin the pointer is, along the strip's own axes.
        const own = (q) => { const [dx, dy] = [q[0] - f.place.origin[0], q[1] - f.place.origin[1]]; return [Math.cos(f.place.turn) * dx - Math.sin(f.place.turn) * dy, Math.sin(f.place.turn) * dx + Math.cos(f.place.turn) * dy]; };
        const [a, b] = [own(start), own(p)];
        const each = [0, 1].map((i) => (Math.abs(a[i]) < 1e-6 ? 1 : b[i] / a[i]));
        const both = (a[0] * b[0] + a[1] * b[1]) / (a[0] * a[0] + a[1] * a[1] || 1);
        const [kx, ky] = kind === 'SIDE' ? (index < 2 ? [each[0], 1] : [1, each[1]]) : m.shiftKey ? each : [both, both];
        apply('SCALE', from, { kx: kx || 1e-3, ky: ky || 1e-3, about: null });
      }
      app.touch();
      redraw();
    }, () => { guides = []; if (moved) app.commit(NAMES()[kind]); else still?.(); redraw(); });
    return () => moved;
  };
  // G, R and S, as in the 3D view: the pointer leads until a press or Enter, Escape puts everything back.
  let modal = null;
  let pointer = null;
  const tool = (kind, { amend = false } = {}) => {
    const list = movable();
    if (!list.length || !pointer) return false;
    const from = note(list);
    const start = toPicture(pointer);
    const w = win();
    const about = kind === 'MOVE' ? null : around0(from);
    const center = about ?? from[0].place.origin;
    const whole = around(list);
    const others = visible().filter((s) => !list.includes(s));
    modal = { axis: null, typed: '', says: '' };
    const step = (p, e = {}) => {
      const typed = modal.typed && modal.typed !== '-' ? Number(modal.typed) : null;
      const { axis } = modal;
      if (kind === 'MOVE') {
        let [dx, dy] = [p[0] - start[0], p[1] - start[1]];
        if (typed !== null) [dx, dy] = axis === 'y' ? [0, -typed] : [typed, 0];
        else { if (axis === 'x') dy = 0; if (axis === 'y') dx = 0; if (!e.ctrlKey) [dx, dy] = snapMove(whole, dx, dy, others); }
        apply('MOVE', from, { dx, dy });
        modal.says = `${t('Move', '이동')}  X ${dx.toFixed(1)}  Y ${(-dy).toFixed(1)}`;
      } else if (kind === 'TURN') {
        const way = (q) => Math.atan2(q[1] - center[1], q[0] - center[0]);
        let angle = typed ?? (-(way(p) - way(start)) * 180) / Math.PI;
        if (typed === null && e.ctrlKey) angle = Math.round(angle / 5) * 5;
        apply('TURN', from, { angle, about });
        modal.says = `${t('Rotate', '회전')}  ${angle.toFixed(1)}°`;
      } else {
        const k = typed ?? Math.hypot(p[0] - center[0], p[1] - center[1]) / Math.max(1e-6, Math.hypot(start[0] - center[0], start[1] - center[1]));
        apply('SCALE', from, { kx: axis === 'y' ? 1 : k, ky: axis === 'x' ? 1 : k, about });
        modal.says = `${t('Scale', '크기')}  ${k.toFixed(3)}`;
      }
      app.touch();
      redraw();
    };
    const restore = () => { for (const f of from) { for (const key of ['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation']) if (f.s[key] !== undefined || f[key] !== (key.startsWith('scale') ? 1 : 0)) put(f.s, key, f[key]); } };
    let last = pointer;
    const move = (e) => { last = e; step(toPicture(e), e); };
    const end = (good) => { w.removeEventListener('pointermove', move, true); w.removeEventListener('pointerdown', press, true); w.removeEventListener('keydown', key, true); w.removeEventListener('contextmenu', stop, true); modal = null; guides = []; if (!good) { restore(); app.touch(); } if (amend) app.commitSelection(); else if (good) app.commit(NAMES()[kind]); redraw(); };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    const press = (e) => { stop(e); end(e.button === 0); };
    const key = (e) => {
      stop(e);
      if (e.key === 'Escape') end(false);
      else if (e.key === 'Enter') end(true);
      else { const k = e.key.toLowerCase(); if (k === 'x' || k === 'y') modal.axis = modal.axis === k ? null : k; else if (/^[0-9.-]$/.test(e.key)) modal.typed += e.key; else if (e.key === 'Backspace') modal.typed = modal.typed.slice(0, -1); restore(); step(toPicture(last), last); }
    };
    w.addEventListener('pointermove', move, true);
    w.addEventListener('pointerdown', press, true);
    w.addEventListener('keydown', key, true);
    w.addEventListener('contextmenu', stop, true);
    step(start);
    return true;
  };

  // ─────────────── writing
  let blink = 0; // runs while this preview is the one written in
  let typed = false; // letters typed since the last undo step
  const writing = () => Boolean(textStrip(app.doc));
  const settle = () => { if (typed) { typed = false; app.commit(t('Text', '내용')); } };
  const takeKeys = () => setTimeout(() => { if (writing()) keys.focus({ preventScroll: true }); });
  /** Follows the operator: the field takes the keys while a text is written in. */
  const syncWriting = () => {
    if (writing() === Boolean(blink)) return;
    if (blink) { clearInterval(blink); blink = 0; keys.blur(); return; }
    keys.value = '';
    // A menu that has been closed gives the keys back.
    const lent = () => { const d = win()?.document; const on = d?.activeElement; return on && on !== keys && (on === d.body || on.closest?.('.menu-title')) && !d.querySelector('.menu, .dialog'); };
    blink = setInterval(() => { if (!writing()) { syncWriting(); return; } if (lent()) keys.focus({ preventScroll: true }); drawOver(); }, 500);
    takeKeys();
  };
  const startWriting = (on) => {
    const s = api.selected();
    const can = on && s?.type === 'TEXT';
    if (can && (s.v !== 2 || s.plain)) { app.status(t('Press Use Text Styles in the panel first', '먼저 패널의 글자 꾸미기 쓰기를 누르세요')); return false; }
    if (Boolean(can) !== writing()) { settle(); app.op('sequencer.text_edit_mode_toggle'); }
    syncWriting();
    api.rebuild();
    redraw();
    return writing();
  };
  const drawCaret = (g) => {
    const s = textStrip(app.doc);
    const write = textCaret();
    const place = placeOf(s);
    const l = textLayout(app.doc, s);
    const [lo, hi] = [Math.min(write.at, write.from), Math.max(write.at, write.from)];
    g.fillStyle = 'rgba(90,160,255,.45)';
    if (hi > lo) for (const row of l.lines) {
      const [a, b] = [Math.max(lo, row.from), Math.min(hi, row.to)];
      if (a > b || hi < row.from || lo > row.to) continue;
      const [x0, top, bottom] = caretAt(l, a);
      const [x1] = b > a ? caretAt(l, b) : [x0 + 4];
      const q = [[x0, top], [Math.max(x0 + 2, x1), top], [Math.max(x0 + 2, x1), bottom], [x0, bottom]].map((p) => toScreen(place.go(...p)));
      g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.fill();
    }
    if (Math.floor(performance.now() / 500) % 2 && win().document.activeElement === keys && hi === lo) return;
    const [x, top, bottom] = caretAt(l, write.at);
    const [a, b] = [toScreen(place.go(x, top)), toScreen(place.go(x, bottom))];
    g.strokeStyle = '#4f9dff'; g.lineWidth = 2; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); g.lineWidth = 1;
    // The window where a composed letter is picked opens here.
    Object.assign(keys.style, { left: `${a[0]}px`, top: `${a[1]}px` });
  };
  const edit = (what) => {
    if (textStep(app.doc, what) === 'TEXT') { typed = true; app.changed(t('Text', '내용'), false); }
    redraw();
  };
  keys.addEventListener('input', (e) => { if (e.isComposing) return; if (keys.value) edit({ insert: keys.value }); keys.value = ''; });
  keys.addEventListener('compositionend', () => { if (keys.value) edit({ insert: keys.value }); keys.value = ''; });
  for (const type of ['copy', 'cut']) keys.addEventListener(type, (e) => { e.preventDefault(); const text = markedText(app.doc); if (!text) return; app.op('sequencer.text_edit_copy'); e.clipboardData.setData('text/plain', text); if (type === 'cut') edit({ insert: '' }); });
  keys.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (!writing() || e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const go = { ArrowLeft: ctrl ? 'word-left' : 'left', ArrowRight: ctrl ? 'word-right' : 'right', ArrowUp: 'up', ArrowDown: 'down', Home: ctrl ? 'start' : 'home', End: ctrl ? 'finish' : 'end' }[e.key];
    if (go) edit({ move: go, select: e.shiftKey });
    else if (e.key === 'Backspace') edit({ erase: ctrl ? 'word-left' : 'left' });
    else if (e.key === 'Delete') edit({ erase: ctrl ? 'word-right' : 'right' });
    else if (e.key === 'Enter') edit({ insert: '\n' });
    else if (e.key === 'Escape' || e.key === 'Tab') startWriting(false);
    else if (ctrl && e.key.toLowerCase() === 'a') edit({ all: true });
    else return;
    e.preventDefault();
  });
  // A menu or a dialog takes the keys for a while; anything else ends the writing.
  keys.addEventListener('blur', () => { if (!blink) return; setTimeout(() => { const on = win()?.document.activeElement; if (blink && on !== keys && !view.contains(on) && on !== win().document.body && !on?.closest?.('.menu, .popup, .menu-title')) startWriting(false); }, 200); });

  // ─────────────── boxes and samples
  let drawn = null; // the box being drawn, in pixels of the view
  let sampled = null; // what is under the sampler
  const inView = (e) => { const r = over.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  /** Draws a box from a press on; `done(box, event)` gets it, or null when the pointer hardly moved. */
  const drawBox = (e, done) => {
    const from = inView(e);
    follow((m) => { const to = inView(m); if (drawn || Math.hypot(to[0] - from[0], to[1] - from[1]) > 3) { drawn = [...from, ...to]; drawOver(); } }, (m) => { const b = drawn; drawn = null; done(b, m); redraw(); });
  };
  /** Waits for a press, then draws a box. */
  const askBox = (says, done) => {
    const w = win();
    app.status(says);
    over.style.cursor = 'crosshair';
    const stop = () => { w.removeEventListener('pointerdown', press, true); w.removeEventListener('keydown', key, true); over.style.cursor = 'default'; app.status(''); };
    const press = (e) => { stop(); if (e.button !== 0 || e.target !== over) return; e.preventDefault(); e.stopPropagation(); drawBox(e, done); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } };
    w.addEventListener('pointerdown', press, true);
    w.addEventListener('keydown', key, true);
  };
  /** Whether a strip's shape on the picture and a box (pixels of the picture) share anything: no edge of either has one wholly on each side. */
  const meets = (s, [x0, y0, x1, y1]) => {
    const q = corners(placeOf(s));
    const b = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const apart = (p, o) => p.some((a, i) => { const c = p[(i + 1) % 4]; const n = [c[1] - a[1], a[0] - c[0]]; const along = (list) => list.map((v) => v[0] * n[0] + v[1] * n[1]); const [m, k] = [along(p), along(o)]; return Math.max(...m) < Math.min(...k) || Math.max(...k) < Math.min(...m); });
    return !apart(q, b) && !apart(b, q);
  };
  const pickBox = (b, e) => {
    const seq = openSequence(app.doc);
    if (!b) { if (!e.shiftKey && !e.ctrlKey) { selectStrips(seq, []); api.selectionChanged(); } return; }
    const ends = [[b[0], b[1]], [b[2], b[3]]].map(([x, y]) => [(x - box.x) / box.k, (y - box.y) / box.k]);
    const area_ = [Math.min(ends[0][0], ends[1][0]), Math.min(ends[0][1], ends[1][1]), Math.max(ends[0][0], ends[1][0]), Math.max(ends[0][1], ends[1][1])];
    const inside = visible().filter((s) => meets(s, area_));
    const list = e.ctrlKey ? seq.strips.filter((s) => s.sel && !inside.includes(s)) : e.shiftKey ? [...new Set([...seq.strips.filter((s) => s.sel), ...inside])] : inside;
    selectStrips(seq, list, { alone: true });
    api.selectionChanged();
  };
  const boxPick = () => askBox(t('Drag a box over pictures (Shift adds, Ctrl takes away)', '그림 위로 상자를 그리세요 (Shift 더하기, Ctrl 빼기)'), pickBox);
  /** Corners in pixels of the view, from its lower left, as shares of the picture within it. */
  const shares = (b) => { const [W, H] = fullSize(); const at_ = (v) => Math.max(0, Math.min(1, v)); const x = [b.xmin, b.xmax].map((v) => at_((v - box.x) / (W * box.k))); const y = [b.ymin, b.ymax].map((v) => at_(1 - (box.h - v - box.y) / (H * box.k))); return { xmin: Math.min(...x), xmax: Math.max(...x), ymin: Math.min(...y), ymax: Math.max(...y) }; };
  const border = () => askBox(t('Drag the part that shows the other frame', '다른 프레임을 보일 부분을 그리세요'), (b) => { if (b) app.op('sequencer.view_ghost_border', { xmin: Math.min(b[0], b[2]), xmax: Math.max(b[0], b[2]), ymin: box.h - Math.max(b[1], b[3]), ymax: box.h - Math.min(b[1], b[3]), wait_for_input: false }); });
  /** The mean colour of the pixels around a point of the picture (its own pixels, from the upper left): { x, y, rgba 0–1 }, or null outside. */
  const sampleAt = (x, y, size = 1) => {
    const [[w, hh], [W, H]] = [previewSize(), fullSize()];
    const { rgba } = picture(app.doc.frame);
    const [cx, cy] = [Math.floor((x * w) / W), Math.floor((y * hh) / H)];
    if (cx < 0 || cy < 0 || cx >= w || cy >= hh) return null;
    const half = Math.floor(size / 2);
    const sum = [0, 0, 0, 0];
    let n = 0;
    for (let j = Math.max(0, cy - half); j <= Math.min(hh - 1, cy + half); j++) for (let i = Math.max(0, cx - half); i <= Math.min(w - 1, cx + half); i++) { n++; for (let c = 0; c < 4; c++) sum[c] += rgba[(j * w + i) * 4 + c]; }
    return { x: Math.floor(x), y: Math.floor(y), rgba: sum.map((v) => v / n / 255) };
  };
  const toHsv = ([r, g, b]) => { const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)]; const d = hi - lo; const hue = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4; return [hue / 6, hi ? d / hi : 0, hi]; };
  const sampleText = (c) => {
    const { rgba: [r, g, b, a] } = c;
    const n = (v) => v.toFixed(3);
    return `X ${c.x}  Y ${c.y}   R ${n(r)}  G ${n(g)}  B ${n(b)}  A ${n(a)}   H ${toHsv([r, g, b]).map(n).join('  ').replace('  ', '  S ').replace(/  (?=[0-9.]+$)/, '  V ')}   L ${n(0.2126 * r + 0.7152 * g + 0.0722 * b)}`;
  };
  const drawSample = (g, r) => {
    g.font = '11px sans-serif';
    const text = sampleText(sampled);
    g.fillStyle = 'rgba(0,0,0,.75)'; g.fillRect(0, r.height - 22, r.width, 22);
    g.fillStyle = `rgb(${sampled.rgba.slice(0, 3).map((v) => Math.round(v * 255)).join(' ')})`; g.fillRect(6, r.height - 18, 22, 14);
    g.strokeStyle = '#888'; g.strokeRect(6, r.height - 18, 22, 14);
    g.fillStyle = '#fff'; g.fillText(text, 36, r.height - 7);
  };
  /** Shows the colour under the pointer until a press (which leaves it in the status bar) or Escape. */
  const sampler = (size = 1) => {
    const w = win();
    over.style.cursor = 'crosshair';
    const look = (e) => { sampled = e.target === over ? sampleAt(...toPicture(e), size) : null; drawOver(); };
    const end = () => { w.removeEventListener('pointermove', look, true); w.removeEventListener('pointerdown', press, true); w.removeEventListener('keydown', key, true); over.style.cursor = 'default'; sampled = null; drawOver(); };
    const press = (e) => { look(e); const c = sampled; e.preventDefault(); e.stopPropagation(); end(); if (c) { app.sampledColor = c; app.status(sampleText(c)); } };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } };
    w.addEventListener('pointermove', look, true);
    w.addEventListener('pointerdown', press, true);
    w.addEventListener('keydown', key, true);
    if (pointer) look(pointer);
  };

  // ─────────────── the pointer
  const pickAt = (p) => [...visible()].sort((a, b) => b.channel - a.channel).find((s) => holds(placeOf(s), p)) ?? null;
  over.addEventListener('pointermove', (e) => {
    pointer = e;
    if (modal || e.buttons) return;
    const hit = handleAt(e);
    over.style.cursor = writing() ? 'text' : hit ? (hit.kind === 'TURN' ? 'grab' : hit.kind === 'SCALE' ? 'nwse-resize' : 'pointer') : 'default';
  });
  over.addEventListener('pointerleave', () => { pointer = null; });
  over.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    const [pan0, zoom0] = [[...(state.previewZoom ? state.previewPan ?? [0, 0] : [0, 0])], box.k];
    if (e.button === 2 && e.shiftKey) { const [W, H] = fullSize(); const p = toPicture(e); app.op('sequencer.cursor_set', { location: [p[0] / W - 0.5, 0.5 - p[1] / H] }); over.addEventListener('contextmenu', (m) => m.preventDefault(), { once: true }); return; }
    if (flatNav(app, e, { pan: (dx, dy) => { state.previewZoom = zoom0; state.previewPan = [pan0[0] + dx, pan0[1] + dy]; redraw(); }, zoom: (dy) => { state.previewZoom = Math.max(0.05, Math.min(20, zoom0 * Math.exp(-dy * 0.01))); redraw(); } }) || e.button !== 0) return;
    over.focus({ preventScroll: true });
    if (state.display !== 'IMAGE') return;
    const p = toPicture(e);
    if (writing()) {
      const s = textStrip(app.doc);
      const place = placeOf(s);
      if (!holds({ ...place, rect: [place.rect[0] - 20, place.rect[1] - 20, place.rect[2] + 20, place.rect[3] + 20] }, p)) { startWriting(false); return; }
      settle();
      const l = textLayout(app.doc, s);
      const to = (m) => indexAt(l, ...place.back(...toPicture(m)));
      app.op('sequencer.text_cursor_set', { position: to(e), select_text: e.shiftKey });
      follow((m) => { placeCaret(to(m), true); redraw(); }, takeKeys);
      takeKeys();
      redraw();
      return;
    }
    const hit = handleAt(e);
    if (hit) { drag(e, hit.kind, [hit.s], hit.index); return; }
    const seq = openSequence(app.doc);
    // With Ctrl the strip whose origin is nearest is meant; pressed again there, the next one.
    if (e.ctrlKey) {
      const away = (q) => { const o = placeOf(q).origin; return Math.hypot(o[0] - p[0], o[1] - p[1]); };
      const near = visible().map((q) => [away(q), q]).filter(([d]) => d * box.k < 30).sort((a, b) => a[0] - b[0] || b[1].channel - a[1].channel).map(([, q]) => q);
      if (near.length) { const i = near.findIndex((q) => q.id === seq.active && q.sel); selectStrips(seq, [near[(i + 1) % near.length]], { alone: true, toggle: e.shiftKey }); api.selectionChanged(); return; }
    }
    const s = pickAt(p);
    if (!s) { drawBox(e, pickBox); return; }
    if (e.shiftKey) { selectStrips(seq, [s], { toggle: true, alone: true }); api.selectionChanged(); return; }
    // One of several picked strips stays with them while they are dragged; a plain click leaves only it.
    const alone = () => { selectStrips(seq, [s], { alone: true }); api.selectionChanged(); };
    if (s.sel) { seq.active = s.id; api.selectionChanged(); } else alone();
    if (!s.lock) drag(e, 'MOVE', movable(), 0, alone);
  });
  over.addEventListener('dblclick', (e) => { const s = pickAt(toPicture(e)); if (s?.type === 'TEXT') { selectStrips(openSequence(app.doc), [s], { alone: true }); api.selectionChanged(); if (startWriting(true)) app.op('sequencer.text_cursor_set', { position: indexAt(textLayout(app.doc, s), ...placeOf(s).back(...toPicture(e))) }); } });
  over.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = flatWheel(app, e);
    if (!w) return;
    const r = over.getBoundingClientRect();
    const [mx, my] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
    const pan = state.previewZoom ? state.previewPan ?? [0, 0] : [0, 0];
    if (w.zoom) { const next = Math.max(0.05, Math.min(20, box.k * w.zoom)); const k = next / box.k; state.previewZoom = next; state.previewPan = [mx - (mx - pan[0]) * k, my - (my - pan[1]) * k]; } else { state.previewZoom = box.k; state.previewPan = [pan[0] + (w.dx || 0), pan[1] + (w.dy || 0)]; }
    redraw();
  }, { passive: false });
  over.addEventListener('contextmenu', (e) => { e.preventDefault(); api.previewMenu(e); });
  const flat = createFlatView(app, over, {
    host: view, uniform: true, unit: () => [1, 1], all: () => { delete state.previewZoom; delete state.previewPan; redraw(); },
    get: () => { layout(); return { x0: -box.x / box.k, x1: (box.w - box.x) / box.k, y0: (box.y - box.h) / box.k, y1: box.y / box.k }; },
    set: (r) => { const [w, hh] = fullSize(); const k = Math.max(0.05, Math.min(20, box.w / (r.x1 - r.x0))); state.previewZoom = k; state.previewPan = [(w / 2 - (r.x0 + r.x1) / 2) * k, (hh / 2 + (r.y0 + r.y1) / 2) * k]; redraw(); },
    content: () => { const [w, hh] = fullSize(); return { x0: 0, x1: w, y0: -hh, y1: 0 }; },
  });

  return {
    flat,
    canvas, over, draw, drawOver, previewSize, fullSize, sourceSize, placeOf, picture,
    write: startWriting, writing, settle, syncWriting, takeKeys, modal: () => Boolean(modal), box: boxPick, border, shares, sampler, sampleAt, sampleText, region: () => ({ ...box }),
    get cropping() { return cropping; },
    crop(on = !cropping) { const s = api.selected(); if (on && s && !WHOLE.has(s.type)) modernize(s); cropping = on; redraw(); },
    under: () => pointer !== null,
    fit() { state.previewZoom = 0; state.previewPan = [0, 0]; redraw(); },
    tool,
    cached: () => held,
    cacheSays: () => t(`${held.size} frames, ${(bytes / 1048576).toFixed(0)} MB`, `${held.size} 프레임, ${(bytes / 1048576).toFixed(0)} MB`),
    clearCache() { ahead = 0; held.clear(); bytes = 0; texts = null; },
    stale() { heldFor = -1; },
    dispose() { flat.dispose(); clearInterval(blink); ahead = 0; },
  };
}
