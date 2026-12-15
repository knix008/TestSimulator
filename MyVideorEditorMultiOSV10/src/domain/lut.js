// Colour look-up tables from a file (.cube, .3dl): read, brought to 33 steps a side and kept in the
// project as text, so a project moves to another computer with its looks. Pure.

export const LUT_SIDE = 33;

function each(n, f) {
  const out = new Float32Array(n ** 3 * 3);
  for (let b = 0, i = 0; b < n; b += 1) for (let g = 0; g < n; g += 1) for (let r = 0; r < n; r += 1, i += 3) out.set(f(r / (n - 1), g / (n - 1), b / (n - 1)), i);
  return out;
}

/** Text of a .cube or .3dl file → { title, size, values } (red changes fastest, 0 … 1). */
export function parseLut(text, name = '') {
  const rows = String(text).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const numbers = (l) => l.split(/[\s,]+/).map(Number);
  if (/\.3dl$/i.test(name) || !rows.some((l) => /^LUT_[13]D_SIZE/i.test(l))) {
    const data = rows.map(numbers).filter((r) => r.length >= 3 && r.every(Number.isFinite));
    if (data[0]?.length > 3) data.shift(); // the grid's own steps
    const size = Math.round(Math.cbrt(data.length));
    if (size < 2 || size ** 3 !== data.length) throw new Error('lut');
    let most = 1;
    for (const r of data) most = Math.max(most, r[0], r[1], r[2]);
    const top = most <= 1 ? 1 : 2 ** Math.ceil(Math.log2(most + 1)) - 1;
    const values = new Float32Array(size ** 3 * 3);
    // Blue changes fastest here.
    data.forEach((r, i) => values.set(r.slice(0, 3).map((v) => v / top), ((i % size) * size * size + (Math.floor(i / size) % size) * size + Math.floor(i / size / size)) * 3));
    return { title: '', size, values };
  }
  const value = (key) => rows.find((l) => new RegExp(`^${key}\\b`, 'i').test(l))?.replace(/^\S+\s*/, '') ?? '';
  const low = value('DOMAIN_MIN') ? numbers(value('DOMAIN_MIN')) : [0, 0, 0];
  const high = value('DOMAIN_MAX') ? numbers(value('DOMAIN_MAX')) : [1, 1, 1];
  const place = (v, c) => (v - low[c]) / (high[c] - low[c] || 1);
  const title = value('TITLE').replace(/^"|"$/g, '');
  const data = rows.filter((l) => /^[-+.\d]/.test(l)).map(numbers);
  const flat = Number(value('LUT_1D_SIZE'));
  const size = Number(value('LUT_3D_SIZE')) || 0;
  if (flat > 1 && !size) {
    if (data.length !== flat) throw new Error('lut');
    const curve = (v, c) => { const at = Math.min(1, Math.max(0, place(v, c))) * (flat - 1); const i = Math.min(flat - 2, Math.floor(at)); return data[i][c] + (data[i + 1][c] - data[i][c]) * (at - i); };
    return { title, size: LUT_SIDE, values: each(LUT_SIDE, (r, g, b) => [curve(r, 0), curve(g, 1), curve(b, 2)]) };
  }
  if (size < 2 || size > 129 || data.length !== size ** 3) throw new Error('lut');
  const values = new Float32Array(size ** 3 * 3);
  data.forEach((r, i) => values.set(r.slice(0, 3), i * 3));
  const table = { title, size, values };
  if (low.some(Boolean) || high.some((v) => v !== 1)) return { title, size: LUT_SIDE, values: each(LUT_SIDE, (...rgb) => lookUp(table, ...rgb.map(place))) };
  return table;
}

/** The colour a table gives for (r, g, b), 0 … 1. */
export function lookUp({ size, values }, r, g, b) {
  const at = [r, g, b].map((v) => Math.min(1, Math.max(0, v)) * (size - 1));
  const i = at.map((v) => Math.min(size - 2, Math.floor(v)));
  const f = at.map((v, c) => v - i[c]);
  const out = [0, 0, 0];
  for (let k = 0; k < 8; k += 1) {
    const [dr, dg, db] = [k & 1, (k >> 1) & 1, k >> 2];
    const w = (dr ? f[0] : 1 - f[0]) * (dg ? f[1] : 1 - f[1]) * (db ? f[2] : 1 - f[2]);
    const p = ((i[2] + db) * size * size + (i[1] + dg) * size + i[0] + dr) * 3;
    for (let c = 0; c < 3; c += 1) out[c] += values[p + c] * w;
  }
  return out;
}

/** A table as kept in a project: { id, name, data } (33 steps a side, 3 bytes a colour, base64). */
export function packLut(table, { id, name }) {
  const values = table.size === LUT_SIDE ? table.values : each(LUT_SIDE, (r, g, b) => lookUp(table, r, g, b));
  const bytes = Uint8Array.from(values, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  let text = '';
  for (let i = 0; i < bytes.length; i += 8190) text += btoa(String.fromCharCode(...bytes.subarray(i, i + 8190)));
  return { id, name, data: text };
}

/** Base64 → bytes (null when it is not a whole table). */
export function unpackLut(data) {
  if (typeof data !== 'string' || data.length !== LUT_SIDE ** 3 * 4 || !/^[A-Za-z0-9+/]+$/.test(data)) return null;
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

export function normalizeLuts(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter((l) => l && typeof l.id === 'string' && !seen.has(l.id) && unpackLut(l.data) && seen.add(l.id)).slice(0, 40).map((l) => ({ id: l.id, name: String(l.name ?? '').slice(0, 80) || l.id, data: l.data }));
}
