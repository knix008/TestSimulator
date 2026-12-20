// While the pointer drags something in a 3D view only the 3D views are drawn anew, so that the thing stays under the pointer. The numbers in the panels
// follow at once; everything else is built anew when the pointer rests, one editor a frame, so that going on is never held up.
import { activeObject } from '../core/doc.js';
import { shownNumber } from './widgets.js';

const REST = 120; // ms without a move before the other editors follow
const PLACES = { loc: 'location', 'prop-location': 'location', rot: 'rotation', 'prop-rotation': 'rotation', scale: 'scale', 'prop-scale': 'scale' };

/** `editors()`: the editors on the screen, [{ type, instance, area, root }]. `rest()`: what follows every change besides them. `failed(error)`: says what went wrong. */
export function createLive(app, { editors, rest, failed }) {
  let timer = 0;
  let queue = null;
  let fields = null;
  const run = (fn) => { try { fn(); } catch (error) { failed(error); } };

  const followNumbers = () => {
    const obj = app.doc.mode === 'OBJECT' && activeObject(app.doc);
    if (!obj) return;
    if (!fields || fields.id !== obj.id || fields.list.some(([el]) => !el.isConnected)) {
      const list = [];
      for (const e of editors()) {
        // A panel that stays with another object keeps its own numbers.
        if (e.area.state?.pin && e.area.state.pin !== obj.id) continue;
        for (const [testid, key] of Object.entries(PLACES)) for (let i = 0; i < 3; i++) for (const el of e.root.querySelectorAll(`input[data-testid="${testid}-${i}"]`)) list.push([el, key, i]);
      }
      fields = { id: obj.id, list };
    }
    for (const [el, key, i] of fields.list) if (!el.dataset.editing) el.value = shownNumber(obj[key][i], 3);
  };
  const stop = () => { clearTimeout(timer); timer = 0; queue = null; };
  const next = () => {
    if (!queue) return;
    const e = queue.shift();
    if (e) { if (editors().includes(e)) run(() => e.instance.update?.()); requestAnimationFrame(next); return; }
    queue = null;
    fields = null;
    run(rest);
    app.requestFrame();
  };
  const settle = () => { timer = 0; queue = [...editors()]; requestAnimationFrame(next); };

  return {
    /** Something moved under the pointer. */
    moved() {
      stop();
      for (const e of editors()) if (e.type === 'view3d') run(() => e.instance.redraw());
      run(followNumbers);
      timer = setTimeout(settle, REST);
    },
    /** A click changed what is selected: the 3D views show it in this frame, the panels from the next on. */
    selected() {
      stop();
      for (const e of editors()) if (e.type === 'view3d') run(() => e.instance.redraw());
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!timer && !queue) settle(); }));
    },
    /** Everything is being built anew anyway. */
    stop() { stop(); fields = null; },
  };
}
