// Plays a drawn slide's animations: the show, the previews and the video use it. It keeps its own time
// (a clock can be given, so a video is drawn frame by frame), holds what each element has become, and
// redraws an element when an effect changes the element itself (its colours, its letters, a chart's parts).
import { elementHtml, fitText, chartStages } from './render.js';
import { changed, ease, emphasisAt, entranceAt, lengthOf, maskPath, pathAt, planOf } from './effects.js';
import { MODEL_EFFECTS, endLive, modelEffectAt, paintLive } from './model3d.js';

const kindOf = (a) => (a.effect === 'path' ? 'path' : a.kind ?? 'entrance');
const paragraphs = (el) => (el.text?.paragraphs ?? []).filter((p) => (p.runs ?? []).some((r) => r.text || r.field));
/** The paragraphs (counted as drawn: those with text) that an effect on a range of paragraphs is on; null for the whole element. */
export const rangeOf = (el, a) => {
  if (!a.paras || !el.text) return null;
  const out = []; let n = 0;
  (el.text.paragraphs ?? []).forEach((p, i) => { if (!(p.runs ?? []).some((r) => r.text || r.field)) return; if (i >= a.paras[0] && i <= a.paras[1]) out.push(n); n += 1; });
  return out;
};
/** With `byLevel`, a deeper paragraph comes with the one before it. */
const joined = (el, a, stage) => Boolean(a.byParagraph && a.byLevel && el.text && (paragraphs(el)[stage]?.level ?? 0) >= a.byLevel);
/** Text units of an element for word by word and letter by letter. */
const pieces = (el, by, only = null) => {
  const list = paragraphs(el);
  const text = (only === null ? list : list.slice(only, only + 1)).map((p) => p.runs.map((r) => r.text ?? '').join('')).join(' ');
  return by === 'letter' ? [...text.replace(/\s/g, '')].length : by === 'word' ? text.split(/\s+/).filter(Boolean).length : 1;
};
const stagesOf = (el, a) => {
  if (a.byParagraph && el.text) return Math.max(1, paragraphs(el).length);
  if (a.build && el.type === 'chart') return Math.max(1, chartStages(el.chart, a.build));
  if (a.build && el.type === 'diagram') return Math.max(1, (el.children ?? []).filter((c) => paragraphs(c).length).length);
  return 1;
};
const partsOf = (el, a, stage) => (a.by && el.text ? Math.max(1, ...(rangeOf(el, a) ?? [a.byParagraph ? stage : null]).map((n) => pieces(el, a.by, n))) : 1);
export const slidePlan = (slide) => planOf(slide, stagesOf, partsOf, joined);

export class SlidePlayer {
  /**
   * `node`: the drawn .sp-slide; opts: { still (no effects: everything in its place), clock () → ms, onSound(sound, loop),
   * onMedia(id, what), external (the owner calls frame() itself) }.
   */
  constructor(node, pres, slide, opts = {}) {
    Object.assign(this, { node, pres, slide, opts });
    this.scale = node.offsetWidth / pres.width || 1;
    this.W = pres.width * this.scale; this.H = pres.height * this.scale;
    this.plan = slidePlan(slide);
    this.at = 0;
    this.sub = new Map(); // how far each click sequence is
    this.running = [];
    this.recs = new Map();
    this.late = []; // "after" looks that wait for the next step
    this.raf = 0;
    this.clock = opts.clock ?? (() => performance.now());
    this.theme = opts.theme;
    if (!opts.still) this.prepare();
  }
  get steps() { return this.opts.still ? 0 : this.plan.main.length; }
  get done() { return this.opts.still || this.at >= this.plan.main.length; }
  get busy() { return this.running.some((r) => !r.endless); }

  /** What is known of an element: its node, its changed self, what is held on each part. */
  rec(el) {
    let r = this.recs.get(el.id);
    if (!r) {
      const node = this.node.querySelector(`.sp-el[data-id="${CSS.escape(el.id ?? '')}"]`);
      r = { el, node, base: node?.style.transform ?? '', looks: [], held: new Map(), live: new Map(), hidden: new Set(), keys: new Set(), stage: null, by: '' };
      this.recs.set(el.id, r);
    }
    return r;
  }
  /** The nodes of a part: '' the element, 'p2' its third paragraph, 'p2w3' / 'w3' a word or letter, 'n1' a diagram node's shapes. */
  nodes(r, key) {
    if (!r.node) return [];
    if (!key) return [r.node];
    const m = /^(?:p(\d+))?(?:u(\d+))?$/.exec(key);
    if (key[0] === 'n') return this.diagramParts(r)[Number(key.slice(1))] ?? [];
    const paras = [...r.node.querySelectorAll('.sp-para')].filter((p) => p.textContent.trim() || p.querySelector('.sp-field'));
    const scope = m[1] !== undefined ? [paras[Number(m[1])]].filter(Boolean) : paras;
    if (m[2] === undefined) return scope;
    const units = scope.flatMap((p) => [...p.querySelectorAll('.sp-unit')]);
    return [units[Number(m[2])]].filter(Boolean);
  }
  diagramParts(r) {
    const out = [];
    const kids = [...r.node.children].filter((n) => n.classList.contains('sp-el'));
    let waiting = [];
    for (const n of kids) { if (n.querySelector('.sp-run')?.closest('.sp-text')?.textContent.trim()) { out.push([...waiting, n]); waiting = []; } else waiting.push(n); }
    if (waiting.length) { if (out.length) out[out.length - 1].push(...waiting); else out.push(waiting); }
    return out;
  }
  /** Splits an element's letters into words or letters that can move on their own. */
  split(r, by) {
    if (!r.node || !by) return;
    r.by = by;
    for (const run of r.node.querySelectorAll('.sp-run')) {
      if (run.querySelector('.sp-unit')) continue;
      const walker = document.createTreeWalker(run, NodeFilter.SHOW_TEXT);
      const texts = []; while (walker.nextNode()) texts.push(walker.currentNode);
      for (const t of texts) {
        const frag = document.createDocumentFragment();
        for (const x of by === 'letter' ? [...t.data] : t.data.match(/\s+|\S+/g) ?? []) {
          if (!x.trim()) { frag.append(x); continue; }
          const s = document.createElement('span'); s.className = 'sp-unit'; s.style.cssText = 'display:inline-block;white-space:pre'; s.textContent = x; frag.append(s);
        }
        t.replaceWith(frag);
      }
    }
  }

  /** Elements that come in later start out of sight. */
  prepare() {
    const seen = new Set();
    const steps = [...this.plan.main, ...[...this.plan.clicks.values()].flat(), ...[...this.plan.marks.values()].flat()];
    for (const step of steps) for (const { el, a, stage, stages } of step.items) {
      // Effects on paragraphs of their own: each paragraph is there or not by its first one; the shape stays.
      const range = rangeOf(el, a);
      if (range) {
        for (const n of range) {
          if (seen.has(`${el.id}|${n}`) || seen.has(el.id)) continue;
          seen.add(`${el.id}|${n}`);
          if (kindOf(a) === 'entrance') { if (a.by) this.split(this.rec(el), a.by); this.rec(el).hidden.add(`p${n}`); }
        }
        continue;
      }
      if (kindOf(a) !== 'entrance' && !seen.has(el.id)) { seen.add(el.id); continue; }
      if (kindOf(a) !== 'entrance' || (seen.has(el.id) && stage === 0)) continue;
      seen.add(el.id);
      const r = this.rec(el);
      if (a.build && el.type === 'chart' && stages > 1) { r.stage = { by: a.build, n: 0 }; if (stage === 0) { r.hidden.add(''); this.redraw(r); } continue; }
      if (a.build && el.type === 'diagram') { r.hidden.add(`n${stage}`); if (stage === 0) r.hidden.add(''); continue; }
      if (a.by) this.split(r, a.by);
      if (a.byParagraph) r.hidden.add(`p${stage}`);
      if (stage === 0) r.hidden.add('');
    }
    for (const r of this.recs.values()) this.paint(r);
  }

  /** Writes an element as it has become into the page, then what is held on it. */
  redraw(r) {
    if (!r.node) return;
    let el = r.el;
    for (const { a, k } of r.looks) el = changed(el, a, k);
    const tmp = document.createElement('div');
    tmp.innerHTML = elementHtml(el, this.scale, this.theme ?? this.pres.theme, { pres: this.pres, play: true, part: r.stage ?? undefined });
    const fresh = tmp.firstElementChild;
    if (!fresh) return;
    r.node.replaceChildren(...fresh.childNodes);
    if (el.text) fitText(r.node.parentElement ?? r.node);
    if (r.by) this.split(r, r.by);
    this.paint(r);
  }

  /** Puts together what is held and what runs on each part of an element. */
  paint(r) {
    if (!r.node) return;
    // Every part ever touched: one that is free again goes back to its own look.
    for (const key of ['', ...r.held.keys(), ...r.live.keys(), ...r.hidden]) r.keys.add(key);
    for (const key of r.keys) {
      const s = { dx: 0, dy: 0, sx: 1, sy: 1, rot: 0, opacity: 1, clip: null, filter: '' };
      for (const x of [...(r.held.get(key)?.values() ?? []), ...(r.live.get(key)?.values() ?? [])]) {
        s.dx += x.dx; s.dy += x.dy; s.sx *= x.sx; s.sy *= x.sy; s.rot += x.rot; s.opacity *= x.opacity; if (x.clip) s.clip = x.clip; if (x.filter) s.filter += ` ${x.filter}`;
      }
      const own = key === '' ? r.base : '';
      const moved = s.dx || s.dy || s.rot || s.sx !== 1 || s.sy !== 1;
      for (const n of this.nodes(r, key)) {
        n.style.transform = moved ? `translate(${s.dx.toFixed(2)}px,${s.dy.toFixed(2)}px) rotate(${s.rot.toFixed(2)}deg) scale(${s.sx.toFixed(4)},${s.sy.toFixed(4)}) ${own}` : own;
        n.style.opacity = s.opacity < 1 ? Math.max(0, s.opacity).toFixed(3) : '';
        n.style.visibility = r.hidden.has(key) ? 'hidden' : '';
        if (s.filter) { n.dataset.fx = n.dataset.fx ?? n.style.filter; n.style.filter = `${n.dataset.fx} ${s.filter}`.trim(); } else if (n.dataset.fx !== undefined) { n.style.filter = n.dataset.fx; delete n.dataset.fx; }
        n.style.clipPath = s.clip ? this.clip(n, s.clip) : '';
      }
    }
  }
  clip(n, c) {
    const w = n.offsetWidth; const h = n.offsetHeight; const pad = 6 + Math.min(w, h) * 0.04;
    if (c.name === 'shift') return `path("M${-c.mx - (c.mx < 0 ? 0 : pad)} ${-c.my - (c.my < 0 ? 0 : pad)}h${w + pad}v${h + pad}h${-(w + pad)}z")`;
    const d = maskPath(c.name, c.t, w + pad * 2, h + pad * 2, c.option);
    if (d === null) return '';
    // The mask reaches a little over the box (borders, letters that stand out).
    const moved = d.replace(/M(-?[\d.]+) (-?[\d.]+)/g, (m, x, y) => `M${(Number(x) - pad).toFixed(2)} ${(Number(y) - pad).toFixed(2)}`);
    return `path("${/[LHVA]/.test(d) ? shift(d, -pad) : moved || 'M0 0'}")`;
  }

  // ───────────────────────── playing

  /** The next step of the slide; false when there is none left. `animate` false: straight to its end. */
  next(animate = true) {
    if (this.opts.still) return false;
    this.finish();
    if (this.at >= this.plan.main.length) return false;
    const step = this.plan.main[this.at];
    this.at += 1;
    this.start(step, animate);
    return true;
  }
  /** The steps before the first click run by themselves. */
  auto() { if (!this.opts.still && this.at === 0 && this.plan.main[0]?.auto) { this.next(); return true; } return false; }
  /** An element was clicked (or a clip there reached a bookmark): its own animations go on; true when there were any. */
  trigger(id, mark = null) {
    const key = mark === null ? id : `${id}|${mark}`;
    const list = this.opts.still ? null : (mark === null ? this.plan.clicks : this.plan.marks).get(key);
    if (!list?.length) return false;
    const n = this.sub.get(key) ?? 0;
    this.start(list[n % list.length], true);
    this.sub.set(key, n + 1);
    return true;
  }
  /** Goes to the end of everything that runs now. */
  finish() {
    for (const run of [...this.running]) this.end(run);
    this.running = [];
    for (const fn of this.late.splice(0)) fn();
  }
  start(step, animate) {
    const t0 = this.clock();
    for (const item of step.items) {
      const { el, a, stage, stages } = item;
      const r = this.rec(el);
      if (!r.node) continue;
      const kind = kindOf(a);
      const by = a.by && el.text && kind !== 'path' ? a.by : '';
      if (by) this.split(r, by);
      const range = rangeOf(el, a);
      const bases = range ? range.map((n) => `p${n}`) : [a.byParagraph && el.text && stages > 1 ? `p${stage}` : a.build && el.type === 'diagram' ? `n${stage}` : ''];
      const dur = kind === 'media' ? 0 : Math.max(0, a.duration ?? 0.5) * 1000;
      const gap = dur * ((a.partDelay ?? 10) / 100);
      bases.forEach((base, b) => {
        const n = range && by ? Math.max(1, pieces(el, by, range[b])) : partsOf(el, a, stage);
        const keys = by && n > 1 ? Array.from({ length: n }, (_, i) => `${base[0] === 'p' ? base : ''}u${i}`) : [base];
        keys.forEach((key, i) => this.running.push({ r, a, kind, key, stage, stages, base, lead: i === 0 && b === 0, own: Boolean(range), first: i === 0, last: i === keys.length - 1, id: `${a.order ?? 0}:${kind}:${a.effect}:${stage}`, t0: t0 + item.begin * 1000 + i * gap, dur, endless: Boolean(a.until), times: a.until ? Infinity : Math.max(1, a.repeat || 1), began: false }));
      });
    }
    if (!animate) { this.finish(); return; }
    this.frame();
  }
  /** One moment: every running effect at the clock's time. */
  frame(now = this.clock()) {
    const touched = new Set();
    this.running = this.running.filter((run) => {
      const t = now - run.t0;
      if (t < 0) return true;
      if (!run.began) this.begin(run);
      const one = run.dur * (run.a.reverse ? 2 : 1);
      if (run.dur <= 0 || (t >= one * run.times)) { this.end(run); touched.delete(run.r); return false; }
      const k = t % one;
      const p = k <= run.dur ? k / run.dur : 2 - k / run.dur;
      this.set(run, ease(p, run.a.accel, run.a.decel));
      touched.add(run.r);
      return true;
    });
    for (const r of touched) this.paint(r);
    if (!this.opts.external) { cancelAnimationFrame(this.raf); if (this.running.length) this.raf = requestAnimationFrame(() => this.frame()); }
    return this.running.length > 0;
  }
  begin(run) {
    run.began = true;
    const { r, a, kind } = run;
    if (run.lead && a.sound && run.stage === 0) this.opts.onSound?.(a.sound);
    if (kind === 'entrance') {
      if (a.build && run.r.el.type === 'chart' && run.stages > 1) {
        r.stage = { by: a.build, n: run.stage + 1 };
        r.hidden.delete('');
        this.redraw(r);
      }
      if (!run.own) r.hidden.delete(''); r.hidden.delete(run.base); r.hidden.delete(run.key);
      // Letters that come one by one: those still to come stay away.
      if (run.key !== run.base && run.first) for (const x of this.running) if (x !== run && x.r === r && x.a === a && x.stage === run.stage && x.base === run.base && !x.began) r.hidden.add(x.key);
    }
    if (kind === 'media') this.opts.onMedia?.(r.el.id, a.effect);
  }
  /** Where an effect has an element at `p`. */
  set(run, p) {
    const { r, a, kind, key } = run;
    const n = this.nodes(r, key)[0];
    if (!n || kind === 'media') return;
    let s;
    if (r.el.type === 'model3d' && MODEL_EFFECTS.has(a.effect)) {
      // A model's own effect: drawn turning in 3D, moved and sized on the slide.
      const m = modelEffectAt(a.effect, kind === 'exit' ? 1 - p : p);
      paintLive(n, r.el, m.pose);
      s = { dx: 0, dy: m.dy * r.el.h * this.scale, sx: m.scale, sy: m.scale, rot: 0, opacity: m.opacity, clip: null, filter: '' };
    } else if (kind === 'path') { const [x, y] = pathAt(a.path, p); s = { dx: x * this.scale, dy: y * this.scale, sx: 1, sy: 1, rot: 0, opacity: 1, clip: null, filter: '' }; }
    else if (kind === 'emphasis') {
      s = emphasisAt(a, p);
      if (s.dyPart) s.dy = s.dyPart * this.H;
      if (s.look !== undefined) {
        const mine = r.looks.find((x) => x.a === a) ?? r.looks[r.looks.push({ a, k: 0 }) - 1];
        const k = Math.round(s.look * 24) / 24;
        if (k !== mine.k) { mine.k = k; this.redraw(r); }
      }
    } else {
      const box = this.place(r, n, key);
      s = entranceAt(a, kind === 'exit' ? 1 - p : p, box, this.W, this.H);
      // Colour typewriter: each letter comes in a colour of its own and turns to its own colour.
      if (a.effect === 'colorTypewriter' && kind === 'entrance') { const tint = p < 1 ? a.color || '#c00000' : ''; for (const x of key ? [n] : n.querySelectorAll('.sp-unit')) x.style.color = tint; }
      if (a.build && r.el.type === 'chart' && run.stage > 0) { s.opacity = 1; s.dx = 0; s.dy = 0; s.sx = 1; s.sy = 1; s.rot = 0; s.clip = null; }
    }
    if (!r.live.has(key)) r.live.set(key, new Map());
    r.live.get(key).set(run.id, s);
  }
  /** The box (px on the slide) of a part before effects. */
  place(r, n, key) {
    const el = r.el; const k = this.scale;
    if (!key) return { x: el.x * k, y: el.y * k, w: el.w * k, h: el.h * k };
    if (!n.sbox) { let x = 0; let y = 0; let m = n; while (m && m !== this.node) { x += m.offsetLeft; y += m.offsetTop; m = m.offsetParent; } n.sbox = { x, y, w: n.offsetWidth, h: n.offsetHeight }; }
    return n.sbox;
  }
  end(run) {
    const { r, a, kind, key } = run;
    if (!run.began) this.begin(run);
    const finalT = a.reverse ? 0 : 1;
    if (run.dur > 0 || kind === 'emphasis') this.set(run, finalT);
    if (r.el.type === 'model3d' && MODEL_EFFECTS.has(a.effect)) endLive(this.nodes(r, key)[0]);
    const s = r.live.get(key)?.get(run.id);
    r.live.get(key)?.delete(run.id);
    if (kind === 'exit' && !a.rewind) { r.hidden.add(key); if (run.last && run.key !== run.base) { r.hidden.add(run.base); } }
    if (kind === 'entrance' && (a.rewind || a.effect === 'flashOnce')) r.hidden.add(key);
    // A motion or emphasis leaves the element where it took it.
    if ((kind === 'path' || kind === 'emphasis') && s && !a.rewind) { if (!r.held.has(key)) r.held.set(key, new Map()); r.held.get(key).set(run.id, s); }
    if (a.rewind && r.looks.length) { r.looks = r.looks.filter((x) => x.a !== a); this.redraw(r); }
    if (run.last) this.after(run);
    this.paint(r);
  }
  /** What becomes of an element after its effect. */
  after(run) {
    const { r, a, base } = run;
    if (a.after === 'hide') { r.hidden.add(base); }
    if (a.after === 'hideClick') this.late.push(() => { r.hidden.add(base); this.paint(r); });
    if (a.after === 'dim') this.late.push(() => {
      const color = a.afterColor || '#a6a6a6';
      if (base[0] === 'p') { for (const n of this.nodes(r, base)) n.querySelectorAll('.sp-run').forEach((x) => { x.style.color = color; }); return; }
      r.looks.push({ a: { kind: 'emphasis', effect: paragraphs(r.el).length ? 'fontColor' : 'fillColor', color }, k: 1 });
      this.redraw(r);
    });
  }
  /** Everything at once as it ends (going back to a slide). */
  toEnd() { while (this.next(false)) { /* step by step */ } this.finish(); }
  stop() { cancelAnimationFrame(this.raf); this.running = []; }
}

/** A path's coordinates moved by `d` both ways (the commands the masks write: M L H V h v a z, all other ones relative). */
function shift(path, d) {
  return path.replace(/([MLHV])([^A-Za-z]*)/g, (m, c, nums) => {
    const v = nums.trim().split(/[\s,]+/).filter(Boolean).map((n) => (Number(n) + d).toFixed(2));
    return c + v.join(' ');
  }).replace(/L/g, 'L');
}

/** Seconds a slide's animations take when they play by themselves, one step after the other. */
export const playLength = (slide) => slidePlan(slide).main.reduce((s, x) => s + x.length, 0);
export { lengthOf };
