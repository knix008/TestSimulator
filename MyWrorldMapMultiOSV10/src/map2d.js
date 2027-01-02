// The flat map: tiles of the chosen source, the area that becomes 3D, and what is measured on it.
import { pictureOr, sizeOf, Later } from './net.js';
import { writeNames } from './names.js';
import { length } from './i18n.js';
import { inks, rulers, scaleBar, barAt, inBar, gridOf, RULER, scaleOf } from './measure.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TAU = Math.PI * 2;
/** The sides an area may have, in metres. */
export const LEAST = 200; export const MOST = 1000000;
export const toMap = (lon, lat) => { const s = Math.sin(clamp(lat, -85.05, 85.05) * Math.PI / 180); return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (2 * TAU)]; };
export const fromMap = (x, y) => [(x - 0.5) * 360, Math.atan(Math.sinh((0.5 - y) * TAU)) * 180 / Math.PI];
/** Metres on the ground for the whole map, to the east and to the north, at a latitude (geo.rs `scale`). */
export function metres(lat) { const e2 = 0.0066943799901413; const s = Math.sin(lat * Math.PI / 180); const w = 1 - e2 * s * s; const c = Math.cos(lat * Math.PI / 180) * TAU * 6378137; return [c / Math.sqrt(w), c * (1 - e2) / w ** 1.5]; }
/** West, north, east, south of an area on the map's square. */
export function bounds(r) { const [x, y] = toMap(r.lon, r.lat); const [sx, sy] = metres(r.lat); return [x - r.w / sx / 2, y - r.h / sy / 2, x + r.w / sx / 2, y + r.h / sy / 2]; }

/** Between degrees and metres from the middle of an area. */
export function placer(r) {
  const b = bounds(r); const [w, h] = [b[2] - b[0], b[3] - b[1]];
  return {
    xy: (lon, lat) => { const [x, y] = toMap(lon, lat); let u = (x - b[0]) / w; const round = 1 / w; if (u > 0.5 + round / 2) u -= round; else if (u < 0.5 - round / 2) u += round; return [(u - 0.5) * r.w, (0.5 - (y - b[1]) / h) * r.h]; },
    lonlat: (x, y) => { const [lon, lat] = fromMap(b[0] + (x / r.w + 0.5) * w, b[1] + (0.5 - y / r.h) * h); return [((lon + 540) % 360 + 360) % 360 - 180, lat]; },
  };
}

const HANDLES = [[0, 0, 'nwse-resize'], [0.5, 0, 'ns-resize'], [1, 0, 'nesw-resize'], [1, 0.5, 'ew-resize'], [1, 1, 'nwse-resize'], [0.5, 1, 'ns-resize'], [0, 1, 'nesw-resize'], [0, 0.5, 'ew-resize']];

export class Map2D {
  /** on: { pick(place, e), menu(place, e), area(region, done), moved(), bar(at), hover(place), key(source) } */
  constructor(host, looks, on) {
    this.host = host; this.looks = looks; this.on = on;
    this.canvas = document.createElement('canvas');
    this.canvas.tabIndex = 0;
    host.append(this.canvas);
    this.camera = { lon: 128.2, lat: 36.3, zoom: 7 };
    this.sources = []; this.tiles = new Map(); this.area = null; this.later = new Later(() => this.draw());
    this.hands();
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(host);
  }
  resize() { const { clientWidth: w, clientHeight: h } = this.host; if (!w || !h) return; const r = this.ratio = Math.min(devicePixelRatio || 1, 2); this.w = w; this.h = h; this.canvas.width = Math.round(w * r); this.canvas.height = Math.round(h * r); this.frame(); }
  /** The map and what lies over it: [{ id, kind, url, … }], the first at the bottom. */
  setSources(list) { const id = (l) => l.map((s) => `${s.id}${s.url}`).join(); if (id(list) === id(this.sources)) return; for (const [k, t] of this.tiles) if (!list.some((s) => k.startsWith(`${s.id}|`))) { t.stop?.abort(); t.image?.close?.(); this.tiles.delete(k); } this.sources = list; this.later.clear(); this.draw(); }

  world() { return 256 * 2 ** this.camera.zoom; }
  toScreen(lon, lat) { const [x, y] = toMap(lon, lat); const [a, b] = toMap(this.camera.lon, this.camera.lat); const s = this.world(); let dx = x - a; dx -= Math.round(dx); return [this.w / 2 + dx * s, this.h / 2 + (y - b) * s]; }
  toPlace(px, py) { const [a, b] = toMap(this.camera.lon, this.camera.lat); const s = this.world(); const [lon, lat] = fromMap(a + (px - this.w / 2) / s, clamp(b + (py - this.h / 2) / s, 0, 1)); return { lon: ((lon + 540) % 360 + 360) % 360 - 180, lat }; }
  /** Pixels a metre in the middle of the picture. */
  scale() { return this.world() / metres(this.camera.lat)[0]; }
  setRatio(ratio) { this.camera.zoom = clamp(Math.log2(scaleOf(ratio) * metres(this.camera.lat)[0] / 256), 1, 20); this.changed(); }
  /** Shows a place; `wide` metres across. */
  show(lon, lat, wide) { Object.assign(this.camera, { lon, lat }); if (wide && this.w) this.camera.zoom = clamp(Math.log2(metres(lat)[0] / (wide * 1.35) * Math.min(this.w - RULER, this.h - RULER) / 256), 1, 19); this.changed(); }
  zoomBy(d, px = this.w / 2, py = this.h / 2) {
    const c = this.camera; const at = this.toPlace(px, py);
    c.zoom = clamp(c.zoom + d, 1, 20);
    // What lies under the mouse stays there.
    const [x, y] = toMap(at.lon, at.lat); const s = this.world();
    [c.lon, c.lat] = fromMap(x - (px - this.w / 2) / s, clamp(y - (py - this.h / 2) / s, 0.0005, 0.9995));
    this.changed();
  }
  changed() { const c = this.camera; c.lon = ((c.lon + 540) % 360 + 360) % 360 - 180; c.lat = clamp(c.lat, -84.9, 84.9); this.draw(); this.on.moved?.(); }

  // ───────────── the hands

  box() { if (!this.area) return null; const b = bounds(this.area); const [a, n] = this.toScreen(...fromMap((b[0] + b[2]) / 2, b[1])); const s = this.world(); const w = (b[2] - b[0]) * s; return [a - w / 2, n, w, (b[3] - b[1]) * s]; }
  grip(p) {
    const b = this.box(); if (!b || this.looks.tool === 'area-new') return null;
    for (const [i, [u, v]] of HANDLES.entries()) if (Math.hypot(b[0] + b[2] * u - p[0], b[1] + b[3] * v - p[1]) < 9) return { resize: i, cursor: HANDLES[i][2] };
    const edge = 6; const inside = p[0] > b[0] - edge && p[0] < b[0] + b[2] + edge && p[1] > b[1] - edge && p[1] < b[1] + b[3] + edge;
    const deep = p[0] > b[0] + edge && p[0] < b[0] + b[2] - edge && p[1] > b[1] + edge && p[1] < b[1] + b[3] - edge;
    if (inside && !deep || Math.hypot(b[0] + b[2] / 2 - p[0], b[1] + b[3] / 2 - p[1]) < 13) return { move: true, cursor: 'move' };
    return null;
  }
  fromBox([x, y, w, h]) {
    const mid = this.toPlace(x + w / 2, y + h / 2); const [sx, sy] = metres(mid.lat); const s = this.world();
    return { ...mid, w: clamp(w / s * sx, LEAST, MOST), h: clamp(h / s * sy, LEAST, MOST) };
  }
  hands() {
    const c = this.canvas; const at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const touches = new Map(); let held = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId); const p = at(e); touches.set(e.pointerId, p);
      if (e.button === 0 && inBar(this.bar, ...p)) { held = { bar: [p[0] - this.bar[0], p[1] - this.bar[1]] }; return; }
      held = { from: p, p, button: e.button, moved: false };
      if (e.button) return;
      if (this.looks.tool === 'area-new' && !e.ctrlKey && !e.metaKey) held.fresh = p; else if (!e.ctrlKey && !e.metaKey) { const g = this.grip(p); if (g) Object.assign(held, g, { box: this.box() }); }
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.mouse = at(e);
      if (!held) { c.style.cursor = this.looks.tool === 'area-new' ? 'crosshair' : this.grip(p)?.cursor ?? (inBar(this.bar, ...p) ? 'move' : this.looks.tool === 'select' ? 'grab' : 'crosshair'); this.on.hover?.(this.toPlace(...p)); this.draw(); return; }
      if (held.bar) { this.on.bar?.(barAt(this.looks.rulers, this.bar, this.w, this.h, p[0] - held.bar[0], p[1] - held.bar[1])); this.draw(); return; }
      if (touches.size === 2) { const [a0, b0] = [...touches.values()]; touches.set(e.pointerId, p); const [a1, b1] = [...touches.values()]; const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; held.moved = true; this.zoomBy(Math.log2(d(a1, b1) / d(a0, b0)), (a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2); return; }
      if (!held.moved && Math.hypot(p[0] - held.from[0], p[1] - held.from[1]) < 4) return;
      held.moved = true;
      const [dx, dy] = [p[0] - held.p[0], p[1] - held.p[1]]; held.p = p;
      if (held.fresh) {
        const [x, y] = held.fresh; let [w, h] = [p[0] - x, p[1] - y];
        if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
        this.area = this.fromBox([Math.min(x, x + w), Math.min(y, y + h), Math.max(8, Math.abs(w)), Math.max(8, Math.abs(h))]); this.on.area?.(this.area, false); this.draw(); return;
      }
      if (held.move || held.resize !== undefined) {
        let [x, y, w, h] = held.box; const [tx, ty] = [p[0] - held.from[0], p[1] - held.from[1]];
        if (held.move) { x += tx; y += ty; } else { const [u, v] = HANDLES[held.resize]; if (u === 0) { x += tx; w -= tx; } if (u === 1) w += tx; if (v === 0) { y += ty; h -= ty; } if (v === 1) h += ty; w = Math.max(12, w); h = Math.max(12, h); }
        const was = this.area; this.area = this.fromBox([x, y, w, h]); if (held.move) { this.area.w = was.w; this.area.h = was.h; }
        this.on.area?.(this.area, false); this.draw(); return;
      }
      c.style.cursor = 'grabbing';
      const [a, b] = toMap(this.camera.lon, this.camera.lat); const s = this.world();
      [this.camera.lon, this.camera.lat] = fromMap(a - dx / s, clamp(b - dy / s, 0, 1)); this.changed();
    });
    const up = (e) => {
      touches.delete(e.pointerId); const was = held; if (!touches.size) held = null;
      if (!was || was.bar || e.type === 'pointercancel') return;
      if (was.moved) { if (was.fresh || was.move || was.resize !== undefined) this.on.area?.(this.area, true); return; }
      const place = this.toPlace(...at(e));
      if (was.button === 2) this.on.menu?.(place, e); else if (was.button === 0) this.on.pick?.(place, e);
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { this.mouse = null; this.on.hover?.(null); this.draw(); });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('dblclick', (e) => { if (!this.on.busy?.()) this.zoomBy(1, ...at(e)); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(-clamp(e.deltaY, -240, 240) * 0.0035 * (this.looks.zoomSpeed ?? 100) / 100 * (this.looks.wheelTurn ? -1 : 1), ...at(e)); }, { passive: false });
    c.addEventListener('keydown', (e) => { const f = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key]; if (e.ctrlKey || e.metaKey || e.altKey) return; if (f) { e.preventDefault(); e.stopPropagation(); const p = this.toPlace(this.w / 2 + f[0], this.h / 2 + f[1]); Object.assign(this.camera, p); this.changed(); } else if (['+', '=', '-'].includes(e.key)) { e.preventDefault(); this.zoomBy(e.key === '-' ? -0.5 : 0.5); } });
  }

  // ───────────── drawing

  draw() { if (this.asked || this.hidden) return; this.asked = requestAnimationFrame(() => { this.asked = 0; this.frame(); }); }
  frame() {
    if (!this.w) return;
    const g = this.canvas.getContext('2d'); const { w, h, looks: o } = this; const ink = this.ink ??= inks();
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.fillStyle = getComputedStyle(this.host).backgroundColor; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high';
    const need = new Set();
    for (const s of this.sources) this.layer(g, s, need);
    for (const [k, t] of this.tiles) { if (need.has(k)) { t.used = performance.now(); continue; } if (t.stop) { t.stop.abort(); if (t.image) t.stop = null; else this.tiles.delete(k); } }
    if (this.tiles.size > 500) for (const [k, t] of [...this.tiles].filter(([k, t]) => t.image && !need.has(k)).sort((a, b) => a[1].used - b[1].used).slice(0, 150)) { t.image.close?.(); this.tiles.delete(k); }
    if (this.outline) this.country(g);
    if (o.names && this.sources[0] && (this.sources[0].photo || this.sources[0].atlas) && !this.sources.some((s) => s.id === 'places')) writeNames(g, { level: this.camera.zoom, w, h, font: ink.font, at: (lon, lat) => this.toScreen(lon, lat) });
    const box = this.box();
    if (box && this.shade && o.shade2) { g.save(); g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.85; g.imageSmoothingEnabled = true; g.drawImage(this.shade, ...box); g.restore(); }
    if (this.contours && this.contourArea && o.contours) this.lines(g);
    if (o.degrees) this.degrees(g, ink);
    if (box && o.grid) this.grid(g, box);
    if (box) this.frameArea(g, ink, box);
    if (box && o.sunWay && this.sunWay && Math.min(box[2], box[3]) > 90) this.rays(g, box);
    this.things(g, ink);
    if (o.rulers) { const s = this.scale(); rulers(g, w, h, ink, { scale: s, zero: box ? [box[0], box[1] + box[3]] : [w / 2, h / 2], mouse: this.mouse }); }
    this.bar = o.scaleBar ? scaleBar(g, w, h, ink, { scale: this.scale(), at: o.barAt, rulers: o.rulers, still: this.still }) : null;
  }
  layer(g, s, need) {
    const size = sizeOf(s); const { w, h } = this; const world = this.world();
    const z = clamp(Math.round(this.camera.zoom + Math.log2(256 / size) + (this.ratio > 1.4 ? 0.5 : 0)), s.min ?? 0, s.max);
    const n = 2 ** z; const [cx, cy] = toMap(this.camera.lon, this.camera.lat); const px = world / n;
    const [x0, x1] = [Math.floor((cx - w / 2 / world) * n), Math.floor((cx + w / 2 / world) * n)]; const [y0, y1] = [Math.max(0, Math.floor((cy - h / 2 / world) * n)), Math.min(n - 1, Math.floor((cy + h / 2 / world) * n))];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return;
    const want = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [a, b] = [Math.round(w / 2 + (x / n - cx) * world), Math.round(h / 2 + (y / n - cy) * world)]; const [c, d] = [Math.round(w / 2 + ((x + 1) / n - cx) * world), Math.round(h / 2 + ((y + 1) / n - cy) * world)];
      const tx = ((x % n) + n) % n; const key = `${s.id}|${z}/${tx}/${y}`; need.add(key);
      const t = this.tiles.get(key);
      if (t?.image) { g.drawImage(t.image, a, b, c - a, d - b); continue; }
      if (!t || t.stand && !t.stop) want.push([Math.hypot((a + c) / 2 - w / 2, (b + d) / 2 - h / 2), key, tx, y]);
      // Until it is there a coarser one stands in.
      for (let k = 1; k <= 6 && z - k >= 0; k++) {
        const up = `${s.id}|${z - k}/${tx >> k}/${y >> k}`; const u = this.tiles.get(up);
        if (u?.image) { need.add(up); const f = 2 ** k; const q = u.image.width / f; g.drawImage(u.image, (tx % f) * q, (y % f) * q, q, q, a, b, c - a, d - b); break; }
      }
    }
    // The last asked is the first served: the middle of the picture goes last.
    for (const [, key, x, y] of want.sort((a, b) => b[0] - a[0])) if (this.later.ready(key)) this.load(s, key, z, x, y);
  }
  async load(s, key, z, x, y) {
    const had = this.tiles.get(key); const t = { stop: new AbortController(), used: performance.now(), image: had?.image, stand: had?.stand };
    this.tiles.set(key, t);
    try { const [image, why] = await pictureOr(s, z, x, y, { key: this.on.key?.(s) ?? '', signal: t.stop.signal }); if (this.tiles.get(key) !== t) { image.close?.(); return; } if (why) { this.on.failed?.(s, why); this.later.miss(key); } else this.later.came(key); if (t.image) t.image.close?.(); t.stand = Boolean(why); t.image = image; t.stop = null; this.draw(); } catch (e) { if (this.tiles.get(key) === t) { if (t.image) t.stop = null; else this.tiles.delete(key); } if (e.name !== 'AbortError') { this.later.miss(key); this.on.failed?.(s, e); } }
  }
  lines(g) {
    const a = this.contourArea; const b = bounds(a); const s = this.world(); const box = this.box2(b); const [sx, sy] = metres(a.lat);
    const [mx, my] = [box[0] + box[2] / 2, box[1] + box[3] / 2]; const [kx, ky] = [s / sx, s / sy];
    g.save(); g.beginPath(); g.rect(...box); g.clip(); g.lineJoin = 'round';
    for (const bold of [false, true]) { g.beginPath(); let k = 0; for (const [level, n] of this.contours.head) { if ((Math.abs(level / (this.contours.step * 5) % 1) < 1e-6) === bold) for (let i = 0; i < n; i++) { const [x, y] = [mx + this.contours.data[(k + i) * 2] * kx, my - this.contours.data[(k + i) * 2 + 1] * ky]; if (i) g.lineTo(x, y); else g.moveTo(x, y); } k += n; } g.strokeStyle = bold ? 'rgba(126,66,20,.85)' : 'rgba(140,80,30,.5)'; g.lineWidth = bold ? 1.3 : 0.7; g.stroke(); }
    g.restore();
  }
  /** The borders of the chosen country. */
  country(g) {
    const { ok, points } = this.outline; let k = 0; g.save(); g.lineJoin = 'round'; g.beginPath();
    for (const n of ok) { let was = null; for (let i = 0; i < n; i++) { const p = this.toScreen(points[(k + i) * 2], points[(k + i) * 2 + 1]); if (was && Math.abs(p[0] - was[0]) < this.world() / 2) g.lineTo(...p); else g.moveTo(...p); was = p; } k += n; }
    g.strokeStyle = 'rgba(40,24,0,.55)'; g.lineWidth = 5; g.stroke(); g.strokeStyle = '#ffc62b'; g.lineWidth = 2.6; g.stroke(); g.restore();
  }
  /** Where the sun rises, stands and sets, seen from the middle of the area. */
  rays(g, [x, y, w, h]) {
    const [cx, cy] = [x + w / 2, y + h / 2]; const r = Math.min(w, h) * 0.44; const s = this.sunWay; const to = (a, k) => [cx + Math.sin(a * Math.PI / 180) * k, cy - Math.cos(a * Math.PI / 180) * k];
    g.save(); g.lineCap = 'round';
    for (const [a, c, wide, dash] of [[s.rise, '#f39a1f', 2, [6, 5]], [s.set, '#d5402a', 2, [6, 5]], [s.altitude > -0.3 ? s.azimuth : null, '#ffd023', 3, []]]) { if (a === null || a === undefined) continue; const [p, q] = [to(a, 15), to(a, r)]; g.setLineDash(dash); g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.strokeStyle = 'rgba(20,24,34,.55)'; g.lineWidth = wide + 2; g.stroke(); g.strokeStyle = c; g.lineWidth = wide; g.stroke(); g.setLineDash([]); g.beginPath(); g.arc(...q, wide === 3 ? 7 : 4, 0, 7); g.fillStyle = c; g.fill(); g.strokeStyle = 'rgba(20,24,34,.7)'; g.lineWidth = 1.3; g.stroke(); }
    g.restore();
  }
  box2(b) { const [a, n] = this.toScreen(...fromMap((b[0] + b[2]) / 2, b[1])); const s = this.world(); const w = (b[2] - b[0]) * s; return [a - w / 2, n, w, (b[3] - b[1]) * s]; }
  grid(g, box) {
    const s = this.scale(); const [fine, bold] = gridOf(s); const { w, h } = this; const [zx, zy] = [box[0], box[1] + box[3]];
    for (const [step, alpha] of [[fine, 0.16], [bold, 0.42]]) { g.beginPath(); for (let x = zx % (step * s); x < w; x += step * s) { g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, h); } for (let y = zy % (step * s); y < h; y += step * s) { g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); } g.strokeStyle = `rgba(25,60,110,${alpha})`; g.lineWidth = 1; g.stroke(); }
  }
  degrees(g, ink) {
    const { w, h } = this; const [a, b] = [this.toPlace(0, h / 2), this.toPlace(w, h / 2)]; const wide = ((b.lon - a.lon + 360) % 360) || 360;
    const step = [1 / 360, 1 / 180, 1 / 60, 1 / 30, 1 / 12, 1 / 6, 0.5, 1, 2, 5, 10, 20, 30].find((v) => v >= wide * 110 / w) ?? 30;
    const word = (v, p, n) => { const t = Math.abs(v) + 1e-9; const d = Math.floor(t); const m = Math.floor((t - d) * 60); const s = Math.round(((t - d) * 60 - m) * 60); return `${d}°${m || s ? `${String(m).padStart(2, '0')}′` : ''}${s ? `${String(s).padStart(2, '0')}″` : ''}${v < 0 ? n : p}`; };
    g.save(); g.strokeStyle = 'rgba(160,30,90,.55)'; g.lineWidth = 1; g.setLineDash([5, 4]); g.font = `600 11px ${ink.font}`; g.textBaseline = 'top';
    const write = (t, x, y) => { g.setLineDash([]); g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.85)'; g.strokeText(t, x, y); g.fillStyle = '#a01e5a'; g.fillText(t, x, y); g.lineWidth = 1; g.strokeStyle = 'rgba(160,30,90,.55)'; g.setLineDash([5, 4]); };
    for (let i = Math.ceil(a.lon / step); i * step < a.lon + wide; i++) { const v = i * step; const [x] = this.toScreen(v, this.camera.lat); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); write(word(((v + 540) % 360) - 180, 'E', 'W'), x + 4, h - 18); }
    const [n, s] = [this.toPlace(0, 0).lat, this.toPlace(0, h).lat];
    for (let i = Math.ceil(s / step); i * step < n; i++) { const [, y] = this.toScreen(this.camera.lon, i * step); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); write(word(i * step, 'N', 'S'), w - 74, y + 3); }
    g.restore();
  }
  frameArea(g, ink, box) {
    const [x, y, w, h] = box;
    g.save();
    g.fillStyle = 'rgba(10,22,44,.16)'; g.beginPath(); g.rect(0, 0, this.w, this.h); g.rect(x, y, w, h); g.fill('evenodd');
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(x, y, w, h); g.strokeStyle = '#2f6fed'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
    if (Math.min(w, h) > 40) {
      for (const [u, v] of HANDLES) { g.fillStyle = '#fff'; g.strokeStyle = '#2f6fed'; g.beginPath(); g.rect(x + w * u - 4, y + h * v - 4, 8, 8); g.fill(); g.stroke(); }
      const [cx, cy] = [x + w / 2, y + h / 2]; g.fillStyle = 'rgba(47,111,237,.92)'; g.beginPath(); g.arc(cx, cy, 11, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.beginPath(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(cx, cy); g.lineTo(cx + a * 7, cy + b * 7); g.moveTo(cx + a * 7 - a * 2.5 - b * 2.5, cy + b * 7 - b * 2.5 - a * 2.5); g.lineTo(cx + a * 7, cy + b * 7); g.lineTo(cx + a * 7 - a * 2.5 + b * 2.5, cy + b * 7 - b * 2.5 + a * 2.5); } g.stroke();
    }
    g.font = `600 11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const t = `${length(this.area.w)} × ${length(this.area.h)}`; const tw = g.measureText(t).width + 14; const ty = clamp(y - 14, (this.looks.rulers ? RULER : 0) + 12, this.h);
    g.fillStyle = '#2f6fed'; g.beginPath(); g.roundRect(x + w / 2 - tw / 2, ty - 9, tw, 18, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(t, x + w / 2, ty + 0.5);
    g.restore();
  }
  /** Ways, measures and marks. `this.list`: [{ kind, points, color, name, wide, on }]. */
  things(g, ink) {
    g.save(); g.lineJoin = g.lineCap = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of this.list ?? []) {
      const p = s.points.map((q) => this.toScreen(q[0], q[1])); if (!p.length) continue;
      if (s.kind === 'mark') { const [x, y] = p[0]; g.fillStyle = s.color; g.strokeStyle = '#fff'; g.lineWidth = s.on ? 3 : 1.6; g.beginPath(); g.arc(x, y - 13, 7.5, Math.PI * 0.82, Math.PI * 2.18); g.lineTo(x, y); g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y - 13, 2.8, 0, 7); g.fill(); if (s.name) { g.font = `600 12px ${ink.font}`; g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeText(s.name, x, y - 31); g.fillStyle = '#1b2433'; g.fillText(s.name, x, y - 31); } continue; }
      g.beginPath(); p.forEach(([x, y], i) => { if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (s.kind === 'area' && p.length > 2) { g.closePath(); g.fillStyle = `${s.color}33`; g.fill(); }
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = (s.on ? 4 : 3) + 2; g.stroke(); g.strokeStyle = s.color; g.lineWidth = s.on ? 4 : 3; g.stroke();
      if (s.dots !== false) for (const [x, y] of p) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = s.color; g.lineWidth = 2; g.stroke(); }
      if (s.text) { const [x, y] = s.kind === 'area' ? p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]) : p[p.length - 1]; g.font = `600 11.5px ${ink.font}`; const tw = g.measureText(s.text).width + 12; const ty = s.kind === 'area' ? y : y - 17; g.fillStyle = s.color; g.beginPath(); g.roundRect(x - tw / 2, ty - 9, tw, 18, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(s.text, x, ty + 0.5); }
    }
    if (this.spot) { const [x, y] = this.toScreen(...this.spot); g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 6, 0, 7); g.stroke(); g.strokeStyle = '#e0261b'; g.lineWidth = 2; g.stroke(); }
    g.restore();
  }
}
