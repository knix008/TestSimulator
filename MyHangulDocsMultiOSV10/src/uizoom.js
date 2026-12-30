// The size of the interface (Settings → General): menus, bars, panels, dialogs and every window of
// the program drawn larger or smaller as a whole. It is the page zoom of each window: on the desktop
// the web view's, in a browser that of a frame the app runs in (uiframe.js). Documents keep the size
// their own zoom says: editors divide theirs by uiZoom(), and what they show is multiplied by it.
import * as native from './platform/native.js';

/** The sizes on offer (per cent). */
export const UI_ZOOMS = [80, 90, 100, 110, 125, 150, 175, 200];

let now = 1;
/** Screen pixels a CSS pixel of this window has at a display scale of 100 %. */
export const uiZoom = () => now;

/** The frame this page runs in (browser, uiframe.js), or null. */
const frame = () => { try { const el = globalThis.frameElement; return el?.id === 'ui-frame' ? el : null; } catch { return null; } };

/** Draws this window at `percent`. → false when that needs the page to be loaded again (a browser page without the frame). */
export function applyUiZoom(percent) {
  const z = percent / 100;
  if (native.desktop) {
    if (z === now) return Promise.resolve(true);
    now = z;
    return native.setWindowZoom(z).then(() => true);
  }
  const host = frame();
  if (!host) return Promise.resolve(z === now);
  now = z;
  host.ownerDocument.defaultView.__myhanguldocsFrame?.(z);
  return Promise.resolve(true);
}

/** A document's zoom after a step of the mouse wheel: steps of 10 % of what is shown. */
export const wheelZoom = (zoom, dir) => Math.round((zoom * now + dir * 0.1) * 10) / 10 / now;

/** The largest size up to `percent` at which a window of width × height fits the screen's room. */
export function fittingZoom(percent, width, height, room = globalThis.screen) {
  const most = Math.min((room?.availWidth || Infinity) / width, (room?.availHeight || Infinity) / height);
  return Math.min(percent / 100, Math.max(0.8, Math.floor(most * 100) / 100));
}
