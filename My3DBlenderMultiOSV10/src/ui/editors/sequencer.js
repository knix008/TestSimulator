// The Video Sequence Editor: the preview above (strippreview.js), strips on channels below, and their settings at the right (strippanels.js).
// How strips combine is core/sequencer.js and core/stripcomp.js; where their pictures come from is stripframes.js.
import { isEffect, metaFrame, stripEnd } from '../../core/sequencer.js';
import { keyedValue } from '../../core/stripcomp.js';
import { fadePath, followInputs, isLocked, movedAlong, selectStrips, selectedStrips, setEnd, setStart, settleOverlap, slipStrip, snapBy, snapFrames } from '../../core/stripedit.js';
import { clearKeys, pickedKeys, selectAt, selectInBox, touching } from '../../core/stripselect.js';
import { STRIP_EFFECTS, innerFrame, openMetas, openSequence, outerFrame, sequenceOf } from '../../core/stripops.js';
import { contentTime, moveRetimeKey, segmentSpeed } from '../../core/striptime.js';
import { soundSecond } from '../../core/stripsound.js';
import { soundShape } from '../sound.js';
import { getOp } from '../../core/ops.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { nameOf, t } from '../i18n.js';
import { menuTitle, openMenu } from '../menus.js';
import { MASK_LENGTH } from '../../core/stripadd.js';
import { button, select, sidePanel } from '../widgets.js';
import { askOp } from '../askop.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { createFlatView } from '../flatview.js';
import { clipFrame } from '../clipframes.js';
import { sceneDocument } from '../stripframes.js';
import { STRIP_KINDS, TAG_COLORS, kindIcon, kindName, named } from '../striplabels.js';
import { attachNotes } from '../annotationsui.js';
import { addonPanelSections } from '../addonui.js';
import { createPreview } from './strippreview.js';
import { fadeItems, stripPanels, viewPanels } from './strippanels.js';

export { sceneDocument };

const ROW = 24;
const RULER = 20;
const EDGE = 9; // pixels from a strip's end that are its handle
const BOTH = 4; // and those that take the handle of the strip touching there along
const MARKS = 14;
const VIEW = {
  scroll: -2, zoom: 8, vscroll: 0, tab: 'STRIP', display: 'IMAGE', channels: 'COLOR', size: 'AUTO', proxies: true, channel: 0, zebra: 0, missing: false, gizmo: true, outline: true, cursor: true, safe: false, safeCenter: false,
  overlay: 'OFF', overlayFrame: 0, overlayLock: false, overlayL: 0, overlayR: 0.5, overlayB: 0, overlayT: 1, snap: true, snapDistance: 10, snapStrips: true, snapFrame: true, snapHold: false, snapMarkers: false, snapKeys: false, snapRange: false, snapNoMuted: false, snapNoSound: false,
  snapPlayhead: false, snapPreview: true, snapBorders: true, snapCenter: true, snapOthers: true, overlap: 'SHUFFLE', pivotPoint: 'CENTER', seconds: false, channelList: true, markers: true, syncMarkers: false, waves: 'STRIP', waveStyle: 'HALF', names: true, sources: false, durations: true, offsets: true, tags: true,
  curves: true, thumbnails: false, retiming: true, grid: true, cache: true, cacheLimit: 512, prefetch: false, cacheLine: true, scrubSound: false, previewZoom: 0, previewPan: [0, 0],
};

export function createSequencer(app, el, area) {
  const state = area.state ??= {};
  for (const [key, value] of Object.entries(VIEW)) state[key] ??= structuredClone(value);
  const { frames } = app.sequenceOutput;
  const view = h('div', { className: 'seq-view' });
  const channels = h('div', { className: 'seq-channels', dataset: { testid: 'seq-channels' } });
  const timeline = h('canvas', { className: 'seq-timeline', tabIndex: 0, dataset: { testid: 'seq-timeline' } });
  const props = h('div', { className: 'seq-props', dataset: { testid: 'seq-props' } });
  const tabs = h('div', { className: 'seq-tabs' });
  const body = h('div', { className: 'seq-side' }, tabs, props);
  const root = h('div', { className: 'sequencer', dataset: { testid: 'sequencer' } },
    h('div', { className: 'seq-top' }, view, sidePanel({ id: 'seq-props', side: 'right', icon: 'ed-properties', title: () => t('Sequencer', '시퀀서'), body, store: state, onChange: () => app.invalidate() })),
    h('div', { className: 'seq-bottom' }, channels, h('div', { className: 'seq-line', style: { position: 'relative', flex: '1 1 0', minWidth: '0', display: 'flex', overflow: 'hidden' } }, timeline)));
  el.append(root);

  const rootSeq = () => sequenceOf(app.doc);
  const opened = () => openMetas(app.doc);
  const seq = () => openSequence(app.doc);
  const now = () => innerFrame(app.doc);
  const goTo = (frame) => app.setFrame(outerFrame(app.doc, frame));
  const picked = () => selectedStrips(seq());
  const selected = () => { const s = seq(); return s.strips.find((x) => x.id === s.active && x.sel) ?? picked()[0] ?? null; };
  const fps = () => app.doc.fps || 24;
  const clock = (n) => { const whole = Math.round(Math.abs(n)); const f = fps(); const s = Math.floor(whole / f); return `${n < 0 ? '-' : ''}${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}+${String(Math.round(whole - s * f)).padStart(2, '0')}`; };
  let dirty = true;
  let lineDirty = true;
  const redraw = () => { dirty = true; app.requestFrame(); };
  const timelineChanged = () => { lineDirty = true; app.requestFrame(); };
  let shown = '';
  const rebuild = () => { shown = ''; syncProps(); redraw(); };
  const selectionChanged = () => { app.commitSelection(); rebuild(); };

  const api = { state, frames, seq, now, picked, selected, redraw, rebuild, clock, timelineChanged, selectionChanged };
  const preview = createPreview(app, area, view, api);
  Object.assign(api, {
    sourceSize: preview.sourceSize, writing: preview.writing, write: preview.write, cacheSays: preview.cacheSays,
    cameraTo: (n) => cameraTo(n), metaToggle: () => metaToggle(), previewMenu: (e) => openMenu(imageMenu(), e.clientX, e.clientY),
    viewChanged: (key) => { if (['size', 'channel', 'missing', 'proxies', 'channels', 'cacheLimit', 'cache'].includes(key)) { if (key === 'cache' && !state.cache) preview.clearCache(); preview.stale(); } if (key === 'channelList') syncChannels(); },
  });
  const stopReady = frames.onReady(() => { syncProps(); redraw(); });

  // ─────────────── the timeline drawn
  const toX = (frame) => (frame - state.scroll) * state.zoom;
  const toFrame = (x) => Math.round(x / state.zoom + state.scroll);
  const rowY = (channel, H) => H - channel * ROW + state.vscroll;
  // Notes over the picture, in its pixels, and over the strips, in frames and channels.
  const onPicture = attachNotes(app, { root: view, where: () => 'preview', name: () => t('Preview', '미리보기'), title: () => t('Image', '이미지'), project: ([x, y]) => { const b = preview.region(); return [b.x + x * b.k, b.y + y * b.k]; }, back: ([x, y]) => { const b = preview.region(); return [(x - b.x) / b.k, (y - b.y) / b.k]; } });
  const onStrips = attachNotes(app, { root: timeline.parentElement, where: () => 'sequencer', name: () => t('Timeline', '타임라인'), title: () => t('Timeline', '타임라인'), project: ([x, y]) => [toX(x), rowY(y, timeline.clientHeight)], back: ([x, y]) => [x / state.zoom + state.scroll, (timeline.clientHeight + state.vscroll - y) / ROW] });
  const toChannel = (y, H) => Math.max(1, Math.floor((H + state.vscroll - y) / ROW) + 1);
  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
  const thumbs = new Map();
  const thumbOf = (s, n) => {
    const key = `${s.type}|${s.clip ?? s.image}|${n}`;
    if (thumbs.has(key)) return thumbs.get(key);
    const make = (pic) => { if (!pic) return; const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((ROW * pic.width) / pic.height)), height: ROW }); const whole = Object.assign(document.createElement('canvas'), { width: pic.width, height: pic.height }); whole.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pic.rgba), pic.width, pic.height), 0, 0); c.getContext('2d').drawImage(whole, 0, 0, c.width, c.height); thumbs.set(key, c); timelineChanged(); };
    if (thumbs.size > 400) thumbs.clear();
    thumbs.set(key, null);
    if (s.type === 'IMAGE') { const e = app.imageCache()[s.image]; if (e) make(e); else thumbs.delete(key); } else { const clip = app.doc.clips?.find((c) => c.id === s.clip); if (clip && clip.kind !== 'SOUND') clipFrame(clip, n).then(make).catch(() => {}); }
    return thumbs.get(key) ?? null;
  };
  let guide = null; // the frame something stuck to
  let boxed = null; // the box being dragged
  let waiting = false; // a tool waits for a press
  const marksH = () => (state.markers && app.doc.markers?.length ? MARKS : 0);

  const drawStrip = (g, s, W, H) => {
    const x = toX(s.start);
    const y = rowY(s.channel, H) + 1;
    const w = s.length * state.zoom;
    if (x + w < 0 || x > W || y > H || y < RULER - ROW) return;
    const lane = seq().lanes?.[s.channel];
    const off = s.mute || lane?.mute;
    const high = ROW - 2;
    if (state.offsets && s.sel && s.total && !s.retime) {
      const speed = s.speed || 1;
      const x0 = toX(s.start - (s.offset ?? 0) / speed);
      g.fillStyle = 'rgba(255,255,255,.14)';
      g.fillRect(x0, y + high - 5, Math.max(0, x - x0), 5);
      g.fillRect(x + w, y + high - 5, Math.max(0, x0 + (s.total / speed) * state.zoom - x - w), 5);
    }
    g.globalAlpha = off ? 0.4 : 1;
    g.fillStyle = (state.tags && TAG_COLORS[s.tag]) || STRIP_KINDS[s.type]?.[3] || '#666';
    g.fillRect(x, y, w, high);
    g.save();
    g.beginPath();
    g.rect(x, y, w, high);
    g.clip();
    if (state.thumbnails && (s.type === 'IMAGE' || s.type === 'MOVIE') && w > 30) {
      for (let px = Math.max(x, x + Math.floor(-x / 44) * 44); px < Math.min(W, x + w); px += 44) { const c = thumbOf(s, s.type === 'IMAGE' ? 0 : Math.max(0, Math.round(contentTime(s, s.start + (px - x) / state.zoom) + (s.skip ?? 0)))); if (c) g.drawImage(c, px, y, c.width, high); }
    }
    if (s.type === 'COLOR') { g.fillStyle = `rgb(${s.color.map((v) => Math.round(v * 255)).join(',')})`; g.fillRect(x, y + high - 4, w, 4); }
    if (s.type === 'META') { const inner = s.strips; const top = Math.max(1, ...inner.map((q) => q.channel)); for (const q of inner) { g.fillStyle = STRIP_KINDS[q.type]?.[3] ?? '#666'; const speed = s.speed ?? 1; g.fillRect(toX(s.start + (q.start - (s.origin ?? 0) - (s.offset ?? 0)) / speed), y + high - 2 - (q.channel * (high - 8)) / top, (q.length / speed) * state.zoom, Math.max(1, (high - 8) / top - 1)); } }
    if ((s.type === 'SOUND' || (s.type === 'MOVIE' && s.sound !== false)) && state.waves !== 'OFF' && (state.waves === 'ALL' || s.showWaveform !== false)) {
      const shape = soundShape(app.doc, s.clip, timelineChanged);
      const clip = app.doc.clips?.find((c) => c.id === s.clip);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      const at = (px) => soundSecond(s, s.start + (px - x) / state.zoom, fps(), clip?.fps || fps()) * 100;
      if (shape) for (let px = Math.max(0, Math.floor(x)); px < Math.min(W, x + w); px++) {
        const [a, b] = [at(px), at(px + 1)].sort((p, q) => p - q).map(Math.floor);
        let loud = 0;
        if (b > a || Math.abs(at(px + 1) - at(px)) > 1e-6) for (let k = a; k <= Math.max(a, b - 1); k++) loud = Math.max(loud, shape[k] ?? 0);
        const tall = Math.min(1, loud * keyedValue(s, 'volume', s.start + (px - x) / state.zoom, s.volume ?? 1)) * (high - 2);
        if (state.waveStyle === 'FULL') g.fillRect(px, y + high / 2 - tall / 2, 1, tall); else g.fillRect(px, y + high - 1 - tall, 1, tall);
      }
    }
    const path = fadePath(s);
    if (state.curves && (s.anim?.fcurves?.[path]?.length || s.fadeIn > 0 || s.fadeOut > 0) && w > 8) {
      g.strokeStyle = 'rgba(0,0,0,.65)';
      g.beginPath();
      for (let px = Math.max(0, x); px <= Math.min(W, x + w); px += 2) {
        const f = s.start + (px - x) / state.zoom;
        const fade = Math.max(0, Math.min(1, s.fadeIn > 0 ? (f - s.start + 1) / (s.fadeIn + 1) : 1, s.fadeOut > 0 ? (stripEnd(s) - f) / (s.fadeOut + 1) : 1));
        const v = Math.min(1, keyedValue(s, path, f, s[path] ?? 1) / (path === 'volume' ? Math.max(1, s.volume ?? 1) : 1)) * fade;
        g.lineTo(px, y + 1 + (1 - v) * (high - 2));
      }
      g.stroke();
      g.fillStyle = '#ffd25e';
      for (const k of s.anim?.fcurves?.[path] ?? []) { const px = toX(s.start + k.f - (s.animOffset ?? 0)); g.fillRect(px - 2, y + 1 + (1 - Math.min(1, k.v)) * (high - 5), 4, 4); }
    }
    if (state.retiming && s.retime && s.showRetime !== false) {
      s.retime.forEach((k, i) => {
        const px = toX(s.start + k.f + (i === s.retime.length - 1 ? 1 : 0));
        if (k.ease) { g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(px - k.ease * state.zoom, y + high - 6, k.ease * 2 * state.zoom, 6); }
        g.fillStyle = k.sel ? '#ffb14a' : '#fff';
        g.beginPath(); g.moveTo(px, y + high - 8); g.lineTo(px + 4, y + high - 4); g.lineTo(px, y + high); g.lineTo(px - 4, y + high - 4); g.fill();
        const next = s.retime[i + 1];
        if (next && (next.f - k.f) * state.zoom > 44) { g.fillStyle = 'rgba(255,255,255,.8)'; g.font = '9px sans-serif'; g.fillText(`${Math.round(segmentSpeed(s.retime, i) * 100)}%`, px + ((next.f - k.f) * state.zoom) / 2 - 10, y + high - 2); g.font = '11px sans-serif'; }
      });
    }
    g.globalAlpha = 1;
    const lost = (s.type === 'IMAGE' && !app.doc.images.some((i) => i.id === s.image)) || (s.clip !== undefined && !app.doc.clips?.some((c) => c.id === s.clip));
    if (lost) { g.fillStyle = '#c33'; g.fillRect(x, y, w, 3); }
    const from = [app.doc.images, app.doc.clips ?? [], app.doc.scenes ?? [], app.doc.masks ?? []].flat().find((i) => i.id === (s.image ?? s.clip ?? s.scene ?? s.mask))?.name;
    const label = [state.names ? s.name : null, state.sources && from && from !== s.name ? from : null, state.durations ? (state.seconds ? clock(s.length) : s.length) : null].filter((v) => v !== null && v !== '').join(' | ');
    g.fillStyle = s.sel ? '#fff' : 'rgba(255,255,255,.92)';
    g.fillText(`${s.lock || lane?.lock ? '🔒 ' : ''}${s.link ? '⛓ ' : ''}${label}`, Math.max(x, 0) + 8, y + (s.retime ? 11 : 15));
    g.restore();
    if (s.sel) {
      g.strokeStyle = s === selected() ? css('--accent') || '#ef8b3c' : '#fff';
      g.lineWidth = 2;
      g.strokeRect(x + 1, y + 1, w - 2, high - 2);
      g.lineWidth = 1;
      // Picked handles stand out from those that are only there.
      if (w > 20 && !isEffect(s)) for (const [on, hx] of [[s.selL, x + 2], [s.selR, x + w - (s.selR ? 6 : 4)]]) { g.fillStyle = on ? '#fff' : 'rgba(255,255,255,.45)'; g.fillRect(hx, y + (on ? 2 : 5), on ? 4 : 2, high - (on ? 4 : 10)); }
    }
  };

  const drawTimeline = () => {
    const r = timeline.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (timeline.width !== Math.round(r.width * dpr) || timeline.height !== Math.round(r.height * dpr)) { timeline.width = Math.round(r.width * dpr); timeline.height = Math.round(r.height * dpr); }
    const g = timeline.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [W, H] = [r.width, r.height];
    const line = css('--line') || '#444';
    const accent = css('--accent') || '#ef8b3c';
    g.fillStyle = css('--panel') || '#2b2b2b';
    g.fillRect(0, 0, W, H);
    g.font = '11px sans-serif';
    for (let c = toChannel(H, H); rowY(c, H) > RULER - ROW; c++) {
      const y = rowY(c, H);
      const lane = seq().lanes?.[c];
      if (lane?.mute || lane?.lock) { g.fillStyle = lane.mute ? 'rgba(0,0,0,.28)' : 'rgba(120,120,120,.16)'; g.fillRect(0, y, W, ROW); }
      g.strokeStyle = line;
      g.beginPath(); g.moveTo(0, y + ROW + 0.5); g.lineTo(W, y + ROW + 0.5); g.stroke();
    }
    const perStep = state.seconds ? [1, 2, 5, 10, 30, 60, 300, 600].map((s) => s * fps()) : [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 5000];
    const stepFrames = Math.max(1, perStep.find((s) => s * state.zoom > 56) ?? perStep.at(-1));
    const first = Math.ceil(state.scroll / stepFrames) * stepFrames;
    if (state.grid) { g.fillStyle = 'rgba(128,128,128,.14)'; for (let f = first; toX(f) < W; f += stepFrames) g.fillRect(toX(f), RULER, 1, H); }
    for (const s of [...seq().strips].sort((a, b) => Number(Boolean(a.sel)) - Number(Boolean(b.sel)))) drawStrip(g, s, W, H);
    // Over the strips: what does not play, the ruler, and the playhead.
    const at = (frame) => toX(opened().reduce((f, s) => metaFrame(s, f), frame));
    g.fillStyle = 'rgba(0,0,0,.2)';
    if (!opened().length) { g.fillRect(0, RULER, Math.max(0, toX(app.doc.frameStart)), H); g.fillRect(toX(app.doc.frameEnd + 1), RULER, W, H); }
    g.fillStyle = css('--panel') || '#2b2b2b';
    g.fillRect(0, 0, W, RULER);
    const range = rootSeq().previewRange;
    if (range) { g.fillStyle = 'rgba(190,120,255,.3)'; g.fillRect(at(range[0]), 0, at(range[1] + 1) - at(range[0]), RULER); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, RULER, Math.max(0, at(range[0])), H); g.fillRect(at(range[1] + 1), RULER, W, H); }
    g.fillStyle = css('--muted') || '#999';
    for (let f = first; toX(f) < W; f += stepFrames) { g.fillRect(toX(f), 0, 1, RULER); g.fillText(state.seconds ? clock(f).replace('+00', '') : String(f), toX(f) + 3, 13); }
    if (state.cacheLine && state.cache && !opened().length) { g.fillStyle = '#7b5bd6'; for (const f of preview.cached().keys()) g.fillRect(toX(f), RULER - 3, Math.max(1, state.zoom), 3); }
    if (marksH()) for (const m of app.doc.markers) {
      const x = at(m.frame);
      g.fillStyle = css('--panel') || '#2b2b2b';
      g.globalAlpha = 0.8; g.fillRect(x - 5, RULER, g.measureText(m.name).width + 16, MARKS); g.globalAlpha = 1;
      g.fillStyle = m.sel ? accent : '#e8c35a';
      g.beginPath(); g.moveTo(x, RULER + 2); g.lineTo(x + 5, RULER + 7); g.lineTo(x, RULER + 12); g.lineTo(x - 5, RULER + 7); g.fill();
      g.fillText(m.name, x + 8, RULER + 11);
      g.strokeStyle = 'rgba(232,195,90,.35)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, RULER + MARKS); g.lineTo(x, H); g.stroke(); g.setLineDash([]);
    }
    if (guide !== null) { g.fillStyle = '#4fd1ff'; g.fillRect(toX(guide), RULER, 1.5, H); }
    const px = toX(now());
    g.fillStyle = accent;
    g.fillRect(px, 0, 1.5, H);
    const says = state.seconds ? clock(now()) : String(Math.round(now() * 100) / 100);
    const wide = Math.max(26, g.measureText(says).width + 8);
    g.fillRect(px - wide / 2, 2, wide, 15);
    g.fillStyle = '#fff';
    g.fillText(says, px - wide / 2 + 4, 13);
    if (boxed) { g.strokeStyle = '#fff'; g.setLineDash([4, 3]); g.strokeRect(Math.min(boxed[0], boxed[2]), Math.min(boxed[1], boxed[3]), Math.abs(boxed[2] - boxed[0]), Math.abs(boxed[3] - boxed[1])); g.setLineDash([]); }
    // What lies outside the open meta strip's own part is not seen outside.
    const meta = opened().at(-1);
    if (meta) { const from = metaFrame(meta, meta.start); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, RULER, Math.max(0, toX(from)), H); g.fillRect(toX(from + meta.length * (meta.speed ?? 1)), RULER, W, H); }
  };

  // ─────────────── the channels at the left
  let channelsFor = '';
  const syncChannels = () => {
    const H = timeline.clientHeight;
    channels.hidden = !state.channelList;
    const key = JSON.stringify([H, state.vscroll, seq().lanes ?? null, state.channelList, opened().length]);
    if (key === channelsFor || channels.querySelector('input')) return;
    channelsFor = key;
    const rows = [];
    for (let c = toChannel(H, H); rowY(c, H) > RULER - 2; c++) {
      const lane = seq().lanes?.[c] ?? {};
      const flip = (what) => () => { app.op('sequencer.channel_toggle', { channel: c, what }); preview.stale(); rebuild(); };
      const name = h('span', { className: 'lane-name', title: t('Double-click to rename', '더블클릭하여 이름 바꾸기'), onDblclick: () => {
        const field = h('input', { type: 'text', className: 'text-field', value: lane.name ?? '', dataset: { testid: `seq-lane-field-${c}` }, onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') field.blur(); if (e.key === 'Escape') { field.value = lane.name ?? ''; field.blur(); } }, onBlur: () => { field.remove(); channelsFor = ''; if (field.value !== (lane.name ?? '')) app.op('sequencer.rename_channel', { channel: c, name: field.value }); syncChannels(); } });
        name.replaceWith(field);
        field.focus(); field.select();
      } }, lane.name || t(`Channel ${c}`, `채널 ${c}`));
      rows.push(h('div', { className: 'seq-lane', style: { top: `${rowY(c, H)}px` }, dataset: { testid: `seq-lane-${c}` } }, name,
        h('button', { type: 'button', className: `icon-btn${lane.mute ? ' on' : ''}`, title: t('Mute the channel', '채널 끄기'), dataset: { testid: `seq-lane-mute-${c}` }, onClick: flip('MUTE') }, icon(lane.mute ? 'eye-off' : 'eye', 12)),
        h('button', { type: 'button', className: `icon-btn${lane.lock ? ' on' : ''}`, title: t('Lock the channel', '채널 잠그기'), dataset: { testid: `seq-lane-lock-${c}` }, onClick: flip('LOCK') }, icon(lane.lock ? 'lock' : 'unlock', 12))));
    }
    channels.replaceChildren(...rows);
  };
  channels.addEventListener('wheel', (e) => { e.preventDefault(); scrollRows(-e.deltaY); }, { passive: false });
  const scrollRows = (by) => { const top = Math.max(8, seq().channels ?? 8, ...seq().strips.map((s) => s.channel + 1)); state.vscroll = Math.max(0, Math.min(Math.max(0, top * ROW - timeline.clientHeight + RULER + ROW), state.vscroll + by)); redraw(); };

  // ─────────────── the pointer on the timeline
  const hit = (e) => {
    const r = timeline.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    const inside = (s) => { const [sx, sy, w] = [toX(s.start), rowY(s.channel, r.height) + 1, s.length * state.zoom]; return x >= sx - 2 && x <= sx + w + 2 && y >= sy && y <= sy + ROW - 2; };
    const list = seq().strips.filter(inside);
    const strip = list.find((s) => s.sel) ?? list[0];
    let side = null;
    let key = -1;
    if (strip) {
      const [a, b] = [toX(strip.start), toX(stripEnd(strip))];
      if (b - a > EDGE * 3) side = x - a <= EDGE ? 'L' : b - x <= EDGE ? 'R' : null;
      if (state.retiming && strip.retime && strip.showRetime !== false && y > rowY(strip.channel, r.height) + ROW - 12) key = strip.retime.findIndex((k, i) => Math.abs(toX(strip.start + k.f + (i === strip.retime.length - 1 ? 1 : 0)) - x) < 6);
    }
    // Right at a cut both handles are meant, farther in only this strip's.
    const single = side !== null && Math.abs(x - toX(side === 'L' ? strip.start : stripEnd(strip))) > BOTH;
    return { strip, side, single, key, x, y, H: r.height, frame: x / state.zoom + state.scroll };
  };
  const follow = (onMove, onUp) => {
    const w = timeline.ownerDocument.defaultView;
    const up = (m) => { w.removeEventListener('pointermove', onMove); w.removeEventListener('pointerup', up); onUp(m); };
    w.addEventListener('pointermove', onMove);
    w.addEventListener('pointerup', up);
  };
  const MOVING = ['start', 'length', 'offset', 'channel', 'animOffset', 'retime'];
  const remember = (list) => { const was = list.map((s) => [s, structuredClone(Object.fromEntries(MOVING.map((k) => [k, s[k]])))]); return () => { for (const [s, v] of was) for (const k of MOVING) if (v[k] === undefined) delete s[k]; else s[k] = structuredClone(v[k]); }; };
  const stickTo = (skip) => snapFrames(seq(), { strips: state.snapStrips, frame: state.snapFrame, hold: state.snapHold, markers: state.snapMarkers, retime: state.snapKeys, range: state.snapRange, ignoreMuted: state.snapNoMuted, ignoreSound: state.snapNoSound }, { frame: now(), markers: (app.doc.markers ?? []).map((m) => ({ frame: innerFrame(app.doc, m.frame) })), range: rootSeq().previewRange ?? [app.doc.frameStart, app.doc.frameEnd], skip });
  /** How far something goes that should stick to what is near. Ctrl turns sticking round. */
  const sticky = (points, by, frames_, e) => { guide = null; if (state.snap === Boolean(e.ctrlKey)) return by; const s = snapBy(points.map((p) => p + by), frames_, state.snapDistance / state.zoom); if (!s) return by; guide = s.frame; return by + s.by; };
  /** Moves the picked strips with the pointer. `modal`: until a press instead of until the button goes up. */
  const moveStrips = (e, { modal = false, label = t('Move Strip', '스트립 이동'), amend = false, still = null } = {}) => {
    const list = movedAlong(seq(), picked().filter((s) => !isLocked(seq(), s)));
    if (!list.length) { if (picked().length) app.status(t('The strip is locked', '스트립이 잠겨 있습니다')); return; }
    const restore = remember(list);
    const channels0 = list.map((s) => s.channel);
    const points = list.flatMap((s) => [s.start, stripEnd(s)]);
    const marks = state.syncMarkers ? (app.doc.markers ?? []).filter((m) => { const f = innerFrame(app.doc, m.frame); return f >= Math.min(...points) && f <= Math.max(...points); }).map((m) => [m, m.frame]) : [];
    const targets = stickTo(list);
    const limit = list.some((s) => s.v !== 2) ? Math.max(8, seq().channels ?? 8) : 128;
    let moved = false;
    const [scroll0, rows0] = [state.scroll, state.vscroll ?? 0];
    const edge = flat.edge((m) => step(m));
    const step = (m) => {
      // Carried to the edge, the view goes along, and so do the strips.
      let df = Math.round((m.clientX - e.clientX) / state.zoom + state.scroll - scroll0);
      const dc = Math.max(1 - Math.min(...channels0), Math.min(limit - Math.max(...channels0), -Math.round((m.clientY - e.clientY - (state.vscroll ?? 0) + rows0) / ROW)));
      if (!df && !dc && !moved) return;
      moved = true;
      edge.move(m);
      df = sticky(points, df, targets, m);
      restore();
      for (const s of list) { s.start += df; s.channel += dc; }
      for (const [mark, f] of marks) mark.frame = f + df;
      followInputs(seq());
      app.touch();
      redraw();
    };
    const end = (good) => {
      edge.stop();
      guide = null;
      if (!good) { restore(); for (const [mark, f] of marks) mark.frame = f; followInputs(seq()); app.touch(); redraw(); return; }
      if (!moved) { still?.(); return; }
      settleOverlap(seq(), list, state.overlap);
      followInputs(seq());
      seq().channels = Math.max(seq().channels ?? 8, ...seq().strips.map((s) => s.channel));
      if (amend) app.commitSelection(); else app.commit(label);
      rebuild();
    };
    if (modal) untilPress(step, end); else follow(step, () => end(true));
  };
  /** Runs with the pointer until it is pressed (good) or Escape (not). */
  const untilPress = (step, end) => {
    const w = timeline.ownerDocument.defaultView;
    const stop = (m) => { m.preventDefault(); m.stopPropagation(); };
    const finish = (good) => { w.removeEventListener('pointermove', step, true); w.removeEventListener('pointerdown', press, true); w.removeEventListener('keydown', key, true); w.removeEventListener('contextmenu', stop, true); end(good); };
    const press = (m) => { stop(m); finish(m.button === 0); };
    const key = (m) => { stop(m); if (m.key === 'Escape') finish(false); if (m.key === 'Enter') finish(true); };
    w.addEventListener('pointermove', step, true); w.addEventListener('pointerdown', press, true); w.addEventListener('keydown', key, true); w.addEventListener('contextmenu', stop, true);
  };
  /** Drags the picked handles; those of two strips at a cut go together and move the cut. */
  const trimStrips = (e, strip, side) => {
    if (isEffect(strip)) { app.status(t('An effect is as long as what it works on', '효과의 길이는 그 대상 스트립을 따릅니다')); return; }
    const list = seq().strips.filter((s) => s.sel && (s.selL || s.selR) && !isLocked(seq(), s) && !isEffect(s));
    if (!list.length) { app.status(t('The strip is locked', '스트립이 잠겨 있습니다')); return; }
    const restore = remember(list);
    const ends = list.map((s) => [s, s.selL ? s.start : null, s.selR ? stripEnd(s) : null, s.length]);
    const edges = [...new Set([side === 'L' ? strip.start : stripEnd(strip), ...ends.flatMap(([, a, b]) => [a, b]).filter((f) => f !== null)])];
    // No strip gets shorter than one frame.
    const low = Math.max(...ends.map(([, a, b, n]) => (b !== null && a === null ? 1 - n : -Infinity)));
    const high = Math.min(...ends.map(([, a, b, n]) => (a !== null && b === null ? n - 1 : Infinity)));
    const targets = stickTo(list);
    let moved = false;
    follow((m) => {
      let df = Math.round((m.clientX - e.clientX) / state.zoom);
      if (!df && !moved) return;
      moved = true;
      df = Math.max(low, Math.min(high, sticky(edges, df, targets, m)));
      restore();
      for (const [s, a, b] of ends) if (a !== null && b !== null) s.start += df; else if (a !== null) setStart(s, a + df); else setEnd(s, b + df);
      followInputs(seq());
      app.touch();
      redraw();
    }, () => { guide = null; if (moved) { settleOverlap(seq(), list, state.overlap); followInputs(seq()); app.commit(t('Trim Strip', '스트립 길이 조절')); rebuild(); } });
  };
  const slip = (e, { modal = false } = {}) => {
    const list = picked().filter((s) => !isLocked(seq(), s) && !isEffect(s));
    if (!list.length) return;
    const restore = remember(list);
    let moved = false;
    const step = (m) => { const df = Math.round((m.clientX - e.clientX) / state.zoom); if (!df && !moved) return; moved = true; restore(); for (const s of list) slipStrip(s, df); app.touch(); redraw(); };
    const end = (good) => { if (!good) { restore(); app.touch(); redraw(); } else if (moved) { app.commit(t('Slip Strip Contents', '스트립 내용 밀기')); rebuild(); } };
    if (modal) untilPress(step, end); else follow(step, () => end(true));
  };
  /** Moves the picked retiming keys with the pointer; `ease`: makes the gradual part around them longer or shorter. */
  const dragKeys = (e, { modal = false, amend = false, ease = false } = {}) => {
    const keys = pickedKeys(seq()).filter((k) => !isLocked(seq(), k.strip));
    if (!keys.length) return;
    const list = [...new Set(keys.map((k) => k.strip))];
    const was = keys.map((k) => [k.strip, k.index, k.key.f, k.key.ease ?? 0]);
    const restore = remember(list);
    const targets = stickTo(list);
    let moved = false;
    const step = (m) => {
      let df = Math.round((m.clientX - e.clientX) / state.zoom);
      if (!df && !moved) return;
      moved = true;
      restore();
      if (!ease) df = sticky(was.map(([s, , f]) => s.start + f), df, targets, m);
      for (const [s, i, f, n] of df > 0 ? [...was].reverse() : was) {
        if (!ease) { moveRetimeKey(s, i, f + df); continue; }
        const k = s.retime;
        k[i].ease = Math.max(1, Math.min(Math.floor(Math.min(k[i].f - k[i - 1].f - (k[i - 1].ease ?? 0), k[i + 1].f - k[i].f - (k[i + 1].ease ?? 0)) - 1), n + df));
      }
      app.touch();
      redraw();
    };
    const end = (good) => {
      guide = null;
      if (!good) { restore(); app.touch(); redraw(); return; }
      if (!moved) return;
      settleOverlap(seq(), list, 'PUSH');
      if (amend) app.commitSelection(); else app.commit(t('Move Retiming Key', '속도 키 옮기기'));
      rebuild();
    };
    if (modal) untilPress(step, end); else follow(step, () => end(true));
  };
  const scrub = (e) => {
    const go = (m) => { const r = timeline.getBoundingClientRect(); let f = toFrame(m.clientX - r.left); if (state.snapPlayhead !== Boolean(m.ctrlKey)) { const s = snapBy([f], seq().strips.flatMap((x) => [x.start, stripEnd(x)]), state.snapDistance / state.zoom); if (s) f = s.frame; } if (f !== now()) goTo(f); };
    go(e);
    follow(go, () => {});
  };
  const dragRange = (e) => {
    const r = timeline.getBoundingClientRect();
    const a = outerFrame(app.doc, toFrame(e.clientX - r.left));
    follow((m) => { const b = outerFrame(app.doc, toFrame(m.clientX - r.left)); rootSeq().previewRange = [Math.min(a, b), Math.max(a, b)]; redraw(); }, () => { if (rootSeq().previewRange) app.commit(t('Set Preview Range', '미리보기 범위 잡기')); });
  };
  const picks = () => seq().strips.map((s) => [s, s.sel, s.selL, s.selR, (s.retime ?? []).map((k) => k.sel)]);
  const putPicks = (was) => { for (const [s, sel, l, r, keys] of was) { s.sel = sel; s.selL = l; s.selR = r; if (!l) delete s.selL; if (!r) delete s.selR; (s.retime ?? []).forEach((k, i) => { if (keys[i]) k.sel = true; else delete k.sel; }); } };
  /** A box from where the pointer went down. While retiming keys are picked it picks among those. */
  const boxSelect = (e, at, { handles = false, click = () => {}, after = () => {} } = {}) => {
    const was = picks();
    const among = pickedKeys(seq()).length > 0 && state.retiming;
    let moved = false;
    follow((m) => {
      const r = timeline.getBoundingClientRect();
      if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
      moved = true;
      boxed = [at.x, at.y, m.clientX - r.left, m.clientY - r.top];
      putPicks(was);
      const [a, b] = [boxed[0], boxed[2]].map((x) => x / state.zoom + state.scroll).sort((p, q) => p - q);
      const [c, d] = [boxed[1], boxed[3]].map((y) => (at.H + state.vscroll - y) / ROW + 1).sort((p, q) => p - q);
      const mode = m.shiftKey ? 'ADD' : m.ctrlKey && !handles ? 'SUB' : 'SET';
      if (among) {
        if (mode === 'SET') clearKeys(seq());
        for (const s of seq().strips) if (s.showRetime !== false && s.channel < d && s.channel + 1 > c) for (const k of s.retime ?? []) if (s.start + k.f >= a && s.start + k.f <= b) { if (mode === 'SUB') delete k.sel; else k.sel = true; }
      } else selectInBox(seq(), { x0: a, x1: b, y0: c, y1: d }, { mode, handles, alone: m.altKey, reach: EDGE / state.zoom });
      redraw();
    }, (m) => {
      boxed = null;
      if (!moved) click(m);
      const s = seq();
      if (!s.strips.some((x) => x.id === s.active && x.sel)) s.active = s.strips.find((x) => x.sel)?.id ?? null;
      selectionChanged();
      after();
    });
  };
  /** Waits for a box to be drawn (B, or Ctrl+B for handles). */
  const boxModal = (handles = false) => {
    if (waiting) return;
    const w = timeline.ownerDocument.defaultView;
    waiting = true;
    timeline.style.cursor = 'crosshair';
    app.status(handles ? t('Drag a box over handles', '핸들 위로 상자를 그리세요') : t('Drag a box over strips (Shift adds, Ctrl takes away)', '스트립 위로 상자를 그리세요 (Shift 더하기, Ctrl 빼기)'));
    const stop = () => { w.removeEventListener('pointerdown', press, true); w.removeEventListener('keydown', key, true); timeline.style.cursor = 'default'; waiting = false; app.status(''); };
    const press = (m) => { if (m.button !== 0 || m.target !== timeline) { stop(); return; } m.preventDefault(); m.stopPropagation(); w.removeEventListener('pointerdown', press, true); boxSelect(m, hit(m), { handles, after: stop }); };
    const key = (m) => { if (m.key === 'Escape') { m.preventDefault(); m.stopPropagation(); stop(); } };
    w.addEventListener('pointerdown', press, true);
    w.addEventListener('keydown', key, true);
  };
  const markerAt = (at) => (marksH() && at.y >= RULER && at.y < RULER + MARKS ? (app.doc.markers ?? []).find((m) => Math.abs(toX(innerFrame(app.doc, m.frame)) - at.x) < 7) : null);
  timeline.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    timeline.focus({ preventScroll: true });
    const [scroll0, zoom0, v0] = [state.scroll, state.zoom, state.vscroll];
    if (flatNav(app, e, { pan: (dx, dy) => { state.scroll = scroll0 - dx / state.zoom; state.vscroll = v0; scrollRows(dy); }, zoom: (dy) => zoomTo(zoom0 * Math.exp(-dy * 0.01), e.clientX - timeline.getBoundingClientRect().left) }) || e.button !== 0) return;
    const at = hit(e);
    if (at.y < RULER) { if (e.ctrlKey) dragRange(e); else scrub(e); return; }
    const mark = markerAt(at);
    if (mark) {
      for (const m of app.doc.markers) m.sel = m === mark;
      const f0 = mark.frame;
      follow((m) => { mark.frame = f0 + Math.round((m.clientX - e.clientX) / state.zoom); redraw(); }, () => { if (mark.frame !== f0) app.commit(t('Move Marker', '마커 이동')); else goTo(innerFrame(app.doc, f0)); });
      redraw();
      return;
    }
    const pick = (o) => { clearKeys(seq()); selectAt(seq(), o.side_of_frame ? { frame: at.frame } : { strip: at.strip, side: at.side }, o, now()); selectionChanged(); };
    if (!at.strip) {
      boxSelect(e, at, { click: (m) => { if (m.ctrlKey) { pick({ side_of_frame: true, extend: m.shiftKey }); return; } if (m.shiftKey) return; clearKeys(seq()); selectStrips(seq(), []); goTo(toFrame(at.x)); } });
      return;
    }
    if (at.key >= 0) {
      const k = at.strip.retime[at.key];
      if (e.shiftKey) { if (k.sel) delete k.sel; else k.sel = true; selectionChanged(); return; }
      if (!k.sel) { clearKeys(seq()); k.sel = true; selectionChanged(); }
      dragKeys(e);
      return;
    }
    // Ctrl takes along what ends at the same time at a handle, and everything on this side of the playhead elsewhere; with Alt, what touches.
    if (e.ctrlKey) {
      pick({ ...(e.altKey ? { linked_handle: true } : at.side ? { linked_time: true } : { side_of_frame: true }), extend: e.shiftKey });
      if (at.side && !e.altKey) trimStrips(e, at.strip, at.side);
      return;
    }
    const alone = { ignore_connections: e.altKey };
    if (e.shiftKey) { pick({ toggle: true, ...alone }); return; }
    if (at.side && !isEffect(at.strip)) {
      if (at.strip.sel && at.strip[`sel${at.side}`]) seq().active = at.strip.id;
      else {
        clearKeys(seq());
        selectAt(seq(), { strip: at.strip, side: at.side }, alone, now());
        const mate = at.single && touching(seq(), at.strip, at.side);
        if (mate) { mate.sel = false; delete mate.selL; delete mate.selR; }
      }
      selectionChanged();
      trimStrips(e, at.strip, at.side);
      return;
    }
    // One of several picked strips stays with them while they are dragged; a plain click leaves only it.
    const whole = at.strip.sel && !at.strip.selL && !at.strip.selR;
    if (whole) { clearKeys(seq()); seq().active = at.strip.id; selectionChanged(); } else pick(alone);
    if (e.altKey) slip(e); else moveStrips(e, { still: whole && picked().length > 1 ? () => pick(alone) : null });
  });
  let over = null;
  timeline.addEventListener('pointermove', (e) => { over = e; if (e.buttons || waiting) return; const at = hit(e); timeline.style.cursor = at.y < RULER ? 'ew-resize' : markerAt(at) || at.key >= 0 ? 'pointer' : at.side && !isEffect(at.strip) ? 'col-resize' : 'default'; });
  timeline.addEventListener('pointerleave', () => { over = null; });
  // Elsewhere the arrows go through the frames.
  timeline.addEventListener('keydown', (e) => { if (!e.altKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return; e.preventDefault(); e.stopPropagation(); run('swap', { side: e.key === 'ArrowLeft' ? 'LEFT' : 'RIGHT' }); });
  timeline.addEventListener('wheel', (e) => {
    e.preventDefault();
    const w = flatWheel(app, e);
    if (!w) return;
    if (w.zoom) zoomTo(state.zoom * w.zoom, e.clientX - timeline.getBoundingClientRect().left);
    else { state.scroll -= (w.dx || w.dy) / state.zoom; if (w.dx && w.dy) scrollRows(w.dy); redraw(); }
  }, { passive: false });
  const zoomTo = (zoom, x) => {
    const before = x / state.zoom + state.scroll;
    state.zoom = Math.max(0.05, Math.min(60, zoom));
    state.scroll = before - x / state.zoom;
    redraw();
  };
  const showFrames = (a, b) => { const W = timeline.clientWidth || 400; const pad = Math.max(2, (b - a) * 0.05); state.zoom = Math.max(0.05, Math.min(60, W / (b - a + pad * 2))); state.scroll = a - pad; redraw(); };
  const viewAll = () => { const list = seq().strips; showFrames(Math.min(app.doc.frameStart, ...list.map((s) => s.start)), Math.max(app.doc.frameEnd, ...list.map(stripEnd))); state.vscroll = 0; };
  const viewSelected = () => { const list = picked(); if (!list.length) { viewAll(); return; } showFrames(Math.min(...list.map((s) => s.start)), Math.max(...list.map(stripEnd))); const low = Math.min(...list.map((s) => s.channel)); state.vscroll = 0; scrollRows(Math.max(0, (low - 2) * ROW)); };
  const viewFrame = () => { state.scroll = now() - (timeline.clientWidth || 400) / state.zoom / 2; redraw(); };
  const zoomAt = (k) => zoomTo(state.zoom * k, (timeline.clientWidth || 400) / 2);
  Object.assign(api, { viewAll, viewSelected, viewFrame });
  const tall = () => Math.max(1, timeline.clientHeight - RULER);
  const flat = createFlatView(app, timeline, {
    host: timeline.parentElement, inset: [0, RULER], fixedY: true, all: () => viewAll(),
    get: () => ({ x0: state.scroll, x1: state.scroll + (timeline.clientWidth || 400) / state.zoom, y0: state.vscroll ?? 0, y1: (state.vscroll ?? 0) + tall() }),
    set: (r) => { state.zoom = Math.max(0.05, Math.min(60, (timeline.clientWidth || 400) / (r.x1 - r.x0))); state.scroll = r.x0; scrollRows(r.y0 - (state.vscroll ?? 0)); },
    content: () => ({ x0: Math.min(app.doc.frameStart, ...seq().strips.map((s) => s.start)) - 5, x1: Math.max(app.doc.frameEnd, ...seq().strips.map(stripEnd)) + 5, y0: 0, y1: ROW * (1 + Math.max(8, seq().channels ?? 8, ...seq().strips.map((s) => s.channel + 1))) }),
  });
  // Files dropped here become strips where they fall.
  timeline.addEventListener('dragover', (e) => { e.preventDefault(); });
  timeline.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault(); e.stopPropagation();
    const at = hit(e);
    (async () => { let start = toFrame(at.x); for (const file of files) { const s = await app.addStripFile({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, { start, channel: toChannel(at.y, at.H) }); if (s) start = stripEnd(s); } })().catch((error) => app.status(error.message, true));
  });

  // ─────────────── actions
  const run = (id, values = {}) => { const good = app.op(`sequencer.${id}`, values); rebuild(); return good; };
  const item = (id, values = {}, more = {}) => { const full = id.includes('.') ? id : `sequencer.${id}`; const op = getOp(full); return { label: nameOf(op), icon: op.icon, disabled: !app.canRun(full), testid: `seq-op-${id.replace('.', '-')}`, onClick: () => { app.op(full, values); rebuild(); }, ...more }; };
  /** Adds a strip of a type; `init` sets anything else. Returns it. */
  const add = (type, { source, start, channel, length, ...init } = {}) => {
    const { image, clip, scene, mask, name, ...rest } = init;
    const before = new Set(seq().strips);
    const good = app.op('sequencer.strip_add', { type, source: source ?? image ?? clip ?? scene ?? mask ?? null, ...(start === undefined ? {} : { frame_start: start }), ...(channel ? { channel } : {}), ...(length ? { length } : {}) });
    const made = good ? seq().strips.find((s) => !before.has(s) && s.type === type) ?? null : null;
    if (made && (name || Object.keys(rest).length)) { Object.assign(made, rest, name ? { name } : {}); app.commit(t('Add Strip', '스트립 추가')); }
    rebuild();
    return made;
  };
  const listOf = (items, type, testid) => items.map((i) => ({ label: i.name, icon: kindIcon(type), testid: testid ? `${testid}${i.name}` : undefined, onClick: () => add(type, { source: i.id, ...(type === 'MASK' ? { length: MASK_LENGTH } : {}) }) }));
  const effectItems = () => STRIP_EFFECTS.map((type) => ({ label: kindName(type), icon: kindIcon(type), disabled: !picked().length, testid: { CROSS: 'seq-cross', GAMMA_CROSS: 'seq-gamma-cross', WIPE: 'seq-wipe' }[type] ?? `seq-add-${type}`, onClick: () => transition(type) }));
  const addMenu = () => {
    const clips = (app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND');
    const simple = (type) => ({ label: kindName(type), icon: kindIcon(type), testid: `seq-add-${type}`, onClick: () => add(type) });
    const media = (type, label, items, open, extra = {}) => ({ label, icon: kindIcon(type), items: [...(open ? [item(open)] : []), ...(open && items.length ? [null] : []), ...items], disabled: !open && !items.length, ...extra });
    return [
      media('SCENE', t('Scene', '장면'), [...listOf(app.doc.scenes ?? [], 'SCENE', 'seq-add-scene-'), null, ...[['NEW', 'New Scene', '새 장면'], ['EMPTY', 'New Scene with These Settings', '설정만 같은 새 장면'], ['FULL_COPY', 'Copy of This Scene', '이 장면의 사본']].map(([type, en, ko]) => item('scene_strip_add_new', { type }, { label: t(en, ko), testid: `seq-op-scene-${type}` }))], null, { testid: 'seq-add-scene' }),
      media('CLIP', t('Movie Clip', '무비 클립'), listOf(clips, 'CLIP', 'seq-add-clip-'), null),
      media('MASK', t('Mask', '마스크'), listOf(app.doc.masks ?? [], 'MASK', 'seq-add-mask-'), null),
      null,
      media('MOVIE', t('Movie', '동영상'), listOf(clips, 'MOVIE', 'seq-add-movie-'), 'movie_strip_add'),
      { ...item('sound_strip_add'), label: t('Sound...', '소리...'), testid: 'seq-add-sound' },
      media('IMAGE', t('Image', '이미지'), listOf(app.doc.images, 'IMAGE', 'seq-add-image-'), 'image_strip_add'),
      null,
      simple('COLOR'), simple('TEXT'), null, simple('ADJUSTMENT'), simple('MULTICAM'),
      { label: t('Effect Strip', '효과 스트립'), icon: 'modifier', testid: 'seq-add-effect', items: effectItems() },
      { label: t('Fade', '페이드'), icon: 'seq-fade', disabled: !picked().length, items: [...fadeItems(app, rebuild), item('fades_clear'), item('crossfade_sounds')] },
    ];
  };
  const transition = (type) => { if (!picked().length) { app.status(t('Select a strip that overlaps another in time', '다른 스트립과 시간이 겹치는 스트립을 선택하세요'), true); return; } run('effect_strip_add', { type }); };
  const cut = () => run('split', { type: 'SOFT' });
  const removeSelected = () => { if (picked().length) run('delete'); };
  const metaMake = () => { if (!picked().length) { app.status(t('Select strips (Shift-click for more)', '스트립을 선택하세요 (Shift+클릭으로 여러 개)'), true); return; } run('meta_make'); };
  const metaSeparate = () => { if (selected()?.type !== 'META') { app.status(t('Select a meta strip', '메타 스트립을 선택하세요'), true); return; } run('meta_separate'); };
  /** Goes into the selected meta strip, or back out of the open one. */
  const metaToggle = () => {
    if (selected()?.type !== 'META' && !opened().length) { app.status(t('Select a meta strip', '메타 스트립을 선택하세요'), true); return; }
    run('meta_toggle');
    const at = now();
    if (toX(at) < 0 || toX(at) > timeline.clientWidth) state.scroll = Math.max(0, at - 5);
    redraw();
  };
  /** With a multicam strip selected, a number from the playhead on is the channel it shows. */
  const cameraTo = (n) => { if (selected()?.type !== 'MULTICAM') return false; run('split_multicam', { camera: n }); return true; };
  const toggleView = (key, label, name) => ({ label, icon: name, checked: Boolean(state[key]), testid: `seq-menu-${key}`, onClick: () => { state[key] = !state[key]; api.viewChanged(key); rebuild(); } });
  const tagItems = () => ['NONE', ...Object.keys(TAG_COLORS)].map((color) => item('strip_color_tag_set', { color }, { label: color === 'NONE' ? t('None', '없음') : t(`Color ${Number(color.slice(-2))}`, `색 ${Number(color.slice(-2))}`), icon: color === 'NONE' ? 'close' : 'color', testid: undefined }));

  const viewMenu = () => [
    item('view_all', {}, { shortcut: 'Home' }), item('view_selected', {}, { shortcut: 'Num .' }), item('view_frame', {}, { shortcut: 'Num 0' }),
    { label: t('Zoom In', '확대'), icon: 'add', onClick: () => zoomAt(1.5) }, { label: t('Zoom Out', '축소'), icon: 'remove', onClick: () => zoomAt(1 / 1.5) }, previewZoom(), null,
    item('set_range_to_strips', { preview: true }, { label: t('Preview Range from Strips', '미리보기 범위를 스트립에'), shortcut: 'P' }), item('preview_range_clear', {}, { shortcut: 'Alt+P' }), item('set_range_to_strips', { preview: false }, { label: t('Frame Range from Strips', '프레임 범위를 스트립에'), testid: 'seq-op-range-strips' }), null,
    item('strip_jump', { next: true }, { label: t('Next Strip Edge', '다음 스트립 경계'), shortcut: 'PgUp' }), item('strip_jump', { next: false }, { label: t('Previous Strip Edge', '이전 스트립 경계'), icon: 'prev', shortcut: 'PgDn', testid: 'seq-op-jump-prev' }), null,
    toggleView('seconds', t('Show Seconds', '초로 보기'), 'clock'), toggleView('channelList', t('Channels', '채널 목록'), 'library'), toggleView('markers', t('Markers', '마커'), 'marker'), toggleView('thumbnails', t('Thumbnails', '작은 그림'), 'image'), toggleView('retiming', t('Retiming Keys', '속도 키'), 'seq-speed'), toggleView('scrubSound', t('Sound While Scrubbing', '훑을 때 소리 내기'), 'sound'),
  ];
  const RATIOS = [[8, '8:1', 'Ctrl+Num 8'], [4, '4:1', 'Ctrl+Num 4'], [2, '2:1', 'Ctrl+Num 2'], [1, '1:1', 'Num 1'], [0.5, '1:2', 'Num 2'], [0.25, '1:4', 'Num 4'], [0.125, '1:8', 'Num 8']];
  const previewZoom = () => ({ label: t('Preview Zoom', '화면 확대'), icon: 'ed-image', testid: 'seq-menu-zoom', items: [
    item('view_all_preview', {}, { shortcut: 'Home' }), null, ...RATIOS.map(([ratio, label, shortcut]) => item('view_zoom_ratio', { ratio }, { label, shortcut, testid: `seq-op-zoom-${label.replace(':', '-')}` })), null,
    item('view_ghost_border', {}, { shortcut: 'O' }), item('sample'),
  ] });
  const selectMenu = () => [
    item('select_all', { action: 'SELECT' }, { label: t('All', '모두'), shortcut: 'A' }), item('select_all', { action: 'DESELECT' }, { label: t('None', '선택 해제'), shortcut: 'Alt+A', testid: 'seq-op-select-none' }), item('select_all', { action: 'INVERT' }, { label: t('Invert', '선택 반전'), shortcut: 'Ctrl+I', testid: 'seq-op-select-invert' }), null,
    { label: t('Box Select', '상자 선택'), icon: 'tool-box', shortcut: 'B', testid: 'seq-box', onClick: () => boxModal(false) }, { label: t('Box Select Handles', '핸들 상자 선택'), icon: 'seq-handles', shortcut: 'Ctrl+B', testid: 'seq-box-handles', onClick: () => boxModal(true) }, null,
    item('select_more', {}, { shortcut: 'Ctrl+Num +' }), item('select_less', {}, { shortcut: 'Ctrl+Num -' }), item('select_linked', {}, { shortcut: 'Ctrl+L' }), null,
    { label: t('Side of the Selection', '선택한 것의 옆쪽'), icon: 'tool-select', disabled: !picked().length, testid: 'seq-menu-side', items: [['LEFT', t('Left', '왼쪽')], ['RIGHT', t('Right', '오른쪽')], ['BOTH', t('Both', '양쪽')]].map(([side, label]) => item('select_side', { side }, { label, testid: `seq-op-side-${side.toLowerCase()}` })) },
    { label: t('Side of the Playhead', '재생 헤드 기준'), icon: 'ed-timeline', testid: 'seq-menu-frame', items: [['LEFT', t('Before', '앞'), '['], ['RIGHT', t('After', '뒤'), ']'], ['CURRENT', t('Under It', '걸친 것'), undefined]].map(([side, label, shortcut]) => item('select_side_of_frame', { side }, { label, shortcut, testid: `seq-op-frame-${side}` })) },
    { label: t('Handles', '핸들'), icon: 'seq-handles', disabled: !picked().length, testid: 'seq-menu-handles', items: [['BOTH', 'Both', '양쪽'], ['LEFT', 'Left', '왼쪽'], ['RIGHT', 'Right', '오른쪽'], null, ['BOTH_NEIGHBORS', 'Both Neighbors', '양쪽 이웃'], ['LEFT_NEIGHBOR', 'Left Neighbor', '왼쪽 이웃'], ['RIGHT_NEIGHBOR', 'Right Neighbor', '오른쪽 이웃']].map((x) => x && item('select_handles', { side: x[0] }, { label: t(x[1], x[2]), testid: `seq-op-handles-${x[0]}` })) },
    { label: t('Grouped', '묶음으로'), icon: 'group', disabled: !picked().length, testid: 'seq-menu-grouped', items: groupItems() },
  ];
  const GROUPS = [['TYPE', 'Type', '종류'], ['TYPE_BASIC', 'Sound or Picture', '소리인지 그림인지'], ['TYPE_EFFECT', 'Effect or Not', '효과인지 아닌지'], ['DATA', 'Same Source', '같은 원본'], ['EFFECT', 'What Effects Work On', '효과가 쓰는 것'], ['EFFECT_LINK', 'Linked by Effects', '효과로 이어진 것'], ['OVERLAP', 'Overlapping in Time', '시간이 겹치는 것'], ['CHANNEL', 'Same Channel', '같은 채널']];
  const groupItems = () => GROUPS.map(([type, en, ko]) => item('select_grouped', { type }, { label: t(en, ko), testid: `seq-op-group-${type}` }));
  /** The speed of the stretches before the picked keys, typed. */
  const askSpeed = () => askOp(app, 'sequencer.retiming_segment_speed_set', { width: 340, height: 190, after: rebuild });
  const previewDuplicate = () => { if (picked().length && run('preview_duplicate_move')) preview.tool('MOVE', { amend: true }); };
  const marker = () => (app.doc.markers ?? []).find((m) => m.sel) ?? (app.doc.markers ?? []).find((m) => m.frame === app.doc.frame);
  const markerMenu = () => [
    item('marker.add', {}, { shortcut: 'M' }),
    { label: t('Delete Marker', '마커 삭제'), icon: 'delete', disabled: !marker(), testid: 'seq-marker-delete', onClick: () => { const m = marker(); app.doc.markers = app.doc.markers.filter((x) => x !== m); app.commit(t('Delete Marker', '마커 삭제')); redraw(); } },
    { label: t('Rename Marker...', '마커 이름 바꾸기...'), icon: 'rename', disabled: !marker(), testid: 'seq-marker-rename', onClick: () => renameMarker(marker()) }, null,
    { label: t('Next Marker', '다음 마커'), icon: 'next', onClick: () => jumpMarker(1) }, { label: t('Previous Marker', '이전 마커'), icon: 'prev', onClick: () => jumpMarker(-1) }, null, toggleView('syncMarkers', t('Markers Move Along with Strips', '마커도 스트립과 함께 이동'), 'link'),
  ];
  const jumpMarker = (d) => { const list = (app.doc.markers ?? []).map((m) => m.frame).filter((f) => (f - app.doc.frame) * d > 0); if (list.length) app.setFrame(d > 0 ? Math.min(...list) : Math.max(...list)); };
  const renameMarker = (m) => {
    const field = h('input', { type: 'text', className: 'text-field seq-rename', value: m.name, style: { left: `${Math.max(0, toX(innerFrame(app.doc, m.frame))) + channels.offsetWidth}px`, top: `${timeline.offsetTop + RULER}px` }, onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') field.value = m.name; field.blur(); } }, onBlur: () => { if (field.value && field.value !== m.name) { m.name = field.value; app.commit(t('Rename Marker', '마커 이름 바꾸기')); } field.remove(); redraw(); } });
    timeline.parentElement.append(field);
    field.focus(); field.select();
  };
  const stripMenu = () => {
    const s = selected();
    const some = picked().length > 0;
    return [
      { label: t('Cut at the Playhead', '재생 헤드에서 자르기'), icon: 'tool-knife', shortcut: 'K', testid: 'seq-menu-cut', onClick: cut }, item('split', { type: 'HARD' }, { label: t('Hold Split', '완전히 자르기'), shortcut: 'Shift+K', testid: 'seq-op-hard' }), null,
      item('copy', {}, { shortcut: 'Ctrl+C' }), item('paste', {}, { shortcut: 'Ctrl+V' }), item('paste', { keep_offset: true }, { label: t('Paste at the Old Time', '원래 시간에 붙여넣기'), shortcut: 'Ctrl+Shift+V', testid: 'seq-op-paste-keep' }), item('paste', { insert: true }, { label: t('Paste, Pushing the Rest', '뒤를 밀어내고 붙여넣기'), testid: 'seq-op-insert' }), { ...item('duplicate'), shortcut: 'Shift+D', onClick: () => duplicate() },
      { label: t('Delete', '삭제'), icon: 'delete', shortcut: 'X', disabled: !some, testid: 'seq-menu-delete', onClick: removeSelected }, item('ripple_delete', {}, { shortcut: 'Shift+X' }), item('delete', { delete_data: true }, { label: t('Delete Strips and Data', '스트립과 원본 데이터 삭제'), disabled: !some, testid: 'seq-op-delete-data' }), null,
      { label: t('Move and Time', '이동과 시간'), icon: 'tool-move', items: [item('snap', {}, { shortcut: 'Shift+S' }), item('swap', { side: 'LEFT' }, { label: t('Swap with the Left', '왼쪽과 자리 바꾸기'), shortcut: 'Alt+←', testid: 'seq-op-swap-left' }), item('swap', { side: 'RIGHT' }, { label: t('Swap with the Right', '오른쪽과 자리 바꾸기'), shortcut: 'Alt+→' }), { ...item('slip'), shortcut: 'S', onClick: () => askOp(app, 'sequencer.slip', { width: 340, height: 190, after: rebuild }) }, item('offset_clear', {}, { shortcut: 'Alt+O' }), null, item('gap_remove', { all: false }, { shortcut: 'Backspace' }), item('gap_remove', { all: true }, { label: t('Remove All Gaps', '빈틈 모두 없애기'), shortcut: 'Shift+Backspace', testid: 'seq-op-gaps' }), item('gap_insert', {}, { shortcut: 'Shift+=' })] },
      { label: t('Retiming', '속도 키'), icon: 'seq-speed', disabled: !some, items: [
        item('retiming_show', {}, { shortcut: 'Ctrl+R', checked: picked().some((q) => q.retime && q.showRetime !== false) }), null, item('retiming_key_add'),
        { ...item('retiming_add_freeze_frame_slide'), label: t('Add Freeze Frame', '정지 화면 넣기'), onClick: () => slideKey('freeze_frame') }, { ...item('retiming_add_transition_slide'), label: t('Add Speed Transition', '속도 전환 넣기'), onClick: () => slideKey('transition') },
        { ...item('retiming_segment_speed_set'), shortcut: 'R', onClick: askSpeed }, item('retiming_key_delete'), item('retiming_reset'),
      ] },
      { label: t('Transform', '변환'), icon: 'tool-transform', disabled: !some, items: [...['POSITION', 'SCALE', 'ROTATION', 'ALL'].map((property, i) => item('strip_transform_clear', { property }, { label: [t('Clear Position', '위치 되돌리기'), t('Clear Scale', '크기 되돌리기'), t('Clear Rotation', '회전 되돌리기'), t('Clear All', '모두 되돌리기')][i], testid: `seq-op-clear-${property}` })), null, ...['FIT', 'FILL', 'STRETCH', 'ORIGINAL'].map((fit) => item('strip_transform_fit', { fit_method: fit }, { label: named('fit')(fit), testid: `seq-op-fit-${fit}` }))] },
      { label: t('Effect Strip', '효과 스트립'), icon: 'modifier', disabled: !some, items: [...effectItems(), null, item('swap_inputs', {}, { shortcut: 'Alt+S' }), item('reassign_inputs', {}, { shortcut: 'R' })] },
      { label: t('Fade', '페이드'), icon: 'seq-fade', disabled: !some, items: [...fadeItems(app, rebuild), item('fades_clear'), item('crossfade_sounds')] },
      { label: t('Connections', '연결'), icon: 'link', disabled: !some, items: [item('connect', {}, { shortcut: 'Ctrl+Alt+C' }), item('disconnect'), item('swap_data')] },
      { label: t('Show and Lock', '보이기와 잠금'), icon: 'eye', items: [item('mute', {}, { shortcut: 'H' }), item('mute', { unselected: true }, { label: t('Mute the Others', '나머지 끄기'), shortcut: 'Shift+H', testid: 'seq-op-mute-others' }), item('unmute', {}, { shortcut: 'Alt+H' }), item('lock', {}, { shortcut: 'Ctrl+H' }), item('unlock', {}, { shortcut: 'Ctrl+Alt+H' })] },
      { label: t('Color Tag', '색 표'), icon: 'color', disabled: !some, items: tagItems() },
      { label: t('Movies and Images', '동영상과 이미지'), icon: 'video', disabled: !some, testid: 'seq-menu-media', items: [
        item('change_path'), item('reload', {}, { shortcut: 'Alt+R' }), item('reload', { adjust_length: true }, { label: t('Reload and Adjust Length', '다시 읽고 길이 맞추기'), shortcut: 'Shift+Alt+R', testid: 'seq-op-reload-adjust' }), item('rendersize'), null,
        item('deinterlace_selected_movies'), item('images_separate', {}, { shortcut: 'Y' }), item('scene_frame_range_update'),
        ...(s?.type === 'SCENE' ? [{ label: t('Change Scene', '장면 바꾸기'), icon: 'scene', items: (app.doc.scenes ?? []).map((q) => item('change_scene', { scene: q.id }, { label: q.name, icon: 'scene', checked: q.id === s.scene, testid: `seq-op-scene-${q.name}` })) }] : []),
        { ...item('enable_proxies'), onClick: () => askOp(app, 'sequencer.enable_proxies', { width: 340, height: 260, after: rebuild }) }, item('rebuild_proxy'),
      ] },
      { label: t('Sound', '소리'), icon: 'sound', disabled: !picked().some((q) => ['SOUND', 'MOVIE'].includes(q.type)), testid: 'seq-menu-sound', items: [item('sound.open'), item('sound.open_mono'), item('sound.unpack'), null, item('sound.bake_animation')] }, null,
      { label: t('Make Meta Strip', '메타 스트립 만들기'), icon: 'join', shortcut: 'Ctrl+G', disabled: !some, testid: 'seq-meta-make', onClick: metaMake },
      { label: t('Separate Meta Strip', '메타 스트립 풀기'), icon: 'restore', shortcut: 'Ctrl+Alt+G', disabled: s?.type !== 'META', testid: 'seq-meta-separate', onClick: metaSeparate },
      { label: opened().length && s?.type !== 'META' ? t('Leave the Meta Strip', '메타 스트립에서 나가기') : t('Open the Meta Strip', '메타 스트립 열기'), icon: 'import', shortcut: 'Tab', disabled: !opened().length && s?.type !== 'META', testid: 'seq-meta-toggle', onClick: metaToggle },
    ];
  };
  /** What the clipboard of the system holds, else what was copied here last. */
  const pasteText = () => {
    const own = () => run('text_edit_paste');
    if (navigator.clipboard?.readText) navigator.clipboard.readText().then((string) => (string ? run('text_insert', { string }) : own()), own); else own();
  };
  const CARET = [['LINE_BEGIN', 'Start of Line', '줄 처음', 'Home'], ['LINE_END', 'End of Line', '줄 끝', 'End'], ['TEXT_BEGIN', 'Start of Text', '글 처음', 'Ctrl+Home'], ['TEXT_END', 'End of Text', '글 끝', 'Ctrl+End'], ['PREVIOUS_WORD', 'Previous Word', '앞 낱말', 'Ctrl+←'], ['NEXT_WORD', 'Next Word', '뒤 낱말', 'Ctrl+→']];
  const textItems = () => {
    const step = (id, values, more) => { const it = item(id, values, more); return { ...it, onClick: () => { preview.settle(); it.onClick(); preview.takeKeys(); } }; };
    return [
      step('text_edit_cut', {}, { shortcut: 'Ctrl+X' }), step('text_edit_copy', {}, { shortcut: 'Ctrl+C' }), { ...step('text_edit_paste'), shortcut: 'Ctrl+V', disabled: false, onClick: () => { preview.settle(); pasteText(); preview.takeKeys(); } },
      step('text_select_all', {}, { shortcut: 'Ctrl+A' }), step('text_deselect_all'), step('text_line_break', {}, { shortcut: 'Enter' }), step('text_delete', {}, { shortcut: 'Del' }),
      { label: t('Move the Cursor', '글자 커서 옮기기'), icon: 'text', testid: 'seq-menu-caret', items: CARET.map(([type, en, ko, shortcut]) => step('text_cursor_move', { type }, { label: t(en, ko), shortcut, testid: `seq-op-caret-${type}` })) },
      { ...item('text_edit_mode_toggle'), label: t('Stop Writing', '쓰기 끝내기'), shortcut: 'Esc', onClick: () => preview.write(false) }, null,
    ];
  };
  const imageMenu = () => {
    const s = selected();
    const none = !picked().length;
    return [
      ...(preview.writing() ? textItems() : s?.type === 'TEXT' ? [{ ...item('text_edit_mode_toggle'), shortcut: 'Tab', onClick: () => preview.write(true) }, null] : []),
      { label: t('Crop', '잘라내기'), icon: 'tool-box', shortcut: 'C', checked: preview.cropping, disabled: none, testid: 'seq-crop-mode', onClick: () => preview.crop() },
      ...['POSITION', 'SCALE', 'ROTATION', 'ALL'].map((property, i) => item('strip_transform_clear', { property }, { label: [t('Clear Position', '위치 되돌리기'), t('Clear Scale', '크기 되돌리기'), t('Clear Rotation', '회전 되돌리기'), t('Clear All', '모두 되돌리기')][i], shortcut: ['Alt+G', 'Alt+S', 'Alt+R', null][i], testid: undefined })), null,
      ...['FIT', 'FILL', 'STRETCH', 'ORIGINAL'].map((fit) => item('strip_transform_fit', { fit_method: fit }, { label: named('fit')(fit), testid: undefined })), null,
      { ...item('preview_duplicate_move'), label: t('Duplicate', '복제'), shortcut: 'Shift+D', onClick: previewDuplicate }, item('rendersize', {}, { testid: undefined }),
      item('keyframe_insert', { path: 'opacity' }, { label: t('Key the Opacity', '불투명도 키 넣기'), shortcut: 'I' }),
      { label: t('Fit the Preview', '화면 맞추기'), icon: 'fullscreen', shortcut: 'Home', onClick: () => run('view_all_preview') }, previewZoom(), toggleView('gizmo', t('Handles on the Picture', '그림 위 핸들'), 'tool-transform'), toggleView('safe', t('Safe Areas', '안전 영역'), 'grid'),
    ];
  };
  const duplicate = (modal = false) => { if (picked().length && run(modal ? 'duplicate_move' : 'duplicate') && modal && over) moveStrips(over, { modal: true, amend: true }); };
  /** Adds a held picture or a gradual change of speed, whose length then follows the pointer. */
  const slideKey = (kind) => { if (run(`retiming_add_${kind}_slide`, over ? {} : { duration: kind === 'transition' ? 12 : 24 }) && over) dragKeys(over, { modal: true, amend: true, ease: kind === 'transition' }); };
  const pickLinked = (extend) => { const strip = over && hit(over).strip; if (strip) run('select_linked_pick', { strip: strip.id, extend }); };
  /** Which part stays picked after a cut: the one the pointer is on. */
  const cutSide = () => (over ? { side: hit(over).frame < now() ? 'LEFT' : 'RIGHT' } : {});
  timeline.addEventListener('dblclick', (e) => { const at = hit(e); if (at.strip?.type === 'META') { selectStrips(seq(), [at.strip], { alone: true }); metaToggle(); } else if (at.strip?.type === 'TEXT') preview.write(true); });
  timeline.addEventListener('contextmenu', (e) => { e.preventDefault(); const at = hit(e); if (markerAt(at)) { for (const m of app.doc.markers) m.sel = m === markerAt(at); openMenu(markerMenu(), e.clientX, e.clientY); return; } if (at.strip && !at.strip.sel) { selectStrips(seq(), [at.strip]); selectionChanged(); } openMenu(at.strip ? stripMenu() : addMenu(), e.clientX, e.clientY); });

  // ─────────────── the panel
  const syncProps = () => {
    const s = selected();
    const keyed = s && Object.keys(s.anim?.fcurves ?? {}).length;
    const key = JSON.stringify([state.tab, s, s ? picked().length : 0, keyed ? now() : 0, s?.proxy || s?.type === 'MOVIE' || s?.type === 'IMAGE' ? s && frames.builtSizes(s) : 0, preview.writing(), state.tab === 'VIEW' ? [state, preview.cacheSays(), app.doc.render.useSequencer, rootSeq().colorSpace] : 0, app.doc.masks?.length, app.doc.clips?.length, app.doc.images.length, t('a', 'b'), state.tab === 'VIEW' ? [onPicture.key(), onStrips.key()] : 0]);
    if (key === shown) return;
    if (shown && (app.widgetActive(props) || app.playing)) return;
    shown = key;
    tabs.replaceChildren(...[['STRIP', t('Strip', '스트립'), 'ed-sequencer'], ['VIEW', t('View', '보기'), 'eye']].map(([id, label, name]) => h('button', { type: 'button', className: `btn${state.tab === id ? ' primary' : ''}`, dataset: { testid: `seq-tab-${id}` }, onClick: () => { state.tab = id; rebuild(); } }, icon(name, 13), h('span', null, label))));
    const top = props.scrollTop;
    props.replaceChildren(...(state.tab === 'VIEW' ? [...viewPanels(app, api), ...onPicture.panels(), ...onStrips.panels()] : stripPanels(app, api)), ...addonPanelSections(app, 'SEQUENCE_EDITOR'));
    props.scrollTop = top;
  };

  const ro = new ResizeObserver(() => { channelsFor = ''; redraw(); });
  ro.observe(timeline);
  ro.observe(view);
  let lastFrame = app.doc.frame;
  const drawPreview = () => preview.draw();
  syncProps();
  return {
    update() { if (!app.playing) preview.stale(); syncProps(); redraw(); },
    frame() {
      const range = rootSeq().previewRange;
      if (app.playing && range && (app.doc.frame > range[1] || app.doc.frame < range[0])) app.setFrame(range[0]);
      if (app.doc.frame !== lastFrame) { lastFrame = app.doc.frame; if (state.scrubSound && !app.playing) app.soundPlayer?.scrub?.(); }
      if (dirty || app.playing) { dirty = false; lineDirty = false; drawPreview(); drawTimeline(); syncChannels(); } else if (lineDirty) { lineDirty = false; drawTimeline(); }
      onPicture.sync(); onStrips.sync();
    },
    header(hdr) {
      const tool = (name, title, testid, onClick, on = false) => h('button', { type: 'button', className: `hdr-btn${on ? ' on' : ''}`, title, dataset: { testid }, onClick }, icon(name, 13));
      const snap = tool('snap', t('Snap Strips (hold Ctrl to turn round)', '스트립 스냅 (Ctrl 을 누르면 반대로)'), 'seq-snap', () => { state.snap = !state.snap; snap.classList.toggle('on', state.snap); rebuild(); }, state.snap);
      hdr.append(
        menuTitle(t('View', '보기'), flat.withItems(viewMenu, ['zoom_border']), 'menu-seq-view'), menuTitle(t('Select', '선택'), selectMenu, 'menu-seq-select'), menuTitle(t('Marker', '마커'), markerMenu, 'menu-seq-marker'), menuTitle(t('Add', '추가'), addMenu, 'menu-seq-add'), menuTitle(t('Strip', '스트립'), stripMenu, 'menu-seq-strip'), menuTitle(t('Image', '이미지'), imageMenu, 'menu-seq-image'),
        tool('tool-knife', t('Cut at the playhead (K)', '재생 헤드에서 자르기 (K)'), 'seq-cut', cut), tool('delete', t('Delete the strip (X)', '스트립 삭제 (X)'), 'seq-delete', removeSelected), snap,
        select({ value: state.overlap, options: ['SHUFFLE', 'OVERWRITE', 'EXPAND'], nameOf: named('overlap'), testid: 'seq-overlap', onChange: (v) => { state.overlap = v; rebuild(); } }),
        h('span', { className: 'hdr-fill' }),
        button(t('Export Video', '동영상 내보내기'), () => app.op('sequencer.export_video'), { testid: 'seq-export', icon: 'export' }),
      );
    },
    onKey(e) {
      const key = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const plain = !ctrl && !e.altKey && !e.shiftKey;
      const under = preview.under();
      if (preview.writing()) { preview.takeKeys(); return true; }
      if (!preview.modal() && (under ? preview.flat : flat).onKey(e)) return true;
      if (under && plain && ['g', 'r', 's'].includes(key)) return preview.tool({ g: 'MOVE', r: 'TURN', s: 'SCALE' }[key]);
      if (under && e.altKey && !ctrl && ['g', 'r', 's'].includes(key)) { run('strip_transform_clear', { property: { g: 'POSITION', r: 'ROTATION', s: 'SCALE' }[key] }); return true; }
      if (under && plain && key === 'c') { preview.crop(); return true; }
      if (key === 'k' && !ctrl) { run('split', { type: e.shiftKey ? 'HARD' : 'SOFT', ...cutSide() }); return true; }
      if (under && ['Numpad1', 'Numpad2', 'Numpad4', 'Numpad8'].includes(e.code) && !e.altKey) { const n = Number(e.code.slice(6)); run('view_zoom_ratio', { ratio: ctrl ? n : 1 / n }); return true; }
      if (e.code === 'Numpad0' && plain) { run('view_frame'); return true; }
      if (e.code === 'NumpadDecimal' && plain) { run('view_selected'); return true; }
      if (/^[1-9]$/.test(e.key) && !ctrl && !e.altKey && cameraTo(Number(e.key))) return true;
      if (under && plain && key === 'o') { run('view_ghost_border'); return true; }
      if (under && e.shiftKey && key === 'd' && !ctrl) { previewDuplicate(); return true; }
      if (under && plain && key === 'b') { preview.box(); return true; }
      if (ctrl && e.altKey && key === 'c') { run('connect'); return true; }
      if (key === 'r' && !under) {
        if (ctrl) run('retiming_show');
        else if (e.altKey) run('reload', { adjust_length: e.shiftKey });
        else if (e.shiftKey) return false;
        else if (pickedKeys(seq()).length) askSpeed();
        else run('reassign_inputs');
        return true;
      }
      if (key === 'g' && ctrl && !e.shiftKey) { if (e.altKey) metaSeparate(); else metaMake(); return true; }
      if (e.key === 'Tab') { if (selected()?.type === 'TEXT') preview.write(true); else metaToggle(); return true; }
      if (key === 'x' && e.shiftKey) { run('ripple_delete'); return true; }
      if ((key === 'x' && plain) || e.key === 'Delete') { removeSelected(); return true; }
      if (key === 'a' && e.shiftKey) { const r = timeline.getBoundingClientRect(); openMenu(addMenu(), over?.clientX ?? r.left + 20, over?.clientY ?? r.top + 20); return true; }
      const strips = {
        a: () => run('select_all', { action: e.altKey ? 'DESELECT' : 'SELECT' }), i: () => (ctrl ? run('select_all', { action: 'INVERT' }) : selected() && run('keyframe_insert', { path: fadePath(selected()) })), l: () => { if (ctrl) run('select_linked'); else pickLinked(e.shiftKey); return true; }, b: () => { boxModal(ctrl); return true; }, e: () => (ctrl ? run('refresh_all') : undefined), y: () => (plain ? run('images_separate') : undefined),
        '[': () => run('select_side_of_frame', { side: 'LEFT' }), ']': () => run('select_side_of_frame', { side: 'RIGHT' }), '{': () => run('select_side_of_frame', { side: 'LEFT', extend: true }), '}': () => run('select_side_of_frame', { side: 'RIGHT', extend: true }),
        h: () => run(ctrl ? (e.altKey ? 'unlock' : 'lock') : e.altKey ? 'unmute' : 'mute', { unselected: e.shiftKey }), c: () => (ctrl ? run('copy') : undefined), v: () => (ctrl ? run('paste', { keep_offset: e.shiftKey }) : undefined), d: () => e.shiftKey && (duplicate(true), true),
        g: () => {
          if (e.shiftKey) { openMenu(groupItems(), over?.clientX ?? 200, over?.clientY ?? 200); return true; }
          if (!plain || !over) return undefined;
          if (pickedKeys(seq()).length) dragKeys(over, { modal: true }); else moveStrips(over, { modal: true });
          return true;
        },
        s: () => (e.shiftKey ? run('snap') : e.altKey ? run('swap_inputs') : plain && over && (slip(over, { modal: true }), true)), m: () => plain && app.op('marker.add'),
        p: () => (e.altKey ? run('preview_range_clear') : run('set_range_to_strips', { preview: true })), o: () => { if (e.altKey) return run('offset_clear'); state.overlay = state.overlay === 'OFF' ? 'RECTANGLE' : 'OFF'; rebuild(); return true; },
        home: () => { run(under ? 'view_all_preview' : 'view_all'); return true; }, '.': () => { run('view_selected'); return true; }, backspace: () => run('gap_remove', { all: e.shiftKey }), '+': () => run(ctrl ? 'select_more' : 'gap_insert'), '=': () => (ctrl ? run('select_more') : e.shiftKey ? run('gap_insert') : undefined), '-': () => (ctrl ? run('select_less') : undefined),
        pageup: () => run('strip_jump', { next: true, center: e.altKey }), pagedown: () => run('strip_jump', { next: false, center: e.altKey }),
      }[key];
      return strips ? strips() !== undefined : false;
    },
    dispose() { onPicture.dispose(); onStrips.dispose(); stopReady(); flat.dispose(); ro.disconnect(); preview.dispose(); root.remove(); },
    api: { hovered: () => Boolean(over) || preview.under(), viewAll, viewSelected, viewFrame, boxModal, duplicate, slideKey, state, add, cut, selected, picked, seq, drawPreview, exportVideo: app.exportSequenceVideo, refresh: rebuild, clearCache: preview.clearCache, preview: preview.canvas, stage: preview, transition, toX, metaMake, metaSeparate, metaToggle, opened, frames },
  };
}
