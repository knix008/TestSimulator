// Moving and zooming the flat editors (nodes, UVs, curves, strips) with the same mouse table as the 3D view.
import { flatAction, option, wheelAction } from '../core/mouse.js';

/**
 * Takes a press that moves the view: calls pan(dx, dy) or zoom(dy) with the way gone since the press. Returns false when the
 * press is not for it. A right press that does not drag still opens the context menu, whichever of press and release the
 * system asks for the menu on.
 */
export function flatNav(app, e, { pan, zoom = null }) {
  const kind = flatAction(app.settings, e);
  if (!kind || (kind === 'zoom' && !zoom)) return false;
  const target = e.target;
  const win = target.ownerDocument.defaultView;
  const threshold = e.button === 2 ? option(app.settings, 'dragThreshold') : 0;
  let pressed = true;
  let moved = false;
  let menu = null;
  const move = (m) => {
    const [dx, dy] = [m.clientX - e.clientX, m.clientY - e.clientY];
    if (!moved && Math.hypot(dx, dy) < threshold) return;
    moved = true;
    if (kind === 'pan') pan(dx, dy); else zoom(dy);
  };
  const onMenu = (m) => {
    if (m.mine) return;
    if (pressed || moved) { m.preventDefault(); m.stopPropagation(); }
    if (pressed) menu = m;
  };
  const up = () => {
    pressed = false;
    win.removeEventListener('pointermove', move);
    win.removeEventListener('pointerup', up);
    win.removeEventListener('pointercancel', up);
    win.setTimeout(() => win.removeEventListener('contextmenu', onMenu, true), 60);
    if (menu && !moved) {
      const again = new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: menu.clientX, clientY: menu.clientY });
      again.mine = true;
      target.dispatchEvent(again);
    }
  };
  win.addEventListener('pointermove', move);
  win.addEventListener('pointerup', up);
  win.addEventListener('pointercancel', up);
  if (e.button === 2) win.addEventListener('contextmenu', onMenu, true);
  else e.preventDefault();
  return true;
}

/** What a turn of the wheel asks of a flat view: { zoom: factor } (above 1: closer), { dx, dy } to move by, or null. */
export function flatWheel(app, e) {
  const action = wheelAction(app.settings, e);
  // Shift turns a wheel sideways in some browsers.
  const delta = e.deltaY || e.deltaX;
  if (action === 'orbit' || action === 'pan') return { dx: -e.deltaX, dy: -e.deltaY };
  if (action === 'pan-x') return { dx: -delta, dy: 0 };
  if (action === 'pan-y') return { dx: 0, dy: -delta };
  if (action === 'frame') { app.setFrame(app.doc.frame + Math.sign(delta)); return null; }
  if (action !== 'zoom' || !delta) return null;
  const inward = (delta < 0) !== Boolean(option(app.settings, 'invertZoom'));
  return { zoom: 1.1 ** ((inward ? 1 : -1) * (option(app.settings, 'zoomSpeed') / 100)) };
}
