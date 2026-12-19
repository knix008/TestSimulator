// Morph: what two slides share moves, grows and turns from its old place to its new one. Elements are the
// same when their names start with "!!" and match, else by name and kind, by text, by placeholder or picture.
// "byWord" and "byChar" also move the words or letters both texts have.
import { plainText } from './render.js';

const textOf = (x) => plainText(x.text);
const KEYS = [
  (x) => (x.name?.startsWith('!!') ? `!${x.name}` : ''),
  (x) => (x.name ? `n:${x.type}:${x.name}` : ''),
  (x) => `t:${x.type}:${x.shape ?? ''}:${textOf(x)}:${(x.src ?? '').slice(-80)}`,
  (x) => (x.placeholder ? `p:${x.placeholder}` : ''),
  (x) => (x.src ? `s:${x.src.length}:${x.src.slice(-60)}` : ''),
];
/** Which old element each new one was: Map(new → old). */
export function pairs(from, to) {
  const out = new Map(); const used = new Set();
  for (const key of KEYS) {
    for (const x of to ?? []) {
      if (out.has(x)) continue;
      const k = key(x);
      const old = k && (from ?? []).find((y) => !used.has(y) && key(y) === k);
      if (old) { out.set(x, old); used.add(old); }
    }
  }
  return out;
}

/** The words or letters of a drawn element as spans of their own: [{ text, n }]. */
function units(node, by) {
  const out = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) if (walker.currentNode.parentElement.closest('.sp-run')) texts.push(walker.currentNode);
  for (const text of texts) {
    const frag = document.createDocumentFragment();
    for (const part of by === 'byChar' ? [...text.data] : text.data.match(/\s+|\S+/g) ?? []) {
      if (!part.trim()) { frag.append(part); continue; }
      const s = document.createElement('span');
      s.style.cssText = 'display:inline-block;white-space:pre';
      s.textContent = part;
      frag.append(s);
      out.push({ text: part, n: s });
    }
    text.replaceWith(frag);
  }
  return out;
}

/** An element without what moves: two with the same look need no cross-fade. */
const look = ({ x: _x, y: _y, w: _w, h: _h, rot: _r, id: _i, name: _n, anim: _a, ...rest }) => JSON.stringify(rest);

/** { at(p): draws the moment, done(): puts the new slide back as it is }. `a`, `b`: the two drawn .show-slide elements. */
export function morphSlides(a, b, slideA, slideB, option = 'byObject') {
  const match = pairs(slideA?.elements, slideB?.elements);
  const of = (root, id) => root.querySelector(`.sp-el[data-id="${CSS.escape(id ?? '')}"]`);
  const moves = [];
  const gone = new Set((slideA?.elements ?? []).map((x) => x.id));
  const still = new Map(); // node → its own transform
  const fade = []; // [node, comes]
  for (const x of slideB?.elements ?? []) {
    const n = of(b, x.id);
    if (!n) continue;
    const old = match.get(x);
    const was = old ? of(a, old.id) : null;
    if (!was) { fade.push([n, true]); continue; }
    gone.delete(old.id);
    const k = n.offsetWidth / Math.max(1, x.w);
    const turn = ((((old.rot ?? 0) - (x.rot ?? 0)) % 360) + 540) % 360 - 180;
    const d = { x: (old.x + old.w / 2 - x.x - x.w / 2) * k, y: (old.y + old.h / 2 - x.y - x.h / 2) * k, sx: old.w / Math.max(1, x.w), sy: old.h / Math.max(1, x.h), r: turn };
    if (x.text && old.text && (textOf(x) !== textOf(old) || option === 'byWord' || option === 'byChar')) {
      // The box changes shape; its words go their own ways.
      const by = option === 'byChar' ? 'byChar' : 'byWord';
      const fresh = units(n, by); const last = units(was, by); const left = new Set(last);
      const box = b.getBoundingClientRect(); const r0 = box.width / (b.offsetWidth || 1) || 1;
      const place = (s) => { const r = s.getBoundingClientRect(); return { x: (r.left + r.width / 2 - box.left) / r0, y: (r.top + r.height / 2 - box.top) / r0, h: r.height / r0 }; };
      const here = fresh.map((u) => place(u.n)); const there = new Map(last.map((u) => [u, place(u.n)]));
      fresh.forEach((u, i) => {
        const o = last.find((y) => left.has(y) && y.text === u.text);
        if (!o) { fade.push([u.n, true]); return; }
        left.delete(o);
        const p = there.get(o); const s = p.h / Math.max(1, here[i].h);
        moves.push({ n: u.n, d: { x: p.x - here[i].x, y: p.y - here[i].y, sx: s, sy: s, r: 0 } });
      });
      const svg = n.querySelector(':scope > .sp-shape');
      if (svg) moves.push({ n: svg, d });
      was.querySelectorAll(':scope > .sp-shape').forEach((s) => { s.style.visibility = 'hidden'; });
      for (const u of last) if (left.has(u)) fade.push([u.n, false]); else u.n.style.visibility = 'hidden';
      continue;
    }
    moves.push({ n, d });
    // Another look (colour, picture): the old one fades over the new while both move.
    if (look(x) !== look(old)) moves.push({ n: was, d: { x: -d.x, y: -d.y, sx: 1 / d.sx, sy: 1 / d.sy, r: -d.r }, back: true });
    else was.style.visibility = 'hidden';
  }
  for (const id of gone) { const n = of(a, id); if (n) fade.push([n, false]); }
  // The old slide lies over the new one; its ground fades away behind everything.
  const ground = a.querySelector('.sp-slide');
  const veil = document.createElement('div');
  veil.style.cssText = 'position:absolute;inset:0';
  veil.style.background = ground?.style.background ?? '';
  const layer = ground?.querySelector('.sp-master-layer');
  if (layer) veil.append(layer);
  const own = b.querySelector('.sp-slide');
  const under = own?.querySelector(':scope > .sp-master-layer');
  if (under) under.after(veil); else own?.prepend(veil);
  a.style.background = 'transparent';
  if (ground) ground.style.background = 'transparent';
  a.style.pointerEvents = 'none';
  b.parentElement?.append(a);
  for (const m of moves) if (!still.has(m.n)) still.set(m.n, m.n.style.transform);
  const ease = (p) => p * p * (3 - 2 * p);
  return {
    at(p) {
      const k = ease(p); const q = 1 - k;
      veil.style.opacity = String(Math.max(0, 1 - k * 1.4));
      for (const { n, d, back } of moves) {
        const e = back ? k : q;
        n.style.transform = p >= 1 && !back ? still.get(n) : `translate(${(d.x * e).toFixed(2)}px, ${(d.y * e).toFixed(2)}px) rotate(${(d.r * e).toFixed(2)}deg) scale(${(d.sx ** e).toFixed(4)}, ${(d.sy ** e).toFixed(4)}) ${still.get(n) ?? ''}`;
        if (back) n.style.opacity = String(q);
      }
      for (const [n, comes] of fade) n.style.opacity = p >= 1 && comes ? '' : String(comes ? Math.max(0, k * 2 - 1) : Math.max(0, 1 - k * 2));
    },
    done() { veil.remove(); b.parentElement?.append(b); },
  };
}
