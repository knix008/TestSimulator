// What is done to pictures and to several objects at once (picturetools.js): lining up, spacing,
// order and groups; taking a colour out of a picture, making pictures smaller, and the frame that crops
// one with its handles.
import { objectX, setObjectX, cutOf, sizeOf, groupOf, turnOf, refreshLook, forgetPlace } from './picturelook.js';
import { movable, OBJECT_SELECTOR, placementOf } from './placement.js';

const PX = 0.75;
const round = (v) => Math.round(v * 100) / 100;

/** Moves one behind or in front of the text by so much (pt). */
export function moveBy(el, dx, dy) {
  const at = placementOf(el);
  el.dataset.x = String(round(at.x + dx));
  el.dataset.y = String(round(at.y + dy));
  el.style.left = `${el.dataset.x}pt`;
  el.style.top = `${el.dataset.y}pt`;
}

/** The bounds of some objects on the page stack (layout px). */
function boundsOf(els, view) {
  const stack = view.stack.getBoundingClientRect();
  const rects = els.map((el) => el.getBoundingClientRect());
  const z = view.zoom;
  const left = (Math.min(...rects.map((r) => r.left)) - stack.left) / z;
  const top = (Math.min(...rects.map((r) => r.top)) - stack.top) / z;
  return { left, top, right: (Math.max(...rects.map((r) => r.right)) - stack.left) / z, bottom: (Math.max(...rects.map((r) => r.bottom)) - stack.top) / z };
}

/** The chosen objects as units: a group moves as one. */
export function units(els) {
  const seen = new Set();
  const out = [];
  for (const el of els.filter(movable)) {
    if (seen.has(el)) continue;
    const unit = groupOf(el).filter(movable);
    unit.forEach((o) => seen.add(o));
    out.push(unit);
  }
  return out;
}

/** Lines objects up: with one another, or one (one group) within the page's margins. */
export function alignObjects(view, els, side) {
  const all = units(els);
  if (!all.length) return false;
  const boxes = all.map((u) => boundsOf(u, view));
  let area;
  if (all.length > 1) area = { left: Math.min(...boxes.map((b) => b.left)), top: Math.min(...boxes.map((b) => b.top)), right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
  else {
    const box = view.boxes[view.pageAtY(boxes[0].top + 1)] ?? { top: 0, p: view.pageSize() };
    const { p } = box;
    area = { left: (p.x ?? 0) + p.left, top: box.top + p.top, right: (p.x ?? 0) + p.width - p.right, bottom: box.top + p.height - p.bottom };
  }
  all.forEach((unit, i) => {
    const b = boxes[i];
    const dx = { left: area.left - b.left, center: (area.left + area.right - b.left - b.right) / 2, right: area.right - b.right }[side] ?? 0;
    const dy = { top: area.top - b.top, middle: (area.top + area.bottom - b.top - b.bottom) / 2, bottom: area.bottom - b.bottom }[side] ?? 0;
    for (const el of unit) moveBy(el, dx * PX, dy * PX);
  });
  return true;
}

/** The same space between three or more objects, across ('h') or down ('v'). */
export function distributeObjects(view, els, way) {
  const all = units(els);
  if (all.length < 3) return false;
  const [a, b] = way === 'h' ? ['left', 'right'] : ['top', 'bottom'];
  const list = all.map((unit) => ({ unit, box: boundsOf(unit, view) })).sort((p, q) => p.box[a] + p.box[b] - q.box[a] - q.box[b]);
  const used = list.reduce((n, { box }) => n + box[b] - box[a], 0);
  const gap = (list[list.length - 1].box[b] - list[0].box[a] - used) / (list.length - 1);
  let at = list[0].box[a];
  for (const { unit, box } of list) {
    const by = (at - box[a]) * PX;
    for (const el of unit) moveBy(el, way === 'h' ? by : 0, way === 'h' ? 0 : by);
    at += box[b] - box[a] + gap;
  }
  return true;
}

/** Puts objects nearer to the reader or further away: front, forward, backward, back. (Each layer, behind and in front of the text, has an order of its own.) */
export function orderObjects(root, els, way) {
  const chosen = els.filter(movable);
  if (!chosen.length) return false;
  let changed = false;
  for (const wrap of ['behind', 'front']) {
    const mine = new Set(chosen.filter((el) => el.dataset.wrap === wrap).flatMap((el) => groupOf(el)));
    if (!mine.size) continue;
    const level = (el) => Number(getComputedStyle(el).zIndex) || 0;
    let list = [...root.querySelectorAll(`:is(${OBJECT_SELECTOR})[data-wrap="${wrap}"]`)].map((el, i) => ({ el, i })).sort((a, b) => level(a.el) - level(b.el) || a.i - b.i).map((o) => o.el);
    const before = list.slice();
    if (way === 'front') list = [...list.filter((el) => !mine.has(el)), ...list.filter((el) => mine.has(el))];
    if (way === 'back') list = [...list.filter((el) => mine.has(el)), ...list.filter((el) => !mine.has(el))];
    if (way === 'forward') for (let i = list.length - 2; i >= 0; i -= 1) if (mine.has(list[i]) && !mine.has(list[i + 1])) [list[i], list[i + 1]] = [list[i + 1], list[i]];
    if (way === 'backward') for (let i = 1; i < list.length; i += 1) if (mine.has(list[i]) && !mine.has(list[i - 1])) [list[i], list[i - 1]] = [list[i - 1], list[i]];
    if (list.every((el, i) => el === before[i])) continue;
    list.forEach((el, i) => setObjectX(el, { order: wrap === 'front' ? 3 + i : i - list.length }));
    changed = true;
  }
  return changed;
}

export function groupObjects(els, view = null) {
  const list = els.filter(movable);
  if (list.length < 2) return false;
  // All in the first one's paragraph, where they stand: files keep a group as one object there.
  const all = list.flatMap((o) => groupOf(o)).filter(movable).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  const home = all[0].offsetParent;
  let last = all[0];
  for (const el of view && home ? all.slice(1) : []) {
    if (el.offsetParent !== home) {
      const [a, b] = [home, el.offsetParent].map((block) => block.getBoundingClientRect());
      last.after(el);
      moveBy(el, ((b.left - a.left) / view.zoom) * PX, ((b.top - a.top) / view.zoom) * PX);
      forgetPlace(el);
    }
    last = el;
  }
  const group = `g${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  for (const el of list.flatMap((o) => groupOf(o))) setObjectX(el, { group });
  return true;
}
export function ungroupObjects(els) {
  const list = els.filter((el) => objectX(el).group).flatMap((el) => groupOf(el));
  for (const el of list) setObjectX(el, { group: '' });
  return list.length > 0;
}

// ───────────────────────── the pixels

const loaded = async (src) => { const img = new Image(); img.src = src; await img.decode(); return img; };
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** A picture with one colour shown through (`near`: how near to it counts, %). → a PNG's data address. */
export async function withoutColor(src, color, near = 10) {
  const img = await loaded(src);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const all = g.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = all;
  const [r, gr, b] = rgbOf(color);
  // Colours a little further off fade, so edges are not jagged.
  const soft = Math.max(2, near * 0.5);
  for (let i = 0; i < data.length; i += 4) {
    const far = (Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - gr), Math.abs(data[i + 2] - b)) / 255) * 100;
    if (far <= near) data[i + 3] = 0; else if (far < near + soft) data[i + 3] = Math.round(data[i + 3] * ((far - near) / soft));
  }
  g.putImageData(all, 0, 0);
  return canvas.toDataURL('image/png');
}

/** The colour of a picture at a place in it (0 … 1 across and down). */
export async function colorAt(src, u, v) {
  const img = await loaded(src);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d');
  g.drawImage(img, Math.min(img.naturalWidth - 1, Math.floor(u * img.naturalWidth)), Math.min(img.naturalHeight - 1, Math.floor(v * img.naturalHeight)), 1, 1, 0, 0, 1, 1);
  return `#${[...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

const bytesOf = (url) => (url.startsWith('data:') ? Math.round((url.length - url.indexOf(',') - 1) * 0.75) : 0);

/** Makes a picture no finer than `ppi` at its size; `cut`: what is cropped away goes. → bytes saved. */
export async function compressPicture(el, { ppi = 150, cut = true, quality = 0.85 } = {}) {
  if (el.tagName !== 'IMG' || !/^data:image\/(png|jpeg|bmp|webp)/.test(el.src) || el.dataset.graphic) return 0;
  const x = objectX(el);
  const img = await loaded(el.src);
  const crop = cutOf(x);
  const [t, r, b, l] = crop ?? [0, 0, 0, 0];
  const [w, h] = sizeOf(el);
  const part = cut && crop ? { x: l * img.naturalWidth, y: t * img.naturalHeight, w: (1 - l - r) * img.naturalWidth, h: (1 - t - b) * img.naturalHeight } : { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  // The whole picture's size on paper, when only a part of it shows.
  const full = cut || !crop ? [w, h] : [w / (1 - l - r), h / (1 - t - b)];
  const scale = Math.min(1, Math.max(((full[0] / 72) * ppi) / part.w, ((full[1] / 72) * ppi) / part.h));
  if (scale > 0.98 && !(cut && crop) && !(cut && x.original)) return 0;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(part.w * scale));
  canvas.height = Math.max(1, Math.round(part.h * scale));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, part.x, part.y, part.w, part.h, 0, 0, canvas.width, canvas.height);
  const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
  let clear = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) { clear = true; break; }
  const made = [canvas.toDataURL('image/png'), ...(clear ? [] : [canvas.toDataURL('image/jpeg', quality)])].sort((p, q) => p.length - q.length)[0];
  const before = bytesOf(el.src) + (cut ? bytesOf(x.original ?? '') : 0);
  if (bytesOf(made) >= before) return 0;
  el.src = made;
  setObjectX(el, cut ? { crop: [], original: '', ...(x.original ? { key: '', keyNear: 0 } : {}) } : {});
  return before - bytesOf(made);
}

// ───────────────────────── cropping

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * The frame that crops a picture on the page: the whole picture pale, the part that stays bright, eight
 * handles; a drag inside moves the picture under the frame. Enter or a press elsewhere takes it (done(crop,
 * size, shift)), Esc leaves it. → { crop, finish, cancel }.
 */
export function cropFrame(view, el, done) {
  const x = objectX(el);
  const start = cutOf(x) ?? [0, 0, 0, 0];
  const [w0, h0] = [el.offsetWidth, el.offsetHeight];
  const full = [w0 / (1 - start[1] - start[3]), h0 / (1 - start[0] - start[2])];
  const stack = view.stack.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const z = view.zoom;
  const center = [((r.left + r.right) / 2 - stack.left) / z, ((r.top + r.bottom) / 2 - stack.top) / z];
  const box = document.createElement('div');
  box.className = 'crop-frame';
  box.tabIndex = -1;
  box.innerHTML = `<img class="crop-pale" alt="" draggable="false"><div class="crop-window"><div class="crop-bright"><img alt="" draggable="false"></div>${HANDLES.map((h) => `<span class="crop-handle" data-crop="${h}"></span>`).join('')}</div>`;
  for (const img of box.querySelectorAll('img')) { img.src = el.src; img.style.filter = el.style.filter.replace(/drop-shadow\([^)]*\)/g, ''); }
  // The frame's own corner is the whole picture's; it turns about the middle of the part that showed.
  const [ox, oy] = [start[3] * full[0] + w0 / 2, start[0] * full[1] + h0 / 2];
  Object.assign(box.style, { left: `${center[0] - ox}px`, top: `${center[1] - oy}px`, width: `${full[0]}px`, height: `${full[1]}px`, rotate: x.rotate ? `${x.rotate}deg` : '', transformOrigin: `${ox}px ${oy}px` });
  const flip = `${x.flipH ? -1 : 1} ${x.flipV ? -1 : 1}`;
  let cut = start.slice();
  // (A mirrored picture is cut on the side one sees.)
  const seen = () => { const [t, rr, b, l] = cut; return [x.flipV ? b : t, x.flipH ? l : rr, x.flipV ? t : b, x.flipH ? rr : l]; };
  const bright = box.querySelector('.crop-window');
  const inner = bright.querySelector('img');
  const pale = box.querySelector('.crop-pale');
  pale.style.scale = flip;
  inner.style.scale = flip;
  function paint() {
    const [t, rr, b, l] = seen();
    Object.assign(bright.style, { left: `${l * 100}%`, top: `${t * 100}%`, width: `${(1 - l - rr) * 100}%`, height: `${(1 - t - b) * 100}%` });
    Object.assign(inner.style, { width: `${full[0]}px`, height: `${full[1]}px`, left: `${-l * full[0]}px`, top: `${-t * full[1]}px` });
  }
  paint();
  view.stack.appendChild(box);
  view.frame.hidden = true;
  el.style.visibility = 'hidden';
  const angle = (-(x.rotate || 0) * Math.PI) / 180;
  const local = (dx, dy) => [(dx * Math.cos(angle) - dy * Math.sin(angle)) / z, (dx * Math.sin(angle) + dy * Math.cos(angle)) / z];
  let over = false;
  function leave() {
    over = true;
    box.remove();
    el.style.visibility = '';
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', outside, true);
    view.frame.hidden = !view.object;
    if (view.object) view.placeFrame();
  }
  function finish() {
    if (over) return;
    leave();
    if (cut.every((v, i) => Math.abs(v - start[i]) < 0.0005)) { done(null); return; }
    const size = [full[0] * (1 - cut[1] - cut[3]), full[1] * (1 - cut[0] - cut[2])];
    // Where the middle of the part that stays is, from the middle of the part that showed.
    const now = seen();
    const mid = [now[3] * full[0] + size[0] / 2 - ox, now[0] * full[1] + size[1] / 2 - oy];
    const turn = -angle;
    const shift = [mid[0] * Math.cos(turn) - mid[1] * Math.sin(turn) + (w0 - size[0]) / 2, mid[0] * Math.sin(turn) + mid[1] * Math.cos(turn) + (h0 - size[1]) / 2];
    done(cut.map((v) => round(v * 100)), size.map((v) => v * PX), shift.map((v) => v * PX));
  }
  function cancel() { if (!over) { leave(); done(null); } }
  const onKey = (e) => {
    if (e.key === 'Escape') cancel(); else if (e.key === 'Enter') finish(); else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const outside = (e) => { if (!box.contains(e.target)) finish(); };
  addEventListener('keydown', onKey, true);
  setTimeout(() => { if (!over) addEventListener('pointerdown', outside, true); }, 0);
  box.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const name = event.target.closest('[data-crop]')?.dataset.crop ?? (event.target.closest('.crop-window') ? 'move' : '');
    if (!name) return;
    const from = seen();
    const least = [8 / full[0], 8 / full[1]];
    const move = (e) => {
      const [dx, dy] = local(e.clientX - event.clientX, e.clientY - event.clientY);
      const [u, v] = [dx / full[0], dy / full[1]];
      const clamp = (n, hi) => Math.min(Math.max(0, n), Math.max(0, hi));
      const to = from.slice();
      if (name === 'move') {
        const [du, dv] = [Math.min(from[1], Math.max(-from[3], u)), Math.min(from[2], Math.max(-from[0], v))];
        to[3] += du; to[1] -= du; to[0] += dv; to[2] -= dv;
      } else {
        if (name.includes('w')) to[3] = clamp(from[3] + u, 1 - from[1] - least[0]);
        if (name.includes('e')) to[1] = clamp(from[1] - u, 1 - from[3] - least[0]);
        if (name.includes('n')) to[0] = clamp(from[0] + v, 1 - from[2] - least[1]);
        if (name.includes('s')) to[2] = clamp(from[2] - v, 1 - from[0] - least[1]);
      }
      const [t, rr, b, l] = to;
      cut = [x.flipV ? b : t, x.flipH ? l : rr, x.flipV ? t : b, x.flipH ? rr : l];
      paint();
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  box.focus({ preventScroll: true });
  return { box, finish, cancel };
}

/** Crops to `crop` (% top, right, bottom, left) as it stands now: the picture keeps its scale. */
export function setCrop(el, crop) {
  const before = cutOf(objectX(el)) ?? [0, 0, 0, 0];
  const [w, h] = sizeOf(el);
  const full = [w / (1 - before[1] - before[3]), h / (1 - before[0] - before[2])];
  const cut = cutOf({ crop }) ?? [0, 0, 0, 0];
  el.style.width = `${round(full[0] * (1 - cut[1] - cut[3]))}pt`;
  el.style.height = `${round(full[1] * (1 - cut[0] - cut[2]))}pt`;
  setObjectX(el, { crop });
}

/** The handle over an object that turns it (Shift: by steps of 15 degrees). */
export function dragTurn(event, view, el, done) {
  event.preventDefault();
  event.stopPropagation();
  const r = el.getBoundingClientRect();
  const [cx, cy] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
  const from = turnOf(el);
  const angle = (e) => (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
  const first = angle(event);
  let moved = false;
  const move = (e) => {
    moved = true;
    let to = from + angle(e) - first;
    if (e.shiftKey) to = Math.round(to / 15) * 15; else if (Math.abs(to - Math.round(to / 90) * 90) < 2) to = Math.round(to / 90) * 90;
    setObjectX(el, { rotate: Math.round(to * 10) / 10 });
    view.placeFrame();
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    document.documentElement.classList.remove('turning-object');
    if (moved) done();
  };
  document.documentElement.classList.add('turning-object');
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}
export { refreshLook };
