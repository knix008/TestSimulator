// A progress popup for work that can take a while (export, path operations, tracing, opening
// pictures …): the operation's icon, name and details, a moving bar (or how far it is, when known)
// and the time so far. It fades in only after a short moment, so quick work does not flash; the
// fade and the bar are compositor animations, so they keep moving even while the Rust core works
// synchronously on the page's thread.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from './dom.js';

let current = null;

const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function show({ title, detail = '', icon: glyph = 'clock' }) {
  const root = document.createElement('div');
  root.className = 'progress-layer';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.innerHTML = `<div class="progress-popup">
      <div class="progress-head">${icon(glyph, 'icon progress-icon')}<div class="progress-text"><b>${escapeHtml(title)}</b><small class="progress-detail">${escapeHtml(detail)}</small></div><span class="progress-time">0.0 s</span></div>
      <div class="progress-track"><i class="progress-bar indeterminate"></i></div>
      <small class="progress-hint">${escapeHtml(t('progress.wait'))}</small>
    </div>`;
  document.body.appendChild(root);
  const started = performance.now();
  const time = root.querySelector('.progress-time');
  const timer = setInterval(() => { time.textContent = `${((performance.now() - started) / 1000).toFixed(1)} s`; }, 100);
  return {
    /** New details and, when known, how far it is (0..1; null keeps the moving bar). */
    update(text, fraction = null) {
      if (text != null) root.querySelector('.progress-detail').textContent = text;
      const bar = root.querySelector('.progress-bar');
      if (fraction == null) bar.classList.add('indeterminate');
      else { bar.classList.remove('indeterminate'); bar.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`; }
    },
    close() { clearInterval(timer); root.remove(); },
  };
}

/**
 * Runs `task(progress)` with the popup up (one at a time: an inner call reuses the outer popup and
 * only changes its details). The popup is drawn before the task starts, so synchronous work inside
 * still shows it.
 */
export async function withProgress(options, task) {
  if (current) {
    current.update(options.detail ?? options.title);
    return task(current);
  }
  const progress = show(options);
  current = progress;
  try {
    await nextPaint();
    return await task(progress);
  } finally {
    current = null;
    progress.close();
  }
}
