// The scroll bars of the drawing: how far the view may go is what is drawn, with half a view of air
// around it, and wherever the view is now. Dragging one moves the drawing under the window.
import { L } from './i18n.js';

/** How wide they are (styles.css has the same). */
export const SCROLL = 13;
const LEAST = 28;

/** The stretch one bar goes over. `own`: what is drawn, `seen`: what the view shows, both [from, to]. */
export function reachOf(own, seen) {
  const half = (seen[1] - seen[0]) / 2;
  return own ? [Math.min(own[0] - half, seen[0]), Math.max(own[1] + half, seen[1])] : [seen[0] - half, seen[1] + half];
}

export class ScrollBars {
  constructor(view) {
    this.view = view;
    this.bars = [0, 1].map((axis) => {
      const el = document.createElement('div');
      el.className = `scrollbar ${axis ? 'upright' : 'level'}`;
      el.setAttribute('role', 'scrollbar');
      el.setAttribute('aria-orientation', axis ? 'vertical' : 'horizontal');
      el.innerHTML = '<i></i>';
      view.host.append(el);
      const bar = { axis, el, thumb: el.firstElementChild, held: null };
      this.wire(bar);
      return bar;
    });
  }
  /** Something was drawn or taken away. */
  changed() { this.own = undefined; }
  seen(axis) { const { at, w, h } = this.view; const half = (axis ? h : w) / 2 / at.k; const mid = axis ? at.y : at.x; return [mid - half, mid + half]; }
  show() {
    const { view } = this;
    const on = view.app.s.scrollBars;
    if (on && this.own === undefined) this.own = view.extent();
    for (const b of this.bars) {
      b.el.hidden = !on;
      if (!on) continue;
      const { axis, el, thumb } = b;
      const seen = this.seen(axis);
      const [from, to] = b.held?.reach ?? reachOf(this.own && [this.own[0][axis], this.own[1][axis]], seen);
      const start = view.app.s.rulers ? view.rule : 0;
      const track = Math.max(LEAST, (axis ? view.h : view.w) - start - SCROLL);
      const long = Math.min(track, Math.max(LEAST, (track * (seen[1] - seen[0])) / (to - from)));
      const free = to - from - (seen[1] - seen[0]);
      const share = Math.min(1, Math.max(0, free > 0 ? (axis ? to - seen[1] : seen[0] - from) / free : 0));
      Object.assign(b, { reach: [from, to], free, room: track - long });
      el.style[axis ? 'top' : 'left'] = `${start}px`;
      thumb.style[axis ? 'height' : 'width'] = `${long}px`;
      thumb.style.transform = axis ? `translateY(${b.room * share}px)` : `translateX(${b.room * share}px)`;
      el.setAttribute('aria-valuenow', Math.round(share * 100));
      el.title = axis ? L('위아래로 옮기기', 'Move up and down') : L('좌우로 옮기기', 'Move sideways');
      el.setAttribute('aria-label', el.title);
    }
  }
  /** Moves the view by units of the drawing: to the right, or down. */
  by(axis, d, remember = false) { const { at } = this.view; this.view.go({ x: at.x + (axis ? 0 : d), y: at.y - (axis ? d : 0), k: at.k }, remember); }
  wire(b) {
    const { view } = this;
    const place = (e) => (b.axis ? e.clientY : e.clientX);
    b.el.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      if (e.target !== b.thumb) {
        // Beside the handle: most of a view at a time.
        const r = b.thumb.getBoundingClientRect();
        const seen = this.seen(b.axis);
        this.by(b.axis, (place(e) < (b.axis ? r.top : r.left) ? -0.8 : 0.8) * (seen[1] - seen[0]), true);
        return;
      }
      view.keepPlace();
      b.held = { from: place(e), at: { ...view.at }, reach: b.reach, each: b.room > 0 ? b.free / b.room : 0 };
      b.el.setPointerCapture(e.pointerId);
      b.el.classList.add('held');
    });
    b.el.addEventListener('pointermove', (e) => {
      if (!b.held) return;
      const { at, reach, from, each } = b.held;
      const half = (b.axis ? view.h : view.w) / 2 / view.at.k;
      const to = (b.axis ? at.y : at.x) + (place(e) - from) * each * (b.axis ? -1 : 1);
      const v = Math.min(reach[1] - half, Math.max(reach[0] + half, to));
      view.go({ x: b.axis ? at.x : v, y: b.axis ? v : at.y, k: view.at.k }, false);
    });
    const end = () => { if (b.held) { b.held = null; b.el.classList.remove('held'); view.draw(); } };
    b.el.addEventListener('pointerup', end);
    b.el.addEventListener('pointercancel', end);
    b.el.addEventListener('wheel', (e) => { e.preventDefault(); this.by(b.axis, (e.deltaMode ? e.deltaY * 33 : e.deltaY) / view.at.k); }, { passive: false });
    b.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
