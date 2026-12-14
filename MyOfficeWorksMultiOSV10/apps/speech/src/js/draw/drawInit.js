// Package draw start-up: draw mode state, the Draw bar, the ruler and Ink Replay wired to the
// editor (editor/app.js calls initDraw once the canvas exists).
import { store } from '../core/store.js';
import { debounce } from '../core/util.js';
import { canvas } from '../editor/canvas.js';
import { draw, initDrawMode } from './drawMode.js';
import { buildDrawBar, updateDrawBar } from './drawBar.js';
import { initRuler, placeRuler } from './ruler.js';
import { initReplay } from './replay.js';

export function initDraw() {
  initDrawMode();
  initRuler();
  initReplay();
  const up = debounce(updateDrawBar, 30);
  draw.on('change', () => { up(); placeRuler(); });
  draw.on('pens', () => buildDrawBar());
  for (const ev of ['change', 'selection', 'slide', 'doc']) store.on(ev, up);
  canvas.on('tool', up);
  buildDrawBar();
  // the toolbar's Draw button shows whether the bar is open
  draw.on('change', () => document.getElementById('tb-drawTab')?.classList.toggle('active', !!draw.open));
}
