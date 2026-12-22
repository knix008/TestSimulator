// Undo / redo by snapshots of the whole document: always correct whatever an operator changed. The text of a snapshot holds pictures and long lists of
// numbers by name only; the lists are kept in typed arrays, each version as what differs from the next (blockstore.js), so that a step costs what it changed.
import { BlockStore, LONG, listOfMap, mapOfList, squares } from './blockstore.js';
import { deserialize, serialize } from './doc.js';
import { lateOf, storeLate, withName } from './latepictures.js';
import { keepLinked } from './libraries.js';
import { encodePNGDataUrl } from './paint.js';

// Pictures are megabytes of text that rarely change. Snapshots hold them once, by reference, or 64 steps of undo would hold
// 64 copies of every image.
const IMAGE_DATA = /"(dataUrl|data)":"([^"\\]{2000,})"/g;
const IMAGE_NAME = /"(dataUrl|data)":"@pool:(\d+)"/g;
const LIST_NAME = /"@(list|map):(\d+)"/g;
const PIXELS_NAME = /"@pixels:(\d+)"/g;
// What simulations reckoned is never changed, only made anew: steps share it.
const BAKED = new Set(['cloth', 'transform', 'points']);
const BAKED_NAME = /"@baked:(\d+)"/g;
const PAINT_NAME = '"@paint"';
/** What the lists of all steps together may take; the oldest steps go when it is more. */
const ROOM = 768 * 1024 * 1024;
// Which objects are selected and which is active are kept beside the text: a step that changes only them (push(…, { selection: true })) needs no new text.
// It is taken only when nothing went through touch() since the last snapshot other than selecting (ops.js: doc._edits).
const SELECTED = '"selected":"@selected"';
const ACTIVE = '"activeId":"@active"';
const selectionOf = (doc) => ({ selected: Array.isArray(doc.selected) ? [...doc.selected] : [], activeId: doc.activeId ?? null });
const sameSelection = (a, b) => Boolean(a && b) && a.activeId === b.activeId && a.selected.length === b.selected.length && a.selected.every((id, i) => id === b.selected[i]);
const withSelection = (text, sel) => (sel ? text.replace(SELECTED, () => `"selected":${JSON.stringify(sel.selected)}`).replace(ACTIVE, () => `"activeId":${JSON.stringify(sel.activeId)}`) : text);

export class History {
  constructor(limit = 64, room = ROOM) {
    this.limit = limit;
    this.room = room;
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
    this.pool = new Map();
    this.poolIds = [];
    this.encode = encodePNGDataUrl; // how pixels become the file of a picture
    this.forget();
  }

  forget() {
    this.store = new BlockStore();
    this.known = new WeakMap(); // which version a list of the document is
    this.baked = new Map(); // what simulations reckoned, by the number a step knows it by
    this.bakedIds = new WeakMap();
    this.places = new Map(); // where the long lists of the document are: place → { holder, key, id, map }
  }

  pack(text) {
    return text.replace(IMAGE_DATA, (_, key, data) => {
      let id = this.pool.get(data);
      if (id == null) { id = this.poolIds.length; this.pool.set(data, id); this.poolIds.push(data); }
      return `"${key}":"@pool:${id}"`;
    });
  }

  /** The text of a file for a step. */
  unpack(text, paint = undefined, sel = null) {
    const whole = withSelection(text, sel).replace(BAKED_NAME, (_, id) => JSON.stringify(this.baked.get(Number(id)))).replace(LIST_NAME, (_, kind, id) => { const list = this.store.read(Number(id)); return JSON.stringify(kind === 'map' ? mapOfList(list) : list); });
    return this.pictures(whole.replace(PIXELS_NAME, (_, id) => JSON.stringify(this.fileOf(Number(id))))).replace(`"paint":${PAINT_NAME}`, () => `"paint":${paint}`);
  }
  fileOf(id) { const { width, height, data } = this.store.turn(id); return this.encode({ width, height, rgba: new Uint8ClampedArray(data) }); }
  pictures(text) { return text.replace(IMAGE_NAME, (_, key, id) => `"${key}":"${this.poolIds[Number(id)]}"`); }

  /**
   * The document as a step keeps it. `stroke`: { data, verts }: only the lists that are others than before can have changed, and of the vertices of the mesh
   * `data` only those at `verts`.
   */
  snapshot(doc, stroke = null) {
    const { store, known } = this;
    const before = this.places;
    const places = new Map();
    const count = new Map();
    let owner = '';
    let verts = 0;
    let paint;
    const pixels = new Set();
    const baked = new Set();
    const sel = selectionOf(doc);
    const held = [doc.selected, doc.activeId];
    doc.selected = '@selected';
    doc.activeId = '@active';
    let text;
    try { text = serialize(doc, (holder, key, value) => {
      if (value === null || typeof value !== 'object') return value;
      if (key === 'cache' && holder.id && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'particles').map(([k, v]) => [k, v && BAKED.has(k) ? `@baked:${this.bakedOf(v, baked)}` : v]));
      if (!Array.isArray(value)) {
        if (holder === doc && key === 'paint') { paint = JSON.stringify(value); return '@paint'; }
        if (value.id && value.data) owner = value.id;
        const late = lateOf(value);
        if (late) return withName(value, `@pixels:${this.pixelsOf(value, late, pixels)}`);
        if (key !== 'w' || typeof holder.name !== 'string' || verts < LONG) return value;
      } else {
        if (key === 'verts') verts = value.length;
        if (value.length < LONG) return value;
      }
      const map = !Array.isArray(value);
      const nth = `${owner}/${key}`;
      const place = `${nth}/${count.get(nth) ?? 0}`;
      count.set(nth, (count.get(nth) ?? 0) + 1);
      let id = stroke ? known.get(value) : undefined;
      const moved = stroke && holder === stroke.data && key === 'verts' && stroke.verts ? stroke.verts : null;
      if (id == null || moved || !store.nodes.has(id)) {
        const list = map ? listOfMap(value, verts) : value;
        const was = known.get(value) ?? before.get(place)?.id ?? null;
        id = list && store.put(list, was, id != null ? moved : null);
        if (id == null) return value;
        known.set(value, id);
      }
      places.set(place, { holder, key, id, map });
      return `@${map ? 'map' : 'list'}:${id}`;
    }); } finally { [doc.selected, doc.activeId] = held; }
    this.places = places;
    this.edits = doc._edits;
    return { text: this.pack(text), paint, lists: [...new Set([...[...places.values()].map((at) => at.id), ...pixels])], baked: [...baked], sel };
  }

  bakedOf(value, used) {
    let id = this.bakedIds.get(value);
    if (id == null || !this.baked.has(id)) { id = this.nextBaked = (this.nextBaked ?? 0) + 1; this.bakedIds.set(value, id); this.baked.set(id, value); }
    used.add(id);
    return id;
  }

  /** The version the pixels of a late picture are. */
  pixelsOf(holder, late, used) {
    const was = late.step?.store === this.store && this.store.nodes.has(late.step.id) ? late.step.id : null;
    const where = was != null && late.dirty ? squares(late.width, late.height, late.dirty) : null;
    const id = was != null && late.dirty && !late.dirty.length ? was : this.store.putPixels({ width: late.width, height: late.height, rgba: late.pixels.rgba }, was, where);
    late.step = { store: this.store, id };
    late.dirty = [];
    late.pixels.step = { store: this.store, id, name: late.pixels.src };
    used.add(id);
    return id;
  }

  /** Every step there is. */
  *all() { for (const e of [this.current, ...this.undoStack, ...this.redoStack]) if (e) { yield e; if (e.joined) yield e.joined; } }

  /** Lets go of lists and pictures no step holds any more, and of the oldest steps when all of them take too much. */
  tidy() {
    const sweep = () => { const used = new Set(); for (const e of this.all()) for (const id of e.lists) used.add(id); this.store.prune(used); const held = new Set(); for (const e of this.all()) for (const id of e.baked ?? []) held.add(id); for (const id of this.baked.keys()) if (!held.has(id)) this.baked.delete(id); };
    sweep();
    while (this.undoStack.length > 1 && this.store.bytes > this.room) { this.undoStack.shift(); sweep(); }
  }

  /** The document as it is now: the state undo returns to. */
  reset(doc, label = 'Original') {
    this.undoStack = [];
    this.redoStack = [];
    this.pool.clear();
    this.poolIds = [];
    this.forget();
    this.current = { label, ...this.snapshot(doc) };
  }

  /** Records that an edit happened. No-op when nothing really changed. */
  push(doc, label, stroke = null) {
    // Linked blocks are as their library has them: a change to one is taken back before it can be kept.
    if (doc.libraries?.length && !stroke?.selection) keepLinked(doc, () => (this.current ? deserialize(this.textNow()) : null));
    if (stroke?.selection && this.current && doc._edits === this.edits) {
      const sel = selectionOf(doc);
      if (sameSelection(sel, this.current.sel)) return false;
      const { text, paint, lists, baked } = this.current;
      const gone = this.redoStack.length > 0 || this.undoStack.length >= this.limit;
      this.undoStack.push(this.current);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.current = { label, text, paint, lists, baked, sel };
      this.redoStack = [];
      if (gone) this.tidy();
      return true;
    }
    const made = this.snapshot(doc, stroke);
    if (this.current?.text === made.text && sameSelection(this.current.sel, made.sel)) { this.current.paint = made.paint; return false; }
    if (this.current) this.undoStack.push(this.current);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.current = { label, ...made };
    this.redoStack = [];
    this.tidy();
    return true;
  }

  /** Records an edit as part of the step before it (extrude, then move: one undo takes both back). The state between them is kept for split(). */
  join(doc) {
    const first = this.current;
    const between = first && { label: first.label, text: first.text, paint: first.paint, lists: first.lists, baked: first.baked, sel: first.sel };
    if (!this.push(doc, first?.label)) { if (first) first.joined = between; return; }
    if (first) { this.undoStack.pop(); this.current.joined = between; }
  }

  /** Back to the state between the two halves of a joined step; returns the file text, or null when the step is not joined. */
  split() {
    if (!this.current?.joined) return null;
    this.current = this.current.joined;
    return this.textNow();
  }

  /**
   * Folds a change that is no step of its own (the selection, the current frame) into the state undo returns to.
   * Without it, re-running an operator from that state ("Adjust Last Operation") would find nothing selected.
   */
  amend(doc, stroke = null) {
    if (!this.current) return;
    if (stroke?.selection && doc._edits === this.edits) this.current.sel = selectionOf(doc);
    else Object.assign(this.current, this.snapshot(doc, stroke));
  }

  get canUndo() { return this.undoStack.length > 0; }

  get canRedo() { return this.redoStack.length > 0; }

  /** Makes another step the current one, without a look at the document. */
  back() { if (!this.undoStack.length) return false; this.redoStack.push(this.current); this.current = this.undoStack.pop(); return true; }
  forth() { if (!this.redoStack.length) return false; this.undoStack.push(this.current); this.current = this.redoStack.pop(); return true; }

  textNow() { return this.unpack(this.current.text, this.current.paint, this.current.sel); }

  /** Steps back; returns the file text to load, or null. */
  undo() { return this.back() ? this.textNow() : null; }

  redo() { return this.forth() ? this.textNow() : null; }

  /** Labels oldest → newest, with the current position (Edit › Undo History). */
  entries() {
    return {
      items: [...this.undoStack.map((e) => e.label), this.current?.label, ...[...this.redoStack].reverse().map((e) => e.label)].filter(Boolean),
      index: this.undoStack.length,
    };
  }

  /** Goes to a position of entries() and says whether it was another one. */
  go(index) {
    let moved = false;
    while (this.undoStack.length > index && this.back()) moved = true;
    while (this.undoStack.length < index && this.forth()) moved = true;
    return moved;
  }

  /** Jumps to a position of entries(); returns the file text. */
  jump(index) { return this.go(index) ? this.textNow() : null; }

  /**
   * The document of the current step, ready for use, made past the text: the long lists that are the same as in the document before are taken over from it,
   * of the others all items that are the same. `trust`: that document's lists are what they were when it was recorded; otherwise each is compared first.
   * `pictures`: the decoded ones by id; those that were painted on are brought to the step at once. `encode`: makes the file of pixels.
   */
  document({ trust = false, pictures = {} } = {}) {
    const { store, known } = this;
    const live = new Map();
    for (const at of this.places.values()) {
      const list = at.holder[at.key];
      if (list && known.get(list) === at.id && store.nodes.has(at.id) && (trust || at.map || store.is(list, at.id))) live.set(at.id, { list, at });
    }
    const before = this.places;
    const places = new Map();
    const count = new Map();
    let owner = '';
    const late = [];
    const made = (id, place, map) => {
      const own = live.get(id);
      if (own && !map) return own.list;
      const near = before.get(place);
      const from = near && !map ? live.get(near.id) : null;
      const list = (from && store.readFrom(from.list, near.id, id)?.list) ?? store.read(id);
      return map ? mapOfList(list) : list;
    };
    const fill = (holder) => {
      if (!Array.isArray(holder) && holder.id && holder.data) owner = holder.id;
      for (const key of Array.isArray(holder) ? holder.keys() : Object.keys(holder)) {
        const value = holder[key];
        if (typeof value === 'object') { if (value) fill(value); continue; }
        if (typeof value === 'string' && value.startsWith('@baked:') && BAKED.has(key)) { holder[key] = this.baked.get(Number(value.slice(7))); continue; }
        const pixels = key === 'dataUrl' && typeof value === 'string' && value.startsWith('@pixels:') ? Number(value.slice(8)) : null;
        if (pixels !== null) { late.push({ holder, id: pixels }); continue; }
        const name = typeof value === 'string' && value[0] === '@' ? /^@(list|map):(\d+)$/.exec(value) : null;
        if (!name) continue;
        const map = name[1] === 'map';
        const id = Number(name[2]);
        const nth = `${owner}/${key}`;
        const place = `${nth}/${count.get(nth) ?? 0}`;
        count.set(nth, (count.get(nth) ?? 0) + 1);
        holder[key] = made(id, place, map);
        known.set(holder[key], id);
        places.set(place, { holder, key, id, map });
      }
    };
    const doc = deserialize(withSelection(this.pictures(this.current.text), this.current.sel).replace(`"paint":${PAINT_NAME}`, () => `"paint":${this.current.paint}`), fill);
    this.places = places;
    this.edits = doc._edits;
    for (const { holder, id } of late) this.showPixels(doc, holder, id, pictures);
    return doc;
  }

  /** The pixels of a step in a picture of its document, and in the decoded one that shows it. */
  showPixels(doc, holder, id, pictures) {
    const { width, height } = this.store.turn(id);
    let pixels = null;
    for (const image of doc.images) {
      const entry = pictures[image.id];
      if (!entry) continue;
      if (image === holder) pixels = entry;
      else { const tile = image.tiles?.find((t) => t === holder); const layer = image.layers?.find((l) => l === holder); pixels = (tile && entry.tiles?.[tile.number]) ?? (layer && entry.layers?.[layer.id]) ?? pixels; }
      if (pixels) { entry.version = (entry.version ?? 0) + 1; break; }
    }
    const fits = pixels && !pixels.data && pixels.rgba.length === width * height * 4;
    // Which step the decoded pixels are at is known as long as the name they go by is the one they were stored under.
    const from = fits && pixels.step?.store === this.store && pixels.step.name === pixels.src && this.store.nodes.has(pixels.step.id) ? pixels.step.id : null;
    const own = fits ? pixels : { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
    this.store.layPixels(own.rgba, id, from);
    Object.assign(own, { width, height });
    storeLate(holder, own, this.encode, []);
    const late = lateOf(holder);
    late.step = { store: this.store, id };
    own.step = { store: this.store, id, name: own.src };
  }
}
