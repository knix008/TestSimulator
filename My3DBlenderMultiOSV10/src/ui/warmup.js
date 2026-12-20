// What a first dab would otherwise have to wait for, worked out in small parts while nothing else is going on: who is next to whom on a held mesh,
// and for cloth brushes the threads between them.
import { activeBrush } from '../core/brushes.js';
import { threadSteps } from '../core/clothsheet.js';

const PART = 6; // milliseconds at a time

/** Gets a held mesh ready for the brush in hand; called as often as one likes. */
export function warmUp(held, doc, mode) {
  const live = held?.live;
  const values = live && mode === 'SCULPT' ? activeBrush(doc, mode)?.values : null;
  const cloth = values?.type === 'CLOTH' || values?.deformTarget === 'CLOTH_SIM';
  if (!live || live.remade || (cloth ? live.near1?.threads : live.near1)) return;
  if (cloth) live.wantsThreads = true;
  if (live.warming) return;
  live.warming = true;
  let threads = null;
  const part = () => {
    if (live.remade) { live.warming = false; return; }
    if (!held.busy) {
      const end = performance.now() + PART;
      do {
        if (live.linkSome()) continue;
        if (!live.wantsThreads || live.near1?.threads) { live.warming = false; return; }
        threads ??= threadSteps(live);
        if (threads.next().done) { live.warming = false; return; }
      } while (performance.now() < end);
    }
    setTimeout(part, 0);
  };
  setTimeout(part, 0);
}
