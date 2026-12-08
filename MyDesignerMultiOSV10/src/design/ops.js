// Changes to the selected elements of a page: line up, spread out, order, group, copy, flip, lock,
// and a whole design scaled to another size. Each takes the page (or design) and ids and changes it
// in place; the caller draws again and makes the undo step.
import { bounds, unionBounds, moveBy, groupOf, ungroup, clone, uid, syncLineBox, walk } from './model.js';
import { textHeight } from './textlayout.js';
import { curvedHeight } from './render.js';

const pick = (page, ids) => ids.map((id) => page.elements.find((el) => el.id === id)).filter(Boolean);

/** Lines up the elements: left | center | right | top | middle | bottom. One element lines up with the page. */
export function align(page, ids, how, pageSize) {
  const els = pick(page, ids).filter((el) => !el.locked);
  if (!els.length) return 0;
  const ref = els.length === 1 ? { x: 0, y: 0, w: pageSize.width, h: pageSize.height } : unionBounds(els);
  for (const el of els) {
    const b = bounds(el);
    let dx = 0;
    let dy = 0;
    if (how === 'left') dx = ref.x - b.x;
    if (how === 'center') dx = ref.x + ref.w / 2 - (b.x + b.w / 2);
    if (how === 'right') dx = ref.x + ref.w - (b.x + b.w);
    if (how === 'top') dy = ref.y - b.y;
    if (how === 'middle') dy = ref.y + ref.h / 2 - (b.y + b.h / 2);
    if (how === 'bottom') dy = ref.y + ref.h - (b.y + b.h);
    moveBy(el, dx, dy);
  }
  return els.length;
}

/** Spreads three or more elements out evenly: 'h' (across) or 'v' (down). */
export function distribute(page, ids, dir) {
  const els = pick(page, ids).filter((el) => !el.locked);
  if (els.length < 3) return 0;
  const key = dir === 'h' ? 'x' : 'y';
  const size = dir === 'h' ? 'w' : 'h';
  const items = els.map((el) => ({ el, b: bounds(el) })).sort((a, b) => a.b[key] - b.b[key]);
  const start = items[0].b[key];
  const end = Math.max(...items.map((i) => i.b[key] + i.b[size]));
  const gap = (end - start - items.reduce((s, i) => s + i.b[size], 0)) / (items.length - 1);
  let at = start;
  for (const { el, b } of items) {
    moveBy(el, dir === 'h' ? at - b.x : 0, dir === 'v' ? at - b.y : 0);
    at += b[size] + gap;
  }
  return els.length;
}

/** Order on the page: front | back | forward | backward. */
export function order(page, ids, how) {
  const list = page.elements;
  const chosen = new Set(ids);
  if (how === 'front' || how === 'back') {
    const moving = list.filter((el) => chosen.has(el.id));
    const rest = list.filter((el) => !chosen.has(el.id));
    page.elements = how === 'front' ? [...rest, ...moving] : [...moving, ...rest];
    return moving.length;
  }
  let n = 0;
  if (how === 'forward') {
    for (let i = list.length - 2; i >= 0; i -= 1) if (chosen.has(list[i].id) && !chosen.has(list[i + 1].id)) { [list[i], list[i + 1]] = [list[i + 1], list[i]]; n += 1; }
  } else {
    for (let i = 1; i < list.length; i += 1) if (chosen.has(list[i].id) && !chosen.has(list[i - 1].id)) { [list[i], list[i - 1]] = [list[i - 1], list[i]]; n += 1; }
  }
  return n;
}

/** Puts the elements in a group (where the topmost was); returns the group's id. */
export function group(page, ids) {
  const els = pick(page, ids);
  if (els.length < 2) return null;
  const g = groupOf(els);
  const top = Math.max(...els.map((el) => page.elements.indexOf(el)));
  const chosen = new Set(ids);
  const before = page.elements.slice(0, top + 1).filter((el) => !chosen.has(el.id));
  const after = page.elements.slice(top + 1);
  page.elements = [...before, g, ...after];
  return g.id;
}

/** Takes groups apart; returns the ids of what was in them (and the other ids). */
export function ungroupAll(page, ids) {
  const out = [];
  for (const id of ids) {
    const i = page.elements.findIndex((el) => el.id === id);
    if (i < 0) continue;
    const el = page.elements[i];
    if (el.type !== 'group') { out.push(id); continue; }
    const children = ungroup(el);
    page.elements.splice(i, 1, ...children);
    out.push(...children.map((c) => c.id));
  }
  return out;
}

/** A copy of an element with new ids (its group's children too). */
export function copyOf(el) {
  const c = clone(el);
  c.id = uid('e');
  if (c.type === 'group') walk(c.children, (child) => { child.id = uid('e'); });
  return c;
}

/** Copies the elements just above themselves, moved by `offset`; returns the new ids. */
export function duplicate(page, ids, offset = 20) {
  const els = pick(page, ids);
  if (!els.length) return [];
  const copies = els.map((el) => { const c = copyOf(el); c.locked = false; moveBy(c, offset, offset); return c; });
  const top = Math.max(...els.map((el) => page.elements.indexOf(el)));
  page.elements.splice(top + 1, 0, ...copies);
  return copies.map((c) => c.id);
}

export function remove(page, ids) {
  const chosen = new Set(ids);
  const before = page.elements.length;
  page.elements = page.elements.filter((el) => !chosen.has(el.id) || el.locked);
  return before - page.elements.length;
}

/** Flips across ('x': left-right) or down ('y'). A line swaps its ends. */
export function flip(page, ids, axis) {
  const els = pick(page, ids).filter((el) => !el.locked);
  const box = unionBounds(els);
  for (const el of els) {
    if (el.type === 'line') {
      if (axis === 'x') { el.x1 = box.x * 2 + box.w - el.x1; el.x2 = box.x * 2 + box.w - el.x2; } else { el.y1 = box.y * 2 + box.h - el.y1; el.y2 = box.y * 2 + box.h - el.y2; }
      syncLineBox(el);
      continue;
    }
    if (els.length > 1) {
      const b = bounds(el);
      if (axis === 'x') moveBy(el, box.x * 2 + box.w - (b.x + b.w) - b.x, 0); else moveBy(el, 0, box.y * 2 + box.h - (b.y + b.h) - b.y);
    }
    if (axis === 'x') el.flipX = !el.flipX; else el.flipY = !el.flipY;
    if (el.rot) el.rot = (360 - el.rot) % 360;
  }
  return els.length;
}

/** Locks or unlocks (toggles when `value` is undefined); returns the new state. */
export function lock(page, ids, value) {
  const els = pick(page, ids);
  const next = value ?? !els.every((el) => el.locked);
  for (const el of els) el.locked = next;
  return next;
}

/** Moves the elements by (dx, dy) (the arrow keys). */
export function nudge(page, ids, dx, dy) {
  const els = pick(page, ids).filter((el) => !el.locked);
  for (const el of els) moveBy(el, dx, dy);
  return els.length;
}

/** Elements pasted onto a page: new ids; moved so they do not sit exactly on themselves, kept on the page. */
export function paste(page, elements, pageSize, at = null) {
  const copies = elements.map(copyOf);
  const box = unionBounds(copies);
  if (box) {
    let dx = 0;
    let dy = 0;
    if (at) { dx = at.x - (box.x + box.w / 2); dy = at.y - (box.y + box.h / 2); } else {
      const same = page.elements.some((el) => copies.some((c) => Math.abs(el.x - c.x) < 1 && Math.abs(el.y - c.y) < 1 && el.type === c.type));
      if (same) { dx = 20; dy = 20; }
    }
    // Keep at least a part on the page.
    if (box.x + dx > pageSize.width - 20) dx = pageSize.width - box.w - box.x;
    if (box.y + dy > pageSize.height - 20) dy = pageSize.height - box.h - box.y;
    if (box.x + box.w + dx < 20) dx = -box.x;
    if (box.y + box.h + dy < 20) dy = -box.y;
    for (const c of copies) moveBy(c, dx, dy);
  }
  page.elements.push(...copies);
  return copies.map((c) => c.id);
}

/** Copies one element's look onto others (paint format): colours, font, effects, not the content. */
const STYLE_KEYS = ['font', 'size', 'color', 'bold', 'italic', 'underline', 'strike', 'align', 'lineHeight', 'letterSpacing', 'case', 'effect', 'fill', 'stroke', 'strokeWidth', 'dash', 'radius', 'opacity', 'shadow', 'filter', 'adjust', 'startCap', 'endCap', 'headerFill', 'headerColor', 'altFill', 'colors'];
export function copyStyle(from, targets) {
  let n = 0;
  for (const el of targets) {
    if (el.locked || el === from) continue;
    for (const key of STYLE_KEYS) if (key in from && key in el) el[key] = clone(from[key]);
    if ('shadow' in from && !('shadow' in el)) el.shadow = clone(from.shadow);
    if (el.type === 'text') el.h = el.curve ? curvedHeight(el) : textHeight(el);
    n += 1;
  }
  return n;
}

/**
 * The design scaled to a new page size (the resize command). Every page's elements scale by the
 * smaller ratio and are centred; text sizes, line widths and corner radii follow.
 */
export function resizeDesign(design, width, height) {
  const sx = width / design.width;
  const sy = height / design.height;
  const s = Math.min(sx, sy);
  const ox = (width - design.width * s) / 2;
  const oy = (height - design.height * s) / 2;
  const scaleEl = (el) => {
    if (el.type === 'line') {
      Object.assign(el, { x1: ox + el.x1 * s, y1: oy + el.y1 * s, x2: ox + el.x2 * s, y2: oy + el.y2 * s, strokeWidth: el.strokeWidth * s });
      syncLineBox(el);
      return;
    }
    Object.assign(el, { x: ox + el.x * s, y: oy + el.y * s, w: el.w * s, h: el.h * s });
    for (const key of ['size', 'strokeWidth', 'radius', 'pad']) if (typeof el[key] === 'number') el[key] *= s;
    if (el.shadow) el.shadow = { ...el.shadow, x: (el.shadow.x ?? 0) * s, y: (el.shadow.y ?? 0) * s, blur: (el.shadow.blur ?? 0) * s };
  };
  for (const page of design.pages) {
    for (const el of page.elements) scaleEl(el);
    // A picture that filled the old page fills the new one.
    for (const el of page.elements) {
      if ((el.type === 'image' || el.type === 'frame') && Math.abs(el.w - design.width * s) < 2 && Math.abs(el.h - design.height * s) < 2) {
        Object.assign(el, { x: 0, y: 0, w: width, h: height });
      }
    }
  }
  design.width = width;
  design.height = height;
  return design;
}
