// X windows on a browser page: each floats over the management page with a title bar of its own, and a bar
// at the bottom lists them. Places are X coordinates; the page's top left corner is the screen's.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';
import { ratio, XContent } from './content.js';
import { hear, say } from './link.js';

const TITLE = 30;
const BAR = 38;
const EDGES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const all = new Map();
const cursors = new Map();
let layer = null;
let bar = null;
let top = 10;
let steps = 0;
let pointer = { x: 0, y: 0, down: false };
let dragging = null;
/** Displays with a program that follows the pointer everywhere, also beside its window. */
const watched = new Set();
let seen = null;

function tellSeen() {
  const r = ratio();
  for (const d of watched) say({ t: 'motion', d, w: 0, x: Math.round(seen.x * r), y: Math.round(seen.y * r) });
  seen = null;
}

const key = (d, w) => `${d}:${w}`;
const h = escapeHtml;

class Win {
  constructor(m) {
    Object.assign(this, { d: m.d, win: m.w, popup: m.popup, root: m.root, owner: m.owner, info: m.info, at: { x: m.at[0], y: m.at[1], w: m.at[2], h: m.at[3] }, state: m.state, before: null, hidden: false });
    this.content = new XContent(m, () => [this.at.x, this.at.y]);
    this.content.popup = m.popup;
    this.content.blurred = () => this.el.classList.remove('active');
    if (this.root) this.content.onFull = () => this.full(!this.state[1]);
    this.el = document.createElement('section');
    this.el.className = `xw ${m.popup ? 'xw-menu' : ''}`;
    this.el.innerHTML = `<header class="xw-title"></header><div class="xw-body"></div>${EDGES.map((e) => `<i class="xw-edge ${e}" data-edge="${e}"></i>`).join('')}`;
    this.el.querySelector('.xw-body').append(this.content.canvas);
    this.title = this.el.querySelector('.xw-title');
    this.el.addEventListener('pointerdown', () => { if (!this.popup) this.raise(); }, true);
    this.title.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('button')) return;
      e.preventDefault();
      this.content.focus();
      this.follow(8);
    });
    // The buttons do not take the keyboard from the program.
    this.title.addEventListener('mousedown', (e) => { e.preventDefault(); this.content.focus(); });
    this.title.addEventListener('dblclick', (e) => { if (!e.target.closest('button') && this.sizable()) this.maximize(!this.state[0]); });
    this.title.addEventListener('click', (e) => {
      const b = e.target.closest('[data-xw]')?.dataset.xw;
      if (b === 'min') this.iconify(true);
      else if (b === 'max') this.maximize(!this.state[0]);
      else if (b === 'close') say({ t: 'close', d: this.d, w: this.win });
    });
    for (const e of this.el.querySelectorAll('.xw-edge')) e.addEventListener('pointerdown', (event) => { event.preventDefault(); event.stopPropagation(); this.content.focus(); this.follow(EDGES.indexOf(e.dataset.edge)); });
    this.decorate();
    layer.append(this.el);
    this.raise();
    if (!m.placed && !m.popup) this.spot();
    this.put();
    if (m.state[0]) this.maximize(true);
    if (m.iconic) this.iconify(true);
    if (!m.popup) this.content.focus();
  }

  sizable() {
    const { min, max } = this.info;
    return this.root || !(max[0] > 0 && max[0] === min[0] && max[1] === min[1]);
  }
  framed() { return !this.popup && this.info.frame && !this.state[1]; }

  /** A place for a window that has none: the middle, each next one a step further. */
  spot() {
    const r = ratio();
    const [wide, high] = [innerWidth * r, (innerHeight - BAR) * r];
    const head = TITLE * r;
    const step = (steps % 8) * 28 * r;
    steps += 1;
    this.at.x = Math.round(Math.max(8 * r, Math.min((wide - this.at.w) / 3, 160 * r) + step));
    this.at.y = Math.round(Math.max(head + 8 * r, Math.min((high - this.at.h) / 3, 110 * r) + step));
    if (this.at.x + this.at.w > wide) this.at.x = Math.round(Math.max(0, wide - this.at.w - 8 * r));
    if (this.at.y + this.at.h > high) this.at.y = Math.round(Math.max(head, high - this.at.h - 8 * r));
    this.moved();
  }
  moved() { say({ t: 'moved', d: this.d, w: this.win, x: this.at.x, y: this.at.y }); }

  decorate() {
    const framed = this.framed();
    this.el.classList.toggle('framed', framed);
    this.el.classList.toggle('sizable', framed && this.sizable() && !this.state[0]);
    if (!framed) return;
    const button = (what, glyph, label) => `<button type="button" data-xw="${what}" title="${h(t(label))}" aria-label="${h(t(label))}">${icon(glyph)}</button>`;
    this.title.innerHTML = `${this.info.icon ? `<img src="${h(this.info.icon)}" alt="" />` : icon('programs')}<span title="${h(this.info.title)}">${h(this.info.title)}</span>${button('min', 'winMinimize', 'window.minimize')}${this.sizable() ? button('max', this.state[0] ? 'winRestore' : 'winMaximize', this.state[0] ? 'window.restore' : 'window.maximize') : ''}${button('close', 'winClose', 'window.close')}`;
  }

  put() {
    const r = ratio();
    this.el.style.left = `${this.at.x / r}px`;
    this.el.style.top = `${this.at.y / r - (this.framed() ? TITLE : 0)}px`;
    this.el.style.width = `${this.at.w / r}px`;
    this.content.resize(this.at.w, this.at.h);
  }

  raise() {
    top += 1;
    this.el.style.zIndex = top + (this.state[2] ? 100000 : 0) + (this.popup ? 200000 : 0);
    if (!this.popup) { for (const w of all.values()) w.el.classList.remove('active'); this.el.classList.add('active'); }
    renderBar();
  }

  /** The size the program allows nearest to this one. */
  allowed(w, hi) {
    const { min, max, inc, base } = this.info;
    const one = (v, i) => {
      const low = Math.max(min[i], 1);
      let n = Math.max(low, max[i] > 0 ? Math.min(v, max[i]) : v);
      const from = base[i] || min[i];
      if (inc[i] > 1) n = Math.max(low, from + Math.floor((n - from) / inc[i]) * inc[i]);
      return n;
    };
    return this.root ? [Math.max(320, w), Math.max(240, hi)] : [one(Math.round(w), 0), one(Math.round(hi), 1)];
  }

  /** Follows the pointer until its button is let go: an edge (0 to 7 from the top left clockwise) or 8 to move. */
  follow(edge) {
    if (dragging || !pointer.down) return;
    if (edge !== 8 && (!this.sizable() || this.state[0])) return;
    const from = { ...pointer };
    const old = { ...this.at };
    const r = ratio();
    const west = [0, 6, 7].includes(edge);
    const north = [0, 1, 2].includes(edge);
    let timer = 0;
    let told = '';
    const tell = () => {
      timer = 0;
      const now = JSON.stringify(this.at);
      if (now === told) return;
      told = now;
      if (this.at.w !== old.w || this.at.h !== old.h || edge !== 8) say({ t: 'resized', d: this.d, w: this.win, wide: this.at.w, high: this.at.h });
      this.moved();
    };
    document.body.classList.add('xw-dragging');
    dragging = {
      move: () => {
        const dx = Math.round((pointer.x - from.x) * r);
        const dy = Math.round((pointer.y - from.y) * r);
        if (edge === 8) {
          if (this.state[0]) {
            if (Math.abs(dx) + Math.abs(dy) < 8) return;
            // Taken by its title, a maximized window becomes its old size under the pointer.
            const part = (from.x * r - this.at.x) / this.at.w;
            this.maximize(false);
            old.x = Math.round(from.x * r - this.at.w * part);
            old.y = Math.round(TITLE * r);
          }
          this.at.x = old.x + dx;
          this.at.y = Math.max(this.framed() ? Math.round(TITLE * r) : 0, old.y + dy);
        } else {
          const wide = old.w + (west ? -dx : [2, 3, 4].includes(edge) ? dx : 0);
          const high = old.h + (north ? -dy : [4, 5, 6].includes(edge) ? dy : 0);
          [this.at.w, this.at.h] = this.allowed(wide, high);
          if (west) this.at.x = old.x + old.w - this.at.w;
          if (north) this.at.y = old.y + old.h - this.at.h;
        }
        this.put();
        if (!timer) timer = setTimeout(tell, 30);
      },
      end: () => { clearTimeout(timer); tell(); document.body.classList.remove('xw-dragging'); },
    };
  }

  fill(on, whole) {
    const r = ratio();
    if (on) {
      this.before ??= { ...this.at };
      const head = !whole && this.info.frame ? TITLE : 0;
      this.at = { x: 0, y: Math.round(head * r), w: Math.floor(innerWidth * r), h: Math.floor((innerHeight - head - (whole ? 0 : BAR)) * r) };
    } else if (this.before) {
      this.at = this.before;
      this.before = null;
    }
    this.decorate();
    this.put();
    this.el.classList.toggle('whole', Boolean(on && whole));
    say({ t: 'resized', d: this.d, w: this.win, wide: this.at.w, high: this.at.h });
    this.moved();
  }
  maximize(on) {
    if (this.state[0] === on && Boolean(this.before) === on) return;
    this.state[0] = on;
    this.fill(on, false);
    say({ t: 'maximized', d: this.d, w: this.win, on });
  }
  full(on) {
    if (this.state[1] === on) return;
    this.state[1] = on;
    this.fill(on || this.state[0], on);
    this.raise();
  }
  iconify(on) {
    if (this.hidden === on) return;
    this.hidden = on;
    this.el.hidden = on;
    say({ t: 'iconic', d: this.d, w: this.win, on });
    if (!on) { this.raise(); this.content.focus(); }
    renderBar();
  }

  close() {
    this.content.close();
    this.el.remove();
  }
}

function renderBar() {
  const list = [...all.values()].filter((w) => !w.popup);
  document.documentElement.classList.toggle('has-xw', list.length > 0);
  bar.hidden = !list.length;
  bar.innerHTML = `<button type="button" data-bar="page" title="${h(t('xw.page'))}">${icon('home')}<span>MyXWindows</span></button>${list.map((w) => `<button type="button" data-bar="${key(w.d, w.win)}" class="${w.hidden ? 'hidden-win' : ''} ${w.el.classList.contains('active') && !w.hidden ? 'on' : ''}" title="${h(w.info.title)}">${w.info.icon ? `<img src="${h(w.info.icon)}" alt="" />` : icon('programs')}<span>${h(w.info.title || t('program.unnamed', { id: w.win }))}</span></button>`).join('')}`;
}

function onBar(event) {
  const b = event.target.closest('[data-bar]')?.dataset.bar;
  if (!b) return;
  if (b === 'page') { for (const w of all.values()) if (!w.popup) w.iconify(true); return; }
  const w = all.get(b);
  if (!w) return;
  if (!w.hidden && w.el.classList.contains('active')) w.iconify(true);
  else if (w.hidden) w.iconify(false);
  else { w.raise(); w.content.focus(); }
}

const tellScreen = () => say({ t: 'screen', wide: Math.round(innerWidth * ratio()), high: Math.round((innerHeight - BAR) * ratio()), dpi: Math.round(96 * ratio()) });

const DO = {
  hello: () => { watched.clear(); for (const w of all.values()) w.close(); all.clear(); renderBar(); tellScreen(); },
  lost: () => document.documentElement.classList.add('xw-lost'),
  open: () => document.documentElement.classList.remove('xw-lost'),
  show: (m) => {
    all.get(key(m.d, m.w))?.close();
    const w = new Win(m);
    all.set(key(m.d, m.w), w);
    const c = cursors.get(m.d);
    if (c) w.content.cursor(c);
    if (m.root && m.full) w.full(true);
    renderBar();
  },
  cursor: (m) => { cursors.set(m.d, m.cursor); for (const w of all.values()) if (w.d === m.d) w.content.cursor(m.cursor); },
  watch: (m) => { if (m.on) watched.add(m.d); else watched.delete(m.d); },
  bell: () => {
    const a = new AudioContext();
    const o = a.createOscillator();
    const g = a.createGain();
    g.gain.value = 0.05;
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + 0.12);
    o.onended = () => a.close();
  },
};
const WIN = {
  hide: (w, m) => { w.close(); all.delete(key(m.d, m.w)); renderBar(); },
  place: (w, m) => { if (!dragging) { [w.at.x, w.at.y, w.at.w, w.at.h] = m.at; w.put(); } },
  moved: (w, m) => { if (!dragging && (w.at.x !== m.x || w.at.y !== m.y)) { Object.assign(w.at, { x: m.x, y: m.y }); w.put(); } },
  raise: (w) => w.raise(),
  lower: (w) => { w.el.style.zIndex = 1; },
  info: (w, m) => { w.info = m.info; w.decorate(); w.put(); renderBar(); },
  shape: (w, m) => w.content.shape(m.shape),
  focus: (w) => { if (w.hidden) w.iconify(false); w.raise(); w.content.focus(); },
  iconify: (w) => w.iconify(true),
  drag: (w, m) => w.follow(m.edge),
  state: (w, m) => { w.state[2] = m.state[2]; if (m.state[1] !== w.state[1]) w.full(m.state[1]); if (!m.state[1]) w.maximize(m.state[0]); w.raise(); },
  picture: (w, m) => w.content.draw(m),
};

/** Starts the layer of X windows (once). */
export function startDesk() {
  if (layer) return;
  layer = document.createElement('div');
  layer.id = 'xw-layer';
  bar = document.createElement('nav');
  bar.id = 'xw-bar';
  bar.hidden = true;
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', onBar);
  document.body.append(layer, bar);
  // First, before the windows hear it: a drag takes the pointer from the program.
  const track = (e) => {
    // A click beside the X windows closes their open menus, as everywhere.
    if (e.type === 'pointerdown' && !e.target.closest?.('.xw-body')) {
      for (const d of new Set([...all.values()].filter((w) => w.popup).map((w) => w.d))) for (const on of [true, false]) say({ t: 'button', d, w: 0, n: 1, on, x: -1, y: -1 });
    }
    pointer = { x: e.clientX, y: e.clientY, down: e.type === 'pointerup' || e.type === 'pointercancel' ? false : e.type === 'pointerdown' ? true : e.buttons > 0 };
    if (e.type === 'pointermove' && watched.size && !pointer.down && !e.target.closest?.('.xw-canvas')) {
      if (!seen) requestAnimationFrame(tellSeen);
      seen = { x: e.clientX, y: e.clientY };
    }
    if (!dragging) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.type === 'pointermove') dragging.move();
    else if (!pointer.down) { const d = dragging; d.end(); dragging = null; }
  };
  for (const n of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel']) addEventListener(n, track, true);
  let timer = 0;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { tellScreen(); for (const w of all.values()) if (w.before) w.fill(true, w.state[1]); else w.put(); }, 150);
  });
  hear((m) => {
    if (DO[m.t]) { DO[m.t](m); return; }
    const w = all.get(key(m.d, m.t === 'picture' ? m.win : m.w));
    if (w) WIN[m.t]?.(w, m);
  });
}
