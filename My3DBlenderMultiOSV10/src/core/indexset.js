// A set of small whole numbers that is quick to fill, to ask and to empty: the numbers in the order they came, and where each one stands. For
// the vertices and triangles a brush touches, many thousands at every dab.
export class IndexSet {
  constructor(size = 1024) {
    this.list = new Int32Array(Math.max(16, size));
    this.at = new Int32Array(Math.max(16, size)); // where a number stands in the list, counted from 1; 0: not in it
    this.size = 0;
  }

  room(n) {
    if (n <= this.at.length) return;
    const size = Math.max(n, Math.ceil(this.at.length * 1.5));
    for (const key of ['list', 'at']) { const b = new Int32Array(size); b.set(this[key]); this[key] = b; }
  }

  has(x) { return x < this.at.length && this.at[x] > 0; }

  /** Whether it was not there yet. */
  add(x) {
    if (x >= this.at.length) this.room(x + 1);
    if (this.at[x]) return false;
    this.list[this.size++] = x;
    this.at[x] = this.size;
    return true;
  }

  addAll(items) {
    if (items instanceof IndexSet) { const { list, size } = items; for (let i = 0; i < size; i++) this.add(list[i]); } else for (const x of items) this.add(x);
    return this;
  }

  /** Everything below a number. */
  fill(n) {
    this.room(n);
    this.clear();
    for (let i = 0; i < n; i++) { this.list[i] = i; this.at[i] = i + 1; }
    this.size = n;
    return this;
  }

  delete(x) {
    if (!this.has(x)) return false;
    const i = this.at[x] - 1;
    const last = this.list[--this.size];
    this.list[i] = last;
    this.at[last] = i + 1;
    this.at[x] = 0;
    return true;
  }

  clear() {
    const { list, at, size } = this;
    if (size * 4 > at.length) at.fill(0); else for (let i = 0; i < size; i++) at[list[i]] = 0;
    this.size = 0;
  }

  /** The numbers as they came, good until the set changes. */
  items() { return this.list.subarray(0, this.size); }

  /** The numbers from the least to the greatest, in a list of their own. */
  sorted() {
    const { at, size } = this;
    if (size * 12 < at.length) return this.list.slice(0, size).sort();
    const out = new Int32Array(size);
    let n = 0;
    for (let x = 0; n < size; x++) if (at[x]) out[n++] = x;
    return out;
  }

  [Symbol.iterator]() { return this.items()[Symbol.iterator](); }
}
