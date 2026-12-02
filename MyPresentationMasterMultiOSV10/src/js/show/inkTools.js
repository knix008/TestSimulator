// Slide show pointer & ink tools (PowerPoint Pointer Options): laser pointer (colour, size, trail),
// pen (colours, widths), highlighter (chisel tip, translucent, multiply so text stays readable),
// eraser, erase all, arrow options (automatic / visible / hidden) and pointer shapes; the
// floating show toolbar at the bottom-left with the tools menu and colour swatches.
// `chiselPath` is DOM-free (also used by render/ink.js for highlighter ink objects).

export const PEN_SWATCHES = ['#000000', '#ffffff', '#7f7f7f', '#e71224', '#ff6600', '#ffc114', '#ffff00', '#66cc00', '#00b050', '#33cccc', '#0099ff', '#004b8d', '#7030a0', '#ff66cc', '#8b4513', '#c00000'];
export const HL_SWATCHES = ['#ffff00', '#00ff00', '#ff66cc', '#00ffff', '#ff6600', '#0066ff', '#ff00ff', '#ff0000', '#a0a0a0'];   // = draw/drawMode.js HIGHLIGHT_COLORS (Draw tab)
export const PEN_WIDTHS = [2, 4, 6, 10, 16];
export const HL_WIDTHS = [12, 18, 26, 36];
export const LASER_SIZES = [10, 16, 24, 34];
export const POINTER_SHAPES = ['arrow', 'dot', 'crosshair', 'hand'];
export const INK_DEFAULTS = {
  defaultTool: 'arrow',          // arrow | pen | highlighter | laser
  penColor: '#ff3b30', penWidth: 4,
  hlColor: '#ffff00', hlWidth: 18, hlOpacity: 0.45,
  laserColor: '#ff2a2a', laserSize: 16, laserTrail: true,
  pointer: 'auto',               // auto | visible | hidden
  pointerShape: 'arrow',         // arrow | dot | crosshair | hand
  keepInk: 'ask',                // ask | keep | discard
};
/** Ink preferences from the app settings (missing keys from the defaults / older keys). */
export function inkPrefs(settings) {
  const s = settings?.get?.('showInk') || {};
  return { ...INK_DEFAULTS, penColor: settings?.get?.('penColor') || INK_DEFAULTS.penColor, laserColor: settings?.get?.('laserColor') || INK_DEFAULTS.laserColor, ...s };
}

const f1 = (v) => Math.round(v * 10) / 10;
function hullQuad(ps) {
  // keep a positive orientation so overlapping pieces never cancel under the non-zero rule
  let a = 0;
  for (let i = 0; i < ps.length; i++) { const [x1, y1] = ps[i], [x2, y2] = ps[(i + 1) % ps.length]; a += x1 * y2 - x2 * y1; }
  const list = a < 0 ? [...ps].reverse() : ps;
  return `M${list.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L')} Z`;
}
/**
 * A chisel-tip marker stroke as a filled SVG path: a flat nib of `width` at 45° (thickness
 * width / 4) swept along the points — wide across, thin along the nib, like a real highlighter.
 * pts: [[x, y], …] or [{ x, y }, …]
 */
export function chiselPath(pts, width) {
  const P = pts.map((q) => (Array.isArray(q) ? q : [q.x, q.y]));
  if (!P.length) return '';
  const nx = Math.cos(-Math.PI / 4) * width / 2, ny = Math.sin(-Math.PI / 4) * width / 2;   // half nib
  const tx = -ny * 0.25, ty = nx * 0.25;                                                   // half thickness
  const nib = ([x, y]) => [[x - nx - tx, y - ny - ty], [x + nx - tx, y + ny - ty], [x + nx + tx, y + ny + ty], [x - nx + tx, y - ny + ty]];
  let d = hullQuad(nib(P[0]));
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.01) continue;
    // the swept area of the nib between two points: two parallelograms (the nib's long edge and its thickness)
    d += hullQuad([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]);
    d += hullQuad([[a[0] - tx, a[1] - ty], [b[0] - tx, b[1] - ty], [b[0] + tx, b[1] + ty], [a[0] + tx, a[1] + ty]]);
    d += hullQuad(nib(b));
  }
  return d;
}

/** CSS cursor for a pointer shape. */
export function pointerCursor(shape) {
  if (shape === 'crosshair') return 'crosshair';
  if (shape === 'hand') return 'pointer';
  if (shape === 'dot') return `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="6" fill="#ffffff" stroke="#000000" stroke-width="2"/></svg>')}") 10 10, default`;
  return 'default';
}

/** Draw one show stroke on a 2D context (slide px). */
export function drawShowStroke(g, s) {
  if (!s.pts?.length) return;
  if (s.kind === 'highlighter') {
    g.fillStyle = s.color;
    g.fill(new Path2D(chiselPath(s.pts, s.width || 18)), 'nonzero');
    return;
  }
  g.strokeStyle = s.color; g.lineWidth = s.width || 4; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  s.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  if (s.pts.length === 1) g.lineTo(s.pts[0].x + 0.1, s.pts[0].y);
  g.stroke();
}

/** Laser trail: recent pointer positions fading out over `life` ms, on a canvas over the host. */
export class LaserTrail {
  constructor(host) { this.host = host; this.pts = []; this.cv = null; this.raf = 0; }
  add(x, y, color, size) {
    if (!this.cv) {
      this.cv = document.createElement('canvas');
      this.cv.className = 'laser-trail';
      this.cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:9';
      this.host.appendChild(this.cv);
    }
    this.pts.push({ x, y, t: performance.now(), color, size });
    if (!this.raf) this.raf = requestAnimationFrame(() => this.frame());
  }
  frame() {
    this.raf = 0;
    const cv = this.cv; if (!cv?.isConnected) return;
    const W = this.host.clientWidth, H = this.host.clientHeight;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const now = performance.now(), life = 350;
    this.pts = this.pts.filter((p) => now - p.t < life);
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i], k = 1 - (now - b.t) / life;
      g.strokeStyle = b.color; g.globalAlpha = k * 0.6; g.lineWidth = b.size * k * 0.8; g.lineCap = 'round';
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
    g.globalAlpha = 1;
    if (this.pts.length) this.raf = requestAnimationFrame(() => this.frame());
  }
  clear() { this.pts = []; this.cv?.getContext('2d').clearRect(0, 0, this.cv.width, this.cv.height); }
}

const ICO = {
  prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pen: (c) => `<svg viewBox="0 0 24 24"><path d="M15.5 3.5l5 5L9 20H4v-5z" fill="${c}"/><path d="M4 15l5 5" stroke="#0006" stroke-width="1.3"/></svg>`,
  hl: (c) => `<svg viewBox="0 0 24 24"><path d="M14 3l6 6-8 8-6-6z" fill="${c}"/><path d="M6 11l6 6-3 3H4v-5z" fill="#555"/></svg>`,
  laser: (c) => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="${c}"/><circle cx="12" cy="12" r="9" fill="none" stroke="${c}" stroke-opacity=".5" stroke-width="2"/></svg>`,
  eraser: '<svg viewBox="0 0 24 24"><path d="M3 15l9-9 7 7-6 6H7z" fill="#f472b6"/><path d="M3 15l4 4" stroke="#9d174d" stroke-width="1.5"/></svg>',
  eraseAll: '<svg viewBox="0 0 24 24"><path d="M5 7h14l-1.2 13H6.2z" fill="#ef4444"/><rect x="3.5" y="4.5" width="17" height="2.5" rx="1" fill="#f87171"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 3l13 7-6 1.5L9 18z" fill="#fff"/></svg>',
  all: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="7" height="6" rx="1" fill="#22c55e"/><rect x="14" y="4" width="7" height="6" rx="1" fill="#3b82f6"/><rect x="3" y="14" width="7" height="6" rx="1" fill="#f59e0b"/><rect x="14" y="14" width="7" height="6" rx="1" fill="#a855f7"/></svg>',
  zoom: '<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6" fill="none" stroke="#06b6d4" stroke-width="2.4"/><path d="M14.5 14.5L20 20" stroke="#06b6d4" stroke-width="2.8" stroke-linecap="round"/><path d="M7 10h6M10 7v6" stroke="#fff" stroke-width="1.8"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2.2" fill="#fff"/><circle cx="12" cy="12" r="2.2" fill="#fff"/><circle cx="19" cy="12" r="2.2" fill="#fff"/></svg>',
};

/**
 * The floating show toolbar (bottom-left). `engine` is a ShowEngine; `L` the show labels.
 * Returns the toolbar element.
 */
export function buildShowToolbar(engine, L = {}) {
  const host = engine.host;
  const bar = document.createElement('div');
  bar.className = 'show-toolbar show-overlay';
  bar.style.cssText = 'position:absolute;left:18px;bottom:18px;z-index:14;display:flex;gap:6px;opacity:0;transition:opacity .25s;pointer-events:auto';
  const mk = (cls, html, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `stb ${cls}`; b.innerHTML = html; b.title = title || '';
    b.style.cssText = 'width:38px;height:38px;border-radius:50%;border:0;background:#202326cc;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0';
    b.querySelector('svg')?.setAttribute('width', '20'); b.querySelector('svg')?.setAttribute('height', '20');
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
    return b;
  };
  const toolBtn = mk('stb-tools', ICO.pen(engine.opts.penColor), L.pointer || 'Pointer Options', (b) => toggleMenu(b, toolsMenu));
  bar.append(
    mk('stb-prev', ICO.prev, L.prev || 'Previous', () => engine.prev()),
    mk('stb-next', ICO.next, L.next || 'Next', () => engine.next()),
    toolBtn,
    mk('stb-all', ICO.all, L.navigator || 'See All Slides', () => engine.toggleNavigator(true)),
    mk('stb-zoom', ICO.zoom, L.zoomIn || 'Zoom', () => (engine.zoomK > 1 ? engine.zoomBy(0) : engine.zoomBy(2))),
    mk('stb-more', ICO.more, L.more || 'More', (b) => toggleMenu(b, moreMenu)),
  );
  let menu = null;
  const close = () => { menu?.remove(); menu = null; };
  function toggleMenu(anchor, build) {
    if (menu && menu.dataset.for === anchor.className) { close(); return; }
    close();
    menu = document.createElement('div');
    menu.className = 'show-tool-menu show-overlay';
    menu.dataset.for = anchor.className;
    menu.style.cssText = 'position:absolute;z-index:15;background:#1f2328f2;color:#eee;border:1px solid #444;border-radius:10px;padding:8px;font:13px Segoe UI,Malgun Gothic,sans-serif;display:flex;flex-direction:column;gap:6px;min-width:250px';
    build(menu);
    menu.addEventListener('pointerdown', (e) => e.stopPropagation());
    host.appendChild(menu);
    const hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    menu.style.left = `${ar.left - hr.left}px`;
    menu.style.bottom = `${hr.bottom - ar.top + 8}px`;
  }
  const row = (label, ...kids) => { const r = document.createElement('div'); r.style.cssText = 'display:flex;align-items:center;gap:5px;flex-wrap:wrap'; if (label) { const s = document.createElement('span'); s.textContent = label; s.style.cssText = 'width:72px;color:#aaa;font-size:12px'; r.appendChild(s); } r.append(...kids); return r; };
  const item = (cls, html, label, on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `stm ${cls}`; b.innerHTML = `${html}<span>${label}</span>`; b.style.cssText = `display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border-radius:6px;border:1px solid ${on ? '#3b82f6' : 'transparent'};background:${on ? '#1e3a5f' : 'transparent'};color:#eee;cursor:pointer;text-align:left;font-size:13px`; b.querySelector('svg')?.setAttribute('width', '18'); b.querySelector('svg')?.setAttribute('height', '18'); b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); return b; };
  const swatch = (c, on, fn, cls) => { const b = document.createElement('button'); b.type = 'button'; b.className = `sw ${cls}`; b.dataset.color = c; b.title = c; b.style.cssText = `width:22px;height:22px;border-radius:50%;background:${c};border:2px solid ${on ? '#3b82f6' : '#666'};cursor:pointer;padding:0;outline:${on ? '2px solid #fff' : 'none'}`; b.addEventListener('click', (e) => { e.stopPropagation(); fn(c); }); return b; };
  const custom = (value, fn, cls) => { const i = document.createElement('input'); i.type = 'color'; i.className = cls; i.value = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ff0000'; i.title = L.customColor || 'Custom colour'; i.style.cssText = 'width:30px;height:24px;border:0;background:none;padding:0;cursor:pointer'; i.addEventListener('input', () => fn(i.value)); i.addEventListener('pointerdown', (e) => e.stopPropagation()); return i; };
  const widthBtn = (w, on, fn, cls, hl) => { const b = document.createElement('button'); b.type = 'button'; b.className = `wd ${cls}`; b.dataset.width = w; b.title = `${w}px`; b.style.cssText = `width:30px;height:26px;border-radius:6px;border:1px solid ${on ? '#3b82f6' : '#555'};background:${on ? '#1e3a5f' : '#2b2f35'};display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0`; b.innerHTML = `<span style="display:block;width:18px;height:${Math.max(1, Math.min(14, w / (hl ? 2.6 : 1.3)))}px;border-radius:2px;background:#ddd"></span>`; b.addEventListener('click', (e) => { e.stopPropagation(); fn(w); }); return b; };
  const refresh = () => { close(); paintBtn(); };   // a choice closes the menu (PowerPoint)
  function toolsMenu(m) {
    const o = engine.opts, tool = engine.tool;
    m.append(
      item('t-laser', ICO.laser(o.laserColor), L.laser || 'Laser Pointer', tool === 'laser', () => { engine.setTool('laser', true); refresh(); }),
      item('t-pen', ICO.pen(o.penColor), L.pen || 'Pen', tool === 'pen', () => { engine.setTool('pen', true); refresh(); }),
      item('t-hl', ICO.hl(o.highlighterColor), L.highlighter || 'Highlighter', tool === 'highlighter', () => { engine.setTool('highlighter', true); refresh(); }),
      item('t-eraser', ICO.eraser, L.eraser || 'Eraser', tool === 'eraser', () => { engine.setTool('eraser', true); refresh(); }),
      item('t-eraseall', ICO.eraseAll, L.clearInk || 'Erase All Ink', false, () => { engine.clearInk(); close(); }),
      item('t-arrow', ICO.arrow, L.arrow || 'Arrow', !tool, () => { if (engine.tool) engine.setTool(engine.tool); refresh(); }),
      row(L.pen || 'Pen', ...PEN_SWATCHES.map((c) => swatch(c, o.penColor === c, (v) => { engine.setPenColor(v); refresh(); }, 'sw-pen')), custom(o.penColor, (v) => { engine.setPenColor(v); paintBtn(); }, 'cc-pen')),
      row('', ...PEN_WIDTHS.map((w) => widthBtn(w, o.penWidth === w, (v) => { engine.setInkOption('penWidth', v); refresh(); }, 'wd-pen'))),
      row(L.highlighter || 'Highlighter', ...HL_SWATCHES.map((c) => swatch(c, o.highlighterColor === c, (v) => { engine.setHighlighterColor(v); refresh(); }, 'sw-hl')), custom(o.highlighterColor, (v) => { engine.setHighlighterColor(v); paintBtn(); }, 'cc-hl')),
      row('', ...HL_WIDTHS.map((w) => widthBtn(w, o.hlWidth === w, (v) => { engine.setInkOption('hlWidth', v); refresh(); }, 'wd-hl', true))),
      row(L.laser || 'Laser', ...['#ff2a2a', '#00e676', '#2979ff', '#ffea00', '#ffffff'].map((c) => swatch(c, o.laserColor === c, (v) => { engine.setInkOption('laserColor', v); refresh(); }, 'sw-laser')), ...LASER_SIZES.map((w) => widthBtn(w, o.laserSize === w, (v) => { engine.setInkOption('laserSize', v); refresh(); }, 'wd-laser'))),
    );
  }
  function moreMenu(m) {
    const o = engine.opts;
    m.append(
      row(L.arrowOptions || 'Arrow Options', ...['auto', 'visible', 'hidden'].map((v) => item(`p-${v}`, '', L[`ptr_${v}`] || v, (o.pointer || 'auto') === v, () => { engine.setInkOption('pointer', v); engine.applyPointer(); close(); }))),
      row(L.pointerShape || 'Pointer', ...POINTER_SHAPES.map((v) => item(`ps-${v}`, '', L[`shape_${v}`] || v, (o.pointerShape || 'arrow') === v, () => { engine.setInkOption('pointerShape', v); engine.applyPointer(); close(); }))),
      item('m-black', '', L.black || 'Black Screen', engine.mode === 'black', () => { engine.setMode(engine.mode === 'black' ? null : 'black'); close(); }),
      item('m-white', '', L.white || 'White Screen', engine.mode === 'white', () => { engine.setMode(engine.mode === 'white' ? null : 'white'); close(); }),
      item('m-subs', '', L.subtitles || 'Subtitles', !!engine.subs?.on, () => { engine.toggleSubtitles(); close(); }),
      item('m-help', '', L.help || 'Help', false, () => { engine.toggleHelp(true); close(); }),
      item('m-end', '', L.exit || 'End Show', false, () => { close(); engine.emit('exit'); }),
    );
  }
  function paintBtn() {
    const o = engine.opts, tl = engine.tool;
    toolBtn.innerHTML = tl === 'highlighter' ? ICO.hl(o.highlighterColor) : tl === 'laser' ? ICO.laser(o.laserColor) : tl === 'eraser' ? ICO.eraser : ICO.pen(o.penColor);
    toolBtn.querySelector('svg').setAttribute('width', '20'); toolBtn.querySelector('svg').setAttribute('height', '20');
  }
  bar.paint = paintBtn;
  bar.close = close;
  // shown while the mouse moves, faded otherwise
  let hideT = 0;
  host.addEventListener('pointermove', () => { bar.style.opacity = '1'; clearTimeout(hideT); hideT = setTimeout(() => { if (!bar.matches(':hover') && !menu) bar.style.opacity = '0'; }, 3000); });
  host.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) close(); });
  host.appendChild(bar);
  return bar;
}
