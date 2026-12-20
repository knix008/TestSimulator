// The brushes of the UV editor: Grab, Relax and Pinch, taken up from a menu in its header and laid down with Esc. Ctrl turns a brush round, Shift relaxes
// with any of them. The settings are with the other brushes of the document.
import { BRUSH_SETTINGS, MODE_SETTINGS, activeBrush, modeValue, setBrushValue, setModeValue } from '../core/brushes.js';
import { scaleBrush } from '../core/brushops.js';
import { getOp } from '../core/ops.js';
import { openUVStroke } from '../core/uvsculpt.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { outline, overlayCanvas } from './paintcursor.js';
import { radialModal } from './paintmodal.js';
import { settingField } from './paintpanels.js';
import { nameChoices } from './paintwords.js';
import { takeKind } from './sessiontool.js';

const MODE = 'UV';
const KINDS = ['GRAB', 'RELAX', 'PINCH'];
const opOf = (kind) => getOp(`sculpt.uv_sculpt_${kind.toLowerCase()}`);

/** `ed`: { root, canvas, state, layout(), toUV(p), mesh(), redraw(), header() } of the editor. */
export function createUVPaint(app, ed) {
  nameChoices();
  const { root, canvas, state } = ed;
  const win = () => root.ownerDocument.defaultView;
  const brush = () => activeBrush(app.doc, MODE).values;
  const on = () => Boolean(state.uvTool) && Boolean(ed.mesh()) && app.canRun('sculpt.uv_sculpt_grab');
  let mouse = { x: 0, y: 0 };
  let inside = false;
  let stroke = null;
  let modal = null;
  let refill = null;

  const take = (kind) => {
    state.uvTool = kind;
    if (kind) { takeKind(app.doc, MODE, kind); app.status(t('Drag over the map. Ctrl turns the brush round, Shift relaxes, Esc ends', '맵 위에서 끄세요. Ctrl은 반대로, Shift는 펴기, Esc로 끝냅니다')); } else app.status('');
    refill?.();
    ed.header();
    over.draw();
  };
  const end = () => { modal = null; app.status(''); over.draw(); refill?.(); };
  const cancelModal = () => { const was = modal; end(); was?.cancel?.(); over.draw(); };
  const host = { app, flat: true, mode: () => MODE, window: win, end, cancel: cancelModal, paint: () => over.draw(), mouse: () => mouse, brushPixels: () => brush().size, size: () => ({ width: root.clientWidth, height: root.clientHeight }) };
  const radial = (what) => { modal = radialModal(host, what); app.status(modal.hint); over.draw(); };

  // ─────────────── strokes
  const show = () => { app.touch(); ed.redraw(); over.draw(); };
  const pressure = (e) => (e.pointerType === 'pen' ? e.pressure || 0 : 1);
  const lay = () => { if (stroke.run.move(ed.toUV(mouse), stroke.pressure)) stroke.run.store(); };
  // Relaxing and pinching go on while the button is held, whether the pointer moves or not.
  const tick = () => { if (!stroke) return; stroke.ticking = win().requestAnimationFrame(tick); lay(); show(); };
  const begin = (e) => {
    const mesh = ed.mesh();
    const l = ed.layout();
    const { size, pressureSize } = brush();
    const run = openUVStroke(app.doc, mesh, { radius: (size * (pressureSize ? pressure(e) : 1)) / l.sh, aspect: l.sw / l.sh, invert: e.ctrlKey, smooth: e.shiftKey });
    stroke = { run, mesh, before: mesh.uvs, pressure: pressure(e), ticking: 0 };
    run.begin(ed.toUV(mouse));
    if (run.values.type !== 'GRAB') tick();
  };
  const finish = (keep) => {
    const { run, mesh, before, ticking } = stroke;
    if (ticking) win().cancelAnimationFrame(ticking);
    stroke = null;
    if (!keep) mesh.uvs = before;
    if (keep && mesh.uvs !== before) app.commit(nameOf(opOf(run.values.type))); else app.touch();
    ed.redraw();
    over.draw();
  };

  // ─────────────── the pointer: each gives whether the editor leaves the event alone
  const down = (e, p) => {
    mouse = p;
    if (modal) { if (e.button === 0) modal.down(e, p); else cancelModal(); return true; }
    if (stroke) { if (e.button === 2) finish(false); return true; }
    if (!on() || e.button !== 0 || e.altKey) return false;
    canvas.setPointerCapture?.(e.pointerId);
    begin(e);
    over.draw();
    return true;
  };
  const move = (e, p) => {
    mouse = p;
    inside = true;
    if (modal) { modal.move(e, p); return true; }
    if (stroke) { stroke.pressure = pressure(e); if (!stroke.ticking) { lay(); show(); } return true; }
    if (on()) over.draw();
    return false;
  };
  const up = () => { if (modal) return true; if (!stroke) return false; finish(true); return true; };
  const leave = () => { inside = false; over.draw(); };
  canvas.addEventListener('pointerleave', leave);
  const keydown = (e) => {
    if (!modal && !stroke) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { if (modal) cancelModal(); else finish(false); } else modal?.key(e, e.key);
  };
  const keyTarget = win();
  keyTarget.addEventListener('keydown', keydown, true);
  const onKey = (e) => {
    if (!on()) return false;
    const key = e.code === 'BracketLeft' ? '[' : e.code === 'BracketRight' ? ']' : e.code === 'KeyF' ? 'f' : e.key;
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (key === 'Escape') take(null);
    else if (key === 'f') radial(e.shiftKey ? 'strength' : 'size');
    else if (key === '[' || key === ']') { scaleBrush(app.doc, MODE, key === '[' ? 0.9 : 1.1); refill?.(); over.draw(); } else return false;
    return true;
  };
  const over = overlayCanvas(root, (g) => {
    if (!on()) return false;
    if (modal) { modal.draw(g); return true; }
    if (!inside) return true;
    const { size } = brush();
    const reach = stroke ? stroke.run.radius * ed.layout().sh : size;
    outline(g, () => g.arc(mouse.x, mouse.y, reach, 0, Math.PI * 2));
    return true;
  }, 'uv-brush-overlay');

  // ─────────────── the menu and the settings
  const openSettings = () => {
    const body = h('div', { className: 'paint-more' });
    const fill = () => {
      if (!body.isConnected && refill) { refill = null; return; }
      const { values } = activeBrush(app.doc, MODE);
      const put = (key) => (v, final = true) => { setBrushValue(app.doc, MODE, key, v); over.draw(); if (final) fill(); };
      const own = (key) => settingField(app, key, MODE_SETTINGS[key], modeValue(app.doc, MODE, key), (v) => { setModeValue(app.doc, MODE, key, v); fill(); });
      const keys = ['size', 'strength', 'pressureSize', 'pressureStrength', 'curvePreset', ...(values.curvePreset === 'CUSTOM' ? ['curve'] : [])];
      body.replaceChildren(...keys.map((key) => settingField(app, key, BRUSH_SETTINGS[key], values[key], put(key), `uv-brush-${key}`)), ...(values.type === 'RELAX' ? [own('uvRelax')] : []), own('uvLockBorders'), own('uvAllIslands'));
    };
    fill();
    openDialog({ id: 'uv-brush', title: t('UV Brush', 'UV 브러시'), icon: 'uv-grab', width: 320, height: 320, body: [body], modal: false }).then(() => { refill = fill; });
  };
  const items = () => [
    { label: t('Select and Move', '선택과 이동'), icon: 'tool-select', checked: !state.uvTool, testid: 'uv-tool-select', onClick: () => take(null) },
    ...KINDS.map((kind) => ({ label: nameOf(opOf(kind)), icon: opOf(kind).icon, checked: state.uvTool === kind, disabled: !app.canRun('sculpt.uv_sculpt_grab'), testid: `uv-tool-${kind}`, onClick: () => take(kind) })), null,
    { label: t('Brush Settings…', '브러시 설정…'), icon: 'settings', testid: 'uv-brush-settings', onClick: openSettings },
  ];
  const headerButton = () => h('button', { type: 'button', className: `hdr-btn${state.uvTool ? ' on' : ''}`, title: t('UV brushes: grab, relax, pinch', 'UV 브러시: 잡기, 펴기, 꼬집기'), dataset: { testid: 'uv-sculpt' }, onClick: (e) => openMenuBelow(e.currentTarget, items()) }, icon(state.uvTool ? opOf(state.uvTool).icon : 'uv-grab', 14));
  return {
    on, down, move, up, onKey, items, headerButton, take, key: () => state.uvTool ?? '', frame: () => { if (state.uvTool) over.draw(); },
    dispose() { if (stroke) finish(true); modal = null; keyTarget.removeEventListener('keydown', keydown, true); canvas.removeEventListener('pointerleave', leave); over.dispose(); },
  };
}
