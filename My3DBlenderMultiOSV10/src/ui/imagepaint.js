// Painting in the Image Editor: strokes with the brushes of Texture Paint, the cursor and paint curve over the picture, the controls in the header, the
// window with the rest of the settings, and the keys. Strokes go by pixels of the picture from its top left corner; on tiles each tile the brush comes
// near gets a stroke of its own, so that one drag paints over their borders.
import { BRUSH_SETTINGS, activeBrush, modeValue, setBrushValue, setModeValue } from '../core/brushes.js';
import { addCurvePoint, curveInView, nearCurve, newPaintCurve, paintCurveOf, scaleBrush, slideCurve } from '../core/brushops.js';
import { activeTile, isRunning } from '../core/imageops.js';
import { getOp } from '../core/ops.js';
import { selectionTest, stencilOf } from '../core/paint.js';
import { toLight } from '../core/paintcolor.js';
import { canvasOf, openFlatStroke } from '../core/strokerun.js';
import { askOp } from './askop.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { drawBrush, drawPaintCurve, outline, overlayCanvas } from './paintcursor.js';
import { contextItems } from './paintmenus.js';
import { radialModal, stencilModal } from './paintmodal.js';
import { paintPanels } from './paintpanels.js';
import { wordOf } from './paintwords.js';
import { sessionTool, takeKind } from './sessiontool.js';
import { button, colorField, numField, select } from './widgets.js';

const KINDS = ['DRAW', 'SOFTEN', 'SMEAR', 'CLONE', 'FILL', 'MASK'];
const MODE = 'IMAGE';

/**
 * `ed`: { root, state, image(), picture(), place(), toUV(e), inTile(uv), tiles(), draw(), drawSelection(), reside(), sync(), openMenu(items, x, y) } of the
 * editor. Gives { on, down, over, header, onKey, menu, refresh, dispose }.
 */
export function createImagePaint(app, ed) {
  const { ctx } = app;
  const { root, state } = ed;
  const win = () => root.ownerDocument.defaultView;
  const on = () => Boolean(state.paint && ed.image() && ed.picture());
  const brush = () => activeBrush(app.doc, MODE).values;
  const selecting = () => ['SELECT', 'LASSO'].includes(state.paintTool);
  let pointer = null; // where the pointer is, in CSS pixels of the editor
  let inside = false;
  let ctrl = false;
  let modal = null;
  let stroke = null;
  let drawn = false;

  const local = (e) => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  /** Pixels of the tile under the pointer (or of the first) and back. */
  const tileNow = () => { const list = ed.tiles(); return list.find((x) => x.number === activeTile(ed.image())) ?? list[0] ?? { x: 0, y: 0, number: null, picture: ed.picture() }; };
  const toPixels = ({ x, y }, tile = tileNow()) => { const p = ed.place(); return { x: ((x - p.x) / p.w - tile.x) * tile.picture.width, y: ((y - p.y) / p.h + tile.y) * tile.picture.height }; };
  const toScreen = (x, y, tile = tileNow()) => { const p = ed.place(); return [p.x + (x / tile.picture.width + tile.x) * p.w, p.y + (y / tile.picture.height - tile.y) * p.h]; };
  /** Screen pixels to a pixel of the tile in hand. */
  const zoomNow = () => { const p = ed.place(); return p ? p.w / tileNow().picture.width : 1; };

  // ─────────────── what operators ask of the editor the pointer was in last
  const hooks = {
    paintMode: MODE, paintView: null, grabView: null, placeCursor: null, screenColor: null,
    /** The colour, as light, at a place given in pixels of the editor from its bottom left corner. */
    pictureAt: ([x, up]) => {
      const tile = ed.inTile([(x - ed.place().x) / ed.place().w, 1 - (root.clientHeight - up - ed.place().y) / ed.place().h]);
      if (!tile?.picture.rgba) return null;
      const [u, v] = tile.uv;
      if (u < 0 || v < 0 || u >= 1 || v >= 1) return null;
      const { width, height, rgba, data } = tile.picture;
      const i = (Math.floor((1 - v) * height) * width + Math.floor(u * width)) * 4;
      if (data) return Array.from(data.subarray(i, i + 3));
      return [0, 1, 2].map((k) => toLight(rgba[i + k] / 255));
    },
  };
  const use = () => {
    if (ctx.paintOwner !== api) Object.assign(ctx, hooks, { paintOwner: api });
    const image = ed.image();
    ctx.picture = image && { image, points: (curve) => curveInView(curve, tileNow().picture.height), options: () => optionsFor(tileNow()) };
    ctx.viewSize = [root.clientWidth, root.clientHeight];
    app.startOp = null;
  };
  const free = () => { if (ctx.paintOwner !== api) return; for (const key of [...Object.keys(hooks), 'picture', 'viewSize', 'paintOwner']) delete ctx[key]; };

  // ─────────────── strokes
  const sample = (e, p) => ({ x: p.x, y: p.y, pressure: e.pointerType === 'pen' ? e.pressure || 0 : 1, tilt: e.pointerType === 'pen' && (e.tiltX || e.tiltY) ? [e.tiltX / 90, e.tiltY / 90] : null, time: e.timeStamp / 1000 });
  /** What a brush works on: the picture or its layer in hand, or a tile. */
  const canvasFor = (tile) => {
    const image = ed.image();
    return canvasOf(ctx, image, isRunning(image) ? null : tile.number ?? null);
  };
  const optionsFor = (tile) => {
    const cover = app.images[sessionTool.stencil];
    const canvas = canvasFor(tile);
    return {
      canvas, clone: state.cloneFrom ? [state.cloneFrom[0] * canvas.width, (1 - state.cloneFrom[1]) * canvas.height] : null,
      inside: state.selection ? selectionTest(state.selection.map((q) => [q[0] - tile.x, q[1] - tile.y]), canvas.width, canvas.height) : null,
      stencil: cover ? stencilOf(cover, { mode: sessionTool.stencilMode, size: sessionTool.stencilSize, angle: sessionTool.stencilAngle }) : null,
    };
  };
  const open = (tile, given = {}) => {
    return openFlatStroke(ctx, ed.image(), { ...optionsFor(tile), seed: stroke.seed, ...given });
  };
  /** Hands a sample to the stroke of every tile the brush is near; a tile come near only now gets all that went before. */
  const feed = (s) => {
    stroke.samples.push(s);
    const reach = stroke.size * 2 + 4;
    for (const tile of stroke.tiles) {
      const key = tile.number ?? 0;
      const { width, height } = tile.picture;
      const at = (q) => ({ ...q, ...toPixels(q, tile) });
      let run = stroke.runs.get(key);
      if (!run) {
        const p = at(s);
        if (stroke.tiles.length > 1 && (p.x < -reach || p.y < -reach || p.x > width + reach || p.y > height + reach)) continue;
        run = open(tile, stroke.given);
        if (!run) return false;
        stroke.runs.set(key, run);
        stroke.samples.forEach((q, i) => { if (i) run.move(at(q)); else run.begin(at(q)); });
        continue;
      }
      run.move(at(s));
    }
    return true;
  };
  const shown = () => { ed.draw(); app.touch(); over.draw(); };
  const now = () => win().performance.now() / 1000;
  const tick = () => {
    if (!stroke) return;
    stroke.ticking = win().requestAnimationFrame(tick);
    let any = 0;
    for (const run of stroke.runs.values()) any += run.tick(now());
    if (any) shown();
  };
  function begin(e, p, curve = null) {
    const list = ed.tiles();
    const uv = ed.toUV(e);
    const hit = ed.inTile(uv);
    if (hit?.number && hit.number !== activeTile(ed.image())) { ed.image().activeTile = hit.number; ed.reside(); }
    if (e.altKey && brush().type === 'CLONE') {
      if (!hit) return;
      state.cloneFrom = [...hit.uv];
      app.status(t('Cloning from here', '여기서 복제합니다'));
      return;
    }
    const values = brush();
    app.doc.paint.strokes = (app.doc.paint.strokes ?? 0) + 1;
    stroke = { seed: app.doc.paint.strokes, runs: new Map(), samples: [], tiles: list.length ? list : [{ x: 0, y: 0, number: null, picture: ed.picture() }], size: values.size, method: values.strokeMethod, from: p, given: { invert: e.ctrlKey, smooth: e.shiftKey, curve }, ticking: 0 };
    if (!feed(sample(e, p))) { stroke = null; return; }
    if (values.strokeMethod === 'AIRBRUSH') tick();
    shown();
  }
  const finish = (keep = true) => {
    const { runs, ticking } = stroke;
    if (ticking) win().cancelAnimationFrame(ticking);
    let changed = false;
    for (const run of runs.values()) if (keep) changed = run.finish() || changed; else run.cancel();
    stroke = null;
    ed.draw();
    if (changed) app.commit(t('Paint', '칠하기')); else app.touch();
    over.draw();
  };
  const drawCurve = () => { use(); if (app.canRun('paintcurve.draw')) app.op('paintcurve.draw'); ed.draw(); };

  // ─────────────── the paint curve, kept in pixels of the picture from its bottom left corner
  const curveDown = (e, p) => {
    const tall = tileNow().picture.height;
    const up = (q) => { const { x, y } = toPixels(q); return [x, tall - y]; };
    const at = up(p);
    let curve = paintCurveOf(app.doc, MODE);
    let grip = null;
    if (e.ctrlKey) { curve ??= newPaintCurve(app.doc, MODE); grip = { index: addCurvePoint(curve, at), part: 'right', align: true }; } else {
      grip = curve && nearCurve(curve, at, 12 / zoomNow());
      if (!grip) return;
      const bit = { left: 1, co: 2, right: 4 }[grip.part];
      curve.points.forEach((q, i) => { if (!e.shiftKey) q.sel = 0; if (i === grip.index) q.sel = grip.part === 'co' ? 7 : (q.sel ?? 0) | bit; });
    }
    let last = at;
    start({ cursor: 'move', down() {}, move(ev, q) { const to = up(q); slideCurve(curve, grip, [to[0] - last[0], to[1] - last[1]], grip.align || ev.shiftKey); last = to; over.draw(); }, up() { end(); app.commit(t('Paint Curve', '페인트 커브')); } });
  };

  // ─────────────── things that go on for a while
  const end = () => { modal = null; app.status(''); cursor(); over.draw(); };
  const start = (next) => { if (!next) return false; if (modal) cancel(); modal = next; if (next.hint) app.status(next.hint); cursor(); over.draw(); return true; };
  const cancel = () => { const was = modal; end(); was?.cancel?.(); app.invalidate(); };
  /** The sizes by the pointer are drawn on the screen; the stencil lies in the picture. */
  const host = (flat) => ({
    app, flat: true, mode: () => MODE, window: win, end, cancel, paint: () => over.draw(), mouse: () => pointer ?? { x: root.clientWidth / 2, y: root.clientHeight / 2 }, brushPixels: () => brush().size * zoomNow(),
    size: () => (flat ? { width: tileNow().picture.width, height: tileNow().picture.height } : { width: root.clientWidth, height: root.clientHeight }),
  });
  const radial = (what) => { if (what === 'angle' || what === 'maskAngle') { if (!brush()[what === 'angle' ? 'texture' : 'maskTexture']) return false; } return start(radialModal(host(false), what)); };
  const moved = (e, p) => (modal.inPicture ? modal.move(e, toPixels(p)) : modal.move(e, p));
  const grabClone = (p) => {
    const was = [...modeValue(app.doc, MODE, 'cloneOffset')];
    const from = toPixels(p);
    const { width, height } = tileNow().picture;
    const back = () => setModeValue(app.doc, MODE, 'cloneOffset', [...was]);
    const by = (q) => { const at = toPixels(q); return [(from.x - at.x) / width, (at.y - from.y) / height]; };
    let delta = [0, 0];
    start({ cursor: 'move', down() {}, move(_, q) { back(); delta = by(q); setModeValue(app.doc, MODE, 'cloneOffset', [was[0] + delta[0], was[1] + delta[1]]); over.draw(); }, up() { end(); back(); if (delta[0] || delta[1]) app.op('paint.grab_clone', { delta }); }, cancel: back });
  };

  // ─────────────── the pointer
  /** A press in the editor while painting; false leaves it to the editor. */
  function down(e) {
    if (!on()) return false;
    use();
    const p = pointer = local(e);
    inside = true;
    if (modal) { hold(); if (e.button === 2) eatMenu(); modal.down?.(e, p); return true; }
    if (stroke) { if (e.button === 2) { eatMenu(); finish(false); } return true; }
    const values = brush();
    if (e.button === 2 && !e.shiftKey && !selecting()) {
      const second = e.altKey;
      if ((second ? values.maskTexture && values.maskMapping : values.texture && values.textureMapping) === 'STENCIL') {
        const m = stencilModal(host(true), e, toPixels(p));
        hold(); eatMenu(); start(Object.assign(m, { inPicture: true }));
        return true;
      }
      if (values.type === 'CLONE' && modeValue(app.doc, MODE, 'cloneImage')) { hold(); eatMenu(); grabClone(p); return true; }
      return false;
    }
    if (e.button !== 0 || selecting()) return false;
    hold();
    if (values.strokeMethod === 'CURVE' && !e.altKey) curveDown(e, p); else begin(e, p);
    return true;
  }
  let following = null;
  /** Follows the pointer over the whole window until the button is up. */
  function hold() {
    if (following) return;
    const w = win();
    const move = (e) => {
      pointer = local(e);
      ctrl = e.ctrlKey;
      if (modal) moved(e, pointer);
      else if (stroke) { const list = e.getCoalescedEvents?.() ?? []; for (const each of list.length > 1 ? list : [e]) feed(sample(each, local(each))); shown(); }
    };
    const up = (e) => { following?.(); if (modal) modal.up?.(e, local(e)); else if (stroke) finish(); };
    w.addEventListener('pointermove', move);
    w.addEventListener('pointerup', up);
    following = () => { w.removeEventListener('pointermove', move); w.removeEventListener('pointerup', up); following = null; };
  }
  let noMenu = false;
  const eatMenu = () => { noMenu = true; };
  const hover = (e) => { pointer = local(e); ctrl = e.ctrlKey; inside = true; if (on()) use(); if (modal && !following) moved(e, pointer); over.draw(); };
  const leave = () => { inside = false; over.draw(); };
  root.addEventListener('pointermove', hover);
  root.addEventListener('pointerleave', leave);
  const keydown = (e) => {
    if (ctrl !== e.ctrlKey) { ctrl = e.ctrlKey; if (inside) over.draw(); }
    if (!modal && !stroke) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { if (modal) cancel(); else finish(false); return; }
    if (modal) { if (e.key === 'Enter' && !modal.key) { end(); return; } modal.key?.(e, e.key.length === 1 ? e.key.toLowerCase() : e.key); }
  };
  const keyTarget = win();
  keyTarget.addEventListener('keydown', keydown, true);

  // ─────────────── what lies over the picture
  const cursor = () => { root.style.cursor = modal?.cursor ?? ''; };
  const over = overlayCanvas(root, (g, width, height) => {
    if (!on() || !ed.place()) return false;
    const values = brush();
    const tile = tileNow();
    const zoom = zoomNow();
    const source = values.type === 'CLONE' ? app.images[modeValue(app.doc, MODE, 'cloneImage')] : null;
    if (source?.rgba && !stroke) {
      const [u, v] = modeValue(app.doc, MODE, 'cloneOffset');
      const [x0, y0] = toScreen(-u * tile.picture.width, v * tile.picture.height, tile);
      g.save();
      g.globalAlpha = modeValue(app.doc, MODE, 'cloneAlpha');
      g.drawImage(sheetOf(source), x0, y0, tile.picture.width * zoom, tile.picture.height * zoom);
      g.restore();
    }
    if (state.cloneFrom && values.type === 'CLONE' && !source) { const [x, y] = toScreen(state.cloneFrom[0] * tile.picture.width, (1 - state.cloneFrom[1]) * tile.picture.height, tile); outline(g, () => { g.moveTo(x - 8, y); g.lineTo(x + 8, y); g.moveTo(x, y - 8); g.lineTo(x, y + 8); }); }
    if (values.strokeMethod === 'CURVE') drawPaintCurve(g, app.doc, MODE, tile.picture.height, (q) => toScreen(q[0], q[1], tile));
    if (modal) { modal.draw?.(g, width, height); if (!modal.brush) return true; }
    if (selecting() || (!inside && !stroke) || !pointer) return true;
    const p = toPixels(pointer, tile);
    const [ox, oy] = toScreen(0, 0, tile);
    g.save();
    g.translate(ox, oy);
    g.scale(zoom, zoom);
    drawBrush(g, app, { mode: MODE, x: p.x, y: p.y, px: values.size, invert: ctrl, busy: Boolean(stroke), width: tile.picture.width, height: tile.picture.height, zoom });
    g.restore();
    if (stroke?.method === 'LINE') outline(g, () => { g.moveTo(stroke.from.x, stroke.from.y); g.lineTo(pointer.x, pointer.y); });
    return true;
  }, 'image-paint-overlay');
  let sheet = { of: null };
  const sheetOf = (picture) => {
    if (sheet.of !== picture.rgba || sheet.version !== picture.version) {
      const c = root.ownerDocument.createElement('canvas');
      [c.width, c.height] = [picture.width, picture.height];
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
      sheet = { of: picture.rgba, version: picture.version, canvas: c };
    }
    return sheet.canvas;
  };

  // ─────────────── operators, menus and keys
  const item = (id, props = {}, label = null, { shortcut = null, ask = false, optional = false, pick: _, ...more } = {}) => {
    const op = getOp(id);
    if (!op) return optional ? false : null;
    const run = () => { use(); if (ask && op.props.some((p) => !p.hidden)) askOp(app, id, { values: props ?? {}, title: label, after: refresh }); else go(id, props ?? {}); };
    use();
    return { icon: op.icon, label: label ?? nameOf(op), op: id, shortcut: shortcut ?? op.key, disabled: !app.canRun(id), ...more, onClick: run };
  };
  const go = (id, props = {}) => {
    use();
    // What picks takes the place under the pointer.
    if (getOp(id).picks && pointer) props = { ...props, location: [pointer.x, root.clientHeight - pointer.y] };
    if (app.canRun(id)) app.op(id, props);
    refresh();
    return true;
  };
  const ui = { app, mode: () => MODE, item, radial, setTool: () => { if (selecting()) state.paintTool = null; refresh(); }, masking: () => null, setMasking() {} };
  const menu = () => (on() && !selecting() ? [...contextItems(ui, MODE, { flat: true }).filter((x) => x !== false), null, { label: t('Brush, Stencil and Layers…', '브러시, 스텐실, 레이어…'), icon: 'view-layer', testid: 'image-menu-more', onClick: openMore }] : []);
  const KEYS = {
    '+f': () => radial('size'), 'S+f': () => radial('strength'), 'C+f': () => radial('angle'), 'CA+f': () => radial('maskAngle'), '+x': () => go('paint.brush_colors_flip'), 'S+x': () => go('paint.sample_color'),
    '+e': () => { const rows = contextItems(ui, MODE, { flat: true }).find((x) => x?.testid === 'brush-menu-strokeMethod'); if (!rows) return false; const r = root.getBoundingClientRect(); ed.openMenu(rows.items, r.left + (pointer?.x ?? 0), r.top + (pointer?.y ?? 0)); return true; },
    'S+s': () => { const values = brush(); if (!['SPACE', 'DOTS', 'AIRBRUSH'].includes(values.strokeMethod)) return false; setBrushValue(app.doc, MODE, 'smoothStroke', !values.smoothStroke); app.status(values.smoothStroke ? t('Stabilized strokes off', '손떨림 보정 꺼짐') : t('Stabilized strokes on', '손떨림 보정 켜짐')); refresh(); return true; },
  };
  const CURVE_KEYS = { '+Enter': drawCurve, '+x': () => go('paintcurve.delete_point'), '+Delete': () => go('paintcurve.delete_point'), '+a': () => go('paintcurve.select', { toggle: true }) };
  function onKey(e) {
    if (!on()) return false;
    use();
    const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1].toLowerCase() ?? { BracketLeft: '[', BracketRight: ']' }[e.code] ?? e.key;
    const combo = `${e.ctrlKey || e.metaKey ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}+${letter}`;
    if (combo === '+[' || combo === '+]') { scaleBrush(app.doc, MODE, letter === '[' ? 0.9 : 1.1); refresh(); return true; }
    const act = (brush().strokeMethod === 'CURVE' && paintCurveOf(app.doc, MODE) ? CURVE_KEYS[combo] : null) ?? KEYS[combo];
    return Boolean(act) && act() !== false;
  }

  // ─────────────── the header and the window with the rest
  let refill = null;
  let key = '';
  const keyNow = () => { const v = brush(); return JSON.stringify([state.paint, state.paintTool, v.type, v.color, v.size, v.blend, modeValue(app.doc, MODE, 'stencilMask'), modeValue(app.doc, MODE, 'stencilMaskOn')]); };
  /** After a setting has changed, whoever changed it. */
  function refresh() { refill?.(); if (keyNow() !== key) ed.sync(); over.draw(); app.invalidate(); }
  const openMore = () => {
    use();
    const body = h('div', { className: 'paint-more' });
    const fill = () => {
      if (!body.isConnected && refill) { refill = null; return; }
      const kept = body.parentElement?.scrollTop ?? 0;
      const image = ed.image();
      body.replaceChildren(...paintPanels(app, { mode: MODE, flat: true, image: image && !isRunning(image) ? image : null, redraw: () => over.draw(), refresh, opItem: item }),
        button(t('Clear Selection', '선택 지우기'), () => { state.selection = null; ed.drawSelection(); }, { className: 'block', icon: 'select-none', testid: 'image-select-none' }));
      if (body.parentElement) body.parentElement.scrollTop = kept;
    };
    fill();
    openDialog({ id: 'paint-more', title: t('Brush, Stencil and Layers', '브러시, 스텐실, 레이어'), icon: 'tool-brush', width: 340, height: 560, body: [body], modal: false }).then(() => { refill = fill; });
  };
  const header = (tool) => {
    key = keyNow();
    if (!state.paint || !ed.image()) return [];
    const { doc } = app;
    const values = brush();
    const put = (name) => (v, final = true) => { setBrushValue(doc, MODE, name, v); over.draw(); key = keyNow(); if (final) refill?.(); };
    const kinds = select({ value: selecting() ? state.paintTool : values.type, options: [...KINDS.map((k) => [k, { SOFTEN: t('Soften', '흐리기'), SMEAR: t('Smear', '문지르기'), CLONE: t('Clone', '복제') }[k] ?? wordOf(k)]), ['SELECT', t('Select Box', '상자 선택')], ['LASSO', t('Select Lasso', '올가미 선택')]], testid: 'image-tool',
      onChange: (v) => { kinds.blur(); if (v === 'SELECT' || v === 'LASSO') state.paintTool = v; else { state.paintTool = null; takeKind(doc, MODE, v); } refresh(); } });
    const masks = [['', t('No Mask', '마스크 없음')], ...doc.images.filter((i) => i.id !== ed.image().id).map((i) => [i.id, i.name])];
    return [
      ...(['DRAW', 'FILL'].includes(values.type) && !selecting() ? [colorField({ value: values.color, testid: 'image-color', onChange: put('color') })] : []),
      numField({ value: values.size, step: 1, min: 1, max: 5000, int: true, testid: 'image-brush', onChange: put('size') }),
      tool(t('Brush, stencil, paint layers and selection', '브러시, 스텐실, 페인트 레이어, 선택'), 'image-more', openMore, 'view-layer'),
      kinds,
      ...(['DRAW', 'FILL'].includes(values.type) && !selecting() ? [select({ value: values.blend, options: BRUSH_SETTINGS.blend.options.map((b) => [b, wordOf(b, 'blend')]), testid: 'image-blend', onChange: put('blend') })] : []),
      select({ value: modeValue(doc, MODE, 'stencilMaskOn') ? modeValue(doc, MODE, 'stencilMask') : '', options: masks, testid: 'image-mask', onChange: (v) => { setModeValue(doc, MODE, 'stencilMask', v); setModeValue(doc, MODE, 'stencilMaskOn', Boolean(v)); refresh(); } }),
    ];
  };

  const api = {
    on, down, header, onKey, menu, refresh, busy: () => Boolean(modal || stroke), openMore,
    /** Whether the menu of the right button was taken by a drag. */
    ateMenu: () => { const was = noMenu; noMenu = false; return was || Boolean(modal); },
    frame() { if (!state.paint) { if (drawn) over.draw(); drawn = false; return; } drawn = true; over.draw(); if (keyNow() !== key) ed.sync(); },
    dispose() {
      if (stroke) finish();
      if (modal) cancel();
      following?.();
      keyTarget.removeEventListener('keydown', keydown, true);
      root.removeEventListener('pointermove', hover);
      root.removeEventListener('pointerleave', leave);
      over.dispose();
      free();
    },
  };
  return api;
}
