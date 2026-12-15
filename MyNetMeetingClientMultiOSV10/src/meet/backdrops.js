// Moving backgrounds behind the person in the camera picture: three drawn ones (northern lights, soft
// lights, the sea) and a video of one's own, which plays without sound, over and over.
import { getFile } from './blobs.js';

/** The drawn ones; 'file' is the video the user picked. */
export const MOVING = ['aurora', 'bokeh', 'sea'];
export const VIDEO_BACKGROUNDS = [...MOVING, 'file'];
export const BACKGROUND_FILE = 'background-video';

const TAU = Math.PI * 2;

function aurora(g, w, h, t) {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#050b1f');
  sky.addColorStop(0.65, '#0c2340');
  sky.addColorStop(1, '#10203a');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff';
  for (let i = 0; i < 60; i += 1) {
    g.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(t * 0.7 + i * 1.7));
    g.fillRect(((i * 197) % 1000) / 1000 * w, ((i * 331) % 600) / 1000 * h, w / 640, w / 640);
  }
  g.globalCompositeOperation = 'lighter';
  for (const [k, colour] of [[0, '60,240,170'], [1, '70,160,255'], [2, '190,90,255']]) {
    for (let x = 0; x <= w; x += w / 48) {
      const wave = Math.sin(x / w * 5 + t * 0.35 + k * 1.9) * 0.5 + Math.sin(x / w * 11 - t * 0.22 + k) * 0.25;
      const top = h * (0.18 + 0.1 * k + wave * 0.12);
      const tall = h * (0.34 + 0.1 * Math.sin(t * 0.4 + x / w * 7));
      const light = g.createLinearGradient(0, top, 0, top + tall);
      light.addColorStop(0, `rgba(${colour},0)`);
      light.addColorStop(0.35, `rgba(${colour},0.22)`);
      light.addColorStop(1, `rgba(${colour},0)`);
      g.globalAlpha = 0.75 + 0.25 * Math.sin(t * 0.9 + x / w * 13);
      g.fillStyle = light;
      g.fillRect(x, top, w / 46, tall);
    }
  }
}

function bokeh(g, w, h, t) {
  const back = g.createLinearGradient(0, 0, w, h);
  back.addColorStop(0, '#2b1b3d');
  back.addColorStop(1, '#5a2f2a');
  g.fillStyle = back;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';
  const colours = ['255,190,120', '255,140,160', '150,190,255', '255,230,170'];
  for (let i = 0; i < 26; i += 1) {
    const r = (0.03 + ((i * 37) % 60) / 900) * w;
    const x = (((i * 173) % 1000) / 1000 + Math.sin(t * 0.12 + i) * 0.04) * w;
    const y = ((((i * 281) % 1000) / 1000 - t * (0.008 + (i % 5) * 0.002)) % 1 + 1) % 1 * (h + r * 2) - r;
    const spot = g.createRadialGradient(x, y, r * 0.2, x, y, r);
    spot.addColorStop(0, `rgba(${colours[i % 4]},0.34)`);
    spot.addColorStop(0.8, `rgba(${colours[i % 4]},0.2)`);
    spot.addColorStop(1, `rgba(${colours[i % 4]},0)`);
    g.globalAlpha = 0.55 + 0.4 * Math.sin(t * 0.6 + i * 2.1);
    g.fillStyle = spot;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
}

function sea(g, w, h, t) {
  const sky = g.createLinearGradient(0, 0, 0, h * 0.55);
  sky.addColorStop(0, '#7cc0ee');
  sky.addColorStop(1, '#fde7c8');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h * 0.56);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath();
  g.arc(w * 0.74, h * 0.36, h * 0.06, 0, TAU);
  g.fill();
  const rows = 9;
  for (let i = 0; i < rows; i += 1) {
    const k = i / (rows - 1);
    const y = h * (0.5 + 0.5 * k * k * 0.95);
    const tall = h * (0.006 + 0.03 * k);
    g.fillStyle = `rgb(${Math.round(60 - 40 * k)},${Math.round(150 - 66 * k)},${Math.round(190 - 60 * k)})`;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 40) g.lineTo(x, y + Math.sin(x / w * (26 - 16 * k) + t * (0.7 + k) + i * 2) * tall);
    g.lineTo(w, h);
    g.fill();
  }
}

const DRAW = { aurora, bokeh, sea };

/** Draws one moment (seconds) of a drawn background. */
export function drawMoving(g, w, h, id, seconds) {
  g.save();
  (DRAW[id] ?? aurora)(g, w, h, seconds);
  g.restore();
}

let film = null;
let filmToken = '';

/** The user's own video, playing; null until it is there (or when there is none). */
function filmOf(token) {
  if (token !== filmToken) {
    filmToken = token;
    if (film) { film.pause(); URL.revokeObjectURL(film.src); film = null; }
    getFile(BACKGROUND_FILE).then((blob) => {
      if (!blob || token !== filmToken) return;
      const v = document.createElement('video');
      Object.assign(v, { muted: true, loop: true, playsInline: true, src: URL.createObjectURL(blob) });
      v.play().catch(() => {});
      film = v;
    });
  }
  return film?.readyState >= 2 ? film : null;
}

/** Draws the moving background a person chose, filling w × h; false when their video is not there yet. */
export function drawBackdrop(g, w, h, { backgroundVideo = 'aurora', backgroundVideoToken = '' } = {}) {
  if (backgroundVideo === 'file') {
    const v = filmOf(backgroundVideoToken);
    if (!v) return false;
    const k = Math.max(w / v.videoWidth, h / v.videoHeight);
    g.drawImage(v, (w - v.videoWidth * k) / 2, (h - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
    return true;
  }
  drawMoving(g, w, h, backgroundVideo, performance.now() / 1000);
  return true;
}
