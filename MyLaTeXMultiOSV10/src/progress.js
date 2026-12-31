// Long work: a card in the middle of the window with what is done and how far it is, drawn by a worker so that it
// moves while the page is busy.
import { painter } from './progresspaint.js';
import { icon } from './icons.js';
import { T } from './i18n.js';

/** Work shorter than this shows nothing. */
const WAIT = 350;
let tell = null; let box = null; let depth = 0; let now = null; let cancel = null;

/** Puts the card's canvas into the page, once. */
export function mountProgress(host) {
  box = document.createElement('div');
  box.className = 'progress-card'; box.setAttribute('role', 'progressbar'); box.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'small-button progress-cancel'; button.hidden = true;
  button.addEventListener('click', () => cancel?.());
  box.append(canvas, button); host.append(box);
  if (canvas.transferControlToOffscreen) {
    const worker = new Worker(new URL('./progresspaint.js', import.meta.url), { type: 'module' });
    const off = canvas.transferControlToOffscreen();
    worker.postMessage({ canvas: off }, [off]);
    tell = (m) => worker.postMessage(m);
  } else tell = painter(canvas, (fn) => requestAnimationFrame(fn));
}
function look() {
  const cs = getComputedStyle(document.documentElement); const probe = document.createElement('i'); document.body.append(probe);
  const color = (v) => { probe.style.color = v; return getComputedStyle(probe).color; };
  const k = { surface: color('var(--surface)'), border: color('var(--border)'), text: color('var(--text)'), muted: color('var(--muted)'), accent: color('var(--accent)'), track: color('var(--border)'), font: cs.getPropertyValue('--font-family').trim() || 'sans-serif' };
  probe.remove();
  return k;
}
/** How far the current work is: { title, name, at, note } or null. */
export const progressNow = () => (now ? { ...now } : null);
export function begin(title, name = '', onCancel = null, wait = WAIT) {
  depth += 1;
  if (depth > 1) return;
  now = { title, name, at: null, note: T('준비하는 중', 'Getting ready') };
  cancel = onCancel;
  box.setAttribute('aria-hidden', 'false'); box.setAttribute('aria-label', `${title} ${name}`);
  tell({ start: { title, name, note: now.note, look: look(), dpr: Math.min(3, globalThis.devicePixelRatio || 1), wait, cancel: Boolean(onCancel) } });
  const b = box.querySelector('button');
  if (onCancel) { const mine = now; b.innerHTML = `${icon('close')}<span>${T('취소', 'Cancel')}</span>`; setTimeout(() => { if (now === mine) { b.hidden = false; box.classList.add('live'); } }, wait); }
}
/** How far it is: a part from 0 to 1 (null: not known), and what is being done. */
export function far(at, note = null) { if (!now) return; now.at = at; if (note !== null) now.note = note; tell({ at, note: now.note }); }
/** The same for things that are counted: the third of twelve. */
export const counted = (n, all, what = '') => far(all ? n / all : null, `${what ? `${what} · ` : ''}${n} / ${all}`);
export function end() {
  if (!depth) return;
  depth -= 1;
  if (depth) return;
  now = null; cancel = null; tell({ stop: true });
  box.classList.remove('live'); box.querySelector('button').hidden = true; box.setAttribute('aria-hidden', 'true');
}
/** Lets the page paint once before it is busy. */
export const breathe = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 60); });

/** Runs work under the card. */
export async function during(title, name, fn) {
  begin(title, name);
  try { await breathe(); return await fn(); } finally { end(); }
}
