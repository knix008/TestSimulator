// Long work of the LaTeX editor in the program's own progress window (ui/progress.js): what is being done, how far it
// is, and a Cancel button where the work can be stopped. One piece of work inside another shares the window.
import { openProgress } from '../ui/progress.js';

let depth = 0; let shown = null; let late = 0;

/** `wait`: a card asked for only when the work takes longer (it shows after a moment anyway). */
export function begin(title, name = '', onCancel = null, wait = 0) {
  depth += 1; if (depth > 1) return;
  const open = () => { shown = openProgress({ title, detail: name, glyph: 'hourglass', cancellable: Boolean(onCancel) }); shown.run(() => new Promise(() => {})).catch(() => { onCancel?.(); const mine = shown; shown = null; mine?.close(); }); };
  clearTimeout(late); if (wait > 600) late = setTimeout(open, wait - 600); else open();
}
/** How far it is: a part from 0 to 1 (null: not known), and what is being done. */
export const far = (at, note = null) => { shown?.set(at, note ?? undefined); };
/** The same for things that are counted: the third of twelve. */
export const counted = (n, all, what = '') => far(all ? n / all : null, `${what ? `${what} · ` : ''}${n} / ${all}`);
export function end() { if (!depth) return; depth -= 1; if (depth) return; clearTimeout(late); shown?.close(); shown = null; }
/** Lets the page paint once before it is busy. */
export const breathe = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 60); });
/** Runs work under the card. */
export async function during(title, name, fn) { begin(title, name); try { await breathe(); return await fn(); } finally { end(); } }
