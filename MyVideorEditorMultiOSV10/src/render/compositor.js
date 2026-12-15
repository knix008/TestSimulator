// One frame of the video: the background colour, then every visible track from the back to the
// front, each clip placed (position, scale, rotation, crop, fit), animated (in / out, camera motion,
// shake), faded and coloured (GL effects), and transitions between neighbouring clips. The same code
// draws the preview, the export and the thumbnails, so what you see is what you get.
//
// `sources` gives the picture of a media clip at the time drawn:  sources.frame(clip) → { image, width, height } | null
import { clipEnd, mediaOf } from '../domain/project.js';
import { frameAt } from '../domain/timeline.js';
import { animatedSphere, animatedTransform } from '../domain/keyframes.js';
import { drawGenerator, drawShape, drawSticker, graphicSize, seeded } from './graphics.js';
import { drawText, measureText } from './textdraw.js';
import { cssFilterOf, needsEffects } from './effects-gl.js';
import { cutOut } from './mask.js';
import { drawArea } from './areas.js';
import { SphereView } from './sphere.js';
import { transitionById } from '../domain/presets.js';
import { drawMore } from './transitions-more.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeOut = (x) => 1 - (1 - clamp01(x)) ** 3;
const easeInOut = (x) => { const v = clamp01(x); return v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2; };
const easeBack = (x) => { const v = clamp01(x); const c = 1.70158; return 1 + (c + 1) * (v - 1) ** 3 + c * (v - 1) ** 2; };
const bounce = (x) => {
  const v = clamp01(x);
  if (v < 1 / 2.75) return 7.5625 * v * v;
  if (v < 2 / 2.75) return 7.5625 * (v - 1.5 / 2.75) ** 2 + 0.75;
  if (v < 2.5 / 2.75) return 7.5625 * (v - 2.25 / 2.75) ** 2 + 0.9375;
  return 7.5625 * (v - 2.625 / 2.75) ** 2 + 0.984375;
};

/** How an entrance (or exit, mirrored) looks at progress `p` (0 hidden → 1 in place). */
export function animationState(kind, p) {
  const s = { dx: 0, dy: 0, scale: 1, rotate: 0, alpha: 1, blur: 0, reveal: 1, wipe: 1 };
  if (!kind || kind === 'none' || p >= 1) return s;
  const e = easeOut(p);
  switch (kind) {
    case 'fade': s.alpha = e; break;
    case 'slideUp': s.dy = (1 - e) * 0.25; s.alpha = e; break;
    case 'slideDown': s.dy = -(1 - e) * 0.25; s.alpha = e; break;
    case 'slideLeft': s.dx = -(1 - e) * 0.35; s.alpha = e; break;
    case 'slideRight': s.dx = (1 - e) * 0.35; s.alpha = e; break;
    case 'zoomIn': s.scale = 0.3 + 0.7 * e; s.alpha = e; break;
    case 'zoomOut': s.scale = 1.8 - 0.8 * e; s.alpha = e; break;
    case 'pop': s.scale = Math.max(0.01, easeBack(p)); s.alpha = clamp01(p * 3); break;
    case 'bounce': s.dy = -(1 - bounce(p)) * 0.4; break;
    case 'drop': s.dy = -(1 - bounce(p)) * 0.6; s.alpha = clamp01(p * 4); break;
    case 'spin': s.rotate = (1 - e) * -180; s.scale = 0.2 + 0.8 * e; s.alpha = e; break;
    case 'blur': s.blur = (1 - e) * 24; s.alpha = e; break;
    case 'wipe': s.wipe = e; break;
    case 'typewriter': s.reveal = clamp01(p); break;
    case 'flicker': s.alpha = p > 0.85 ? 1 : (Math.floor(p * 14) % 2 ? 1 : 0.15); break;
    default: break;
  }
  return s;
}

/** The camera motion over a whole clip: scale and offset (fractions of the frame) at clip progress `k`. */
export function motionState(kind, k) {
  const e = easeInOut(k);
  switch (kind) {
    case 'zoomIn': return { scale: 1 + 0.18 * e, dx: 0, dy: 0 };
    case 'zoomOut': return { scale: 1.18 - 0.18 * e, dx: 0, dy: 0 };
    case 'panLeft': return { scale: 1.15, dx: 0.06 - 0.12 * e, dy: 0 };
    case 'panRight': return { scale: 1.15, dx: -0.06 + 0.12 * e, dy: 0 };
    case 'panUp': return { scale: 1.15, dx: 0, dy: 0.06 - 0.12 * e };
    case 'panDown': return { scale: 1.15, dx: 0, dy: -0.06 + 0.12 * e };
    case 'kenBurns': return { scale: 1.05 + 0.15 * e, dx: -0.04 * e, dy: -0.03 * e };
    default: return { scale: 1, dx: 0, dy: 0 };
  }
}

/** The fade multiplier of a clip at timeline time `t` (fade in from transparent, out to transparent). */
export function fadeAt(clip, t) {
  const local = t - clip.start;
  let a = 1;
  if (clip.fadeIn > 0) a *= clamp01(local / clip.fadeIn);
  if (clip.fadeOut > 0) a *= clamp01((clip.duration - local) / clip.fadeOut);
  return a;
}

/**
 * The natural size of a clip's content before its scale, in project pixels: media fitted to the frame,
 * text measured, shapes and stickers at their own size, backgrounds the whole frame.
 */
export function contentSize(ctx, project, clip, frame) {
  const W = project.width;
  const H = project.height;
  if (clip.type === 'text' || clip.type === 'caption') { const m = measureText(ctx, clip.text, project); return { w: m.w, h: m.h }; }
  if (clip.type === 'shape' || clip.type === 'sticker') return graphicSize(clip, project);
  if (clip.type === 'background') return { w: W, h: H };
  const media = clip.sphere ? null : mediaOf(project, clip); // a view into a 360° picture has the frame's shape
  if (clip.sphere) frame = { width: W, height: H };
  const crop = clip.transform.crop;
  const sw = (frame?.width || media?.width || W) * (1 - crop.l - crop.r);
  const sh = (frame?.height || media?.height || H) * (1 - crop.t - crop.b);
  if (clip.transform.fit === 'stretch') return { w: W, h: H };
  const k = clip.transform.fit === 'fill' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
  return { w: sw * k, h: sh * k };
}

/** Where a clip is on the frame at time `t`: centre, size and rotation in project pixels (selection handles use it). */
export function clipBox(ctx, project, clip, t, frame = null) {
  const size = contentSize(ctx, project, clip, frame);
  const tr = animatedTransform(clip, t - clip.start);
  const motion = motionState(clip.motion, clamp01((t - clip.start) / clip.duration));
  const scale = tr.scale * motion.scale;
  return { cx: tr.x * project.width + motion.dx * project.width, cy: tr.y * project.height + motion.dy * project.height, w: size.w * scale, h: size.h * scale, rotation: tr.rotation };
}

export class Compositor {
  /** `gl`: a GlEffects (optional). */
  constructor({ gl = null } = {}) {
    this.gl = gl;
    this.layers = [];
    this.scratch = null;
  }

  canvas(index, w, h) {
    let c = this.layers[index];
    if (!c) { c = globalThis.document.createElement('canvas'); this.layers[index] = c; }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return c;
  }

  /**
   * Draws the frame at time `t` on `ctx` (a canvas of project size × `scale`).
   * Options: sources, scale (1 = full size), skip (a clip id not to draw: the one being edited in place).
   */
  draw(ctx, project, t, { sources, scale = 1, skip = null } = {}) {
    const W = Math.round(project.width * scale);
    const H = Math.round(project.height * scale);
    if (this.gl) this.gl.luts = project.luts;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = project.background || '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    for (const item of frameAt(project, t)) {
      if (item.clip.id === skip) continue;
      if (item.partner) {
        const a = this.canvas(0, W, H);
        const b = this.canvas(1, W, H);
        const actx = a.getContext('2d');
        const bctx = b.getContext('2d');
        actx.clearRect(0, 0, W, H);
        bctx.clearRect(0, 0, W, H);
        this.drawClip(actx, project, item.partner, Math.min(t, clipEnd(item.partner) - 1e-3), sources, scale, Math.max(t, item.partner.start));
        this.drawClip(bctx, project, item.clip, Math.max(t, item.clip.start), sources, scale, t);
        drawTransition(ctx, a, b, item.progress, item.clip.transition.kind, W, H, project.background || '#000000');
      } else {
        this.drawClip(ctx, project, item.clip, t, sources, scale, t);
      }
    }
  }

  /** One clip, placed and styled, at timeline time `t` (`clock` runs on for frozen ends in transitions). */
  drawClip(ctx, project, clip, t, sources, scale, clock = t) {
    const W = project.width;
    const H = project.height;
    const local = Math.max(0, t - clip.start);
    const d = clip.duration;
    const anim = clip.animDuration || 0.5;
    const enter = animationState(clip.animIn, local / anim);
    const leave = animationState(clip.animOut, (d - local) / anim);
    const motion = motionState(clip.motion, clamp01(local / d));
    const tr = animatedTransform(clip, local); // keyframed values at this time (the clip's own where none)
    let shakeX = 0;
    let shakeY = 0;
    let pulse = 1;
    for (const e of clip.effects ?? []) {
      if (e.id === 'shake') { const r = seeded(Math.floor(clock * 30) + 11); shakeX = (r() - 0.5) * 0.04 * e.amount; shakeY = (r() - 0.5) * 0.04 * e.amount; }
      if (e.id === 'pulse') pulse = 1 + 0.08 * e.amount * Math.max(0, Math.sin(clock * Math.PI * 4));
    }
    const alpha = tr.opacity * fadeAt(clip, t) * enter.alpha * leave.alpha;
    if (alpha <= 0.001) return;
    let frame = clip.type === 'video' || clip.type === 'image' ? cutOut(clip, sources?.frame(clip, t), t) : null;
    if (frame && clip.sphere) {
      this.sphere ??= new SphereView();
      const [w, h] = [Math.max(2, Math.round(W * scale)), Math.max(2, Math.round(H * scale))];
      const view = this.sphere.draw(frame, animatedSphere(clip, local), w, h);
      if (view) frame = { image: view, width: w, height: h };
    }
    if ((clip.type === 'video' || clip.type === 'image') && !frame) return;
    const size = contentSize(ctx, project, clip, frame);
    const cx = (tr.x + motion.dx + enter.dx + leave.dx + shakeX) * W;
    const cy = (tr.y + motion.dy + enter.dy + leave.dy + shakeY) * H;
    const s = tr.scale * motion.scale * enter.scale * leave.scale * pulse;

    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(((tr.rotation + enter.rotate + leave.rotate) * Math.PI) / 180);
    ctx.scale(s * (tr.flipH ? -1 : 1), s * (tr.flipV ? -1 : 1));
    const blur = enter.blur + leave.blur;
    if (blur > 0) ctx.filter = `blur(${blur * scale}px)`;
    const wipe = Math.min(enter.wipe, leave.wipe);
    if (wipe < 1) { ctx.beginPath(); ctx.rect(-size.w / 2, -size.h / 2, size.w * wipe, size.h); ctx.clip(); }

    if (frame) this.drawMedia(ctx, clip, frame, size, scale * s, clock);
    else if (clip.type === 'text' || clip.type === 'caption') {
      const text = clip.text.upper ? { ...clip.text, content: String(clip.text.content).toUpperCase() } : clip.text;
      drawText(ctx, text, project, { reveal: Math.min(enter.reveal, leave.reveal), progress: local / d });
    } else if (clip.type === 'shape' && clip.shape?.area) {
      drawArea(ctx, clip.shape, size, alpha);
    } else if (clip.type === 'shape' || clip.type === 'sticker' || clip.type === 'background') {
      const effects = this.gl?.ready && needsEffects(clip);
      if (effects) {
        // Drawn at the size it shows, then through the shader.
        const pw = Math.max(1, Math.round(size.w * scale * s));
        const ph = Math.max(1, Math.round(size.h * scale * s));
        const scratch = this.canvas(2, pw, ph);
        const sctx = scratch.getContext('2d');
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, pw, ph);
        sctx.scale(pw / size.w, ph / size.h);
        this.drawGraphic(sctx, clip, size, local, d);
        const out = this.gl.apply(scratch, pw, ph, clip, clock);
        if (out) ctx.drawImage(out, -size.w / 2, -size.h / 2, size.w, size.h);
      } else {
        ctx.translate(-size.w / 2, -size.h / 2);
        this.drawGraphic(ctx, clip, size, local, d);
      }
    }
    ctx.restore();
  }

  drawGraphic(ctx, clip, size, local, d) {
    if (clip.type === 'shape') drawShape(ctx, clip.shape, size.w, size.h);
    else if (clip.type === 'sticker') drawSticker(ctx, clip.sticker, size.w, size.h, local, d);
    else drawGenerator(ctx, clip.generator, size.w, size.h, local);
  }

  /** A video frame or picture: cropped, through the shader when the clip has a look. */
  drawMedia(ctx, clip, frame, size, pixelScale, clock) {
    const crop = clip.transform.crop;
    const sx = frame.width * crop.l;
    const sy = frame.height * crop.t;
    const sw = frame.width * (1 - crop.l - crop.r);
    const sh = frame.height * (1 - crop.t - crop.b);
    if (needsEffects(clip)) {
      // The shader works at the size the clip shows (no wasted pixels for a small picture-in-picture).
      const pw = Math.max(2, Math.min(frame.width, Math.round(size.w * pixelScale)));
      const ph = Math.max(2, Math.min(frame.height, Math.round(size.h * pixelScale)));
      if (this.gl?.ready) {
        const scratch = this.canvas(3, pw, ph);
        const sctx = scratch.getContext('2d');
        sctx.drawImage(frame.image, sx, sy, sw, sh, 0, 0, pw, ph);
        const out = this.gl.apply(scratch, pw, ph, clip, clock);
        if (out) { ctx.drawImage(out, -size.w / 2, -size.h / 2, size.w, size.h); return; }
      }
      ctx.filter = cssFilterOf(clip);
    }
    ctx.drawImage(frame.image, sx, sy, sw, sh, -size.w / 2, -size.h / 2, size.w, size.h);
  }
}

// ───────────────────────── transitions (a: the outgoing clip's layer, b: the incoming one)

function clipPathTo(ctx, draw) { ctx.save(); ctx.beginPath(); draw(); ctx.clip(); }

function heart(ctx, cx, cy, size) {
  ctx.moveTo(cx, cy + size * 0.35);
  ctx.bezierCurveTo(cx - size * 0.8, cy - size * 0.2, cx - size * 0.4, cy - size * 0.75, cx, cy - size * 0.35);
  ctx.bezierCurveTo(cx + size * 0.4, cy - size * 0.75, cx + size * 0.8, cy - size * 0.2, cx, cy + size * 0.35);
}

/** Draws the blend of two layers at progress `p` (0: all `a`, 1: all `b`). */
export function drawTransition(ctx, a, b, p, kind, W, H, background = '#000000') {
  const e = easeInOut(p);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const both = (alphaA, alphaB) => { ctx.globalAlpha = alphaA; ctx.drawImage(a, 0, 0); ctx.globalAlpha = alphaB; ctx.drawImage(b, 0, 0); ctx.globalAlpha = 1; };
  switch (kind) {
    case 'fadeBlack': case 'fadeWhite': {
      ctx.fillStyle = kind === 'fadeBlack' ? '#000000' : '#ffffff';
      ctx.fillRect(0, 0, W, H);
      if (p < 0.5) { ctx.globalAlpha = 1 - p * 2; ctx.drawImage(a, 0, 0); } else { ctx.globalAlpha = p * 2 - 1; ctx.drawImage(b, 0, 0); }
      break;
    }
    case 'wipeLeft': case 'wipeRight': case 'wipeUp': case 'wipeDown': {
      ctx.drawImage(a, 0, 0);
      clipPathTo(ctx, () => {
        if (kind === 'wipeLeft') ctx.rect(W * (1 - e), 0, W * e, H);
        if (kind === 'wipeRight') ctx.rect(0, 0, W * e, H);
        if (kind === 'wipeUp') ctx.rect(0, H * (1 - e), W, H * e);
        if (kind === 'wipeDown') ctx.rect(0, 0, W, H * e);
      });
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'slideLeft': case 'slideRight': case 'slideUp': case 'slideDown': {
      const dx = kind === 'slideLeft' ? -W : kind === 'slideRight' ? W : 0;
      const dy = kind === 'slideUp' ? -H : kind === 'slideDown' ? H : 0;
      ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
      ctx.drawImage(a, dx * e, dy * e);
      ctx.drawImage(b, dx * (e - 1), dy * (e - 1));
      break;
    }
    case 'coverLeft': ctx.drawImage(a, 0, 0); ctx.drawImage(b, W * (1 - e), 0); break;
    case 'zoomIn': {
      ctx.drawImage(b, 0, 0);
      const k = 1 + e * 1.5;
      ctx.globalAlpha = 1 - e;
      ctx.drawImage(a, (W - W * k) / 2, (H - H * k) / 2, W * k, H * k);
      break;
    }
    case 'zoomOut': {
      ctx.drawImage(a, 0, 0);
      const k = 2.2 - 1.2 * e;
      ctx.globalAlpha = e;
      ctx.drawImage(b, (W - W * k) / 2, (H - H * k) / 2, W * k, H * k);
      break;
    }
    case 'circleOpen': case 'circleClose': case 'heart': {
      const open = kind !== 'circleClose';
      ctx.drawImage(open ? a : b, 0, 0);
      const r = Math.hypot(W, H) / 2 * (open ? e : 1 - e);
      clipPathTo(ctx, () => (kind === 'heart' ? heart(ctx, W / 2, H / 2, r * 3.2) : ctx.arc(W / 2, H / 2, Math.max(0.1, r), 0, Math.PI * 2)));
      ctx.drawImage(open ? b : a, 0, 0);
      ctx.restore();
      break;
    }
    case 'diagonal': {
      ctx.drawImage(a, 0, 0);
      const x = (W + H) * e;
      clipPathTo(ctx, () => { ctx.moveTo(0, 0); ctx.lineTo(x, 0); ctx.lineTo(x - H, H); ctx.lineTo(0, H); ctx.closePath(); });
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'barnDoor': {
      ctx.drawImage(a, 0, 0);
      clipPathTo(ctx, () => ctx.rect(W / 2 - (W / 2) * e, 0, W * e, H));
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'clock': {
      ctx.drawImage(a, 0, 0);
      clipPathTo(ctx, () => { ctx.moveTo(W / 2, H / 2); ctx.arc(W / 2, H / 2, Math.hypot(W, H), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e); ctx.closePath(); });
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'blinds': {
      ctx.drawImage(a, 0, 0);
      const n = 10;
      clipPathTo(ctx, () => { for (let i = 0; i < n; i += 1) ctx.rect(0, (H / n) * i, W, (H / n) * e); });
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'checker': {
      // Squares of a 8-wide board grow from their centres, the light squares first, then the dark ones.
      ctx.drawImage(a, 0, 0);
      const cols = 8;
      const size = W / cols;
      const rows = Math.ceil(H / size);
      clipPathTo(ctx, () => {
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const k = Math.min(1, Math.max(0, e * 2 - ((r + c) % 2) * 0.9));
            if (k > 0) ctx.rect(c * size + (size * (1 - k)) / 2, r * size + (size * (1 - k)) / 2, size * k, size * k);
          }
        }
      });
      ctx.drawImage(b, 0, 0);
      ctx.restore();
      break;
    }
    case 'blur': {
      const amount = Math.sin(p * Math.PI) * 18;
      ctx.filter = `blur(${amount}px)`;
      both(1, 1 * e);
      ctx.filter = 'none';
      break;
    }
    case 'spin': {
      ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
      const layer = p < 0.5 ? a : b;
      const k = p < 0.5 ? 1 - p * 2 : p * 2 - 1;
      ctx.translate(W / 2, H / 2);
      ctx.rotate((1 - k) * Math.PI * (p < 0.5 ? 1 : -1));
      ctx.scale(Math.max(0.01, k), Math.max(0.01, k));
      ctx.drawImage(layer, -W / 2, -H / 2);
      break;
    }
    case 'flash': {
      both(1, e);
      ctx.globalAlpha = Math.sin(p * Math.PI) ** 2;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'glitch': {
      const r = seeded(Math.floor(p * 40) + 3);
      const layer = p < 0.5 ? a : b;
      ctx.drawImage(p < 0.5 ? a : b, 0, 0);
      const strength = Math.sin(p * Math.PI);
      for (let i = 0; i < 12; i += 1) {
        const y = r() * H;
        const h = H * (0.01 + r() * 0.06);
        const dx = (r() - 0.5) * W * 0.2 * strength;
        ctx.drawImage(r() < strength * 0.5 ? (p < 0.5 ? b : a) : layer, 0, y, W, h, dx, y, W, h);
      }
      break;
    }
    case 'pixelate': {
      const layer = p < 0.5 ? a : b;
      const cells = Math.max(1, Math.round(Math.sin(p * Math.PI) * 48));
      if (cells <= 1) { ctx.drawImage(layer, 0, 0); break; }
      const w = Math.max(1, Math.round(W / cells));
      const h = Math.max(1, Math.round(H / cells));
      const small = globalThis.document.createElement('canvas');
      small.width = w; small.height = h;
      small.getContext('2d').drawImage(layer, 0, 0, w, h);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, W, H);
      break;
    }
    case 'crossfade': both(1, e); break;
    default: {
      const def = transitionById(kind);
      if (def.fam) drawMore(ctx, a, b, p, def, W, H); else both(1, e);
    }
  }
  ctx.restore();
}
