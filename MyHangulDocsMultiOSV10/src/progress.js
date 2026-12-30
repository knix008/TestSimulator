// Long work: a card in the middle of the window with what is done and how far it is. Work that needs the open
// documents runs in the page (the card is drawn by a worker meanwhile); work on a file alone runs in an engine of
// its own beside the page, which stays usable and can call it off.
import { onProgress } from './engine.js';
import { CARD, painter } from './progresspaint.js';
import { icon } from './icons.js';
import { T } from './i18n.js';

/** Work shorter than this shows nothing. */
const WAIT = 350;
const STAGES = { 1: () => T('쪽을 읽는 중', 'Reading pages'), 2: () => T('쪽을 나누는 중', 'Laying out pages'), 3: () => T('쪽을 쓰는 중', 'Writing pages'), 4: () => T('그림을 다루는 중', 'Pictures'), 5: () => T('쓰는 중', 'Writing') };
/** Which part of the whole each stage of the engine is. */
const PLANS = {
  open: { 4: [0, 0.35], 1: [0, 0.6], 2: [0.35, 1] },
  save: { 2: [0, 0.25], 3: [0.25, 0.95], 4: [0.25, 0.95] },
  convert: { 1: [0, 0.85], 4: [0.85, 0.95], 2: [0.85, 0.95], 3: [0.95, 1] },
};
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
function step(stage, done, total) {
  if (!now) return;
  const part = now.plan[stage]; if (!part) return;
  const at = Math.max(now.at ?? 0, part[0] + (part[1] - part[0]) * Math.min(1, total ? done / total : 0));
  now.at = at; now.note = total > 1 ? `${STAGES[stage]()} · ${Math.min(done + 1, total)} / ${total}` : STAGES[stage]();
  tell({ at, note: now.note });
  box.setAttribute('aria-valuenow', Math.round(at * 100));
}
onProgress(step);
export function begin(title, name = '', plan = 'open', onCancel = null) {
  depth += 1;
  if (depth > 1) return;
  now = { title, name, at: null, note: T('준비하는 중', 'Getting ready'), plan: PLANS[plan] };
  cancel = onCancel;
  box.setAttribute('aria-hidden', 'false'); box.setAttribute('aria-label', `${title} ${name}`);
  tell({ start: { title, name, note: now.note, look: look(), dpr: Math.min(3, globalThis.devicePixelRatio || 1), wait: WAIT, cancel: Boolean(onCancel) } });
  const b = box.querySelector('button');
  if (onCancel) { const mine = now; b.innerHTML = `${icon('close')}<span>${T('취소', 'Cancel')}</span>`; setTimeout(() => { if (now === mine) { b.hidden = false; box.classList.add('live'); } }, WAIT); }
}
export function end() {
  if (!depth) return;
  depth -= 1;
  if (depth) return;
  now = null; cancel = null; tell({ stop: true });
  box.classList.remove('live'); box.querySelector('button').hidden = true; box.setAttribute('aria-hidden', 'true');
}
/** Lets the page paint once before it is busy. */
export const breathe = () => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); setTimeout(done, 60); });

/** Runs work that needs the page's own engine under the card. */
export async function during(title, name, plan, fn) {
  begin(title, name, plan);
  try { await breathe(); return await fn(); } finally { end(); }
}

let helper = null; let idle = 0; let number = 0;
const open = new Map();
function engine() {
  clearTimeout(idle);
  if (helper) return helper;
  helper = new Worker(new URL('./engineworker.js', import.meta.url), { type: 'module' });
  helper.postMessage({ base: new URL('.', document.baseURI).href });
  helper.onmessage = ({ data: m }) => {
    const w = open.get(m.id); if (!w) return;
    if (m.stage) { step(m.stage, m.done, m.total); return; }
    open.delete(m.id);
    if (m.error) w.failed(new Error(m.error)); else w.done({ value: m.value, data: m.data });
  };
  helper.onerror = (e) => { e.preventDefault?.(); stop(new Error(e.message || 'the engine stopped')); };
  return helper;
}
function stop(error) { helper?.terminate(); helper = null; for (const w of open.values()) w.failed(error); open.clear(); }
/** One request to the engine beside the page, with the card; the card's button calls it off (error.cancelled). */
export async function apart(title, name, method, args, bytes) {
  begin(title, name, 'convert', () => stop(Object.assign(new Error('cancelled'), { cancelled: true })));
  try {
    const w = engine(); number += 1; const id = number;
    return await new Promise((done, failed) => { open.set(id, { done, failed }); w.postMessage({ id, method, args, bytes }); });
  } finally {
    end();
    // Its memory is given back when it is not needed for a while.
    clearTimeout(idle); idle = setTimeout(() => { if (!open.size) { helper?.terminate(); helper = null; } }, 60000);
  }
}
