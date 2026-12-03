// Slide markup of the media package's elements: video / audio ('media'), live camera
// ('camera') and 3D models ('model3d'). Called by render/render.js for every mode:
//   edit / show  → live nodes (data-live) that media/live.js and media/showMedia.js bring to life
//   thumb / print → still pictures (poster frame, camera placeholder, 3D snapshot)
import { resolveColor } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { shapeGeometry } from '../render/shapes.js';
import { videoFxCss } from '../designfile/videoFormat.js';   // package designfile

const esc = escapeHtml;
const live = (mode) => mode === 'edit' || mode === 'show';

/** Clip / border of a framed media element (video, camera): mask preset, radius, line. */
function frame(e, ctx) {
  let clip = '';
  if (e.mask && e.mask !== 'rect') {
    try { clip = `clip-path:path('${shapeGeometry(e.mask, e.w, e.h, e.maskAdj).d}');`; } catch { clip = ''; }
  }
  const radius = e.radius ? `border-radius:${e.radius}px;` : '';
  const ln = e.line || {};
  let border = '';
  if (ln.width > 0) {
    const c = resolveColor(ln.color || '#000000', ctx.theme);
    if (clip) {
      let d = '';
      try { d = shapeGeometry(e.mask, e.w, e.h, e.maskAdj).d; } catch { d = ''; }
      border = `<svg width="${e.w}" height="${e.h}" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none"><path d="${d}" fill="none" stroke="${c}" stroke-width="${ln.width}"/></svg>`;
    } else border = `<div style="position:absolute;inset:0;border:${ln.width}px ${ln.dash && ln.dash !== 'solid' ? 'dashed' : 'solid'} ${c};${radius}box-sizing:border-box;pointer-events:none"></div>`;
  }
  const vfx = e.type === 'media' ? videoFxCss(e, ctx.theme, `${ctx.prefix || 'v'}-${e.id}`) : { filter: '', defs: '' };   // package designfile: Video Corrections / Color
  return { open: `${vfx.defs}<div class="el-media-frame" style="position:absolute;inset:0;overflow:hidden;${radius}${clip}${vfx.filter ? `filter:${vfx.filter};` : ''}">`, close: `</div>${border}` };
}

export const AUDIO_ICON = '<svg class="audio-icon" viewBox="0 0 48 48" width="100%" height="100%"><defs><linearGradient id="aig" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#60a5fa"/><stop offset="1" stop-color="#2563eb"/></linearGradient></defs><rect x="2" y="2" width="44" height="44" rx="10" fill="url(#aig)"/><path d="M11 19h7l9-7v24l-9-7h-7z" fill="#fff"/><path d="M31 18a8 8 0 0 1 0 12M34.5 14a13 13 0 0 1 0 20" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>';
const CAMERA_PH = '<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" width="100%" height="100%"><defs><linearGradient id="cph" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#334155"/><stop offset="1" stop-color="#0f172a"/></linearGradient></defs><rect width="100" height="100" fill="url(#cph)"/><circle cx="50" cy="40" r="15" fill="#94a3b8"/><path d="M22 92c2-18 14-28 28-28s26 10 28 28z" fill="#94a3b8"/><circle cx="84" cy="14" r="5" fill="#ef4444"/></svg>';
const MODEL_PH = '<svg viewBox="0 0 100 100" width="100%" height="100%"><path d="M50 12 84 30v40L50 88 16 70V30z" fill="#93c5fd" stroke="#2563eb" stroke-width="2"/><path d="M50 12 84 30 50 48 16 30z" fill="#dbeafe" stroke="#2563eb" stroke-width="2"/><path d="M50 48v40" stroke="#2563eb" stroke-width="2"/></svg>';

/** Element data the live layer needs (one attribute, JSON). */
const dataAttr = (o) => esc(JSON.stringify(o));

export function mediaHtml(e, ctx) {
  const url = e.media ? ctx.mediaUrl(e.media) : '';
  const poster = e.poster ? ctx.mediaUrl(e.poster) : '';
  const caps = e.captions ? ctx.mediaUrl(e.captions) : '';
  const info = dataAttr({ id: e.id, start: e.start || 0, end: e.end ?? null });
  if (e.kind === 'audio') {
    const audio = live(ctx.mode) ? `<audio class="el-audio" data-media-el="${e.id}" data-info="${info}" src="${esc(url)}" preload="${ctx.mode === 'show' ? 'auto' : 'none'}"></audio>` : '';
    const hideIcon = ctx.mode === 'show' && e.hideIcon;
    if (ctx.mode === 'print' && e.hideIcon) return '';
    return `${audio}<div class="audio-icon-box" style="position:absolute;inset:0;${hideIcon ? 'visibility:hidden;' : ''}">${poster ? `<img src="${esc(poster)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:contain">` : AUDIO_ICON}</div>`;
  }
  const f = frame(e, ctx);
  const track = caps ? `<track kind="captions" default srclang="und" label="Captions" src="${esc(caps)}">` : '';
  if (ctx.mode === 'show') {
    return `${f.open}<video class="el-video" data-media-el="${e.id}" data-info="${info}" src="${esc(url)}"${poster ? ` poster="${esc(poster)}"` : ''} playsinline preload="auto"${e.muted ? ' muted' : ''} style="width:100%;height:100%;object-fit:fill;background:#000;display:block">${track}</video>${f.close}`;
  }
  if (ctx.mode === 'edit') {
    return `${f.open}<video class="el-video" data-media-el="${e.id}" data-info="${info}" src="${esc(url)}#t=${Math.max(0.1, e.start || 0)}"${poster ? ` poster="${esc(poster)}"` : ''} preload="metadata" muted playsinline style="width:100%;height:100%;object-fit:fill;background:#000;display:block;pointer-events:none">${track}</video>${f.close}<div class="video-badge">▶</div>`;
  }
  // thumb / print: a still
  if (poster) return `${f.open}<img class="el-poster" src="${esc(poster)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:fill;display:block">${f.close}`;
  if (ctx.mode === 'thumb' && url) return `${f.open}<video src="${esc(url)}#t=${Math.max(0.1, e.start || 0)}" preload="metadata" muted style="width:100%;height:100%;object-fit:fill;background:#000;display:block"></video>${f.close}`;
  return `${f.open}<div style="width:100%;height:100%;background:#111"></div>${f.close}`;
}

export function cameraHtml(e, ctx) {
  const f = frame(e, ctx);
  if (live(ctx.mode)) {
    const info = dataAttr({ id: e.id, deviceId: e.deviceId || '', mirror: e.mirror !== false });
    return `${f.open}<div class="el-cam-ph" style="position:absolute;inset:0">${CAMERA_PH}</div><video class="el-camera" data-live="camera" data-info="${info}" autoplay muted playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;${e.mirror !== false ? 'transform:scaleX(-1);' : ''}pointer-events:none"></video>${f.close}`;
  }
  const poster = e.poster ? ctx.mediaUrl(e.poster) : '';
  return `${f.open}${poster ? `<img src="${esc(poster)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:cover;display:block">` : CAMERA_PH}${f.close}`;
}

export function model3dHtml(e, ctx) {
  const poster = e.poster ? ctx.mediaUrl(e.poster) : '';
  const still = poster ? `<img class="m3d-poster" src="${esc(poster)}" alt="" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain">` : `<div class="m3d-poster" style="position:absolute;inset:18%">${MODEL_PH}</div>`;
  if (live(ctx.mode) && e.media) {
    const src = ctx.mediaUrl(e.media);
    const info = dataAttr({ id: e.id, src, format: e.format || 'glb', rot: e.orbit, zoom: e.zoom ?? 1, pan: e.pan || { x: 0, y: 0 }, color: e.color || '#b8c2cf', animation: e.animation || null, w: e.w, h: e.h });
    return `${still}<canvas class="m3d-canvas" data-live="model3d" data-info="${info}" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas>`;
  }
  return still;
}
