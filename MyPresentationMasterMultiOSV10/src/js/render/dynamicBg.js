// Keynote Dynamic Backgrounds: animated slide backgrounds drawn on a canvas (Fill type
// 'dynamic' { style, colors: [c1, c2, c3], speed }). The slide show animates them; thumbnails,
// the editor, printing and exports use a still frame (a data URL) — a CSS gradient in Node.
import { resolveColor } from '../core/model.js';
import { DYNAMIC_BACKGROUNDS } from '../show/catalog.js';
export { DYNAMIC_BACKGROUNDS };

export const DYNAMIC_DEFAULT_COLORS = {
  gradientFlow: ['#4f46e5', '#db2777', '#f59e0b'], waves: ['#0f172a', '#1e3a8a', '#38bdf8'], waveLine: ['#05060f', '#22d3ee', '#a855f7'],
  bokeh: ['#1e1b4b', '#f472b6', '#fde68a'], aurora: ['#020617', '#22c55e', '#8b5cf6'], particles: ['#0b1020', '#60a5fa', '#e2e8f0'],
  blobs: ['#fdf2f8', '#f472b6', '#818cf8'], mountains: ['#fde68a', '#7c3aed', '#1e1b4b'], starfield: ['#000814', '#ffffff', '#93c5fd'],
  prism: ['#111827', '#06b6d4', '#f43f5e'], ripples: ['#082f49', '#0ea5e9', '#e0f2fe'], rainbow: ['#ff0080', '#7928ca', '#00d4ff'],
  glow: ['#0a0a0a', '#f97316', '#fbbf24'], gridLines: ['#12002b', '#ff2fd6', '#00e5ff'],
};
export function defaultDynamicFill(style = 'gradientFlow') { return { type: 'dynamic', style, colors: [...(DYNAMIC_DEFAULT_COLORS[style] || DYNAMIC_DEFAULT_COLORS.gradientFlow)], speed: 1 }; }

const hex = (c) => { const m = /^#?([0-9a-f]{6})/i.exec(c || ''); return m ? `#${m[1]}` : '#000000'; };
const rgba = (c, a) => { const h = hex(c); return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`; };
const seeded = (i, k = 1) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };

/** Draw one frame. t in seconds. */
export function drawDynamic(g, fill, t, w, h, theme) {
  const cs = (fill.colors?.length ? fill.colors : DYNAMIC_DEFAULT_COLORS[fill.style] || DYNAMIC_DEFAULT_COLORS.gradientFlow).map((c) => hex(resolveColor(c, theme)));
  const [c1, c2, c3] = [cs[0], cs[1] || cs[0], cs[2] || cs[1] || cs[0]];
  const T = t * (fill.speed ?? 1);
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  const lin = (x0, y0, x1, y1, stops) => { const gr = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([p, c]) => gr.addColorStop(p, c)); return gr; };
  const rad = (x, y, r, stops) => { const gr = g.createRadialGradient(x, y, 0, x, y, Math.max(1, r)); stops.forEach(([p, c]) => gr.addColorStop(p, c)); return gr; };
  const blob = (x, y, r, c, a = 0.85) => { g.fillStyle = rad(x, y, r, [[0, rgba(c, a)], [1, rgba(c, 0)]]); g.fillRect(0, 0, w, h); };
  switch (fill.style) {
    case 'waves': {
      g.fillStyle = lin(0, 0, 0, h, [[0, c1], [1, c2]]); g.fillRect(0, 0, w, h);
      for (let k = 0; k < 5; k++) {
        g.beginPath(); g.moveTo(0, h);
        for (let x = 0; x <= w; x += w / 60) g.lineTo(x, h * (0.45 + k * 0.1) + Math.sin(x / w * Math.PI * (2 + k * 0.5) + T * (0.6 + k * 0.15) + k) * h * 0.05);
        g.lineTo(w, h); g.closePath(); g.fillStyle = rgba(c3, 0.12 + k * 0.05); g.fill();
      }
      break;
    }
    case 'waveLine': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 7; k++) {
        g.beginPath();
        for (let x = 0; x <= w; x += w / 120) { const y = h * 0.5 + Math.sin(x / w * Math.PI * 3 + T * (0.8 + k * 0.1) + k * 0.6) * h * (0.12 + k * 0.025) * Math.sin(T * 0.3 + k); if (x) g.lineTo(x, y); else g.moveTo(x, y); }
        g.strokeStyle = rgba(k % 2 ? c2 : c3, 0.55); g.lineWidth = Math.max(1, w / 500); g.shadowColor = k % 2 ? c2 : c3; g.shadowBlur = w / 60; g.stroke();
      }
      g.shadowBlur = 0;
      break;
    }
    case 'bokeh': {
      g.fillStyle = lin(0, 0, w, h, [[0, c1], [1, rgba(c2, 1)]]); g.fillRect(0, 0, w, h);
      g.fillStyle = rgba(c1, 0.55); g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 34; i++) {
        const r = (0.02 + seeded(i, 3) * 0.07) * w;
        const x = ((seeded(i, 1) * w + T * (8 + seeded(i, 4) * 20)) % (w + 2 * r)) - r, y = seeded(i, 2) * h + Math.sin(T * 0.4 + i) * h * 0.03;
        g.fillStyle = rad(x, y, r, [[0, rgba(i % 2 ? c2 : c3, 0.35)], [0.7, rgba(i % 2 ? c2 : c3, 0.25)], [1, rgba(i % 2 ? c2 : c3, 0)]]);
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
      break;
    }
    case 'aurora': {
      g.fillStyle = lin(0, 0, 0, h, [[0, c1], [1, rgba(c1, 1)]]); g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      for (let x = 0; x < w; x += w / 90) {
        const k = x / w;
        const top = h * (0.12 + 0.12 * Math.sin(k * 6 + T * 0.5)), len = h * (0.35 + 0.15 * Math.sin(k * 9 - T * 0.7));
        const a = 0.18 + 0.12 * Math.sin(k * 14 + T);
        g.fillStyle = lin(0, top, 0, top + len, [[0, rgba(c3, 0)], [0.3, rgba(k < 0.5 ? c2 : c3, a)], [1, rgba(c2, 0)]]);
        g.fillRect(x, top, w / 90 + 1, len);
      }
      for (let i = 0; i < 60; i++) { g.fillStyle = rgba('#ffffff', 0.4 + 0.4 * Math.sin(T * 2 + i)); g.fillRect(seeded(i, 7) * w, seeded(i, 8) * h * 0.6, 1.5, 1.5); }
      break;
    }
    case 'particles': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      const pts = [];
      for (let i = 0; i < 46; i++) pts.push([(seeded(i, 1) * w + Math.sin(T * 0.3 + i) * w * 0.06 + T * 6 * (seeded(i, 5) - 0.5)) % w, (seeded(i, 2) * h + Math.cos(T * 0.25 + i * 1.3) * h * 0.06) % h]);
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (d < w * 0.14) { g.strokeStyle = rgba(c2, (1 - d / (w * 0.14)) * 0.5); g.lineWidth = 1; g.beginPath(); g.moveTo(...pts[i]); g.lineTo(...pts[j]); g.stroke(); }
      }
      for (const [x, y] of pts) { g.fillStyle = c3; g.beginPath(); g.arc(x, y, Math.max(1.5, w / 400), 0, Math.PI * 2); g.fill(); }
      break;
    }
    case 'blobs': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5; i++) blob(w * (0.5 + 0.38 * Math.sin(T * 0.21 + i * 1.7)), h * (0.5 + 0.38 * Math.cos(T * 0.17 + i * 2.3)), w * (0.28 + 0.06 * Math.sin(T * 0.3 + i)), i % 2 ? c2 : c3, 0.7);
      break;
    }
    case 'mountains': {
      g.fillStyle = lin(0, 0, 0, h, [[0, c1], [1, c2]]); g.fillRect(0, 0, w, h);
      blob(w * 0.75, h * 0.25, w * 0.12, '#ffffff', 0.5);
      for (let k = 0; k < 4; k++) {
        g.beginPath(); g.moveTo(0, h);
        const base = h * (0.5 + k * 0.12), amp = h * (0.18 - k * 0.03), off = T * (4 + k * 6);
        for (let x = 0; x <= w; x += w / 80) { const u = (x + off) / w; g.lineTo(x, base - Math.abs(Math.sin(u * Math.PI * (2 + k))) * amp - Math.sin(u * 17 + k) * amp * 0.15); }
        g.lineTo(w, h); g.closePath();
        g.fillStyle = rgba(c3, 0.35 + k * 0.2); g.fill();
      }
      break;
    }
    case 'starfield': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 160; i++) {
        const z = (seeded(i, 3) + T * 0.08) % 1;
        const k = 1 / (1.05 - z);
        const x = w / 2 + (seeded(i, 1) - 0.5) * w * 0.5 * k, y = h / 2 + (seeded(i, 2) - 0.5) * h * 0.5 * k;
        if (x < 0 || x > w || y < 0 || y > h) continue;
        g.fillStyle = rgba(i % 5 ? c2 : c3, Math.min(1, z * 1.4));
        const s = Math.max(1, z * w / 400);
        g.fillRect(x, y, s, s);
      }
      break;
    }
    case 'prism': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i++) {
        const cx = w * (0.15 + 0.7 * seeded(i, 1)), cy = h * (0.15 + 0.7 * seeded(i, 2)), r = w * (0.12 + 0.1 * seeded(i, 3)), a = T * (0.1 + 0.15 * seeded(i, 4)) + i;
        g.beginPath();
        for (let k = 0; k < 3; k++) g.lineTo(cx + Math.cos(a + (k * Math.PI * 2) / 3) * r, cy + Math.sin(a + (k * Math.PI * 2) / 3) * r);
        g.closePath(); g.fillStyle = rgba(i % 2 ? c2 : c3, 0.22); g.fill();
      }
      break;
    }
    case 'ripples': {
      g.fillStyle = lin(0, 0, 0, h, [[0, c1], [1, c2]]); g.fillRect(0, 0, w, h);
      for (let k = 0; k < 9; k++) {
        const r = ((T * 0.12 + k / 9) % 1) * Math.hypot(w, h) * 0.6;
        g.strokeStyle = rgba(c3, 0.35 * (1 - r / (Math.hypot(w, h) * 0.6))); g.lineWidth = Math.max(1, w / 250);
        g.beginPath(); g.arc(w * 0.5, h * 0.55, r, 0, Math.PI * 2); g.stroke();
      }
      break;
    }
    case 'rainbow': {
      const sh = (T * 0.07) % 1;
      g.fillStyle = lin(0, 0, w, h, [[0, c1], [((0.33 + sh) % 1), c2], [((0.66 + sh) % 1) > ((0.33 + sh) % 1) ? ((0.66 + sh) % 1) : 1, c3], [1, c1]].sort((a, b) => a[0] - b[0]));
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'overlay';
      for (let k = 0; k < 4; k++) blob(w * (0.5 + 0.4 * Math.sin(T * 0.2 + k * 1.5)), h * (0.5 + 0.4 * Math.cos(T * 0.23 + k)), w * 0.4, '#ffffff', 0.25);
      break;
    }
    case 'glow': {
      g.fillStyle = c1; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      blob(w * (0.5 + 0.3 * Math.cos(T * 0.35)), h * (0.5 + 0.25 * Math.sin(T * 0.5)), w * 0.45, c2, 0.55);
      blob(w * (0.5 - 0.3 * Math.cos(T * 0.27)), h * (0.5 - 0.25 * Math.sin(T * 0.41)), w * 0.3, c3, 0.45);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = rad(w / 2, h / 2, w * 0.75, [[0.5, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.6)']]); g.fillRect(0, 0, w, h);
      break;
    }
    case 'gridLines': {
      g.fillStyle = lin(0, 0, 0, h, [[0, c1], [0.5, rgba(c2, 0.35)], [0.52, c1], [1, c1]]); g.fillRect(0, 0, w, h);
      blob(w / 2, h * 0.5, w * 0.18, c2, 0.6);
      g.strokeStyle = rgba(c3, 0.6); g.lineWidth = Math.max(1, w / 600);
      const hz = h * 0.52;
      for (let i = -20; i <= 20; i++) { g.beginPath(); g.moveTo(w / 2 + i * w * 0.02, hz); g.lineTo(w / 2 + i * w * 0.2, h); g.stroke(); }
      for (let k = 0; k < 14; k++) { const z = ((k / 14) + T * 0.12) % 1; const y = hz + (h - hz) * z * z; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      break;
    }
    default: {   // gradientFlow
      g.fillStyle = lin(0, 0, w, h, [[0, c1], [1, c2]]); g.fillRect(0, 0, w, h);
      blob(w * (0.5 + 0.45 * Math.sin(T * 0.23)), h * (0.5 + 0.45 * Math.cos(T * 0.31)), w * 0.6, c3, 0.75);
      blob(w * (0.5 - 0.45 * Math.sin(T * 0.19 + 1)), h * (0.5 - 0.45 * Math.cos(T * 0.29 + 2)), w * 0.55, c1, 0.7);
      blob(w * (0.5 + 0.4 * Math.cos(T * 0.13 + 3)), h * (0.5 + 0.4 * Math.sin(T * 0.17)), w * 0.5, c2, 0.6);
    }
  }
  g.restore();
}

const stillCache = new Map();
/** CSS background for a dynamic fill: a still frame (data URL) in the browser, a gradient in Node. */
export function dynamicCss(fill, theme) {
  const cs = (fill.colors?.length ? fill.colors : DYNAMIC_DEFAULT_COLORS[fill.style] || []).map((c) => resolveColor(c, theme));
  if (typeof document === 'undefined') return `linear-gradient(135deg, ${cs.join(', ') || '#333, #666'})`;
  const key = JSON.stringify([fill.style, cs, theme?.id]);
  let url = stillCache.get(key);
  if (!url) {
    const cv = document.createElement('canvas');
    cv.width = 480; cv.height = 270;
    try { drawDynamic(cv.getContext('2d'), fill, 7.5, cv.width, cv.height, theme); url = cv.toDataURL('image/jpeg', 0.85); } catch { url = ''; }
    if (stillCache.size > 64) stillCache.clear();
    stillCache.set(key, url);
  }
  return url ? `center / 100% 100% no-repeat url("${url}")` : `linear-gradient(135deg, ${cs.join(', ')})`;
}

/** Animate a dynamic background under a rendered slide (show). Returns stop(). */
export function startDynamic(slideRoot, fill, theme, size) {
  const cv = document.createElement('canvas');
  cv.className = 'dyn-bg';
  cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  const k = Math.min(1, 960 / size.w);
  cv.width = Math.round(size.w * k); cv.height = Math.round(size.h * k);
  slideRoot.insertBefore(cv, slideRoot.firstChild);
  const g = cv.getContext('2d');
  const t0 = performance.now() - 7500;
  let raf = 0, alive = true;
  const frame = () => {
    if (!alive || !cv.isConnected) { alive = false; return; }
    drawDynamic(g, fill, (performance.now() - t0) / 1000, cv.width, cv.height, theme);
    raf = requestAnimationFrame(frame);
  };
  requestAnimationFrame(() => { if (cv.isConnected) frame(); else setTimeout(() => cv.isConnected && frame(), 50); });
  return () => { alive = false; cancelAnimationFrame(raf); cv.remove(); };
}
