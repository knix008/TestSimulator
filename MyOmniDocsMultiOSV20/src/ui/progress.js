// Long work (opening a large file): after a moment a small window in the page says what is going on,
// for how long, and has a Cancel button. Work the core does in the background (desktop) is left at once
// when cancelled; what runs in the page itself (the browser) stops at the next step.

import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from './dom.js';

/** Thrown by `run` and `step` once the user pressed Cancel. */
export class Cancelled extends Error {
  constructor() { super('CANCELLED'); this.name = 'Cancelled'; }
}

const DELAY = 600;
let shown = null;

/** Opens the window for one piece of work. `large`: the page is drawn before each step, so that it can be seen. */
export function openProgress({ title, detail = '', glyph = 'folderOpen', large = false, cancellable = true }) {
  const layer = document.createElement('div');
  layer.className = 'progress-layer';
  layer.style.animationDelay = `${DELAY}ms`;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', title);
  layer.innerHTML = `<div class="progress-popup">
    <div class="progress-head">${icon(glyph, 'icon progress-icon')}<span class="progress-text"><b>${escapeHtml(title)}</b><span class="progress-detail">${escapeHtml(detail)}</span></span><span class="progress-time" aria-hidden="true"></span></div>
    <div class="progress-track" role="progressbar" aria-label="${escapeHtml(title)}"><div class="progress-bar indeterminate"></div></div>
    <div class="progress-foot" ${cancellable ? '' : 'hidden'}><button type="button" class="button progress-cancel">${icon('close')}<span>${escapeHtml(t('action.cancel'))}</span></button></div>
  </div>`;
  const started = performance.now();
  const time = layer.querySelector('.progress-time');
  const tick = setInterval(() => { time.textContent = t('progress.seconds', { n: Math.round((performance.now() - started) / 1000) }); }, 500);
  let stop;
  let cancelled = false;
  const stopped = new Promise((_, reject) => { stop = reject; });
  stopped.catch(() => {});
  const cancel = () => { if (cancelled) return; cancelled = true; layer.querySelector('.progress-cancel').disabled = true; stop(new Cancelled()); };
  const onKey = (event) => { if (!cancellable || event.key !== 'Escape' || performance.now() - started < DELAY) return; event.preventDefault(); event.stopPropagation(); cancel(); };
  layer.querySelector('.progress-cancel').addEventListener('click', cancel);
  addEventListener('keydown', onKey, true);
  shown?.close();
  document.body.append(layer);
  const self = {
    /** Waits for `work`; cancelled, its result goes to `late` when it comes after all. */
    async run(work, late) {
      await self.step();
      const job = Promise.resolve(work());
      try { return await Promise.race([job, stopped]); } catch (error) {
        if (error instanceof Cancelled) job.then((r) => late?.(r)).catch(() => {});
        throw error;
      }
    },
    /** Between two steps: draws the page, takes the clicks that waited. */
    async step() {
      if (large) await new Promise((r) => { setTimeout(r, 30); });
      if (cancelled) throw new Cancelled();
    },
    /** How far it is (0 to 1; null: not known), and another line of words. */
    set(share, text) {
      const bar = layer.querySelector('.progress-bar');
      bar.classList.toggle('indeterminate', share === null);
      bar.style.width = share === null ? '' : `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
      if (text !== undefined) layer.querySelector('.progress-detail').textContent = text;
    },
    close() { clearInterval(tick); removeEventListener('keydown', onKey, true); layer.remove(); if (shown === self) shown = null; },
  };
  shown = self;
  return self;
}
