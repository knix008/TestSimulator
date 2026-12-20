// The Video Sequence Editor: a preview above, strips on channels below. Images, text, scenes and movies become pictures here,
// where the screen is; how they combine is core/sequencer.js.
import { createStrip, addStrip, addTransition, compositeFrame, cutStrip, isTransition, makeMeta, metaFrame, moveStrip, separateMeta, sequenceEnd, showingAt, stripEnd, switchCamera, STRIP_BLENDS, WIPES } from '../../core/sequencer.js';
import { STRIP_MODIFIERS, createStripModifier } from '../../core/stripfx.js';
import { curveWidget } from '../curvewidget.js';
import { sequenceAudio, soundShape } from '../sound.js';
import { createVideoWriter } from '../video.js';
import { getObject, newId, serialize, deserialize } from '../../core/doc.js';
import { SCENE_FIELDS, ensureScenes } from '../../core/scenes.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, propName, t } from '../i18n.js';
import { menuTitle, openMenu } from '../menus.js';
import { button, colorField, numField, select, textField, toggle, sidePanel } from '../widgets.js';
import { renderRealtime } from '../render.js';
import { flatNav, flatWheel } from '../flatnav.js';

const COLORS = { COLOR: '#8a8f3c', IMAGE: '#8c5aa8', TEXT: '#5a8fa8', SCENE: '#4f8a55', MOVIE: '#4f6aa8', SOUND: '#3f9e93', ADJUSTMENT: '#6a7a8a', META: '#7d6a4f', MULTICAM: '#4f7d78', CROSS: '#a86a4f', GAMMA_CROSS: '#b5743f', WIPE: '#a84f6a' };
const ROW = 24;
const RULER = 20;

/** A separate document holding just one scene, so it can be rendered without touching the current one. */
export function sceneDocument(doc, sceneId) {
  ensureScenes(doc);
  const copy = deserialize(serialize(doc));
  const target = copy.scenes.find((s) => s.id === sceneId);
  if (target?.state) Object.assign(copy, target.state);
  for (const key of SCENE_FIELDS) if (copy[key] === undefined) copy[key] = doc[key];
  return copy;
}

const pictureCache = new Map();
const cached = (key, make) => {
  if (!pictureCache.has(key)) {
    if (pictureCache.size > 48) pictureCache.delete(pictureCache.keys().next().value);
    pictureCache.set(key, make());
  }
  return pictureCache.get(key);
};

function textPicture(strip, width, height) {
  return cached(`text|${strip.text}|${strip.size}|${strip.color}|${width}|${height}`, () => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const g = c.getContext('2d');
    g.font = `600 ${Math.max(6, Math.round(height * (strip.size ?? 0.1)))}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = `rgb(${strip.color.map((x) => Math.round(x * 255)).join(',')})`;
    g.fillText(strip.text ?? '', width / 2, height / 2);
    return { width, height, rgba: g.getImageData(0, 0, width, height).data };
  });
}

const videoElements = new Map();
function moviePicture(app, strip, frame, width, height) {
  const clip = app.doc.clips?.find((c) => c.id === strip.clip);
  if (!clip) return null;
  const canvasKey = `movie|${clip.id}|${frame}|${width}`;
  if (pictureCache.has(canvasKey)) return pictureCache.get(canvasKey);
  if (clip.kind === 'IMAGES') {
    const entry = clip.frames[Math.max(0, Math.min(clip.frames.length - 1, frame))];
    return cached(`image|${clip.id}|${frame}`, () => {
      const picture = { width: clip.width, height: clip.height, rgba: new Uint8ClampedArray(clip.width * clip.height * 4) };
      const image = new Image();
      picture.ready = new Promise((resolve) => { image.addEventListener('load', resolve); image.addEventListener('error', resolve); });
      image.onload = () => { const c = document.createElement('canvas'); c.width = clip.width; c.height = clip.height; const g = c.getContext('2d'); g.drawImage(image, 0, 0); picture.rgba = g.getImageData(0, 0, clip.width, clip.height).data; app.invalidate(); };
      image.src = entry.dataUrl;
      return picture;
    });
  }
  let video = videoElements.get(clip.id);
  if (!video) {
    video = document.createElement('video');
    video.src = clip.dataUrl;
    video.muted = true;
    videoElements.set(clip.id, video);
  }
  const time = frame / (clip.fps || 24);
  const hold = cached(`moviehold|${clip.id}`, () => ({ width: 2, height: 2, rgba: new Uint8ClampedArray(16) }));
  if (video.readyState < 1) { hold.ready = new Promise((resolve) => { video.addEventListener('loadedmetadata', resolve, { once: true }); video.addEventListener('error', resolve, { once: true }); }).then(() => moviePicture(app, strip, frame, width, height)?.ready); return hold; }
  if (hold.time !== time) {
    hold.time = time;
    // A seek to where it already is tells nothing, so it goes a hair further.
    video.currentTime = Math.min(time, video.duration || time) + (Math.abs(video.currentTime - time) < 1e-4 ? 1e-3 : 0);
    let done;
    hold.ready = new Promise((resolve) => { done = resolve; });
    video.onseeked = () => {
      const c = document.createElement('canvas');
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      const g = c.getContext('2d');
      g.drawImage(video, 0, 0);
      hold.width = c.width;
      hold.height = c.height;
      hold.rgba = g.getImageData(0, 0, c.width, c.height).data;
      done();
      app.invalidate();
    };
  }
  return hold;
}

export function createSequencer(app, el, area) {
  const state = area.state ??= { offset: 0, zoom: 8, scroll: 0, selected: null, split: 0.55 };
  const preview = h('canvas', { className: 'seq-preview', dataset: { testid: 'seq-preview' } });
  const timeline = h('canvas', { className: 'seq-timeline', tabIndex: 0, dataset: { testid: 'seq-timeline' } });
  const props = h('div', { className: 'seq-props', dataset: { testid: 'seq-props' } });
  const root = h('div', { className: 'sequencer', dataset: { testid: 'sequencer' } }, h('div', { className: 'seq-top' }, h('div', { className: 'seq-view' }, preview), sidePanel({ id: 'seq-props', side: 'right', icon: 'ed-properties', title: () => t('Strip', '스트립'), body: props, store: state, onChange: () => app.invalidate() })), timeline);
  el.append(root);
  const rootSeq = () => { const d = app.doc; d.sequence ??= { strips: [], channels: 8 }; return d.sequence; };
  /** The meta strips opened, outermost first: the timeline shows what the last one holds. */
  const opened = () => {
    const path = [];
    let at = rootSeq();
    for (const id of state.inside ?? []) { const s = at.strips.find((x) => x.id === id && x.type === 'META'); if (!s) break; path.push(s); at = s; }
    return path;
  };
  const seq = () => opened().at(-1) ?? rootSeq();
  /** The playhead in the time of what is shown, and back. */
  const now = () => opened().reduce((f, s) => metaFrame(s, f), app.doc.frame);
  const goTo = (frame) => app.setFrame(Math.round(opened().reduceRight((f, s) => (f - (s.origin ?? 0) - (s.offset ?? 0)) / (s.speed ?? 1) + s.start, frame)));
  const picked = () => { const ids = new Set([state.selected, ...(state.also ?? [])]); return seq().strips.filter((s) => ids.has(s.id)); };
  const selected = () => seq().strips.find((s) => s.id === state.selected) ?? null;
  let dirty = true;
  const redraw = () => { dirty = true; app.requestFrame(); };

  const provider = (strip, frame, width, height) => {
    if (strip.type === 'IMAGE') { const e = app.imageCache?.()[strip.image]; return e ? { width: e.width, height: e.height, rgba: e.rgba } : null; }
    if (strip.type === 'TEXT') return textPicture(strip, width, height);
    if (strip.type === 'MOVIE') return moviePicture(app, strip, frame, width, height);
    if (strip.type === 'SCENE') {
      return cached(`scene|${strip.scene}|${strip.start + frame}|${app.doc._rev}|${width}`, () => {
        const other = strip.scene ? sceneDocument(app.doc, strip.scene) : deserialize(serialize(app.doc));
        other.frame = strip.start + frame;
        other.render = { ...other.render, width, height, percent: 100, engine: 'REALTIME', freestyle: { enabled: false } };
        other.compositorEnabled = false;
        if (!getObject(other, other.activeCamera)) return null;
        const r = renderRealtime(other, app.imageCache?.() ?? {});
        return { width: r.width, height: r.height, rgba: r.display };
      });
    }
    return null;
  };

  const previewSize = () => {
    const r = app.doc.render;
    const w = Math.max(16, Math.round((r.width * r.percent) / 100));
    const hh = Math.max(16, Math.round((r.height * r.percent) / 100));
    const cap = Math.min(1, 640 / w);
    return [Math.round(w * cap), Math.round(hh * cap)];
  };
  const drawPreview = () => {
    const [w, hh] = previewSize();
    if (preview.width !== w || preview.height !== hh) { preview.width = w; preview.height = hh; }
    const data = compositeFrame(rootSeq(), app.doc.frame, w, hh, provider);
    preview.getContext('2d').putImageData(new ImageData(data, w, hh), 0, 0);
  };

  const toX = (frame) => (frame - state.scroll) * state.zoom;
  const toFrame = (x) => Math.round(x / state.zoom + state.scroll);
  const toChannel = (y, H) => Math.max(1, Math.floor((H - y) / ROW) + 1);
  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
  const drawTimeline = () => {
    const r = timeline.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (timeline.width !== Math.round(r.width * dpr) || timeline.height !== Math.round(r.height * dpr)) { timeline.width = Math.round(r.width * dpr); timeline.height = Math.round(r.height * dpr); }
    const g = timeline.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [W, H] = [r.width, r.height];
    g.fillStyle = css('--panel') || '#2b2b2b';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = css('--line') || '#444';
    g.lineWidth = 1;
    g.font = '11px sans-serif';
    for (let c = 0; c * ROW < H - RULER; c++) { const y = H - c * ROW + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    const stepFrames = Math.max(1, [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000].find((s) => s * state.zoom > 56) ?? 1000);
    g.fillStyle = css('--muted') || '#999';
    for (let f = Math.ceil(state.scroll / stepFrames) * stepFrames; toX(f) < W; f += stepFrames) { g.fillRect(toX(f), 0, 1, RULER); g.fillText(String(f), toX(f) + 3, 13); }
    for (const s of seq().strips) {
      const [x, y, w] = [toX(s.start), H - s.channel * ROW + 1, s.length * state.zoom];
      if (x + w < 0 || x > W || y < RULER - ROW) continue;
      g.globalAlpha = s.mute ? 0.4 : 1;
      g.fillStyle = COLORS[s.type];
      g.fillRect(x, y, w, ROW - 2);
      if (s.type === 'SOUND' || s.type === 'MOVIE') {
        const shape = soundShape(app.doc, s.clip, redraw);
        const fps = app.doc.fps || 24;
        g.fillStyle = 'rgba(255,255,255,0.35)';
        if (shape) for (let px = Math.max(0, Math.floor(x)); px < Math.min(W, x + w); px++) {
          const at = (p) => Math.floor((((p - x) / state.zoom) * (s.speed ?? 1) + (s.offset ?? 0)) / fps * 100);
          let loud = 0;
          for (let k = at(px); k <= Math.max(at(px), at(px + 1) - 1); k++) loud = Math.max(loud, shape[k] ?? 0);
          const tall = Math.min(1, loud * (s.volume ?? 1)) * (ROW - 4);
          g.fillRect(px, y + ROW - 3 - tall, 1, tall);
        }
      }
      g.globalAlpha = 1;
      if (s.id === state.selected || state.also?.includes(s.id)) { g.strokeStyle = css('--accent') || '#ef8b3c'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, ROW - 4); g.lineWidth = 1; g.strokeStyle = css('--line') || '#444'; }
      g.fillStyle = '#fff';
      g.save();
      g.beginPath();
      g.rect(x, y, w, ROW - 2);
      g.clip();
      g.fillText(`${s.name} | ${s.length}`, x + 5, y + 15);
      g.restore();
    }
    const px = toX(now());
    g.fillStyle = css('--accent') || '#ef8b3c';
    g.fillRect(px, 0, 1.5, H);
    g.fillRect(px - 12, 2, 26, 15);
    g.fillStyle = '#fff';
    g.fillText(String(now()), px - 9, 13);
    // What lies outside the open meta strip's own part is not seen outside.
    const meta = opened().at(-1);
    if (meta) { const from = metaFrame(meta, meta.start); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, RULER, Math.max(0, toX(from)), H); g.fillRect(toX(from + meta.length * (meta.speed ?? 1)), RULER, W, H); }
  };

  const hit = (e) => {
    const r = timeline.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    const strip = seq().strips.find((s) => { const [sx, sy, w] = [toX(s.start), r.height - s.channel * ROW + 1, s.length * state.zoom]; return x >= sx && x <= sx + w && y >= sy && y <= sy + ROW - 2; });
    return { strip, x, y, H: r.height };
  };
  timeline.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    timeline.focus({ preventScroll: true });
    const [scroll0, zoom0] = [state.scroll, state.zoom];
    if (flatNav(app, e, { pan: (dx) => { state.scroll = scroll0 - dx / state.zoom; redraw(); }, zoom: (dy) => zoomTo(zoom0 * Math.exp(-dy * 0.01), e.clientX - timeline.getBoundingClientRect().left) }) || e.button !== 0) return;
    const win = timeline.ownerDocument.defaultView;
    const at = hit(e);
    if (at.y < RULER || !at.strip) {
      if (at.y >= RULER) { state.selected = null; state.also = []; }
      const scrub = (m) => { const r = timeline.getBoundingClientRect(); goTo(toFrame(m.clientX - r.left)); };
      scrub(e);
      const up = () => { win.removeEventListener('pointermove', scrub); win.removeEventListener('pointerup', up); };
      win.addEventListener('pointermove', scrub);
      win.addEventListener('pointerup', up);
      syncProps();
      return;
    }
    if (e.shiftKey) {
      const ids = picked().map((s) => s.id);
      state.also = ids.includes(at.strip.id) ? ids.filter((id) => id !== at.strip.id) : ids;
      state.selected = ids.includes(at.strip.id) ? state.also[0] ?? null : at.strip.id;
      syncProps();
      redraw();
      return;
    }
    state.also = [];
    state.selected = at.strip.id;
    syncProps();
    redraw();
    const strip = at.strip;
    const [start, channel] = [strip.start, strip.channel];
    let moved = false;
    const move = (m) => {
      const df = Math.round((m.clientX - e.clientX) / state.zoom);
      const dc = -Math.round((m.clientY - e.clientY) / ROW);
      if (!df && !dc && !moved) return;
      moved = true;
      moveStrip(seq(), strip, start + df, channel + dc);
      app.touch();
      redraw();
    };
    const up = () => {
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      if (moved) app.commit(t('Move Strip', '스트립 이동'));
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  });
  timeline.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = flatWheel(app, e);
    if (!w) return;
    if (w.zoom) zoomTo(state.zoom * w.zoom, e.clientX - timeline.getBoundingClientRect().left);
    else { state.scroll -= (w.dx || w.dy) / state.zoom; redraw(); }
  }, { passive: false });
  const zoomTo = (zoom, x) => {
    const before = x / state.zoom + state.scroll;
    state.zoom = Math.max(0.5, Math.min(60, zoom));
    state.scroll = before - x / state.zoom;
    redraw();
  };
  const add = (type, init = {}) => {
    const strip = createStrip(type, { start: now(), channel: 1, ...init });
    try { addStrip(seq(), strip); } catch (error) { app.status(error.message, true); return null; }
    state.selected = strip.id;
    app.commit(t('Add Strip', '스트립 추가'));
    syncProps();
    redraw();
    return strip;
  };
  const addMenu = () => [
    { label: t('Color', '색'), testid: 'seq-add-COLOR', onClick: () => add('COLOR') },
    { label: t('Text', '텍스트'), testid: 'seq-add-TEXT', onClick: () => add('TEXT', { color: [1, 1, 1], channel: 2 }) },
    { label: t('Adjustment Layer', '조정 레이어'), testid: 'seq-add-ADJUSTMENT', onClick: () => add('ADJUSTMENT', { channel: 4, modifiers: [createStripModifier('BRIGHT_CONTRAST')] }) },
    { label: t('Multicam', '멀티캠'), testid: 'seq-add-MULTICAM', onClick: () => add('MULTICAM', { name: 'Multicam', channel: Math.min(seq().channels ?? 8, Math.max(0, ...seq().strips.map((s) => s.channel)) + 1), length: Math.max(25, sequenceEnd(seq()) - now() + 1), source: 1 }) },
    { label: t('Image', '이미지'), disabled: !app.doc.images.length, items: app.doc.images.map((i) => ({ label: i.name, testid: `seq-add-image-${i.name}`, onClick: () => add('IMAGE', { name: i.name, image: i.id }) })) },
    { label: t('Scene', '장면'), testid: 'seq-add-scene', items: (app.doc.scenes ?? []).map((s) => ({ label: s.name, testid: `seq-add-scene-${s.name}`, onClick: () => add('SCENE', { name: s.name, scene: s.id }) })) },
    { label: t('Movie Clip', '동영상 클립'), disabled: !app.doc.clips?.length, items: (app.doc.clips ?? []).map((c) => ({ label: c.name, onClick: () => add('MOVIE', { name: c.name, clip: c.id, length: c.kind === 'IMAGES' ? c.frames.length : c.length ?? 100 }) })) },
    { label: t('Sound...', '소리...'), testid: 'seq-add-sound', onClick: () => app.op('sequencer.sound_add') },
  ];
  const removeSelected = () => {
    const gone = new Set(picked().map((s) => s.id));
    if (!gone.size) return;
    seq().strips = seq().strips.filter((x) => !gone.has(x.id) && !gone.has(x.a) && !gone.has(x.b));
    state.selected = null;
    state.also = [];
    app.commit(t('Delete Strip', '스트립 삭제'));
    syncProps();
    redraw();
  };
  const cut = () => {
    const s = selected() ?? seq().strips.find((x) => now() > x.start && now() < stripEnd(x));
    if (!s) return;
    const right = cutStrip(seq(), s, now());
    if (!right) { app.status(t('The playhead is not inside the strip', '재생 헤드가 스트립 안에 없습니다')); return; }
    state.selected = right.id;
    app.commit(t('Cut Strip', '스트립 자르기'));
    syncProps();
    redraw();
  };
  const metaMake = () => {
    const meta = makeMeta(seq(), picked().map((s) => s.id));
    if (!meta) { app.status(picked().length ? t('Take both strips of a transition along', '전환으로 이어진 두 스트립을 함께 선택하세요') : t('Select strips (Shift-click for more)', '스트립을 선택하세요 (Shift+클릭으로 여러 개)'), true); return; }
    state.selected = meta.id; state.also = [];
    app.commit(t('Make Meta Strip', '메타 스트립 만들기'));
    syncProps(); redraw();
  };
  const metaSeparate = () => {
    const meta = selected();
    if (meta?.type !== 'META') { app.status(t('Select a meta strip', '메타 스트립을 선택하세요'), true); return; }
    const out = separateMeta(seq(), meta);
    state.selected = out[0]?.id ?? null; state.also = out.slice(1).map((s) => s.id);
    app.commit(t('Separate Meta Strip', '메타 스트립 풀기'));
    syncProps(); redraw();
  };
  /** Goes into the selected meta strip, or back out of the open one. */
  const metaToggle = () => {
    const meta = selected();
    if (meta?.type === 'META') { state.inside = [...opened().map((s) => s.id), meta.id]; state.selected = null; } else if (opened().length) { const path = opened().map((s) => s.id); state.selected = path.pop(); state.inside = path; } else { app.status(t('Select a meta strip', '메타 스트립을 선택하세요'), true); return; }
    state.also = [];
    // Show the part that counts.
    const at = now();
    if (toX(at) < 0 || toX(at) > timeline.clientWidth) state.scroll = Math.max(0, at - 5);
    syncProps(); redraw();
  };
  const stripMenu = () => [
    { label: t('Cut at the playhead', '재생 헤드에서 자르기'), icon: 'tool-knife', shortcut: 'K', onClick: cut },
    { label: t('Make Meta Strip', '메타 스트립 만들기'), icon: 'join', shortcut: 'Ctrl+G', disabled: !picked().length, testid: 'seq-meta-make', onClick: metaMake },
    { label: t('Separate Meta Strip', '메타 스트립 풀기'), icon: 'restore', shortcut: 'Ctrl+Alt+G', disabled: selected()?.type !== 'META', testid: 'seq-meta-separate', onClick: metaSeparate },
    { label: opened().length && selected()?.type !== 'META' ? t('Leave the Meta Strip', '메타 스트립에서 나가기') : t('Open the Meta Strip', '메타 스트립 열기'), icon: 'import', shortcut: 'Tab', disabled: !opened().length && selected()?.type !== 'META', testid: 'seq-meta-toggle', onClick: metaToggle },
    { label: t('Delete', '삭제'), icon: 'delete', shortcut: 'X', disabled: !picked().length, onClick: removeSelected },
  ];
  timeline.addEventListener('dblclick', (e) => { const at = hit(e); if (at.strip?.type === 'META') { state.selected = at.strip.id; metaToggle(); } });
  /** With a multicam strip selected, a number from the playhead on is the channel it shows. */
  const cameraTo = (n) => {
    const s = selected();
    if (s?.type !== 'MULTICAM') return false;
    const at = now();
    // Playing on, the part after the last cut is the one to cut next.
    const part = seq().strips.find((x) => x.type === 'MULTICAM' && x.channel === s.channel && at >= x.start && at < stripEnd(x));
    const made = part && switchCamera(seq(), part, at, n);
    if (!made) { app.status(t('The playhead is not inside the strip', '재생 헤드가 스트립 안에 없습니다')); return true; }
    state.selected = made.id;
    app.commit(t('Switch Camera', '카메라 바꾸기'));
    syncProps(); redraw();
    return true;
  };
  const transition = (type) => {
    const s = selected();
    const other = s && seq().strips.find((x) => x !== s && !isTransition(x) && x.type !== 'SOUND' && x.start < stripEnd(s) && s.start < stripEnd(x));
    if (!s || !other) { app.status(t('Select a strip that overlaps another in time', '다른 스트립과 시간이 겹치는 스트립을 선택하세요'), true); return; }
    const made = addTransition(seq(), other.start <= s.start ? other : s, other.start <= s.start ? s : other, type);
    if (made) { state.selected = made.id; app.commit(t('Add Transition', '전환 추가')); syncProps(); redraw(); }
  };
  timeline.addEventListener('contextmenu', (e) => { e.preventDefault(); const at = hit(e); if (at.strip && !picked().includes(at.strip)) { state.selected = at.strip.id; state.also = []; syncProps(); redraw(); } openMenu(at.strip ? stripMenu() : addMenu(), e.clientX, e.clientY); });

  const syncProps = () => {
    const s = selected();
    if (!s) { props.replaceChildren(h('div', { className: 'note-line' }, t('Select a strip', '스트립을 선택하세요'))); return; }
    const change = (key, label) => (v, final = true) => { s[key] = v; app.changed(label, final); redraw(); };
    const row = (label, control) => h('div', { className: 'prop-row' }, h('span', { className: 'prop-label' }, label), control);
    const fields = [
      row(t('Name', '이름'), textField({ value: s.name, onChange: change('name', 'Name') })),
      row(t('Start', '시작'), numField({ value: s.start, int: true, step: 1, testid: 'seq-start', onChange: (v, f) => { moveStrip(seq(), s, v); app.changed('Move Strip', f); redraw(); } })),
      row(t('Length', '길이'), numField({ value: s.length, int: true, step: 1, min: 1, testid: 'seq-length', onChange: change('length', 'Length') })),
      row(t('Channel', '채널'), numField({ value: s.channel, int: true, step: 1, min: 1, max: 8, onChange: (v, f) => { moveStrip(seq(), s, s.start, v); app.changed('Move Strip', f); redraw(); } })),
    ];
    const number = (key, label, fallback, extra = {}) => row(label, numField({ value: s[key] ?? fallback, step: 0.05, testid: `seq-${key}`, onChange: change(key, label), ...extra }));
    if (!isTransition(s)) {
      fields.push(number('fadeIn', t('Fade In', '서서히 나타남'), 0, { int: true, step: 1, min: 0 }), number('fadeOut', t('Fade Out', '서서히 사라짐'), 0, { int: true, step: 1, min: 0 }));
    }
    if (s.type === 'META') fields.push(number('speed', t('Speed', '속도'), 1, { min: 0.01, max: 100 }), number('volume', t('Volume', '음량'), 1, { min: 0, max: 10 }), button(t('Open (Tab)', '열기 (Tab)'), metaToggle, { icon: 'import', testid: 'seq-meta-open' }));
    if (s.type === 'SOUND' || s.type === 'MOVIE') fields.push(number('speed', t('Speed', '속도'), 1, { min: 0.01, max: 100 }), number('volume', t('Volume', '음량'), 1, { min: 0, max: 10 }), number('pan', t('Pan (-1 left, 1 right)', '좌우 (-1 왼쪽, 1 오른쪽)'), 0, { min: -1, max: 1 }));
    if (s.type === 'WIPE') fields.push(row(t('Shape', '모양'), select({ value: s.wipe ?? 'SINGLE', options: WIPES, testid: 'seq-wipe-kind', onChange: change('wipe', 'Wipe') })), number('angle', t('Angle', '각도'), 0, { step: 5 }), number('soft', t('Soft Edge', '부드러운 가장자리'), 0, { min: 0, max: 1 }));
    if (s.type === 'MULTICAM') fields.push(number('source', t('Show Channel', '보여 줄 채널'), 1, { int: true, step: 1, min: 1, max: seq().channels ?? 8 }), h('div', { className: 'note-line' }, t('Press 1 to 9 while it plays or stands: from the playhead on it shows that channel.', '재생 중이나 멈춘 채로 1~9 를 누르면 재생 헤드부터 그 채널을 보여 줍니다.')));
    if (s.type === 'ADJUSTMENT') fields.push(number('opacity', t('Opacity', '불투명도'), 1, { min: 0, max: 1 }));
    if (s.type !== 'SOUND' && s.type !== 'ADJUSTMENT' && !isTransition(s)) {
      fields.push(row(t('Opacity', '불투명도'), numField({ value: s.opacity, step: 0.05, min: 0, max: 1, testid: 'seq-opacity', onChange: change('opacity', 'Opacity') })));
      fields.push(row(t('Blend', '혼합'), select({ value: s.blend, options: STRIP_BLENDS, testid: 'seq-blend', onChange: change('blend', 'Blend') })));
      fields.push(row('X', numField({ value: s.x, step: 0.01, onChange: change('x', 'Position') })));
      fields.push(row('Y', numField({ value: s.y, step: 0.01, onChange: change('y', 'Position') })));
      fields.push(row(t('Scale', '크기'), numField({ value: s.scale, step: 0.05, min: 0.01, onChange: change('scale', 'Scale') })));
      fields.push(number('rotation', t('Rotation', '회전'), 0, { step: 1 }));
      fields.push(toggle({ value: Boolean(s.flipX), label: t('Mirror X', '좌우 뒤집기'), testid: 'seq-flipX', onChange: change('flipX', 'Flip') }), toggle({ value: Boolean(s.flipY), label: t('Mirror Y', '상하 뒤집기'), testid: 'seq-flipY', onChange: change('flipY', 'Flip') }));
      [t('Crop Left', '왼쪽 자르기'), t('Crop Right', '오른쪽 자르기'), t('Crop Top', '위 자르기'), t('Crop Bottom', '아래 자르기')].forEach((label, i) => fields.push(row(label, numField({ value: s.crop?.[i] ?? 0, step: 0.01, min: 0, max: 1, testid: `seq-crop-${i}`, onChange: (v, f) => { (s.crop ??= [0, 0, 0, 0])[i] = v; app.changed('Crop', f); redraw(); } }))));
    }
    if (s.type === 'COLOR' || s.type === 'TEXT') fields.push(row(t('Color', '색'), colorField({ value: s.color, onChange: change('color', 'Color') })));
    if (s.type === 'TEXT') {
      fields.push(row(t('Text', '내용'), textField({ value: s.text, testid: 'seq-text', onChange: change('text', 'Text') })));
      fields.push(row(t('Size', '크기'), numField({ value: s.size, step: 0.01, min: 0.01, onChange: change('size', 'Size') })));
    }
    if (s.type !== 'SOUND' && !isTransition(s)) {
      const stack = (s.modifiers ??= []);
      const commit = (label) => { app.changed(label, true); syncProps(); redraw(); };
      stack.forEach((m, i) => {
        const spec = STRIP_MODIFIERS[m.type];
        const tool = (name, title, on, testid) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick: on }, icon(name, 12));
        fields.push(h('div', { className: 'seq-mod', dataset: { testid: `seq-mod-${i}` } },
          h('div', { className: 'seq-mod-head' }, h('strong', null, nameOf(spec)), h('span', { className: 'hdr-fill' }),
            tool(m.mute ? 'eye-off' : 'eye', t('Show or hide', '켜기·끄기'), () => { m.mute = !m.mute; commit('Strip Modifier'); }, `seq-mod-mute-${i}`),
            tool('up', t('Move up', '위로'), () => { if (i) { stack.splice(i - 1, 0, stack.splice(i, 1)[0]); commit('Strip Modifier'); } }, `seq-mod-up-${i}`),
            tool('delete', t('Remove', '제거'), () => { stack.splice(i, 1); commit('Remove Strip Modifier'); }, `seq-mod-remove-${i}`)),
          spec.curves ? curveWidget({ id: `${s.id}-${i}`, type: 'strip', values: m }, (f) => { app.changed('Strip Modifier', f); redraw(); })
            : Object.entries(spec.props).map(([key, p]) => row(propName(key), p.color ? colorField({ value: m[key], onChange: (v, f) => { m[key] = v; app.changed('Strip Modifier', f); redraw(); } })
              : numField({ value: m[key], step: p.step, min: p.min, max: p.max, testid: `seq-mod-${i}-${key}`, onChange: (v, f) => { m[key] = v; app.changed('Strip Modifier', f); redraw(); } })))));
      });
      fields.push(button(t('Add Modifier', '모디파이어 추가'), (e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(Object.entries(STRIP_MODIFIERS).map(([type, spec]) => ({ label: nameOf(spec), testid: `seq-mod-add-${type}`, onClick: () => { stack.push(createStripModifier(type)); commit('Add Strip Modifier'); } })), r.left, r.bottom); }, { icon: 'add', testid: 'seq-mod-add' }));
    }
    fields.push(button(t('Mute', '음소거·숨김'), () => { s.mute = !s.mute; app.changed('Mute', true); redraw(); }, { className: s.mute ? 'primary' : '', testid: 'seq-mute' }));
    props.replaceChildren(...fields);
  };
  syncProps();

  /** The whole sequence at the render size, frame by frame, with its sound. Null when it was stopped. */
  const exportVideo = async ({ onProgress = () => {}, isCancelled = () => false } = {}) => {
    const r = app.doc.render;
    const [w, hh] = [r.width, r.height].map((x) => Math.max(16, Math.round((x * r.percent) / 100)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const g = c.getContext('2d');
    const fps = app.doc.fps || 24;
    const end = sequenceEnd(rootSeq());
    const start = rootSeq().strips.reduce((m, s) => Math.min(m, s.start), end);
    const writer = await createVideoWriter({ width: w, height: hh, fps, format: r.movieFormat === 'AVI' ? 'AVI' : 'MP4' });
    for (let f = start; f <= end; f++) {
      if (isCancelled()) return null;
      // A movie's frame is there only after its seek.
      for (const [s, own] of showingAt(rootSeq(), f)) if (s.type === 'MOVIE') await provider(s, own, w, hh)?.ready;
      g.putImageData(new ImageData(compositeFrame(rootSeq(), f, w, hh, provider), w, hh), 0, 0);
      await writer.add(c);
      onProgress((f - start + 1) / (end - start + 1), t(`Frame ${f}`, `프레임 ${f}`));
    }
    onProgress(1, t('Writing the video file', '영상 파일 쓰는 중'));
    return writer.finish(await sequenceAudio(app.doc, start, end));
  };
  app.exportSequenceVideo = exportVideo;

  const ro = new ResizeObserver(redraw);
  ro.observe(timeline);
  return {
    update() { syncProps(); redraw(); },
    frame() { if (dirty || app.playing) { dirty = false; drawTimeline(); drawPreview(); } },
    header(hdr) {
      hdr.append(
        menuTitle(t('Add', '추가'), addMenu, 'menu-seq-add'),
        menuTitle(t('Strip', '스트립'), stripMenu, 'menu-seq-strip'),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Cut at the playhead (K)', '재생 헤드에서 자르기 (K)'), dataset: { testid: 'seq-cut' }, onClick: cut }, icon('tool-knife', 13)),
        h('button', { type: 'button', className: 'hdr-btn', title: t('Delete the strip (X)', '스트립 삭제 (X)'), dataset: { testid: 'seq-delete' }, onClick: removeSelected }, icon('delete', 13)),
        button(t('Cross', '크로스'), () => transition('CROSS'), { testid: 'seq-cross' }),
        button(t('Gamma Cross', '감마 크로스'), () => transition('GAMMA_CROSS'), { testid: 'seq-gamma-cross' }),
        button(t('Wipe', '와이프'), () => transition('WIPE'), { testid: 'seq-wipe' }),
        h('span', { className: 'hdr-fill' }),
        button(t('Export Video', '동영상 내보내기'), () => app.op('sequencer.export_video'), { testid: 'seq-export', icon: 'export' }),
      );
    },
    onKey(e) {
      const key = e.key.toLowerCase();
      if (key === 'k') { cut(); return true; }
      if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey && cameraTo(Number(e.key))) return true;
      if (key === 'g' && e.ctrlKey) { if (e.altKey) metaSeparate(); else metaMake(); return true; }
      if (e.key === 'Tab') { metaToggle(); return true; }
      if (key === 'x' || e.key === 'Delete') { removeSelected(); return true; }
      if (key === 'a' && e.shiftKey) { const r = timeline.getBoundingClientRect(); openMenu(addMenu(), r.left + 20, r.top + 20); return true; }
      return false;
    },
    dispose() { ro.disconnect(); root.remove(); },
    api: { state, add, cut, selected, seq, drawPreview, exportVideo, preview, transition, toX, metaMake, metaSeparate, metaToggle, opened },
  };
}

void newId;
