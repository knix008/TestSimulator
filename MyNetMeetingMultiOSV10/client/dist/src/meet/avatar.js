// Avatars: a drawn character goes out instead of the camera picture. It follows the person: the head
// moves where the face is in the camera (the middle of the skin-coloured part of a small copy of the
// frame), leans as the face moves, opens its mouth with the microphone's loudness and blinks now and
// then. Nothing is sent but the drawing.

export const AVATARS = ['none', 'cat', 'bear', 'fox', 'panda', 'robot', 'bunny'];

const LOOKS = {
  cat: { face: '#f2b46d', ear: 'pointed', inner: '#f7d2a6', nose: '#d0606a', stripes: '#c98a45', bg: ['#2f4a6e', '#1c2c44'] },
  bear: { face: '#9b6a43', ear: 'round', inner: '#c9a07a', nose: '#3a2618', muzzle: '#d9b48f', bg: ['#3c5a3a', '#203320'] },
  fox: { face: '#e7843a', ear: 'pointed', inner: '#fbe3cf', nose: '#2a1a14', muzzle: '#fff4ea', bg: ['#4b3b6b', '#2a2040'] },
  panda: { face: '#f6f6f2', ear: 'round', inner: '#222', nose: '#222', patches: '#222', bg: ['#2f6c63', '#173a35'] },
  robot: { face: '#a9b6c6', ear: 'antenna', inner: '#e25b5b', nose: '#596678', robot: true, bg: ['#323844', '#16191f'] },
  bunny: { face: '#f4ecef', ear: 'long', inner: '#f3b6c8', nose: '#e0708f', bg: ['#6b4a5e', '#3a2533'] },
};

/** Where the face is in the camera picture: a small copy, the skin-coloured pixels' middle. */
export class FaceFollower {
  constructor() {
    this.small = null;
    this.x = 0.5;
    this.y = 0.45;
    this.size = 0.5;
    this.tilt = 0;
    this.frame = 0;
  }

  update(video) {
    this.frame += 1;
    if (!video || video.readyState < 2 || this.frame % 3) return this;
    const W = 48;
    const H = 27;
    const c = this.small ?? (this.small = Object.assign(document.createElement('canvas'), { width: W, height: H }));
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, 0, 0, W, H);
    const { data } = g.getImageData(0, 0, W, H);
    let n = 0;
    let sx = 0;
    let sy = 0;
    let minX = W;
    let maxX = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        const r = data[i];
        const gg = data[i + 1];
        const b = data[i + 2];
        // A common skin test in RGB: reddish, not grey, not too dark.
        if (r > 80 && gg > 35 && b > 20 && r > gg && r > b && r - Math.min(gg, b) > 15 && Math.abs(r - gg) > 12) {
          n += 1;
          sx += x;
          sy += y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    if (n < 12) return this; // no face seen: stay where it was
    const k = 0.35; // smoothing
    const nx = sx / n / W;
    const ny = sy / n / H;
    const dx = nx - this.x;
    this.x += dx * k;
    this.y += (ny - this.y) * k;
    this.size += (Math.max(0.3, Math.min(0.9, (maxX - minX) / W)) - this.size) * k;
    this.tilt += (Math.max(-0.25, Math.min(0.25, dx * 3)) - this.tilt) * 0.3;
    return this;
  }
}

/** Draws avatar `kind` filling the canvas. `pose`: {x, y, size, tilt} (0…1), `mouth` 0…1, `mirror`. */
export function drawAvatar(ctx, w, h, kind, pose, mouth, time = performance.now()) {
  const look = LOOKS[kind] ?? LOOKS.cat;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, look.bg[0]);
  bg.addColorStop(1, look.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // A few soft lights behind.
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 5; i += 1) {
    const px = ((i * 0.23 + time / 40000) % 1) * w;
    ctx.beginPath();
    ctx.arc(px, h * (0.2 + 0.15 * (i % 3)), h * 0.06, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const r = h * (0.22 + 0.16 * pose.size);
  // The camera is a mirror for the person: moving right moves the avatar right on their own screen.
  const cx = w * (0.2 + 0.6 * (1 - pose.x));
  const cy = h * (0.3 + 0.4 * pose.y);
  const blink = (time % 4200) < 140;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-pose.tilt);

  // Shoulders.
  ctx.fillStyle = look.robot ? '#7d8a9c' : shade(look.face, -0.25);
  ctx.beginPath();
  ctx.ellipse(0, r * 1.75, r * 1.45, r * 0.75, 0, Math.PI, 0);
  ctx.fill();

  drawEars(ctx, r, look);
  // The head.
  ctx.fillStyle = look.face;
  ctx.beginPath();
  if (look.robot) roundRect(ctx, -r, -r * 0.95, r * 2, r * 1.9, r * 0.35);
  else ctx.ellipse(0, 0, r, r * 0.95, 0, 0, Math.PI * 2);
  ctx.fill();
  if (look.stripes) {
    ctx.strokeStyle = look.stripes;
    ctx.lineWidth = r * 0.07;
    ctx.lineCap = 'round';
    for (const dx of [-0.25, 0, 0.25]) { ctx.beginPath(); ctx.moveTo(r * dx, -r * 0.92); ctx.lineTo(r * dx * 0.8, -r * 0.62); ctx.stroke(); }
  }
  if (look.muzzle) {
    ctx.fillStyle = look.muzzle;
    ctx.beginPath();
    ctx.ellipse(0, r * 0.42, r * 0.5, r * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Eyes.
  for (const side of [-1, 1]) {
    const ex = side * r * 0.36;
    const ey = -r * 0.08;
    if (look.patches) {
      ctx.fillStyle = look.patches;
      ctx.beginPath();
      ctx.ellipse(ex, ey, r * 0.2, r * 0.26, side * -0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (blink) {
      ctx.strokeStyle = look.patches ? '#fff' : '#1d1d1d';
      ctx.lineWidth = r * 0.05;
      ctx.beginPath();
      ctx.moveTo(ex - r * 0.1, ey);
      ctx.lineTo(ex + r * 0.1, ey);
      ctx.stroke();
    } else {
      ctx.fillStyle = look.robot ? '#57e0ff' : '#fff';
      ctx.beginPath();
      if (look.robot) roundRect(ctx, ex - r * 0.15, ey - r * 0.1, r * 0.3, r * 0.2, r * 0.06);
      else ctx.ellipse(ex, ey, r * 0.12, r * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
      if (!look.robot) {
        ctx.fillStyle = '#1d1d1d';
        ctx.beginPath();
        ctx.arc(ex + r * 0.02 * Math.sin(pose.tilt * 6), ey + r * 0.02, r * 0.07, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(ex + r * 0.04, ey - r * 0.03, r * 0.025, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // Cheeks.
  if (!look.robot) {
    ctx.fillStyle = 'rgba(255,120,140,0.28)';
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * r * 0.6, r * 0.25, r * 0.13, r * 0.08, 0, 0, Math.PI * 2); ctx.fill(); }
  }
  // Nose.
  ctx.fillStyle = look.nose;
  ctx.beginPath();
  if (look.robot) ctx.rect(-r * 0.05, r * 0.1, r * 0.1, r * 0.12);
  else ctx.ellipse(0, r * 0.2, r * 0.09, r * 0.065, 0, 0, Math.PI * 2);
  ctx.fill();
  // The mouth opens with the voice.
  const open = Math.max(0, Math.min(1, mouth));
  ctx.fillStyle = look.robot ? '#2b3340' : '#5a1f2a';
  ctx.strokeStyle = look.robot ? '#2b3340' : '#3a1a1a';
  ctx.lineWidth = r * 0.04;
  if (open > 0.06) {
    ctx.beginPath();
    if (look.robot) roundRect(ctx, -r * 0.25, r * 0.38, r * 0.5, r * (0.06 + 0.25 * open), r * 0.05);
    else ctx.ellipse(0, r * 0.46, r * (0.14 + 0.06 * open), r * (0.04 + 0.2 * open), 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, r * 0.42);
    ctx.quadraticCurveTo(0, r * 0.52, r * 0.14, r * 0.42);
    ctx.stroke();
  }
  ctx.restore();
}

function drawEars(ctx, r, look) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * r * 0.62, -r * 0.7);
    if (look.ear === 'pointed') {
      ctx.fillStyle = look.face;
      ctx.beginPath(); ctx.moveTo(-r * 0.3, r * 0.2); ctx.lineTo(side * r * 0.08, -r * 0.5); ctx.lineTo(r * 0.3, r * 0.2); ctx.fill();
      ctx.fillStyle = look.inner;
      ctx.beginPath(); ctx.moveTo(-r * 0.16, r * 0.12); ctx.lineTo(side * r * 0.06, -r * 0.3); ctx.lineTo(r * 0.16, r * 0.12); ctx.fill();
    } else if (look.ear === 'long') {
      ctx.rotate(side * 0.15);
      ctx.fillStyle = look.face;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.45, r * 0.18, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = look.inner;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.45, r * 0.09, r * 0.45, 0, 0, Math.PI * 2); ctx.fill();
    } else if (look.ear === 'antenna') {
      ctx.strokeStyle = '#7d8a9c';
      ctx.lineWidth = r * 0.06;
      ctx.beginPath(); ctx.moveTo(0, r * 0.2); ctx.lineTo(0, -r * 0.3); ctx.stroke();
      ctx.fillStyle = look.inner;
      ctx.beginPath(); ctx.arc(0, -r * 0.36, r * 0.1, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = look.patches ?? look.face;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = look.patches ? '#444' : look.inner;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + c * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
