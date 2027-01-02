// How far long work has come. Short work shows only a small bar at the foot of the view; what takes
// longer than a moment gets a window with its steps, the time it takes and a way to stop it. The
// window leaves the rest of the program free and can be folded back into the bar.
import { L, num } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';

const MOMENT = 900;
export const STEPS = () => [['heights', 'mountain', L('고도 받기', 'Heights')], ['land', 'form', L('지형 만들기', 'Land')], ['light', 'sun', L('빛과 그림자', 'Light and shadow')], ['map', 'map', L('지도 입히기', 'Map')], ['town', 'city', L('건물과 지명', 'Buildings and names')]];
const time = (ms) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? L(`${s}초`, `${s} s`) : L(`${Math.floor(s / 60)}분 ${s % 60}초`, `${Math.floor(s / 60)} min ${s % 60} s`); };

export const small = () => `<div id="progress" role="status" hidden><i></i><span></span><button type="button" class="btn bare" data-act="work-open" title="${L('크게 보기', 'Show more')}" aria-label="${L('크게 보기', 'Show more')}">${icon('up')}</button></div>`;

export class Progress {
  constructor(host) { this.host = host; this.busy = false; }
  /** share: 0 to 1, null when nobody knows; 1 ends it. more: { title, steps (shares by name), stop }. */
  tell(share, words, more = {}) {
    if (share !== null && share >= 1) { this.end(); return; }
    if (!this.busy) { this.busy = true; this.from = performance.now(); this.folded = false; this.wanted = false; this.best = 0; this.tick = setInterval(() => this.draw(), 250); }
    // Steps that run side by side may not pull the bar back.
    if (share !== null) this.best = share = Math.max(this.best, share);
    Object.assign(this, { share, words, more });
    this.draw();
  }
  end() {
    clearInterval(this.tick); this.busy = false;
    this.box?.remove(); this.box = null;
    const p = $('#progress'); if (p) p.hidden = true;
  }
  fold(on) { this.folded = on; this.wanted = !on; this.draw(); }
  draw() {
    if (!this.busy) return;
    const { share, words, more } = this; const spent = performance.now() - this.from;
    const p = $('#progress'); if (!p) return;
    // What is nearly done after a moment gets a second one.
    const wide = !this.folded && spent > MOMENT && (this.wanted || this.box || share === null || share < 0.8 || spent > 2 * MOMENT);
    p.hidden = false; p.classList.toggle('under', wide); p.classList.toggle('run', share === null); p.style.setProperty('--share', share ?? 0); $('span', p).textContent = words;
    if (!wide) { this.box?.remove(); this.box = null; return; }
    if (!this.box) this.open();
    const b = this.box; const set = (s, t) => { const e = $(s, b); if (e.textContent !== t) e.textContent = t; };
    set('h2', more.title ?? L('만드는 중', 'At work')); set('.now', words);
    b.classList.toggle('run', share === null); b.style.setProperty('--share', share ?? 0);
    set('.part', share === null ? '' : `${Math.floor(share * 100)}%`);
    const left = share > 0.1 && spent > 2000 ? spent * (1 - share) / share : 0;
    set('.spent', L(`${time(spent)} 지남`, `${time(spent)} so far`)); set('.left', left ? L(`약 ${time(left)} 남음`, `about ${time(left)} left`) : '');
    const bar = $('[role=progressbar]', b); if (share === null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', Math.floor(share * 100));
    const list = $('.steps', b); list.hidden = !more.steps;
    if (more.steps) for (const li of list.children) { const d = more.steps[li.dataset.step] ?? 0; const how = d >= 1 ? 'done' : d > 0 ? 'now' : ''; if (li.className !== how) li.className = how; const t = d >= 1 ? L('완료', 'done') : d > 0 ? `${Math.floor(d * 100)}%` : ''; if (li.lastChild.textContent !== t) li.lastChild.textContent = t; }
    $('[data-act=stop]', b).hidden = !more.stop;
  }
  open() {
    const b = this.box = document.createElement('section');
    b.id = 'work-window'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', L('진행 상황', 'Progress'));
    b.innerHTML = `<header>${icon('sync')}<h2></h2><b class="part"></b></header><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><p class="now"></p><ol class="steps">${STEPS().map(([id, g, t]) => `<li data-step="${id}">${icon(g)}<span>${esc(t)}</span><small></small></li>`).join('')}</ol><footer><span class="spent"></span><span class="left"></span>${button('work-fold', 'down', L('접기', 'Fold'))}${button('stop', 'close', L('멈추기', 'Stop'))}</footer>`;
    this.host().append(b);
  }
}
