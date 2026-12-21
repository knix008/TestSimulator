// The Image Editor: pictures of the document, the render's slots and the compositor's Viewer; looked at, read, painted on and worked over. What is done to
// a picture are operators (core/imageops.js, ui/imageui.js); the sidebar is imagepanels.js, menus and keys imagemenus.js.
//   area.state = { source: 'RENDER' | 'VIEWER' | image id, view, zoom, at, … }. zoom: CSS pixels to a pixel of the picture, null to fit it to the editor;
//   at: the place in the middle of the editor, [0…1, 0…1] over the first tile with y going up.
// ctx.imageSpace is the editor last pointed at: what the operators work on.
import { sampleColour, sampleLine } from '../../core/imageedit.js';
import { activeTile, clipLength, clipOf, isRunning, tilePixels } from '../../core/imageops.js';
import { toDisplay } from '../../core/pathtracer.js';
import { attachNotes } from '../annotationsui.js';
import { h } from '../dom.js';
import { flatNav, flatWheel } from '../flatnav.js';
import { createFlatView } from '../flatview.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createImageMenus, imageKey } from '../imagemenus.js';
import { createImagePaint } from '../imagepaint.js';
import { imagePanels } from '../imagepanels.js';
import { menuTitle, openMenu } from '../menus.js';
import { lastViewer, lookKey, relook } from '../render.js';
import { eyeTurns } from '../eyeturns.js';
import { asPair } from '../renderparts.js';
import { select, sidePanel } from '../widgets.js';
import { addonPanelSections } from '../addonui.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const FIXED = new Set(['RENDER', 'VIEWER']);
const [CLOSEST, FARTHEST] = [256, 0.004];

export function createImageEditor(app, el, area) {
  const state = area.state ??= { source: 'RENDER' };
  state.imageSideCollapsed ??= true;
  const canvas = h('canvas', { dataset: { testid: 'image-canvas' } });
  const more = h('div', { className: 'image-tiles' });
  const note = h('div', { className: 'empty-note', style: { position: 'absolute' } });
  const outline = h('svg', { svg: true, className: 'image-selection' });
  const marks = h('svg', { svg: true, className: 'image-marks' });
  const read = h('div', { className: 'node-backdrop-read', dataset: { testid: 'image-read' } });
  const root = h('div', { className: 'image-view', dataset: { testid: 'image-editor' } }, canvas, more, note, outline, marks, read);
  const sideBody = h('div', { className: 'image-side', dataset: { testid: 'image-side' } });
  let sideKey = '';
  const reside = () => { sideKey = ''; app.invalidate(); };
  const makeSide = () => sidePanel({ id: 'imageSide', side: 'right', icon: 'ed-properties', title: () => t('Image', '이미지'), body: sideBody, store: state, onChange: reside });
  const holder = h('div', { className: 'image-holder' }, root, makeSide());
  el.append(holder);
  const win = () => root.ownerDocument.defaultView;
  const language = () => document.documentElement.lang;

  let pair = null;
  const eyes = eyeTurns(canvas);
  let viewer = null; // the Viewer's picture as it is shown
  let drawn = ''; // what the canvases hold
  let image = null; // the picture of the document shown, if it is one
  let now = null; // what is shown
  let pointer = null; // the last pointer event over the editor
  const readout = { sample: null, line: null, from: null, to: null };
  const ids = new WeakMap();
  let nextId = 1;
  const idOf = (x) => { if (!x) return 0; if (!ids.has(x)) ids.set(x, nextId++); return ids.get(x); };

  // ─────────────── what is shown

  function find() {
    const { doc } = app;
    image = FIXED.has(state.source) ? null : doc.images.find((i) => i.id === state.source) ?? null;
    if (image) return app.images[image.id] ?? null;
    if (state.source === 'VIEWER') {
      const light = lastViewer()?.image;
      if (!light) return null;
      const look = lookKey(doc);
      if (viewer?.linear !== light || viewer.look !== look) viewer = { width: light.width, height: light.height, linear: light, look, display: toDisplay(light, doc.render) };
      return viewer;
    }
    let source = app.renderResult;
    if (source?.views) {
      const one = source.views.find((v) => v.name === state.view);
      const look = `${JSON.stringify(doc.render.multiview ?? null)} ${lookKey(doc)}`;
      for (const v of source.views) relook(doc, v.result);
      if (one) return one.result;
      // The pair follows its settings after the render too.
      if (pair?.of !== source || pair.look !== look) pair = { of: source, look, made: source.views.length === 2 && doc.render.multiview?.format === 'STEREO_3D' ? asPair(source, doc.render.multiview) : source.views[0].result };
      source = pair.made;
    } else relook(doc, source);
    return source;
  }
  const tilesOf = () => (image?.tiles && now?.tiles ? image.tiles.map((x) => ({ number: x.number, label: x.label, x: (x.number - 1001) % 10, y: Math.floor((x.number - 1001) / 10), picture: tilePixels(now, image, x.number) })).filter((x) => x.picture) : []);
  const put = (c, { width, height, display, rgba }) => {
    if (c.width !== width || c.height !== height) { c.width = width; c.height = height; }
    const from = display ?? rgba;
    c.getContext('2d').putImageData(new ImageData(from instanceof Uint8ClampedArray ? from : new Uint8ClampedArray(from), width, height), 0, 0);
  };
  function draw(force = false) {
    now = find();
    const key = now ? `${state.source} ${idOf(now)} ${idOf(now.display ?? now.rgba)} ${now.version ?? 0} ${now.tilesChanged ?? 0} ${now.partial ?? ''}` : `none ${state.source} ${language()}`;
    if (force || key !== drawn) {
      drawn = key;
      canvas.style.display = now ? '' : 'none';
      more.style.display = now ? '' : 'none';
      note.style.display = now ? 'none' : '';
      if (now) {
        put(canvas, now);
        const others = tilesOf().slice(1);
        while (more.children.length > others.length) more.lastChild.remove();
        while (more.children.length < others.length) more.append(h('canvas'));
        others.forEach((x, i) => { put(more.children[i], x.picture); more.children[i].dataset.tile = x.number; });
      } else note.textContent = state.source === 'RENDER' ? t('No render yet: press F12', '렌더 결과 없음: F12를 누르세요') : state.source === 'VIEWER' ? t('No Viewer node has a picture yet', '뷰어 노드에 아직 그림이 없습니다') : t('No image', '이미지 없음');
      eyes.show(now?.turns ?? null);
      if (app.ctx.imageSpace === own) app.ctx.shownImage = image?.id ?? null;
    }
    layout();
  }

  // ─────────────── where it lies

  /** Over all tiles, in pictures: [left, bottom, right, top]. */
  const extent = () => { const list = tilesOf(); return list.length ? [Math.min(...list.map((x) => x.x)), Math.min(...list.map((x) => x.y)), Math.max(...list.map((x) => x.x)) + 1, Math.max(...list.map((x) => x.y)) + 1] : [0, 0, 1, 1]; };
  const fitFor = ([x0, y0, x1, y1]) => Math.min(root.clientWidth / (now.width * (x1 - x0)), root.clientHeight / (now.height * (y1 - y0)));
  const middle = ([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2];
  const zoomNow = () => state.zoom ?? (now && root.clientWidth ? fitFor(extent()) : 1);
  const centreNow = () => (state.zoom == null ? middle(extent()) : state.at ?? [0.5, 0.5]);
  /** The first tile in the editor, in CSS pixels, or null with nothing shown. */
  function place() {
    if (!now || !root.clientWidth) return null;
    const zoom = zoomNow();
    const [u, v] = centreNow();
    const [w, high] = [now.width * zoom, now.height * zoom];
    return { x: root.clientWidth / 2 - u * w, y: root.clientHeight / 2 - (1 - v) * high, w, h: high, zoom };
  }
  const toScreen = ([u, v], p = place()) => [p.x + u * p.w, p.y + (1 - v) * p.h];
  const toUV = (e) => { const p = place(); const r = root.getBoundingClientRect(); return p ? [(e.clientX - r.left - p.x) / p.w, 1 - (e.clientY - r.top - p.y) / p.h] : [0, 0]; };
  const notes = attachNotes(app, { root, where: () => 'image', title: () => t('Image', '이미지'), visible: () => Boolean(place()), project: (q) => toScreen(q, place() ?? { x: 0, y: 0, w: 1, h: 1 }), back: ([x, y]) => { const p = place() ?? { x: 0, y: 0, w: 1, h: 1 }; return [(x - p.x) / p.w, 1 - (y - p.y) / p.h]; } });
  /** The tile under a place, with the place in it. */
  const inTile = ([u, v]) => {
    const list = tilesOf();
    if (!list.length) return { picture: now, uv: [u, v], number: null };
    const hit = list.find((x) => x.x === Math.floor(u) && x.y === Math.floor(v));
    return hit ? { ...hit, uv: [u - hit.x, v - hit.y] } : null;
  };
  let laid = '';
  function layout() {
    const p = place();
    notes.sync();
    const key = p ? `${p.x}${p.y} ${p.w} ${p.h} ${drawn} ${app.doc.render.useBorder} ${JSON.stringify(app.doc.render.border ?? 0)} ${image?.activeTile}` : 'none';
    if (key === laid) return;
    laid = key;
    if (p) {
      const at = (c, x, y) => Object.assign(c.style, { left: `${p.x + x * p.w}px`, top: `${p.y - y * p.h}px`, width: `${p.w}px`, height: `${p.h}px`, imageRendering: p.zoom >= 2 ? 'pixelated' : '' });
      at(canvas, 0, 0);
      tilesOf().slice(1).forEach((x, i) => at(more.children[i], x.x, x.y));
    }
    drawSelection();
    drawMarks();
  }
  /** Changes how it is looked at; what fitted itself to the editor stays as it is from then on. */
  function look({ zoom = zoomNow(), at = centreNow() }) { Object.assign(state, { zoom, at }); layout(); sideKey = ''; app.requestFrame(); }
  const zoomTo = (zoom, at = null) => {
    if (!now) return false;
    const next = clamp(zoom, FARTHEST, CLOSEST);
    // What is under the pointer stays there.
    const [c, k] = [centreNow(), zoomNow() / next];
    look({ zoom: next, at: at ? [at[0] + (c[0] - at[0]) * k, at[1] + (c[1] - at[1]) * k] : c });
    return true;
  };
  const view = {
    all: (fit = false) => {
      if (!now) return false;
      Object.assign(state, { zoom: null, at: null });
      // Larger than its own size only when asked to be fitted.
      if (!fit && zoomNow() > 1) look({ zoom: 1 });
      layout();
      return true;
    },
    box: ([x0, y0, x1, y1]) => { if (!now || !(x1 > x0 && y1 > y0)) return false; look({ zoom: clamp(fitFor([x0, y0, x1, y1]), FARTHEST, CLOSEST), at: middle([x0, y0, x1, y1]) }); return true; },
    zoomBy: (k, at = null) => zoomTo(zoomNow() * k, at),
    /** 1: a pixel of the picture is a pixel of the screen. */
    ratio: (k) => zoomTo(k / (win().devicePixelRatio || 1)),
    pan: (dx, dy) => { const p = place(); if (!p) return false; const c = centreNow(); look({ at: [c[0] - dx / p.w, c[1] + dy / p.h] }); return true; },
    centre: (at) => { if (!now) return false; look({ at: [...at] }); return true; },
    get at() { return centreNow(); },
    get zoom() { return zoomNow(); },
    /** The selection, or the tile in hand. */
    selected: () => {
      if (state.selection?.length) { const [us, vs] = [0, 1].map((k) => state.selection.map((q) => q[k])); return view.box([Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)]); }
      const tile = tilesOf().find((x) => x.number === activeTile(image));
      return tile ? view.box([tile.x, tile.y, tile.x + 1, tile.y + 1]) : view.all(true);
    },
  };

  // ─────────────── what lies over it

  function drawSelection() {
    const pts = state.selection;
    const p = place();
    if (!pts?.length || !image || !p) { outline.replaceChildren(); return; }
    const path = `M${pts.map((q) => toScreen(q, p).join()).join('L')}Z`;
    outline.replaceChildren(h('path', { svg: true, d: path, className: 'sel-dark' }), h('path', { svg: true, d: path, className: 'sel-light' }));
  }
  let band = null; // a box being drawn: [from, to]
  const boxPath = ([a, b], p) => { const [[x0, y0], [x1, y1]] = [toScreen(a, p), toScreen(b, p)]; return `M${x0},${y0}H${x1}V${y1}H${x0}Z`; };
  function drawMarks() {
    const p = place();
    if (!p) { marks.replaceChildren(); return; }
    const out = [];
    const path = (d, className) => out.push(h('path', { svg: true, d, className: `${className} under` }), h('path', { svg: true, d, className }));
    const { border, useBorder, useCropBorder } = app.doc.render;
    if (state.source === 'RENDER' && useBorder && border && !useCropBorder) path(boxPath([[border.x0, border.y0], [border.x1, border.y1]], p), 'region');
    if (image?.tiles && state.showTiles !== false) {
      const held = activeTile(image);
      for (const x of tilesOf()) {
        path(boxPath([[x.x, x.y], [x.x + 1, x.y + 1]], p), x.number === held ? 'tile on' : 'tile');
        const [left, top] = toScreen([x.x, x.y + 1], p);
        if (p.w > 50) out.push(h('text', { svg: true, x: left + 5, y: top + 14, className: 'tile-name' }, `${x.number}${x.label ? ` ${x.label}` : ''}`));
      }
    }
    if (band) path(boxPath(band, p), 'band');
    if (state.cursor && state.showCursor !== false) { const [x, y] = toScreen(state.cursor, p); path(`M${x - 11},${y}H${x - 4}M${x + 4},${y}H${x + 11}M${x},${y - 11}V${y - 4}M${x},${y + 4}V${y + 11}`, 'cursor'); }
    if (readout.from) path(`M${toScreen(readout.from, p).join()}L${toScreen(readout.to, p).join()}`, 'line');
    if (readout.sample) { const [x, y] = toScreen(readout.sample.at, p); const r = Math.max(3, (readout.sample.size * p.zoom) / 2); path(`M${x - r},${y - r}H${x + r}V${y + r}H${x - r}Z`, 'spot'); }
    marks.replaceChildren(...out);
  }

  // ─────────────── reading colours

  /** The picture as numbers: light where there is any. */
  const numbers = (picture) => picture.linear ?? (picture.data ? { width: picture.width, height: picture.height, data: picture.data } : { width: picture.width, height: picture.height, rgba: picture.display ?? picture.rgba });
  const short = (x) => Number(x.toFixed(4)).toString();
  function say(hit) {
    read.replaceChildren();
    if (!hit) return;
    const [r, g, b, a] = hit.value;
    read.append(h('i', { style: { background: `rgb(${hit.shown.slice(0, 3).map((x) => Math.round(clamp(x, 0, 1) * 255)).join(',')})` } }), `X:${hit.x} Y:${hit.y}   R:${short(r)} G:${short(g)} B:${short(b)} A:${short(a)}`);
  }
  function sample(at, size = 1) {
    const tile = now && inTile(at);
    const hit = tile && sampleColour(numbers(tile.picture), tile.uv, size);
    readout.sample = hit ? { ...hit, at: [...at], size, shown: sampleColour({ width: tile.picture.width, height: tile.picture.height, rgba: tile.picture.display ?? tile.picture.rgba }, tile.uv, size).value } : null;
    say(readout.sample);
    drawMarks();
    reside();
    return readout.sample;
  }
  /** The light at a place of the window, or null outside the picture: whole numbers are taken out of the screen's curve, unless they are no colours. */
  function lightAt(x, y) {
    const r = root.getBoundingClientRect();
    if (!now || x < r.left || y < r.top || x > r.right || y > r.bottom) return null;
    const tile = inTile(toUV({ clientX: x, clientY: y }));
    const from = tile && numbers(tile.picture);
    const hit = from && sampleColour(from, tile.uv);
    if (!hit || hit.value[3] === 0) return null;
    return hit.value.slice(0, 3).map((c) => (from.data || image?.colorspace === 'Non-Color' ? c : c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  }
  function sampleAlong(from, to) {
    const base = now && inTile(from);
    if (!base) return null;
    const shift = [from[0] - base.uv[0], from[1] - base.uv[1]];
    Object.assign(readout, { from: [...from], to: [...to], line: sampleLine(numbers(base.picture), base.uv, [to[0] - shift[0], to[1] - shift[1]]) });
    drawMarks();
    reside();
    return readout.line;
  }

  // ─────────────── tools that follow the pointer

  let running = null;
  function hold(cursor, on) {
    running?.end(false);
    const w = win();
    const eat = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const move = (e) => { pointer = e; on.move?.(e); };
    const down = (e) => { eat(e); pointer = e; if (e.button === 2 || on.down?.(e) === false) me.end(false); };
    const up = (e) => { pointer = e; on.up?.(e); };
    const key = (e) => { if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return; eat(e); if (e.key === 'Escape') me.end(false); else if (e.key === 'Enter') me.end(true); };
    const list = [['pointermove', move], ['pointerdown', down], ['pointerup', up], ['keydown', key]];
    const me = {
      end(done) {
        if (running !== me) return;
        running = null;
        for (const [type, f] of list) w.removeEventListener(type, f, true);
        w.setTimeout(() => w.removeEventListener('contextmenu', eat, true), 80);
        root.style.cursor = '';
        app.status('');
        on.end?.(Boolean(done));
        drawMarks();
      },
    };
    for (const [type, f] of list) w.addEventListener(type, f, true);
    w.addEventListener('contextmenu', eat, true);
    root.style.cursor = cursor;
    running = me;
    return true;
  }
  const inRoot = (e) => root.contains(e.target);
  /** Draws a box and gives it as [x0, y0, x1, y1]. */
  function boxTool(hint, done) {
    let from = null;
    const ended = hold('crosshair', {
      down: (e) => { if (!inRoot(e)) return false; from = toUV(e); band = [from, from]; return true; },
      move: (e) => { if (!from) return; band = [from, toUV(e)]; drawMarks(); },
      up: () => { if (from) running?.end(true); },
      end: (ok) => {
        const b = band && [Math.min(band[0][0], band[1][0]), Math.min(band[0][1], band[1][1]), Math.max(band[0][0], band[1][0]), Math.max(band[0][1], band[1][1])];
        band = null;
        if (ok && b && b[2] > b[0] && b[3] > b[1]) done(b);
      },
    });
    app.status(hint);
    return ended;
  }
  /** A tool that starts with a press in the editor. */
  function pressTool(hint, { start, move, done }) {
    let on = false;
    hold('crosshair', { down: (e) => { if (!inRoot(e)) return false; on = true; start(e); return true; }, move: (e) => { if (on) move?.(e); }, up: (e) => { if (on) { done?.(e); running?.end(true); } } });
    app.status(hint);
    return true;
  }
  const TOOLS = {
    border: () => boxTool(t('Drag the part to render', '렌더할 영역을 끌어 그리세요'), (b) => op('render_border', { border: b })),
    zoomBorder: ({ out }) => boxTool(t('Drag the part to look at', '볼 영역을 끌어 그리세요'), (b) => op('view_zoom_border', { border: b, zoom_out: out })),
    sample: ({ size }) => pressTool(t('Press on a pixel to read it, Esc to end', '읽을 픽셀을 누르세요. Esc 로 끝내기'), { start: (e) => sample(toUV(e), size), move: (e) => sample(toUV(e), size) }),
    sampleLine: () => { let from = null; return pressTool(t('Drag a line to see the colours along it', '선을 끌어 그리면 그 선을 따라 색을 보여 줍니다'), { start: (e) => { from = toUV(e); }, move: (e) => sampleAlong(from, toUV(e)), done: openScopes }); },
    curvePoint: ({ point, size }) => pressTool(point === 'WHITE_POINT' ? t('Press on what should be white', '흰색이 될 곳을 누르세요') : t('Press on what should be black', '검은색이 될 곳을 누르세요'), { start: (e) => op('curves_point_set', { point, size, position: toUV(e) }) }),
    pan: () => { let last = null; const was = { zoom: state.zoom, at: state.at }; return hold('grabbing', { move: (e) => { if (last) view.pan(e.clientX - last.clientX, e.clientY - last.clientY); last = e; }, down: () => { running?.end(true); return true; }, end: (ok) => { if (!ok) { Object.assign(state, was); layout(); } } }); },
    zoom: () => { let last = null; const was = { zoom: state.zoom, at: state.at }; const at = pointer ? toUV(pointer) : null; return hold('ns-resize', { move: (e) => { if (last) view.zoomBy(1.01 ** (last.clientY - e.clientY), at); last = e; }, down: () => { running?.end(true); return true; }, end: (ok) => { if (!ok) { Object.assign(state, was); layout(); } } }); },
    frame: () => {
      const was = app.doc.frame;
      const go = (e) => { const r = root.getBoundingClientRect(); const { frameStart: a, frameEnd: b } = app.doc; app.setFrame(Math.round(a + clamp((e.clientX - r.left) / r.width, 0, 1) * (b - a))); };
      const held = hold('ew-resize', { move: go, down: (e) => { go(e); running?.end(true); return true; }, end: (ok) => { if (!ok) app.setFrame(was); } });
      app.status(t('Move across the editor to go through the frames, press to stay', '좌우로 움직여 프레임을 옮기고, 누르면 멈춥니다'));
      return held;
    },
  };
  const refold = () => { holder.lastChild.replaceWith(makeSide()); reside(); };
  const toggleSide = () => { state.imageSideCollapsed = !state.imageSideCollapsed; refold(); };
  function openScopes() { if (state.imageSideCollapsed) { state.imageSideCollapsed = false; refold(); } }

  // ─────────────── what operators reach

  const forget = () => { Object.assign(readout, { sample: null, line: null, from: null, to: null }); say(null); };
  const own = {
    state, view, readout, sample, sampleAlong, lightAt, image: () => image, picture: () => now, toUV, place,
    pointer: () => (pointer ? toUV(pointer) : centreNow()),
    tool: (name, options = {}) => (now ? TOOLS[name]?.(options) ?? false : false),
    refresh: () => { draw(true); drawMarks(); },
    show: (source) => {
      if (!FIXED.has(source) && !app.doc.images.some((i) => i.id === source)) return false;
      Object.assign(state, { source, chosen: true, selection: null });
      forget();
      draw(true);
      drawSelection();
      sync();
      reside();
      return true;
    },
    paint: (on) => { state.paint = on; sync(); },
  };
  const claim = () => { app.ctx.imageSpace = own; app.ctx.shownImage = image?.id ?? null; };
  if (!app.ctx.imageSpace) claim();
  const op = (id, props) => { claim(); return app.op(`image.${id}`, props); };
  const can = (id) => { claim(); return app.canRun(`image.${id}`); };
  const ed = { app, state, own, op, can, readout, image: () => image, picture: () => now, toggleSide, refresh: own.refresh, reside };
  const menus = createImageMenus(ed);

  // ─────────────── painting

  const paint = createImagePaint(app, { root, state, image: () => image, picture: () => now, place, toUV, inTile, tiles: tilesOf, draw: () => draw(true), drawSelection: () => drawSelection(), reside, sync: () => sync(), openMenu });
  const follow = (move, up) => {
    const w = win();
    const end = (e) => { w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', end); up?.(e); };
    w.addEventListener('pointermove', move);
    w.addEventListener('pointerup', end);
  };
  const dragSelection = (e) => {
    const from = toUV(e);
    const free = state.paintTool === 'LASSO';
    const points = [from];
    follow((ev) => {
      const to = toUV(ev);
      if (free) { points.push(to); state.selection = [...points]; } else state.selection = [from, [to[0], from[1]], to, [from[0], to[1]]];
      drawSelection();
    }, (ev) => {
      const to = toUV(ev);
      // A click without a drag selects nothing: paint goes everywhere again.
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.004 && points.length < 4) state.selection = null;
      drawSelection();
    });
  };

  // ─────────────── presses

  root.addEventListener('pointerenter', claim);
  root.addEventListener('pointermove', (e) => { pointer = e; });
  root.addEventListener('pointerdown', (e) => {
    app.setActiveArea(area);
    claim();
    pointer = e;
    if (running || !now || paint.down(e)) return;
    const [was, p, zoom, at] = [centreNow(), place(), zoomNow(), toUV(e)];
    const painting = state.paint && image;
    if (e.button === 2 && e.shiftKey) { e.preventDefault(); state.cursor = at; drawMarks(); follow((m) => { state.cursor = toUV(m); drawMarks(); }, reside); return; }
    if (!(painting && e.button === 0) && flatNav(app, e, { pan: (dx, dy) => look({ at: [was[0] - dx / p.w, was[1] + dy / p.h] }), zoom: (dy) => zoomTo(zoom * 1.01 ** -dy, at) })) return;
    if (e.button !== 0) return;
    e.preventDefault();
    if (painting) { dragSelection(e); return; }
    if ((e.ctrlKey || e.shiftKey) && can('curves_point_set')) { op('curves_point_set', { point: e.shiftKey ? 'WHITE_POINT' : 'BLACK_POINT', position: at }); return; }
    const tile = inTile(at);
    if (tile?.number && tile.number !== activeTile(image)) { image.activeTile = tile.number; app.commit(t('Active Tile', '활성 타일')); }
    sample(at, state.sampleSize ?? 1);
    follow((m) => sample(toUV(m), state.sampleSize ?? 1));
  });
  root.addEventListener('wheel', (e) => {
    if (!now) return;
    const turn = flatWheel(app, e);
    if (!turn) return;
    e.preventDefault();
    if (turn.zoom) zoomTo(zoomNow() * turn.zoom, toUV(e)); else view.pan(turn.dx, turn.dy);
  }, { passive: false });
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    claim();
    if (running || e.shiftKey || paint.ateMenu()) return;
    const brush = paint.menu();
    openMenu(brush.length ? [...brush, null, { icon: 'image', label: t('Image', '이미지'), testid: 'image-context-image', items: menus.contextMenu() }] : menus.contextMenu(), e.clientX, e.clientY);
  });
  const flat = createFlatView(app, root, {
    uniform: true, unit: () => [1 / (now?.width ?? 1), 1 / (now?.height ?? 1)], all: () => view.all(),
    get: () => { const p = place(); return p ? { x0: -p.x / p.w, x1: (root.clientWidth - p.x) / p.w, y0: 1 - (root.clientHeight - p.y) / p.h, y1: 1 + p.y / p.h } : { x0: 0, x1: 1, y0: 0, y1: 1 }; },
    set: (r) => { if (now) look({ zoom: clamp(root.clientWidth / ((r.x1 - r.x0) * now.width), FARTHEST, CLOSEST), at: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] }); },
    content: () => { const [x0, y0, x1, y1] = extent(); return { x0, x1, y0, y1 }; },
  });
  const watch = new ResizeObserver(() => { laid = ''; layout(); });
  watch.observe(root);

  // ─────────────── the sidebar

  function updateSide() {
    if (state.imageSideCollapsed) return;
    const on = sideBody.ownerDocument.activeElement;
    if (on && sideBody.contains(on) && (on.tagName === 'TEXTAREA' || (on.tagName === 'INPUT' && on.type !== 'checkbox'))) return;
    const { border, useBorder, useCropBorder, slots, viewCurves } = app.doc.render;
    const key = JSON.stringify([state, image && { ...image, dataUrl: 0, pack: Boolean(image.pack), file: 0, layers: 0, tiles: image.tiles?.map((x) => [x.number, x.label, x.width, x.height]), edits: Object.keys(image.edits ?? {}) }, clipLength(clipOf(app.doc, image)), now?.width, now?.height, drawn, border, useBorder, useCropBorder, slots, viewCurves, app.renderSlots.active, app.renderSlots.results.map(Boolean), readout, isRunning(image) ? app.doc.frame : 0, app.projectPath, language(), notes.key()]);
    if (key === sideKey) return;
    sideKey = key;
    const top = sideBody.scrollTop;
    sideBody.replaceChildren(...imagePanels(ed), ...notes.panels(), ...addonPanelSections(app, 'IMAGE_EDITOR'));
    sideBody.scrollTop = top;
  }

  // ─────────────── the header

  let bar = null;
  let headKey = '';
  const sources = () => [['RENDER', t('Render Result', '렌더 결과')], ...(lastViewer()?.image || state.source === 'VIEWER' ? [['VIEWER', t('Viewer Node', '뷰어 노드')]] : []), ...app.doc.images.map((i) => [i.id, i.name])];
  const headOf = () => JSON.stringify([state.source, state.paint, sources(), Boolean(app.renderResult?.linear), app.renderResult?.views?.map((v) => v.name), Boolean(now), language()]);
  function sync() {
    if (!bar) return;
    headKey = headOf();
    const painting = state.paint && !FIXED.has(state.source);
    canvas.style.cursor = painting ? 'crosshair' : '';
    more.style.cursor = canvas.style.cursor;
    const tool = (title, testid, onClick, name, rest = {}) => h('button', { type: 'button', className: 'hdr-btn', title, dataset: { testid }, onClick, ...rest }, icon(name, 13));
    bar.replaceChildren(
      // While painting the room is for the brush: one menu holds both, and opening and saving are in it.
      ...(painting ? [] : [menuTitle(t('View', '보기'), () => { claim(); return menus.viewMenu(); }, 'menu-image-view')]),
      menuTitle(t('Image', '이미지'), () => { claim(); return painting ? [{ icon: 'eye', label: t('View', '보기'), testid: 'image-menu-view', items: menus.viewMenu() }, null, ...menus.imageMenu()] : menus.imageMenu(); }, 'menu-image-image'),
      tool(t('Paint on this image', '이 이미지에 칠하기'), 'image-paint', () => { state.paint = !state.paint; sync(); }, 'tool-brush', { className: `hdr-btn${state.paint ? ' on' : ''}` }),
      tool(t('New image', '새 이미지'), 'image-new', () => { if (op('new', { name: `Image.${String(app.doc.images.length + 1).padStart(3, '0')}`, color: [1, 1, 1] })) { state.paint = true; own.show(app.doc.images.at(-1).id); } }, 'new'),
      ...paint.header(tool),
      select({ value: state.source, options: sources(), testid: 'image-source', onChange: (v) => own.show(v) }),
      ...(state.source === 'RENDER' && app.renderResult?.views ? [select({ value: state.view ?? '', options: [['', app.doc.render.multiview?.format === 'STEREO_3D' && app.renderResult.views.length === 2 ? t('Stereo Pair', '스테레오 쌍') : t('First View', '첫 뷰')], ...app.renderResult.views.map((v) => [v.name, v.name])], testid: 'image-view', onChange: (v) => { state.view = v; draw(); } })] : []),
      ...(painting ? [] : [tool(t('Save as a file', '파일로 저장'), 'image-save', () => op('save_as'), 'save', { disabled: !now || Boolean(now.partial) }), tool(t('Load an image', '이미지 불러오기'), 'image-load', () => op('open'), 'open')]),
    );
  }

  return {
    refresh: own.refresh,
    update() {
      // In Texture Paint the picture being painted is what this editor is there for.
      if (state.source === 'RENDER' && !state.chosen && app.doc.mode === 'TEXTURE_PAINT' && app.doc.images.length) state.source = app.doc.images.at(-1).id;
      if (!FIXED.has(state.source) && !app.doc.images.some((x) => x.id === state.source)) { state.source = 'RENDER'; forget(); }
      draw();
      if (bar && headOf() !== headKey) sync();
      updateSide();
    },
    frame() { draw(); paint.frame(); },
    header(hdr) { bar = h('span', { className: 'scroll' }); hdr.append(bar); sync(); },
    syncHeader: sync,
    onKey(e) {
      claim();
      if (!e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') { toggleSide(); return true; }
      if (paint.onKey(e)) return true;
      const hit = imageKey(e);
      if (!hit) return false;
      if (can(hit[0])) op(...hit);
      return true;
    },
    dispose() { notes.dispose(); eyes.stop(); running?.end(false); flat.dispose(); paint.dispose(); watch.disconnect(); holder.remove(); if (app.ctx.imageSpace === own) { app.ctx.imageSpace = null; app.ctx.shownImage = null; } },
    api: own,
  };
}
