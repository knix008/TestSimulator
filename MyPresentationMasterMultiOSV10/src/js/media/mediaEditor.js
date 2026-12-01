// Editor canvas extras of the media package: the playback bar under a selected video /
// audio (play, seek, volume — PowerPoint shows the same bar), and the 3D model handles
// (drag-to-rotate in the middle; Pan & Zoom mode: drag to pan, the side handle zooms).
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { canvas } from '../editor/canvas.js';
import { trimRange } from './mediaModel.js';
import { controlBar } from './showMedia.js';
import { editorPlayback, setOverride, clearOverride } from './live.js';
import { setModelView } from './mediaOps.js';

export const editorState = { panZoom: null };   // element id in Pan & Zoom mode
let bar = null;

const ROT_SVG = '<svg viewBox="0 0 24 24"><path d="M12 3c4.2 0 7.5 1.6 7.5 3.6S16.2 10.2 12 10.2 4.5 8.6 4.5 6.6" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linecap="round"/><path d="m4.5 6.6-1.4-2.2M4.5 6.6l2.3-1.4" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linecap="round"/><path d="M12 13.5 17 16v5l-5 2.5L7 21v-5z" fill="#93c5fd" stroke="#1d4ed8" stroke-width="1.2" stroke-linejoin="round"/><path d="M7 16l5 2.5 5-2.5M12 18.5V23.5" fill="none" stroke="#1d4ed8" stroke-width="1.2"/></svg>';
const ZOOM_SVG = '<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6" fill="#dcfce7" stroke="#16a34a" stroke-width="2"/><path d="m14.5 14.5 6 6" stroke="#16a34a" stroke-width="2.4" stroke-linecap="round"/><path d="M7 10h6M10 7v6" stroke="#15803d" stroke-width="1.8" stroke-linecap="round"/></svg>';

/** The media node of an element in the editor canvas. */
export function editorNode(id) {
  return canvas.slideEl?.querySelector(`.slide-layer [data-media-el="${CSS.escape(id)}"]`) || null;
}

export function toggleEditorPlay(e) {
  const node = editorNode(e.id);
  if (!node) return;
  const r = trimRange(e, node.duration || Infinity);
  if (node.paused) {
    if (node.currentTime < r.start || node.currentTime >= r.end - 0.05) { try { node.currentTime = r.start; } catch { /* */ } }
    node.muted = !!e.muted; node.volume = e.volume ?? 1;
    node.play().catch(() => {});
  } else node.pause();
}

function bindPlayback(node, e) {
  if (node._edBound) return;
  node._edBound = true;
  const save = () => editorPlayback.set(e.id, { time: node.currentTime, playing: !node.paused });
  node.addEventListener('timeupdate', () => {
    save();
    const r = trimRange(e, node.duration || Infinity);
    if (!node.paused && node.currentTime >= r.end - 0.03) { node.pause(); if (e.loop) { node.currentTime = r.start; node.play().catch(() => {}); } }
  });
  node.addEventListener('pause', save);
  node.addEventListener('play', save);
}

function mediaBar(e, P, ov) {
  const node = editorNode(e.id);
  if (!node) return;
  bindPlayback(node, e);
  const z = canvas.zoom;
  const p = P(e.x, e.y + e.h);
  const w = Math.max(280, e.w * z);
  bar = controlBar(node, {
    range: () => trimRange(e, node.duration || 0),
    onToggle: () => toggleEditorPlay(e),
    onSeek: (time) => { node.currentTime = time; editorPlayback.set(e.id, { time, playing: !node.paused }); },
    bookmarks: () => e.bookmarks || [],
  });
  bar.classList.add('media-bar-editor');
  bar.style.left = `${p.x + (e.w * z - w) / 2}px`;
  bar.style.top = `${p.y + 8}px`;
  bar.style.width = `${w}px`;
  ov.appendChild(bar);
}

/** Drag with window listeners: an overlay redraw during the drag (store change, poster refresh)
 *  removes the handle, but the drag still finishes. The override marks it as active. */
function drag(ev, id, move, up) {
  ev.preventDefault(); ev.stopPropagation();
  const x0 = ev.clientX, y0 = ev.clientY;
  const win = ev.currentTarget.ownerDocument.defaultView;
  setOverride(id, {});
  const mv = (m) => move(m.clientX - x0, m.clientY - y0, m);
  const end = (m) => { win.removeEventListener('pointermove', mv, true); win.removeEventListener('pointerup', end, true); win.removeEventListener('pointercancel', end, true); up(m.clientX - x0, m.clientY - y0); };
  win.addEventListener('pointermove', mv, true);
  win.addEventListener('pointerup', end, true);
  win.addEventListener('pointercancel', end, true);
}

function modelHandles(e, P, ov) {
  const z = canvas.zoom;
  const c = P(e.x + e.w / 2, e.y + e.h / 2);
  if (editorState.panZoom === e.id) {
    const cover = document.createElement('div');
    cover.className = 'm3d-pan-cover';
    const tl = P(e.x, e.y);
    cover.style.cssText = `left:${tl.x}px;top:${tl.y}px;width:${e.w * z}px;height:${e.h * z}px;transform:rotate(${e.rot || 0}deg)`;
    cover.title = t('md.panHint');
    cover.addEventListener('pointerdown', (ev) => {
      const p0 = { ...(e.pan || { x: 0, y: 0 }) };
      let next = p0;
      drag(ev, e.id, (dx, dy) => { next = { x: Math.round((p0.x + dx / (e.w * z)) * 1000) / 1000, y: Math.round((p0.y + dy / (e.h * z)) * 1000) / 1000 }; setOverride(e.id, { pan: next }); },
        () => { clearOverride(e.id); setModelView(e.id, { pan: next }, t('md.panZoom')); });
    });
    ov.appendChild(cover);
    const zh = document.createElement('div');
    zh.className = 'm3d-zoom-handle';
    zh.innerHTML = ZOOM_SVG;
    zh.title = t('md.zoomHint');
    const zp = P(e.x + e.w + 22 / z, e.y + e.h / 2);
    zh.style.left = `${zp.x}px`; zh.style.top = `${zp.y}px`;
    zh.addEventListener('pointerdown', (ev) => {
      const z0 = e.zoom || 1;
      let next = z0;
      drag(ev, e.id, (dx, dy) => { next = Math.round(Math.min(8, Math.max(0.1, z0 * Math.exp(-dy / 160))) * 100) / 100; setOverride(e.id, { zoom: next }); },
        () => { clearOverride(e.id); setModelView(e.id, { zoom: next }, t('md.panZoom')); });
    });
    ov.appendChild(zh);
  }
  const rh = document.createElement('div');
  rh.className = 'm3d-rot-handle';
  rh.innerHTML = ROT_SVG;
  rh.title = t('md.rotateHint');
  rh.style.left = `${c.x}px`; rh.style.top = `${c.y}px`;
  rh.addEventListener('pointerdown', (ev) => {
    const r0 = { ...(e.orbit || { x: 0, y: 0, z: 0 }) };
    let next = r0;
    rh.style.cursor = 'grabbing';
    drag(ev, e.id, (dx, dy) => {
      next = { x: Math.round(Math.max(-90, Math.min(90, r0.x + dy * 0.5))), y: Math.round(((r0.y + dx * 0.5) % 360 + 540) % 360 - 180), z: r0.z || 0 };
      setOverride(e.id, { rot: next });
    }, () => { rh.style.cursor = ''; clearOverride(e.id); setModelView(e.id, { orbit: next, view: 'custom' }, t('md.rotate3d')); });
  });
  ov.appendChild(rh);
}

export function initMediaEditor() {
  canvas.on('overlay', (e, P, ov) => {
    if (bar && !ov.contains(bar)) { bar.dispose(); bar = null; }
    if (e.type === 'media' && e.media) mediaBar(e, P, ov);
    else if (e.type === 'model3d' && e.media) modelHandles(e, P, ov);
  });
  store.on('selection', () => {
    if (editorState.panZoom && !store.selection.includes(editorState.panZoom)) editorState.panZoom = null;
    // a clip that is no longer selected stops (PowerPoint does the same)
    for (const [id, st] of editorPlayback) if (st.playing && !store.selection.includes(id)) { const n = editorNode(id); if (n) n.pause(); editorPlayback.delete(id); }
  });
  store.on('slide', () => editorPlayback.clear());
}
initMediaEditor();
