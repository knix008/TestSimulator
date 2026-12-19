// The speaker's side of the show: the clock (it can wait and start again), the time of day, the next slide or
// step, the notes in the size that suits, and a second window for the audience that shows only the slide.
import { slideHtml, fitText } from './render.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const SIZES = [12, 14, 16, 18, 22, 26, 32, 40];
let notesSize = 16; // holds for the next show too

/**
 * `show`: { stage, openWindow, pres(), entry(), upcoming(), steps(), blank(), paused(), pause(), restart(), elapsed() }.
 * Returns { room(), draw(), close() }.
 */
export function presenterSide(root, show) {
  const side = document.createElement('div');
  side.className = 'show-side';
  const button = (name, glyph, label) => `<button type="button" data-side="${name}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
  side.innerHTML = `<div class="show-clock"><span class="show-timer" data-show-timer>0:00</span><span class="show-time-tools">${button('pause', 'showPause', t('show.pause'))}${button('restart', 'showRestart', t('show.restartClock'))}</span><span class="show-now"></span></div>
    <div class="show-next-label"><span>${escapeHtml(t('slide.presenter.next'))}</span><span class="show-steps"></span></div><div class="show-next"></div>
    <div class="show-notes-label"><span>${escapeHtml(t('slide.presenter.notes'))}</span><span class="show-time-tools">${button('smaller', 'minus', t('show.notesSmaller'))}${button('bigger', 'plus', t('show.notesBigger'))}${button('audience', 'showAudience', t('show.audience'))}</span></div><div class="show-notes"></div>`;
  root.prepend(side);
  const q = (s) => side.querySelector(s);
  const clock = (ms) => { const n = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(n / 3600); return `${h ? `${h}:` : ''}${h ? String(Math.floor((n % 3600) / 60)).padStart(2, '0') : Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const tick = () => {
    q('[data-show-timer]').textContent = clock(show.elapsed());
    q('.show-now').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  tick();
  const ticker = setInterval(tick, 250);

  // The audience's window: the slide as it is now, drawn there again whenever it changes.
  let other = null;
  let raf = 0;
  const watcher = new MutationObserver(() => mirror());
  function mirror() {
    if (!other || other.closed || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!other || other.closed) return;
      const doc = other.document;
      const box = doc.querySelector('.show-stage');
      if (!box) return;
      const copy = show.stage.cloneNode(true);
      // Canvases and clips are not copied by a clone: they are drawn over.
      const from = [...show.stage.querySelectorAll('canvas, video')];
      copy.querySelectorAll('canvas, video').forEach((n, i) => {
        const c = doc.createElement('canvas'); const s = from[i];
        c.className = n.className; c.style.cssText = `${n.style.cssText};${s.tagName === 'VIDEO' ? 'width:100%;height:100%;object-fit:contain' : ''}`;
        c.width = s.videoWidth || s.width || 1; c.height = s.videoHeight || s.height || 1;
        try { c.getContext('2d').drawImage(s, 0, 0); } catch { /* nothing to draw yet */ }
        n.replaceWith(c);
      });
      copy.querySelectorAll('audio').forEach((n) => n.remove());
      box.replaceChildren(...copy.childNodes);
      const [w, h] = [show.stage.clientWidth, show.stage.clientHeight];
      const k = Math.min(other.innerWidth / w, other.innerHeight / h);
      box.style.cssText = `position:absolute;left:${(other.innerWidth - w * k) / 2}px;top:${(other.innerHeight - h * k) / 2}px;width:${w}px;height:${h}px;transform-origin:0 0;transform:scale(${k})`;
      doc.body.style.background = show.blank() || '#000';
      box.style.visibility = show.blank() ? 'hidden' : '';
      if ([...show.stage.querySelectorAll('video')].some((v) => !v.paused)) mirror();
    });
  }
  async function audience() {
    if (other && !other.closed) { other.close(); other = null; return; }
    other = await (show.openWindow?.() ?? window.open('', 'audience', 'popup,width=960,height=540'));
    if (!other) return;
    const doc = other.document;
    doc.title = t('show.audience');
    doc.head.innerHTML = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((n) => (n.tagName === 'LINK' ? `<link rel="stylesheet" href="${n.href}">` : n.outerHTML)).join('');
    doc.body.className = 'show-audience';
    doc.body.style.cssText = 'margin:0;background:#000;overflow:hidden;cursor:none';
    doc.body.innerHTML = '<div class="show-stage"></div>';
    doc.body.ondblclick = () => { if (doc.fullscreenElement) doc.exitFullscreen(); else doc.documentElement.requestFullscreen?.().catch(() => {}); };
    other.addEventListener('resize', mirror);
    watcher.observe(show.stage, { subtree: true, childList: true, attributes: true, characterData: true });
    mirror();
  }

  const act = {
    pause: () => show.pause(),
    restart: () => { show.restart(); tick(); },
    smaller: () => resize(-1),
    bigger: () => resize(1),
    audience,
  };
  function resize(dir) {
    notesSize = SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(notesSize) + dir))];
    q('.show-notes').style.fontSize = `${notesSize}px`;
  }
  resize(0);
  side.addEventListener('click', (event) => { const b = event.target.closest('[data-side]'); if (b) { b.blur(); act[b.dataset.side](); } });

  let drawn = null;
  function draw() {
    const entry = show.entry(); const next = show.upcoming();
    const [at, steps] = show.steps();
    q('.show-steps').textContent = steps ? t('show.step', { n: at, total: steps }) : '';
    q('[data-side="pause"]').classList.toggle('on', show.paused());
    mirror();
    const key = `${entry?.i}:${next?.i}:${innerWidth}`;
    if (key === drawn) return;
    drawn = key;
    const width = Math.max(120, side.clientWidth - 34);
    q('.show-next').innerHTML = next ? slideHtml(show.pres(), next.s, width, { number: next.i + 1 }) : `<div class="show-next-end">${escapeHtml(t('slide.showEnded'))}</div>`;
    fitText(q('.show-next'));
    q('.show-notes').textContent = entry?.s.notes ?? '';
    q('.show-notes').scrollTop = 0;
  }
  return {
    /** The place the slide has beside this column. */
    room: () => ({ w: innerWidth * 0.64 * 0.97, h: innerHeight * 0.9 }),
    draw,
    close() { clearInterval(ticker); watcher.disconnect(); cancelAnimationFrame(raf); if (other && !other.closed) other.close(); },
  };
}
