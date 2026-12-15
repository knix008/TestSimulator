// The sign language interpreters' window: their videos in a frame of its own over the stage, always in
// sight whoever speaks and whatever is shared. It is dragged by its title and sized at its corner; where
// it was is kept.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as h } from '../ui/dom.js';

const MIN = 160;

export class SignView {
  /** ctx: people() → the interpreters; stream(person) → their camera; box() → {x, y, w} (0…1 of the stage); onBox(box); onHide(). */
  constructor(stage, ctx) {
    this.stage = stage;
    this.ctx = ctx;
    this.el = null;
    this.box = null;
    this.videos = new Map();
  }

  update() {
    const list = this.ctx.people();
    if (!list.length) { this.close(); return; }
    if (!this.el || !this.stage.contains(this.el)) this.open();
    const body = this.el.querySelector('.sign-videos');
    const ids = new Set(list.map((p) => p.id));
    for (const [id, el] of this.videos) if (!ids.has(id)) { el.querySelector('video').srcObject = null; el.remove(); this.videos.delete(id); }
    for (const p of list) {
      let el = this.videos.get(p.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'sign-video';
        el.dataset.sign = String(p.id);
        el.innerHTML = '<video autoplay playsinline muted></video><span></span>';
        this.videos.set(p.id, el);
        body.append(el);
      }
      el.querySelector('span').textContent = p.name;
      const v = el.querySelector('video');
      const stream = p.video ? this.ctx.stream(p) : null;
      if (v.srcObject !== stream) v.srcObject = stream;
      if (stream && v.paused) v.play().catch(() => {});
      el.classList.toggle('off', !stream);
    }
    this.place();
  }

  open() {
    this.close();
    const el = document.createElement('div');
    el.className = 'sign-view';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', t('sign.view'));
    el.innerHTML = `<div class="sign-head">${icon('signLanguage')}<span>${h(t('sign.view'))}</span><span class="grow"></span><button class="icon-button" data-sign-hide title="${h(t('sign.hide'))}" aria-label="${h(t('sign.hide'))}">${icon('close')}</button></div><div class="sign-videos"></div><div class="sign-grip" aria-hidden="true">${icon('grip')}</div>`;
    this.el = el;
    this.stage.append(el);
    el.querySelector('[data-sign-hide]').addEventListener('click', () => this.ctx.onHide());
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      const sizing = Boolean(event.target.closest('.sign-grip'));
      if (!sizing && !event.target.closest('.sign-head')) return;
      event.preventDefault();
      event.stopPropagation();
      const s = this.stage.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const move = (e) => {
        const now = this.now();
        this.box = sizing ? { ...now, w: Math.min(0.9, Math.max(MIN / s.width, (e.clientX - r.left) / s.width)) }
          : { ...now, x: (r.left - s.left + e.clientX - event.clientX) / s.width, y: (r.top - s.top + e.clientY - event.clientY) / s.height };
        this.place();
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        const box = this.box;
        this.box = null;
        if (box) this.ctx.onBox({ x: Number(box.x.toFixed(3)), y: Number(box.y.toFixed(3)), w: Number(box.w.toFixed(3)) });
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    });
  }

  now() { return this.box ?? this.ctx.box() ?? { x: 0.75, y: 0.55, w: 0.24 }; }

  /** Where it was, kept inside the stage whatever its size is now. */
  place() {
    if (!this.el) return;
    const s = this.stage.getBoundingClientRect();
    if (!s.width) return;
    const b = this.now();
    const w = Math.max(MIN, Math.min(s.width * 0.9, b.w * s.width));
    this.el.style.width = `${Math.round(w)}px`;
    const tall = this.el.offsetHeight;
    this.el.style.left = `${Math.round(Math.max(4, Math.min(s.width - w - 4, b.x * s.width)))}px`;
    this.el.style.top = `${Math.round(Math.max(4, Math.min(s.height - tall - 4, b.y * s.height)))}px`;
  }

  close() {
    for (const el of this.videos.values()) el.querySelector('video').srcObject = null;
    this.videos.clear();
    this.el?.remove();
    this.el = null;
  }
}
