// package designfile — Video Format: Corrections (brightness / contrast) and Color (recolor,
// saturation) drawn live with CSS / SVG filters (editor, show, thumbnails), the Video Styles gallery
// (frames, shapes, effects), Compress Media (Full HD / HD / Standard), Optimize Media Compatibility
// (MP4 / H.264 when the browser can encode it) and Save Media As.
//   e.videoFx = { brightness −100..100, contrast −100..100, saturation 0..400 (%), recolor: null |
//                 { kind: 'gray'|'sepia'|'washout'|'black'|'duotone', color }, style: <VIDEO_STYLES id> | null }
import { resolveColor } from '../core/model.js';

const hx = (c) => { const m = /^#?([0-9a-f]{6})/i.exec(c || ''); const n = m ? parseInt(m[1], 16) : 0x3b82f6; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

/** CSS filter + SVG defs for a video's corrections / colour (DOM-free). */
export function videoFxCss(e, theme, idPrefix = 'vfx') {
  const f = e?.videoFx;
  if (!f) return { filter: '', defs: '' };
  const parts = [];
  let defs = '';
  if (f.brightness) parts.push(`brightness(${(1 + f.brightness / 100).toFixed(3)})`);
  if (f.contrast) parts.push(`contrast(${(1 + f.contrast / 100).toFixed(3)})`);
  if (f.saturation != null && f.saturation !== 100) parts.push(`saturate(${(f.saturation / 100).toFixed(3)})`);
  const rc = f.recolor;
  if (rc?.kind === 'gray') parts.push('grayscale(1)');
  else if (rc?.kind === 'sepia') parts.push('sepia(1)');
  else if (rc?.kind === 'washout') parts.push('grayscale(.4) contrast(.45) brightness(1.45)');
  else if (rc?.kind === 'black') parts.push('grayscale(1) contrast(25)');
  else if (rc?.kind === 'duotone') {
    const [r, g, b] = hx(resolveColor(rc.color || 'theme:accent1', theme));
    const id = `${idPrefix}-duo-${r}-${g}-${b}`;
    defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0"/><feComponentTransfer><feFuncR type="table" tableValues="${(r / 255 * 0.25).toFixed(3)} ${(r / 255).toFixed(3)} 1"/><feFuncG type="table" tableValues="${(g / 255 * 0.25).toFixed(3)} ${(g / 255).toFixed(3)} 1"/><feFuncB type="table" tableValues="${(b / 255 * 0.25).toFixed(3)} ${(b / 255).toFixed(3)} 1"/></feComponentTransfer></filter></svg>`;
    parts.push(`url(#${id})`);
  }
  return { filter: parts.join(' '), defs };
}
export const RECOLORS = [null, { kind: 'gray' }, { kind: 'sepia' }, { kind: 'washout' }, { kind: 'black' }, ...['theme:accent1', 'theme:accent2', 'theme:accent3', 'theme:accent4', 'theme:accent5', 'theme:accent6', '#1e3a8a', '#7c2d12'].map((c) => ({ kind: 'duotone', color: c }))];
export const BC_PRESETS = [-40, -20, 0, 20, 40];
export const SAT_PRESETS = [0, 33, 66, 100, 133, 166, 200, 300, 400];

// ── Video Styles: 33 frames / shapes / effects (Subtle · Moderate · Intense) ──
const shadow = (blur, dy, a = '59') => ({ kind: 'outer', color: `#000000${a}`, blur, dx: 0, dy });
const bevel = (kind, w = 8, material = 'plastic') => ({ bevel: { kind, w, h: w }, bevelB: null, depth: null, contour: null, material, lighting: 'threePt', lightAngle: 0 });
const V = (id, cat, ko, en, p) => ({ id, cat, ko, en, p });
export const VIDEO_STYLES = [
  // Subtle
  V('simpleFrame', 'subtle', '단순형 프레임', 'Simple Frame', { line: { color: '#ffffff', width: 6, dash: 'solid' } }),
  V('simpleFrameBlack', 'subtle', '단순형 프레임, 검정', 'Simple Frame, Black', { line: { color: '#000000', width: 6, dash: 'solid' } }),
  V('thinFrame', 'subtle', '얇은 테두리', 'Thin Border', { line: { color: 'theme:text', width: 2, dash: 'solid' } }),
  V('accentFrame', 'subtle', '강조색 테두리', 'Accent Border', { line: { color: 'theme:accent1', width: 4, dash: 'solid' } }),
  V('rounded', 'subtle', '둥근 사각형', 'Rounded Rectangle', { radius: 18 }),
  V('softShadow', 'subtle', '부드러운 그림자', 'Soft Shadow', { shadow: shadow(14, 6, '40') }),
  V('softEdges', 'subtle', '부드러운 가장자리 사각형', 'Soft Edge Rectangle', { softEdge: 10 }),
  V('dashed', 'subtle', '점선 테두리', 'Dashed Border', { line: { color: 'theme:accent2', width: 3, dash: 'dash' } }),
  V('ellipse', 'subtle', '타원', 'Oval', { mask: 'ellipse' }),
  V('roundDiag', 'subtle', '대각선 방향 모서리 둥근', 'Round Diagonal Corner', { mask: 'round2DiagRect' }),
  // Moderate
  V('dropShadow', 'moderate', '그림자 사각형', 'Drop Shadow Rectangle', { shadow: shadow(18, 10) }),
  V('roundedShadow', 'moderate', '둥근 그림자', 'Rounded Shadow', { radius: 22, shadow: shadow(16, 8) }),
  V('reflected', 'moderate', '반사된 사각형', 'Reflected Rectangle', { reflection: { opacity: 0.35, gap: 2, size: 40 } }),
  V('reflectedRounded', 'moderate', '반사된 둥근 사각형', 'Reflected Rounded Rectangle', { radius: 20, reflection: { opacity: 0.35, gap: 2, size: 40 } }),
  V('glow', 'moderate', '네온', 'Glow', { glow: { color: 'theme:accent1', size: 12 } }),
  V('glowRounded', 'moderate', '네온 둥근', 'Rounded Glow', { radius: 20, glow: { color: 'theme:accent2', size: 12 } }),
  V('thickWhite', 'moderate', '두꺼운 흰색 프레임', 'Thick Frame, White', { line: { color: '#ffffff', width: 16, dash: 'solid' }, shadow: shadow(10, 4, '4d') }),
  V('thickBlack', 'moderate', '두꺼운 검정 프레임', 'Thick Frame, Black', { line: { color: '#111111', width: 16, dash: 'solid' } }),
  V('ovalFrame', 'moderate', '타원 프레임', 'Oval Frame', { mask: 'ellipse', line: { color: '#ffffff', width: 6, dash: 'solid' }, shadow: shadow(12, 6) }),
  V('snipped', 'moderate', '잘린 대각선 모서리', 'Snip Diagonal Corner', { mask: 'snip2DiagRect', line: { color: 'theme:accent1', width: 3, dash: 'solid' } }),
  V('hexagon', 'moderate', '육각형', 'Hexagon', { mask: 'hexagon' }),
  V('beveled', 'moderate', '입체 사각형', 'Beveled Rectangle', { format3d: bevel('circle', 8) }),
  // Intense
  V('bevelOval', 'intense', '입체 타원', 'Beveled Oval', { mask: 'ellipse', format3d: bevel('circle', 10), shadow: shadow(14, 8) }),
  V('perspectiveLeft', 'intense', '원근감 왼쪽', 'Perspective Left', { rot3d: { preset: 'perspectiveLeft', x: 20, y: 0, z: 0, persp: 45 }, shadow: shadow(16, 10) }),
  V('perspectiveRight', 'intense', '원근감 오른쪽', 'Perspective Right', { rot3d: { preset: 'perspectiveRight', x: -20, y: 0, z: 0, persp: 45 }, shadow: shadow(16, 10) }),
  V('perspectiveFloor', 'intense', '원근감 바닥', 'Perspective Floor', { rot3d: { preset: 'perspectiveRelaxed', x: 0, y: 22, z: 0, persp: 45 }, reflection: { opacity: 0.3, gap: 2, size: 35 } }),
  V('monitorGray', 'intense', '모니터, 회색', 'Monitor, Gray', { line: { color: '#4b5563', width: 18, dash: 'solid' }, radius: 8, format3d: bevel('angle', 6, 'metal'), shadow: shadow(18, 10) }),
  V('monitorBlack', 'intense', '모니터, 검정', 'Monitor, Black', { line: { color: '#0b0b0b', width: 20, dash: 'solid' }, radius: 10, shadow: shadow(20, 12, '73') }),
  V('canvas', 'intense', '캔버스', 'Canvas', { line: { color: '#f5f0e6', width: 22, dash: 'solid' }, shadow: shadow(12, 6, '4d'), format3d: bevel('softRound', 6, 'matte') }),
  V('metalFrame', 'intense', '금속 프레임', 'Metal Frame', { line: { color: '#9ca3af', width: 14, dash: 'solid' }, format3d: bevel('riblet', 8, 'metal') }),
  V('metalOval', 'intense', '금속 타원', 'Metal Oval', { mask: 'ellipse', line: { color: '#9ca3af', width: 10, dash: 'solid' }, format3d: bevel('circle', 8, 'metal') }),
  V('rotatedWhite', 'intense', '회전, 흰색', 'Rotated, White', { line: { color: '#ffffff', width: 10, dash: 'solid' }, rot3d: { preset: 'orthographicFront', x: 0, y: 0, z: -4, persp: 0 }, shadow: shadow(14, 8) }),
  V('glowBevel', 'intense', '네온 입체', 'Glowing Bevel', { radius: 14, glow: { color: 'theme:accent1', size: 10 }, format3d: bevel('convex', 8) }),
  V('softOval', 'intense', '부드러운 가장자리 타원', 'Soft Edge Oval', { mask: 'ellipse', softEdge: 16 }),
];
const STYLE_KEYS = ['mask', 'radius', 'line', 'shadow', 'glow', 'softEdge', 'reflection', 'format3d', 'rot3d'];
/** Apply a Video Style to an element in place (other style fields reset). */
export function applyVideoStyle(e, id) {
  const s = VIDEO_STYLES.find((x) => x.id === id);
  if (!s) return false;
  const reset = { mask: null, radius: 0, line: { color: '#000000', width: 0, dash: 'solid' }, shadow: null, glow: null, softEdge: 0, reflection: null, format3d: null, rot3d: null };
  for (const k of STYLE_KEYS) e[k] = JSON.parse(JSON.stringify(s.p[k] ?? reset[k]));
  e.videoFx = { brightness: 0, contrast: 0, saturation: 100, recolor: null, ...(e.videoFx || {}), style: id };
  return true;
}

// ── Compress Media / Optimize Compatibility ──
export const COMPRESS_PRESETS = {
  fullhd: { h: 1080, vbps: 6_000_000, abps: 192_000 },
  hd: { h: 720, vbps: 2_500_000, abps: 128_000 },
  standard: { h: 480, vbps: 1_000_000, abps: 96_000 },
};
/** Target size for a source size and quality (keeps the aspect, never upscales, even numbers). */
export function targetSize(w, h, quality) {
  const p = COMPRESS_PRESETS[quality] || COMPRESS_PRESETS.hd;
  const k = Math.min(1, p.h / Math.max(1, h));
  const ev = (v) => Math.max(2, Math.round(v * k / 2) * 2);
  return { w: ev(w), h: ev(h) };
}
/** Best recorder container: MP4 / H.264 when supported (compatibility), else WebM. */
export function pickRecorderMime(kind = 'video', wantMp4 = true) {
  const MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null;
  if (!MR) return null;
  const list = kind === 'audio'
    ? [...(wantMp4 ? ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'] : []), 'audio/webm;codecs=opus', 'audio/webm']
    : [...(wantMp4 ? ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'] : []), 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return list.find((m) => MR.isTypeSupported(m)) || null;
}

/**
 * Re-encodes one media file by playing it (real time) into MediaRecorder.
 * @returns Promise<{ data: Uint8Array, mime, w, h }>
 */
export function reencode(bytes, srcMime, { kind = 'video', quality = 'hd', mp4 = true, onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: srcMime }));
    const el = document.createElement(kind === 'audio' ? 'audio' : 'video');
    el.src = url; el.preload = 'auto'; el.playsInline = true; el.crossOrigin = 'anonymous';
    el.muted = false; el.volume = 0.0001;   // the audio track must play to be captured; keep it inaudible
    const p = COMPRESS_PRESETS[quality] || COMPRESS_PRESETS.hd;
    let rec = null, raf = 0, canvas = null, g = null;
    const chunks = [];
    const fail = (e) => { cleanup(); reject(e instanceof Error ? e : new Error(String(e))); };
    const cleanup = () => { cancelAnimationFrame(raf); try { el.pause(); } catch { /* */ } URL.revokeObjectURL(url); };
    signal?.addEventListener('abort', () => { try { rec?.stop(); } catch { /* */ } fail(new Error('cancelled')); });
    el.onerror = () => fail(new Error('this media file cannot be read here'));
    el.onloadedmetadata = async () => {
      try {
        const mime = pickRecorderMime(kind, mp4);
        if (!mime) throw new Error('MediaRecorder is not available');
        const src = el.captureStream ? el.captureStream() : el.mozCaptureStream();
        let stream;
        let size = { w: 0, h: 0 };
        if (kind === 'audio') stream = new MediaStream(src.getAudioTracks());
        else {
          size = targetSize(el.videoWidth || 640, el.videoHeight || 360, quality);
          canvas = document.createElement('canvas'); canvas.width = size.w; canvas.height = size.h;
          g = canvas.getContext('2d');
          stream = canvas.captureStream(30);
          for (const a of src.getAudioTracks()) stream.addTrack(a);
          const draw = () => { g.drawImage(el, 0, 0, size.w, size.h); raf = requestAnimationFrame(draw); };
          draw();
        }
        rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: p.vbps, audioBitsPerSecond: p.abps });
        rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
        rec.onstop = async () => {
          cleanup();
          if (signal?.aborted) return;
          const blob = new Blob(chunks, { type: mime.split(';')[0] });
          resolve({ data: new Uint8Array(await blob.arrayBuffer()), mime: mime.split(';')[0], w: size.w, h: size.h });
        };
        el.ontimeupdate = () => onProgress(el.duration ? Math.min(1, el.currentTime / el.duration) : 0);
        el.onended = () => { setTimeout(() => { try { rec.stop(); } catch { /* */ } }, 150); };
        rec.start();
        await el.play();
      } catch (e) { fail(e); }
    };
  });
}
/** "12.3 MB" */
export function fmtBytes(n) { return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; }
