// Document operations used by menus, toolbar, inspector, shortcuts and AI. Each one is a
// single undoable store.change().
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { uid, deepClone, boundsOf, clamp } from '../core/util.js';
import { makeElement, makeSlide, cloneSlide, cloneElement, findElement, walkElements, layoutElements, makeTable, paragraph, textBody, textFromPlain, applyDeckTheme, isTextEmpty } from '../core/model.js';
import { setRunProps, setParaProps } from '../render/text.js';
import { applyLayout, getMaster, masterOf, BUILTIN_TYPE } from '../core/masters.js';   // package master

export const slide = () => store.slide;
export const sel = () => store.selected();

// ── slides ──
export function addSlide(layout, { after = store.slideId, select = true, master = null } = {}) {
  let id;
  store.change(t('cmd.newSlide'), (doc) => {
    const cur = doc.slides.find((s) => s.id === after);
    // package master: the new slide uses the master of the current slide (or the one picked) and, after
    // a title slide, the master's "Title and Content" layout
    const m = master ? getMaster(doc, master) : masterOf(doc, cur);
    const curL = cur && m?.layouts.find((l) => l.id === cur.layout);
    const next = layout || (curL ? (curL.type === 'title' ? (m.layouts.find((l) => l.type === 'obj')?.id || curL.id) : curL.id) : 'title-content');
    const s = makeSlide(doc, next, { master: m?.id });
    const idx = doc.slides.findIndex((x) => x.id === after);
    doc.slides.splice(idx + 1, 0, s);
    id = s.id;
  });
  if (select) store.goto(id);
  return id;
}

export function duplicateSlides(ids = store.slideSelection) {
  let last;
  store.change(t('cmd.duplicateSlide'), (doc) => {
    const order = doc.slides.filter((s) => ids.includes(s.id));
    const lastIdx = Math.max(...order.map((s) => doc.slides.indexOf(s)));
    const copies = order.map(cloneSlide);
    doc.slides.splice(lastIdx + 1, 0, ...copies);
    last = copies.at(-1)?.id;
  });
  if (last) store.goto(last);
}

export function deleteSlides(ids = store.slideSelection) {
  const doc = store.doc;
  if (ids.length >= doc.slides.length) { ids = ids.slice(0, doc.slides.length - 1); if (!ids.length) return false; }
  const firstIdx = Math.min(...ids.map((id) => doc.slides.findIndex((s) => s.id === id)));
  store.change(t('cmd.deleteSlide'), (d) => {
    d.slides = d.slides.filter((s) => !ids.includes(s.id));
    for (const sec of d.sections) if (ids.includes(sec.start)) {
      const next = d.slides[Math.min(firstIdx, d.slides.length - 1)];
      sec.start = next?.id;
    }
    d.sections = d.sections.filter((s, i, a) => s.start && a.findIndex((x) => x.start === s.start) === i);
  });
  const next = store.doc.slides[Math.min(firstIdx, store.doc.slides.length - 1)];
  store.goto(next.id);
  return true;
}

export function moveSlides(ids, toIndex) {
  store.change(t('cmd.moveUp'), (doc) => {
    const moving = doc.slides.filter((s) => ids.includes(s.id));
    const before = doc.slides.slice(0, toIndex).filter((s) => !ids.includes(s.id)).length;
    const rest = doc.slides.filter((s) => !ids.includes(s.id));
    rest.splice(before, 0, ...moving);
    doc.slides = rest;
  });
  store.emit('slide');
}

export function setSlideProp(fn, label = t('menu.slide'), ids = [store.slideId]) {
  store.change(label, (doc) => { for (const s of doc.slides) if (ids.includes(s.id)) fn(s, doc); });
}

export function toggleHidden(ids = store.slideSelection) {
  const doc = store.doc;
  const anyVisible = doc.slides.some((s) => ids.includes(s.id) && !s.hidden);
  setSlideProp((s) => { s.hidden = anyVisible; }, anyVisible ? t('cmd.hideSlide') : t('cmd.showSlide'), ids);
}

/** Change the layout: placeholders are re-created, text already typed is carried over by kind. */
export function setLayout(layout, ids = store.slideSelection, masterId = null, { reset = false } = {}) {
  // package master: placeholders come from the master's layout and are re-mapped by type (core/masters.js)
  if (store.doc?.masters) {
    store.change(reset ? t('cmd.resetSlide') : t('cmd.layout'), (doc) => {
      for (const s of doc.slides) {
        if (!ids.includes(s.id)) continue;
        const m = getMaster(doc, masterId || s.master);
        const want = reset ? s.layout : layout;
        const l = m.layouts.find((x) => x.id === want) || m.layouts.find((x) => x.type === BUILTIN_TYPE[want]) || m.layouts.find((x) => x.id === s.layout) || m.layouts[0];
        applyLayout(doc, s, m.id, l.id, { reset });
      }
    });
    return;
  }
  store.change(t('cmd.layout'), (doc) => {
    for (const s of doc.slides) {
      if (!ids.includes(s.id)) continue;
      const fresh = layoutElements(layout, doc.size, doc.theme);
      const old = s.elements.filter((e) => e.placeholder);
      const keep = s.elements.filter((e) => !e.placeholder || (e.type === 'image' && e.media) || (e.text && !isTextEmpty(e.text) && !fresh.some((f) => f.placeholder === e.placeholder)));
      for (const f of fresh) {
        const o = old.find((e) => e.placeholder === f.placeholder || (f.placeholder === 'body' && e.placeholder === 'body2'));
        if (o && o.text && !isTextEmpty(o.text)) { f.text.paragraphs = deepClone(o.text.paragraphs); }
        if (o && o.type === 'image' && o.media && f.type === 'image') { f.media = o.media; }
      }
      const used = new Set(fresh.map((f) => f.placeholder));
      s.elements = [...fresh, ...keep.filter((e) => !(e.placeholder && used.has(e.placeholder) && !(e.type === 'image' && e.media && fresh.find((f) => f.placeholder === e.placeholder)?.media)))];
      s.layout = layout;
    }
  });
}

export function resetSlide(ids = store.slideSelection) {
  if (store.doc?.masters) { setLayout(null, ids, null, { reset: true }); return; }   // package master: each slide back to its own layout
  const s = store.doc.slides.find((x) => x.id === ids[0]); if (s) setLayout(s.layout, ids);
}

export function addSection(name, at = store.slideId) {
  store.change(t('cmd.addSection'), (doc) => {
    if (!doc.sections.length && doc.slides[0].id !== at) doc.sections.push({ id: uid('sec'), name: t('msg.defaultSection'), start: doc.slides[0].id });
    doc.sections = doc.sections.filter((s) => s.start !== at);
    doc.sections.push({ id: uid('sec'), name: name || t('msg.newSection'), start: at });
  });
}

// ── elements ──
function center(w, h) { const d = store.doc; return { x: Math.round((d.size.w - w) / 2), y: Math.round((d.size.h - h) / 2) }; }

export function insertElement(el, { select = true, label } = {}) {
  store.change(label || t('btn.insert'), () => { slide().elements.push(el); });
  if (select) store.select([el.id]);
  return el;
}

// ── Set as Default Shape / Text Box / Line: the document keeps the look; new ones start with it ──
// what is the object's place, size, kind or content (not its look)
const LOOK_SKIP = new Set(['id', 'type', 'name', 'x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV', 'shape', 'adj', 'path', 'closed', 'placeholder', 'children',
  'locked', 'hidden', 'link', 'alt', 'connector', 'lineKind', 'text', 'media', 'crop', 'original', 'points', 'nodes']);
/** The look of an object: fill, line, effects …, and its text's box, first paragraph and first run settings. */
export function lookOf(el) {
  const out = {};
  for (const [k, v] of Object.entries(el)) if (!LOOK_SKIP.has(k)) out[k] = deepClone(v);
  if (el.text) {
    const { paragraphs, ...body } = el.text;
    const { runs, ...para } = paragraphs?.[0] || {};
    const { text: _t, ...run } = runs?.[0] || {};
    out.text = { body: deepClone(body), para: deepClone(para), run: deepClone(run) };
  }
  return out;
}
/** Puts a saved look on a new object (its text keeps its words). */
export function applyLook(el, look) {
  if (!look) return el;
  for (const [k, v] of Object.entries(look)) if (k !== 'text') el[k] = deepClone(v);
  if (look.text && el.text) {
    Object.assign(el.text, deepClone(look.text.body));
    for (const p of el.text.paragraphs || []) {
      Object.assign(p, deepClone(look.text.para));
      for (const r of p.runs || []) { const keep = r.text; Object.assign(r, deepClone(look.text.run)); r.text = keep; }
    }
  }
  return el;
}
const defaultLook = (kind) => store.doc?.settings?.defaults?.[kind] || null;
/** Format › Set as Default Shape / Text Box / Line (also on the right-click menu). */
export function setAsDefault(kind) {
  const el = sel()[0];
  if (!el) return;
  const look = lookOf(el);
  if (kind === 'line' && look.line) { delete look.line.head; delete look.line.tail; }   // arrow heads come with the kind of line drawn
  store.change(t(kind === 'shape' ? 'cmd.setDefaultShape' : kind === 'text' ? 'cmd.setDefaultText' : 'cmd.setDefaultLine'), (d) => {
    d.settings = d.settings || {};
    d.settings.defaults = { ...(d.settings.defaults || {}), [kind]: look };
  });
  import('./dialogs.js').then((m) => m.toast(t('msg.defaultSet')));
}

export function insertText(text = '') {
  const w = 480, h = 60, p = center(w, h);
  const el = makeElement('text', { ...p, w, h, name: t('cmd.textBox'), text: textBody([paragraph(text, {}, { size: 24, color: 'theme:text' })], { autofit: 'resize' }) });
  applyLook(el, defaultLook('text'));
  return insertElement(el, { label: t('cmd.textBox') });
}
export function insertShape(shape, opts = {}) {
  const w = opts.w || 240, h = opts.h || (['rightArrow', 'leftArrow', 'leftRightArrow', 'homePlate', 'chevron'].includes(shape) ? 120 : 240);
  const p = opts.x != null ? { x: opts.x, y: opts.y } : center(w, h);
  const el = makeElement('shape', { ...p, w, h, shape, name: shape });
  applyLook(el, defaultLook('shape'));
  return insertElement(el, { label: t('cmd.shape') });
}
export function insertLine(kind = 'line', opts = {}) {
  const p = opts.x != null ? opts : { ...center(300, 0), w: 300, h: 0 };
  const el = makeElement('line', { x: p.x, y: p.y, w: p.w ?? 300, h: p.h ?? 0, name: t('cmd.line'), lineKind: kind === 'elbow' || kind === 'curved' ? kind : 'straight' });
  applyLook(el, defaultLook('line'));
  if (el.line) { el.line.head = 'none'; el.line.tail = 'none'; }
  if (kind === 'arrow' || kind === 'elbow' || kind === 'curved') el.line.tail = 'triangle';
  if (kind === 'doubleArrow') { el.line.head = 'triangle'; el.line.tail = 'triangle'; }
  return insertElement(el, { label: t('cmd.line') });
}
export function insertImage(mediaId, natW, natH, { replace = null } = {}) {
  const d = store.doc;
  let w = natW || 640, h = natH || 480;
  const maxW = d.size.w * 0.8, maxH = d.size.h * 0.8;
  const k = Math.min(1, maxW / w, maxH / h);
  w = Math.round(w * k); h = Math.round(h * k);
  // an empty picture placeholder takes the picture
  const ph = replace || slide().elements.find((e) => e.type === 'image' && e.placeholder && !e.media && (store.selection.includes(e.id) || true));
  if (ph && ph.type === 'image' && !ph.media) {
    store.change(t('cmd.image'), () => {
      ph.media = mediaId;
      // crop to fill the placeholder box
      const ar = natW / natH, br = ph.w / ph.h;
      if (ar > br) { const keep = br / ar; ph.crop = { l: (1 - keep) / 2, r: (1 - keep) / 2, t: 0, b: 0 }; }
      else { const keep = ar / br; ph.crop = { t: (1 - keep) / 2, b: (1 - keep) / 2, l: 0, r: 0 }; }
    });
    store.select([ph.id]);
    return ph;
  }
  const el = makeElement('image', { ...center(w, h), w, h, media: mediaId, name: store.doc.media[mediaId]?.name || 'Picture', natW, natH });
  return insertElement(el, { label: t('cmd.image') });
}
export function insertMedia(mediaId, kind) {
  const w = kind === 'audio' ? 96 : 640, h = kind === 'audio' ? 96 : 360;
  const el = makeElement('media', { ...center(w, h), w, h, media: mediaId, kind, name: store.doc.media[mediaId]?.name || kind });
  insertElement(el, { label: t(kind === 'audio' ? 'cmd.audio' : 'cmd.video') });
  import('../media/mediaOps.js').then((m) => m.prepareMedia(el.id)).catch(() => {});   // natural size, poster frame
  return el;
}
export function insertTable(rows, cols) {
  const w = Math.min(store.doc.size.w - 120, cols * 180), h = rows * 44;
  const el = makeElement('table', { ...center(w, h), w, h, name: t('i.table'), ...makeTable(rows, cols, w, h) });
  return insertElement(el, { label: t('i.table') });
}
export function insertChart(chart) {
  const w = 720, h = 420;
  const el = makeElement('chart', { ...center(w, h), w, h, name: t('i.chart'), chart });
  return insertElement(el, { label: t('i.chart') });
}
export function insertIcon(name) {
  const el = makeElement('icon', { ...center(120, 120), w: 120, h: 120, icon: name, name });
  return insertElement(el, { label: t('cmd.icon') });
}

export function deleteSelection() {
  const ids = store.selection.filter((id) => !findElement(slide(), id)?.el.locked);
  if (!ids.length) return;
  store.change(t('cmd.delete'), () => {
    const s = slide();
    const touched = [];
    const rm = (list) => list.filter((e) => { if (ids.includes(e.id)) return false; if (e.type === 'group') { const n = e.children.length; e.children = rm(e.children); if (e.children.length !== n) touched.push(e.id); } return true; })
      // a group left empty goes; one left with a single object hands it back to the slide (as on ungroup)
      .flatMap((e) => (e.type !== 'group' || !touched.includes(e.id) ? [e] : e.children.length === 0 ? [] : e.children.length === 1 && !e.rot && !e.flipH && !e.flipV ? e.children : [e]));
    s.elements = rm(s.elements);
    fitGroupsOf(s, touched);
    s.animations = (s.animations || []).filter((a) => !ids.includes(a.target));
  });
  store.select([]);
}

export function duplicateSelection(offset = 20) {
  const els = sel();
  if (!els.length) return;
  const copies = els.map((e) => { const c = cloneElement(e); moveEl(c, offset, offset); delete c.placeholder; return c; });
  // a copy of an object inside a group stays in that group, right above the original
  store.change(t('cmd.duplicate'), () => {
    const s = slide();
    els.forEach((e, i) => {
      const f = findElement(s, e.id);
      if (f?.parent) { f.list.splice(f.list.indexOf(f.el) + 1, 0, copies[i]); fitGroupsOf(s, [copies[i].id]); } else s.elements.push(copies[i]);
    });
  });
  store.select(copies.map((c) => c.id));
}

/** Change the selected elements: fn(el) for each. mergeKey merges rapid edits (sliders). */
export function updateSel(label, fn, mergeKey) {
  const ids = [...store.selection];
  if (!ids.length) return;
  store.change(label, () => { for (const id of ids) { const f = findElement(slide(), id); if (f) applyTo(f.el, fn); } fitGroupsOf(slide(), ids); }, { mergeKey });
}
// what a group keeps for itself: its box and state; anything else (fill, line, text, effects of the
// objects …) is formatting, which applies to every object inside it
const GROUP_OWN = new Set(['id', 'type', 'children', 'x', 'y', 'w', 'h', 'rot', 'flipH', 'flipV', 'name', 'locked', 'hidden', 'alt', 'link', 'opacity', 'placeholder']);
function applyTo(el, fn) {
  if (el.type !== 'group') { fn(el); return; }
  const probe = deepClone(el);
  fn(probe);
  const changed = [...new Set([...Object.keys(el), ...Object.keys(probe)])].filter((k) => JSON.stringify(el[k]) !== JSON.stringify(probe[k]));
  if (changed.length && changed.every((k) => GROUP_OWN.has(k))) { fn(el); return; }
  if (changed.some((k) => GROUP_OWN.has(k) && k !== 'children')) fn(el);   // both kinds: the group's part on the group…
  for (const c of leavesOf(el)) fn(c);   // …and the formatting on its objects
}
/** The objects inside a group, nested groups opened (an object that is not a group: itself). */
export function leavesOf(el) {
  if (el?.type !== 'group') return el ? [el] : [];
  const out = [];
  walkElements(el.children, (c) => { if (c.type !== 'group') out.push(c); });
  return out;
}
export function updateEl(id, label, fn, mergeKey) {
  store.change(label, () => { const f = findElement(slide(), id); if (f) fn(f.el); fitGroupsOf(slide(), [id]); }, { mergeKey });
}

/** True when `id` is somewhere inside `group`. */
export function isInGroup(group, id) {
  let hit = false;
  if (group?.type === 'group') walkElements(group.children, (e) => { if (e.id === id) hit = true; });
  return hit;
}
/** The groups holding these objects take the box of their children again (innermost first),
 *  after an object inside a group was moved, resized, added or removed. Rotated or flipped groups
 *  keep their box (their children are in the group's own frame). */
export function fitGroupsOf(s, ids) {
  if (!s || !ids?.length) return;
  const chain = [];
  for (const id of ids) {
    for (let f = findElement(s, id); f?.parent; f = findElement(s, f.parent.id)) if (!chain.includes(f.parent)) chain.push(f.parent);
  }
  for (const g of chain) {
    if (g.rot || g.flipH || g.flipV || !g.children?.length) continue;
    const b = boundsOf(g.children);
    if (!Number.isFinite(b.x)) continue;
    Object.assign(g, { x: b.x, y: b.y, w: Math.max(1, b.w), h: Math.max(1, b.h) });
  }
}

export function zOrder(where) {
  const ids = store.selection;
  if (!ids.length) return;
  store.change(t(`cmd.${where}`), () => {
    const s = slide();
    // each list on its own: the slide, or the group an object inside a group belongs to
    const lists = new Set(ids.map((id) => findElement(s, id)?.list).filter(Boolean));
    for (const list of lists) {
      const picked = list.filter((e) => ids.includes(e.id));
      if (!picked.length) continue;
      if (where === 'front') list.splice(0, list.length, ...list.filter((e) => !ids.includes(e.id)), ...picked);
      else if (where === 'back') list.splice(0, list.length, ...picked, ...list.filter((e) => !ids.includes(e.id)));
      else if (where === 'forward') {
        for (let i = list.length - 2; i >= 0; i--) if (ids.includes(list[i].id) && !ids.includes(list[i + 1].id)) [list[i], list[i + 1]] = [list[i + 1], list[i]];
      } else if (where === 'backward') {
        for (let i = 1; i < list.length; i++) if (ids.includes(list[i].id) && !ids.includes(list[i - 1].id)) [list[i], list[i - 1]] = [list[i - 1], list[i]];
      }
    }
  });
}

/** Arrange › Align › Align to Slide / Align Selected Objects (text package toggles it). */
export const alignOpts = { toSlide: false };
export function align(how, toSlide = false) {
  const els = sel().filter((e) => !e.locked);
  if (!els.length) return;
  const ref = toSlide || alignOpts.toSlide || els.length === 1 ?{ x: 0, y: 0, w: store.doc.size.w, h: store.doc.size.h } : boundsOf(els);
  updateSel(t('cmd.align'), (e) => {
    if (e.locked) return;
    const b = boundsOf([e]);
    const dx = { l: ref.x - b.x, c: ref.x + ref.w / 2 - (b.x + b.w / 2), r: ref.x + ref.w - (b.x + b.w) }[how];
    const dy = { t: ref.y - b.y, m: ref.y + ref.h / 2 - (b.y + b.h / 2), b: ref.y + ref.h - (b.y + b.h) }[how];
    if (dx != null) moveEl(e, dx, 0);
    if (dy != null) moveEl(e, 0, dy);
  });
}
export function distribute(axis) {
  const els = sel().filter((e) => !e.locked);
  if (els.length < 3) return;
  const key = axis === 'h' ? 'x' : 'y', size = axis === 'h' ? 'w' : 'h';
  const sorted = [...els].sort((a, b) => a[key] - b[key]);
  const first = sorted[0], last = sorted.at(-1);
  const total = sorted.reduce((s, e) => s + e[size], 0);
  const gap = (last[key] + last[size] - first[key] - total) / (sorted.length - 1);
  const pos = new Map();
  let cur = first[key];
  for (const e of sorted) { pos.set(e.id, cur); cur += e[size] + gap; }
  updateSel(t('cmd.distribute'), (e) => { if (pos.has(e.id)) moveEl(e, key === 'x' ? pos.get(e.id) - e.x : 0, key === 'y' ? pos.get(e.id) - e.y : 0); });
}
export function moveEl(e, dx, dy) {
  e.x += dx; e.y += dy;
  if (e.type === 'group') walkElements(e.children, (c) => { c.x += dx; c.y += dy; });
}

export function group() {
  const els = sel();
  if (els.length < 2) return;
  // objects inside a group are grouped within it; objects from different places cannot be grouped
  const lists = new Set(els.map((e) => findElement(slide(), e.id)?.list));
  if (lists.size !== 1) { import('./dialogs.js').then((m) => m.toast(t('msg.groupSameLevel'))); return; }
  const b = boundsOf(els);
  const g = makeElement('group', { x: b.x, y: b.y, w: b.w, h: b.h, name: t('cmd.group') });
  const ids = els.map((e) => e.id);
  store.change(t('cmd.group'), () => {
    const s = slide();
    const list = findElement(s, ids[0]).list;
    const idx = Math.max(...ids.map((id) => list.findIndex((e) => e.id === id)));
    g.children = list.filter((e) => ids.includes(e.id));
    const rest = list.filter((e) => !ids.includes(e.id));
    rest.splice(Math.max(0, idx - g.children.length + 1), 0, g);
    list.splice(0, list.length, ...rest);
    fitGroupsOf(s, [g.id]);
  });
  store.select([g.id]);
}
/** Groups taken apart on each slide, newest first, for Regroup: { slide, group (without children), ids, anims }. */
const ungrouped = [];
const norm360 = (a) => ((a % 360) + 360) % 360;
/** A group's rotation and flips handed to one of its objects (as drawn: rotate, then flip), or back. */
function frameChild(g, c, inverse) {
  const cx = g.x + g.w / 2, cy = g.y + g.h / 2;
  let px = c.x + c.w / 2, py = c.y + c.h / 2;
  const r = ((inverse ? -1 : 1) * (g.rot || 0) * Math.PI) / 180;
  const mirror = () => { if (g.flipH) px = 2 * cx - px; if (g.flipV) py = 2 * cy - py; };
  const turn = () => { const dx = px - cx, dy = py - cy; px = cx + dx * Math.cos(r) - dy * Math.sin(r); py = cy + dx * Math.sin(r) + dy * Math.cos(r); };
  if (inverse) { turn(); mirror(); } else { mirror(); turn(); }
  moveEl(c, px - c.w / 2 - c.x, py - c.h / 2 - c.y);
  const one = !!g.flipH !== !!g.flipV;   // one mirror turns the object's own rotation the other way
  if (g.flipH) c.flipH = !c.flipH;
  if (g.flipV) c.flipV = !c.flipV;
  const own = c.rot || 0;
  c.rot = norm360(inverse ? (one ? (g.rot || 0) - own : own - (g.rot || 0)) : (one ? -own : own) + (g.rot || 0)) || 0;
}
export function ungroup() {
  const groups = sel().filter((e) => e.type === 'group');
  if (!groups.length) return;
  const ids = [];
  store.change(t('cmd.ungroup'), () => {
    const s = slide();
    for (const g0 of groups) {
      const f = findElement(s, g0.id);
      if (!f) continue;
      const g = f.el, list = f.list, i = list.indexOf(g);
      if (g.rot || g.flipH || g.flipV) for (const c of g.children) frameChild(g, c, false);
      list.splice(i, 1, ...g.children);
      const kids = g.children.map((c) => c.id);
      ids.push(...kids);
      const anims = [];
      for (const a of s.animations || []) if (a.target === g.id) { a.target = kids[0]; anims.push(a.id); }
      const { children: _c, ...own } = deepClone(g);
      ungrouped.unshift({ slide: s.id, group: own, ids: kids, anims });
      if (ungrouped.length > 50) ungrouped.length = 50;
      fitGroupsOf(s, kids);
    }
  });
  store.select(ids);
}
/** The ungrouped set Regroup would put back: one the selection touches, all of it still on one level. */
export function regroupTarget() {
  const s = slide();
  if (!s || !store.selection.length) return null;
  return ungrouped.find((u) => u.slide === s.id && u.ids.some((id) => store.selection.includes(id))
    && u.ids.filter((id) => findElement(s, id)).length >= 2
    && new Set(u.ids.map((id) => findElement(s, id)?.list).filter(Boolean)).size === 1
    && !findElement(s, u.group.id)) || null;
}
/** Regroup: the group last taken apart (that the selection is part of) comes back with its name,
 *  rotation, flips and animations; objects deleted since are left out. */
export function regroup() {
  const u = regroupTarget();
  if (!u) return;
  store.change(t('cmd.regroup'), () => {
    const s = slide();
    const live = u.ids.filter((id) => findElement(s, id));
    const list = findElement(s, live[0]).list;
    const idx = Math.max(...live.map((id) => list.findIndex((e) => e.id === id)));
    const kids = list.filter((e) => live.includes(e.id));
    const g = { ...deepClone(u.group), children: kids };
    if (g.rot || g.flipH || g.flipV) for (const c of kids) frameChild(g, c, true);
    else { const b = boundsOf(kids); Object.assign(g, { x: b.x, y: b.y, w: b.w, h: b.h }); }
    const rest = list.filter((e) => !live.includes(e.id));
    rest.splice(Math.max(0, idx - kids.length + 1), 0, g);
    list.splice(0, list.length, ...rest);
    for (const a of s.animations || []) if (u.anims.includes(a.id)) a.target = g.id;
    fitGroupsOf(s, [g.id]);
  });
  ungrouped.splice(ungrouped.indexOf(u), 1);
  store.select([u.group.id]);
}

export function rotateSel(deg) { updateSel(t('i.rotation'), (e) => { e.rot = (((e.rot || 0) + deg) % 360 + 360) % 360; }); }
export function flipSel(axis) { updateSel(t(axis === 'h' ? 'cmd.flipH' : 'cmd.flipV'), (e) => { if (axis === 'h') e.flipH = !e.flipH; else e.flipV = !e.flipV; }); }
export function lockSel(v) { updateSel(t(v ? 'cmd.lock' : 'cmd.unlock'), (e) => { e.locked = v; }); }

/** Text formatting on whole elements (the canvas handles the in-text selection itself). */
export function formatText(props, label = t('i.text')) {
  updateSel(label, (e) => {
    const apply = (tb) => tb && setRunProps(tb, props);
    if (e.text) apply(e.text);
    if (e.type === 'table') for (const r of e.rows) for (const c of r.cells) apply(c.text);
    if (e.type === 'group') walkElements(e.children, (c) => c.text && apply(c.text));
  }, `fmt-${Object.keys(props).join()}`);
}
export function formatPara(props, label = t('i.text')) {
  updateSel(label, (e) => {
    if (e.text) setParaProps(e.text, props);
    if (e.type === 'table') for (const r of e.rows) for (const c of r.cells) c.text && setParaProps(c.text, props);
  }, `para-${Object.keys(props).join()}`);
}
export function indentSel(delta) {
  updateSel(t(delta > 0 ? 'cmd.indent' : 'cmd.outdent'), (e) => { if (e.text) for (const p of e.text.paragraphs) p.level = clamp((p.level || 0) + delta, 0, 8); });
}

export function setDeckTheme(id) { store.change(t('i.theme'), (doc) => applyDeckTheme(doc, id)); store.emit('slide'); }

// ── clipboard (elements as JSON; slides too) ──
let _clip = null;
export function copySel() {
  const els = sel();
  if (!els.length) return false;
  const media = {};
  for (const e of els) walkElements([e], (x) => { if (x.media) media[x.media] = store.media.get(x.media); if (x.fill?.media) media[x.fill.media] = store.media.get(x.fill.media); });
  _clip = { kind: 'elements', els: deepClone(els), media, theme: store.doc.theme.id, themeObj: deepClone(store.doc.theme) };   // themeObj: package textmore (Keep Source Formatting)
  publishClip(els.map(textOfEl).filter(Boolean).join('\n'), els.some((e) => e.type !== 'text') ? els : null);
  return true;
}
const textOfEl = (e) => (e.text ? e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n') : '');
export function cutSel() { if (copySel()) deleteSelection(); }
export function copySlides(ids = store.slideSelection) {
  const slides = store.doc.slides.filter((s) => ids.includes(s.id));
  const media = {};
  for (const s of slides) walkElements(s.elements, (x) => { if (x.media) media[x.media] = store.media.get(x.media); });
  _clip = { kind: 'slides', slides: deepClone(slides), media, themeObj: deepClone(store.doc.theme), docId: store.doc.id };   // themeObj / docId: package textmore
  publishClip(slides.map((sl) => sl.elements.map(textOfEl).filter(Boolean).join('\n')).join('\n\n'));
}
/** The system clipboard gets the copied text (for other programs) and a marker of this copy, so a later paste
 *  tells whether the system clipboard still holds it or something newer copied in another program
 *  (user report 2026-12-05: text / pictures copied elsewhere did not paste once the app had its own copy). */
function publishClip(text, pictureOf = null) {
  _clip.id = uid('clip');
  _clip.sysText = text;
  const marker = `<meta name="msm-clip" content="${_clip.id}">`;
  const escaped = text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `${marker}<pre>${escaped}</pre>`;
  try {
    const parts = { 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) };
    // Shapes, pictures, tables and charts go to the other functions (and programs) as a picture of them:
    // a PNG at twice the size, and HTML with it at its own size, which documents take.
    if (pictureOf) {
      const picture = import('../textmore/paste.js').then((m) => m.picturePng(pictureOf));
      parts['image/png'] = picture.then(({ bytes }) => new Blob([bytes], { type: 'image/png' }));
      parts['text/html'] = picture.then(({ bytes, b }) => new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Blob([`${marker}<img src="${reader.result}" width="${Math.round(b.w)}" height="${Math.round(b.h)}" alt="${escaped}">`], { type: 'text/html' }));
        reader.readAsDataURL(new Blob([bytes], { type: 'image/png' }));
      }));
    }
    const item = new ClipboardItem(parts);
    navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(text).catch(() => {}));
  } catch { try { navigator.clipboard?.writeText(text).catch(() => {}); } catch { /* */ } }
}
/** Whether what the system clipboard holds (`sys`: { html, text, files }) is the app's own last copy.
 *  An unreadable (empty) system clipboard counts as ours. */
export function clipIsCurrent(sys) {
  if (!_clip) return false;
  if (!sys || (!sys.html && !sys.text && !sys.files?.length)) return true;
  const m = /<meta name="msm-clip" content="([^"]+)"/.exec(sys.html || '');
  if (m) return m[1] === _clip.id;
  if (sys.files?.length) return false;
  return _clip.sysText != null && String(sys.text || '').replace(/\r\n/g, '\n') === _clip.sysText;
}
/** package textmore: the app clipboard (Paste Options / Paste Special). */
export function getClip() { return _clip; }
export function hasClip() { return !!_clip; }
/** Puts elements that are not on a slide on the app clipboard (package cliplib: Copy from the image library). */
export function setElementClip(els, media = {}) { _clip = { kind: 'elements', els: deepClone(els), media, theme: store.doc?.theme.id }; publishClip(els.map(textOfEl).filter(Boolean).join('\n')); }
function adoptMedia(media) {
  for (const [id, m] of Object.entries(media || {})) {
    if (!m || store.media.has(id)) continue;
    store.media.set(id, m);
    store.doc.media[id] = { mime: m.mime, name: m.name };
  }
}
export async function paste() {
  if (_clip?.kind === 'elements') {
    adoptMedia(_clip.media);
    const copies = _clip.els.map((e) => { const c = cloneElement(e); c.x += 20; c.y += 20; delete c.placeholder; return c; });
    _clip.els = copies.map((c) => deepClone(c));
    store.change(t('cmd.paste'), () => slide().elements.push(...copies));
    store.select(copies.map((c) => c.id));
    return true;
  }
  if (_clip?.kind === 'slides') {
    adoptMedia(_clip.media);
    let last;
    store.change(t('cmd.paste'), (doc) => {
      const idx = doc.slides.findIndex((s) => s.id === store.slideId);
      const copies = _clip.slides.map(cloneSlide);
      doc.slides.splice(idx + 1, 0, ...copies);
      last = copies.at(-1).id;
    });
    store.goto(last);
    return true;
  }
  // plain text from the system clipboard → a text box
  try {
    const txt = await navigator.clipboard.readText();
    if (txt) { insertText(txt); return true; }
  } catch { /* no permission */ }
  return false;
}

let _style = null;
export function copyStyle() {
  const e = sel()[0];
  if (!e) return;
  const r0 = e.text?.paragraphs?.[0]?.runs?.[0];
  _style = { fill: deepClone(e.fill), line: deepClone(e.line), shadow: deepClone(e.shadow), opacity: e.opacity, run: r0 ? { ...r0, text: undefined } : null };
}
export function pasteStyle() {
  if (!_style) return;
  updateSel(t('cmd.pasteStyle'), (e) => {
    if (_style.fill && e.fill !== undefined) e.fill = deepClone(_style.fill);
    if (_style.line && e.line !== undefined) e.line = deepClone(_style.line);
    e.shadow = deepClone(_style.shadow);
    e.opacity = _style.opacity;
    if (_style.run && e.text) { const { text, ...props } = _style.run; setRunProps(e.text, props); }
  });
}

export function addComment(text, author) {
  const s = slide();
  const target = sel()[0];
  store.change(t('cmd.comment'), () => {
    s.comments.push({ id: uid('c'), author: author || 'Me', text, time: new Date().toISOString(), x: target ? target.x + target.w : 40, y: target ? target.y : 40 });
  });
}

/** Insert slides built from {title, bullets[], notes} items (AI, outline import). */
export function insertOutlineSlides(items, { replaceDoc = false } = {}) {
  let lastId;
  store.change(t('cmd.importOutline'), (doc) => {
    const made = items.map((it, i) => {
      const layout = it.layout || (i === 0 && replaceDoc ? 'title' : it.bullets?.length ? 'title-content' : 'title-only');
      const s = makeSlide(doc, layout);
      const title = s.elements.find((e) => e.placeholder === 'title');
      if (title) title.text.paragraphs[0].runs[0].text = it.title || '';
      const sub = s.elements.find((e) => e.placeholder === 'subtitle');
      if (sub && it.subtitle) sub.text.paragraphs[0].runs[0].text = it.subtitle;
      const body = s.elements.find((e) => e.placeholder === 'body');
      if (body && it.bullets?.length) {
        const proto = body.text.paragraphs[0];
        body.text.paragraphs = it.bullets.map((b) => {
          const lv = typeof b === 'object' ? b.level || 0 : (/^\s+/.exec(b)?.[0].length || 0) >= 2 ? 1 : 0;
          const txt = typeof b === 'object' ? b.text : String(b).trim();
          return { ...deepClone(proto), level: lv, runs: [{ ...proto.runs[0], text: txt }] };
        });
      }
      if (sub && !it.subtitle && it.bullets?.length && layout === 'title') sub.text.paragraphs[0].runs[0].text = it.bullets.join(' · ');
      s.notes = it.notes || '';
      return s;
    });
    if (replaceDoc) doc.slides = made;
    else {
      const idx = doc.slides.findIndex((s) => s.id === store.slideId);
      doc.slides.splice(idx + 1, 0, ...made);
    }
    lastId = (replaceDoc ? made[0] : made.at(-1))?.id;
  });
  if (lastId) store.goto(lastId);
}

/** Parse outline text: '# title' / unindented line = slide title, '-'/'*'/indented = bullet. */
export function parseOutline(text) {
  const items = [];
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/.exec(raw);
    const h = /^#{1,3}\s+(.*)$/.exec(raw);
    if (h || (!m && !/^\s/.test(raw))) { cur = { title: (h ? h[1] : raw).trim(), bullets: [] }; items.push(cur); continue; }
    if (!cur) { cur = { title: '', bullets: [] }; items.push(cur); }
    const txt = m ? m[3] : raw.trim();
    const lv = Math.min(4, Math.floor((m ? m[1] : /^\s*/.exec(raw)[0]).replace(/\t/g, '  ').length / 2));
    cur.bullets.push({ text: txt, level: lv });
  }
  return items;
}

export function insertDiagram(kind, items) {
  const d = store.doc;
  const accentKeys = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  const n = Math.max(1, items.length);
  const children = [];
  const W = d.size.w * 0.8, H = d.size.h * 0.55, X0 = (d.size.w - W) / 2, Y0 = d.size.h * 0.3;
  const box = (x, y, w, h, txt, i, shape = 'roundRect') => makeElement('shape', { x, y, w, h, shape, name: txt, fill: { type: 'solid', color: `theme:${accentKeys[i % 6]}` }, text: textBody([paragraph(txt, { align: 'center' }, { color: '#ffffff', size: 18, b: true })], { vAlign: 'middle', autofit: 'shrink' }) });
  if (kind === 'process') {
    const gap = 40, w = (W - gap * (n - 1)) / n, h = Math.min(140, H);
    items.forEach((txt, i) => {
      children.push(box(X0 + i * (w + gap), Y0 + (H - h) / 2, w, h, txt, i));
      if (i < n - 1) children.push(makeElement('shape', { shape: 'rightArrow', x: X0 + i * (w + gap) + w + 6, y: Y0 + H / 2 - 14, w: gap - 12, h: 28, fill: { type: 'solid', color: '#9ca3af' }, text: null }));
    });
  } else if (kind === 'cycle') {
    const r = Math.min(W, H) / 2 - 50, cx = d.size.w / 2, cy = Y0 + H / 2, bw = 170, bh = 80;
    items.forEach((txt, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      children.push(box(cx + r * Math.cos(a) - bw / 2, cy + r * Math.sin(a) - bh / 2, bw, bh, txt, i, 'ellipse'));
    });
    children.unshift(makeElement('shape', { shape: 'circularArrow', x: cx - r, y: cy - r, w: r * 2, h: r * 2, fill: { type: 'solid', color: '#cbd5e155' }, text: null }));
  } else if (kind === 'hierarchy') {
    const top = items[0] || '', rest = items.slice(1);
    const bw = 200, bh = 70;
    children.push(box(d.size.w / 2 - bw / 2, Y0, bw, bh, top, 0));
    const m = Math.max(1, rest.length), gap = 24, w = Math.min(200, (W - gap * (m - 1)) / m);
    rest.forEach((txt, i) => {
      const x = d.size.w / 2 - (m * w + (m - 1) * gap) / 2 + i * (w + gap);
      children.push(makeElement('line', { lineKind: 'elbow', x: d.size.w / 2, y: Y0 + bh, w: x + w / 2 - d.size.w / 2, h: 90, line: { color: '#9ca3af', width: 2, dash: 'solid', head: 'none', tail: 'none' } }));
      children.push(box(x, Y0 + bh + 90, w, bh, txt, i + 1));
    });
    for (const c of children) if (c.type === 'line' && c.w < 0) { c.x += c.w; c.w = -c.w; c.flipH = true; }
  } else if (kind === 'pyramid') {
    const h = H / n;
    items.forEach((txt, i) => {
      const w = W * (0.35 + 0.65 * ((i + 1) / n));
      children.push(box(d.size.w / 2 - w / 2, Y0 + i * h, w, h - 6, txt, i, i === 0 ? 'triangle' : 'trapezoid'));
    });
  } else if (kind === 'matrix') {
    const w = W / 2 - 8, h = H / 2 - 8;
    items.slice(0, 4).forEach((txt, i) => children.push(box(X0 + (i % 2) * (w + 16), Y0 + Math.floor(i / 2) * (h + 16), w, h, txt, i)));
  } else if (kind === 'timeline') {
    children.push(makeElement('line', { x: X0, y: Y0 + H / 2, w: W, h: 0, line: { color: '#9ca3af', width: 4, dash: 'solid', head: 'none', tail: 'triangle' } }));
    const step = W / n;
    items.forEach((txt, i) => {
      const x = X0 + step * i + step / 2;
      children.push(makeElement('shape', { shape: 'ellipse', x: x - 12, y: Y0 + H / 2 - 12, w: 24, h: 24, fill: { type: 'solid', color: `theme:${accentKeys[i % 6]}` }, text: null }));
      children.push(makeElement('text', { x: x - step / 2 + 6, y: i % 2 ? Y0 + H / 2 + 24 : Y0 + H / 2 - 84, w: step - 12, h: 60, text: textBody([paragraph(txt, { align: 'center' }, { size: 16, b: true, color: 'theme:text' })], { vAlign: i % 2 ? 'top' : 'bottom' }) }));
    });
  } else if (kind === 'venn') {
    const r = Math.min(H, W / (n + 1)) * 0.6;
    items.slice(0, 3).forEach((txt, i) => {
      const cx = d.size.w / 2 + (i - (Math.min(3, n) - 1) / 2) * r * 0.9;
      const e = box(cx - r, Y0 + H / 2 - r, r * 2, r * 2, txt, i, 'ellipse');
      e.opacity = 0.75;
      children.push(e);
    });
  } else { // list
    const h = Math.min(70, (H - 10 * (n - 1)) / n);
    items.forEach((txt, i) => {
      children.push(makeElement('shape', { shape: 'rect', x: X0, y: Y0 + i * (h + 10), w: 14, h, fill: { type: 'solid', color: `theme:${accentKeys[i % 6]}` }, text: null }));
      const b = box(X0 + 20, Y0 + i * (h + 10), W - 20, h, txt, i, 'rect');
      b.fill = { type: 'solid', color: '#94a3b822' };
      b.text.paragraphs[0].align = 'left';
      b.text.paragraphs[0].runs[0].color = 'theme:text';
      children.push(b);
    });
  }
  const bb = boundsOf(children);
  const g = makeElement('group', { ...bb, name: `Diagram ${kind}`, children });
  return insertElement(g, { label: t('cmd.diagram') });
}
