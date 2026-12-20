// Key configurations: the changes a user made to the keys of operators (`keys`, { operator: key }, '' taking a key away) together with the shortcuts of
// their own (`items`), as a set that is named, chosen, written to a file and read from one. A file is data: nothing in it is run, and every row is checked.
//
//   item = { id, op, key, props, where, on }    props: only those that are not as the operator has them; where: the editor it works in, '' everywhere
import { applyKeymap, defaultKey, normalizeCombo } from './keymap.js';
import { allOps, defaultsOf, getOp } from './ops.js';

export const KEY_FORMAT = 'my3d.keymap';
const MOST_ROWS = 4000;
const NAMED = new Set(['Space', 'Left', 'Right', 'Up', 'Down', 'Esc', 'Tab', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ContextMenu', 'Pause', 'ScrollLock']);
/** Settings a file may not give: they name files or hold text that something else would run. */
const CLOSED = /^(filepath|directory|filename|files|folder|url|target|body|text|code|script|expression|value|command)$/i;
const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A key as it is kept, or null for what is no key. */
export function keyOf(text) {
  if (typeof text !== 'string' || text.length > 40) return null;
  const parts = text.split('+').map((p) => p.trim()).filter(Boolean);
  if (/(^|\+)\s*\+\s*$/.test(text)) parts.push('+');
  const last = normalizeCombo(parts.pop() ?? '');
  if (!parts.every((p) => /^(ctrl|cmd|alt|shift)$/i.test(p))) return null;
  const key = normalizeCombo(text);
  const good = last.length === 1 ? /\S/.test(last) : NAMED.has(last) || /^F([1-9]|1\d|2[0-4])$/.test(last) || /^Num \S$/.test(last);
  return good ? key : null;
}

const settle = (set) => (Array.isArray(set?.items) ? { keys: { ...set.keys }, items: structuredClone(set.items) } : { keys: { ...set }, items: [] });
export const configNow = (settings) => settle({ keys: settings.keymap ?? {}, items: settings.keyItems ?? [] });
const bare = ({ keys, items }) => [Object.entries(keys).sort(([a], [b]) => (a < b ? -1 : 1)), items.map(({ op, key, props, where, on }) => [op, key, props ?? {}, where ?? '', on !== false])];
export const isPlainConfig = (settings) => !Object.keys(settings.keymap ?? {}).length && !settings.keyItems?.length;
/** The name of the configuration in use; '' when the keys are none of them as it is kept. */
export const activeConfig = (settings) => Object.keys(settings.keymaps ?? {}).find((n) => same(bare(settle(settings.keymaps[n])), bare(configNow(settings)))) ?? '';

export function useConfig(settings, name) {
  const set = name ? settings.keymaps?.[name] : {};
  if (!set) return false;
  const { keys, items } = settle(set);
  settings.keymap = keys;
  settings.keyItems = items;
  applyKeymap(keys);
  return true;
}
const goodName = (name) => { const n = String(name ?? '').trim().slice(0, 60); return n && n !== '__proto__' ? n : null; };
export function keepConfig(settings, name, set = configNow(settings)) {
  const n = goodName(name);
  if (!n) return null;
  (settings.keymaps ??= {})[n] = settle(set);
  return n;
}
/** Takes a configuration away; the one in use goes back to the keys of the program. */
export function dropConfig(settings, name) {
  if (!name || !Object.hasOwn(settings.keymaps ?? {}, name)) return false;
  const used = activeConfig(settings) === name;
  delete settings.keymaps[name];
  if (used) useConfig(settings, '');
  return true;
}

// ─────────────── shortcuts of one's own

/** The settings that differ from what the operator has by itself. */
export function ownProps(op, props = {}) {
  const was = defaultsOf(op);
  return Object.fromEntries(Object.entries(props).filter(([k, v]) => op.props.some((p) => p.name === k) && !same(v, was[k])));
}
export function addItem(settings, { op, key, props = {}, where = '' }) {
  const known = getOp(op);
  const combo = keyOf(key);
  if (!known || !combo) return null;
  const items = (settings.keyItems ??= []);
  const item = { id: 1 + items.reduce((n, x) => Math.max(n, x.id), 0), op, key: combo, props: ownProps(known, props), where, on: true };
  items.push(item);
  return item;
}
export function removeItem(settings, id) {
  const left = (settings.keyItems ?? []).filter((x) => x.id !== id);
  if (left.length === (settings.keyItems?.length ?? 0)) return false;
  settings.keyItems = left;
  return true;
}
/** Gives one operator its own key back. */
export function restoreKey(settings, op) {
  if (settings.keymap?.[op] === undefined) return false;
  delete settings.keymap[op];
  applyKeymap(settings.keymap);
  return true;
}
export const groupOf = (op) => op.split('.')[0];
/** Gives the keys of a group of operators back ('mesh'), or all of them; shortcuts of one's own there go. Returns how many rows were undone. */
export function restoreKeys(settings, group = '') {
  const hit = (op) => !group || groupOf(op) === group;
  const keys = Object.keys(settings.keymap ?? {}).filter(hit);
  for (const op of keys) delete settings.keymap[op];
  const kept = (settings.keyItems ?? []).filter((x) => !hit(x.op));
  const n = keys.length + (settings.keyItems?.length ?? 0) - kept.length;
  settings.keyItems = kept;
  applyKeymap(settings.keymap ?? {});
  return n;
}
/** The shortcut that answers to a key in an editor: one that belongs to it comes before one that works everywhere. */
export function itemFor(items, combo, where, canRun) {
  if (!combo || !items?.length) return null;
  const hits = items.filter((x) => x.on !== false && x.key === combo && (!x.where || x.where === where));
  return hits.sort((a, b) => Number(Boolean(b.where)) - Number(Boolean(a.where))).find((x) => canRun(x.op)) ?? null;
}

/**
 * Keys that more than one thing answers to, of which at least one is the user's: [{ key, wins, others: [{ op, where, own }] }]. The program's own keys
 * are shared between modes on purpose and are not told.
 */
export function keyClashes(settings) {
  const keys = settings.keymap ?? {};
  const rows = [
    ...(settings.keyItems ?? []).filter((x) => x.on !== false).map((x) => ({ op: x.op, key: x.key, where: x.where ?? '', own: 2 })),
    ...Object.entries(keys).filter(([op, key]) => key && getOp(op)).map(([op, key]) => ({ op, key: normalizeCombo(key), where: '', own: 1 })),
    ...allOps().filter((op) => keys[op.id] === undefined && defaultKey(op.id)).map((op) => ({ op: op.id, key: normalizeCombo(defaultKey(op.id)), where: '', own: 0 })),
  ];
  const byKey = new Map();
  for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
  const out = [];
  for (const [key, list] of byKey) {
    const strong = list.filter((r) => r.own).sort((a, b) => b.own - a.own || Number(Boolean(b.where)) - Number(Boolean(a.where)));
    const seen = new Set();
    for (const r of strong) {
      const others = list.filter((x) => x !== r && !seen.has(x) && (!x.where || !r.where || x.where === r.where));
      seen.add(r);
      if (others.length) out.push({ key, wins: { op: r.op, where: r.where, own: r.own }, others: others.map(({ op, where, own }) => ({ op, where, own })) });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ─────────────── files

/** A configuration as the text of a file. `all`: the keys of every operator are written down, not the changed ones alone. */
export function writeConfig(settings, name, all = false) {
  const { keys, items } = configNow(settings);
  const every = all ? Object.fromEntries(allOps().map((op) => [op.id, keys[op.id] ?? defaultKey(op.id)]).filter(([id, key]) => key || keys[id] !== undefined)) : keys;
  return JSON.stringify({ format: KEY_FORMAT, version: 1, name, keys: every, items: items.map(({ id, ...x }) => x) }, null, 1);
}

const kinds = { number: Number.isFinite, int: Number.isInteger, bool: (v) => typeof v === 'boolean', string: (v) => typeof v === 'string' && v.length <= 200 };
const vector = (n) => (v) => Array.isArray(v) && v.length >= n && v.length <= 4 && v.every(Number.isFinite);
function fits(p, v) {
  if (p.type === 'enum') return (p.options ?? []).some((o) => (Array.isArray(o) ? o[0] : o) === v);
  if (p.type === 'flags') return Array.isArray(v) && v.every((x) => p.options.includes(x));
  if (p.type === 'vec2') return vector(2)(v);
  if (p.type === 'vec3' || p.type === 'color') return vector(3)(v);
  return Boolean(kinds[p.type]?.(v)) && !(Number.isFinite(p.min) && v < p.min) && !(Number.isFinite(p.max) && v > p.max);
}

/**
 * Reads the text of a file: { name, keys, items, left }. `left`: the rows left out, [{ row, en, ko }]. Throws when it is no such file. `places`: the
 * editors there are.
 */
export function readConfig(text, { name = '', places = [] } = {}) {
  const broken = (why) => new Error(`This is not a key configuration file (${why})`);
  if (text.length > 4e6) throw broken('too large');
  let data;
  try { data = JSON.parse(text.replace(/^\ufeff/, '')); } catch { throw broken('no JSON'); }
  if (!plain(data) || data.format !== KEY_FORMAT) throw broken('another format');
  if (!(data.version <= 1)) throw new Error('This key configuration was written by a newer version');
  const out = { name: goodName(data.name) ?? goodName(name) ?? 'Keymap', keys: {}, items: [], left: [] };
  const leave = (row, en, ko) => { out.left.push({ row: String(row).slice(0, 120), en, ko }); };
  for (const [op, key] of Object.entries(plain(data.keys) ? data.keys : {}).slice(0, MOST_ROWS)) {
    if (!getOp(op)) { leave(op, 'unknown operator', '모르는 작업'); continue; }
    if (key === defaultKey(op)) continue;
    const combo = key === '' ? '' : keyOf(key);
    if (combo === null) { leave(`${op}: ${JSON.stringify(key)}`, 'not a key', '키가 아님'); continue; }
    out.keys[op] = combo;
  }
  for (const x of (Array.isArray(data.items) ? data.items : []).slice(0, MOST_ROWS)) {
    const op = plain(x) && typeof x.op === 'string' ? getOp(x.op) : null;
    const called = plain(x) ? `${x.key ?? '?'} ${x.op ?? '?'}` : JSON.stringify(x);
    if (!op) { leave(called, 'unknown operator', '모르는 작업'); continue; }
    const key = keyOf(x.key);
    if (!key) { leave(called, 'not a key', '키가 아님'); continue; }
    if (x.where && !places.includes(x.where)) { leave(called, 'unknown editor', '모르는 에디터'); continue; }
    const wrong = x.props === undefined ? null : !plain(x.props) ? 'props' : Object.entries(x.props).find(([k, v]) => { const p = op.props.find((q) => q.name === k); return !p || (CLOSED.test(k) && typeof v === 'string') || !fits(p, v); })?.[0] ?? null;
    const closed = CLOSED.test(wrong ?? '') && typeof x.props[wrong] === 'string';
    if (wrong !== null) { leave(called, closed ? `the setting "${wrong}" is not taken from a file` : `the setting "${wrong}" does not fit`, closed ? `"${wrong}" 설정은 파일에서 받지 않음` : `"${wrong}" 설정이 맞지 않음`); continue; }
    out.items.push({ id: out.items.length + 1, op: op.id, key, props: ownProps(op, x.props), where: x.where || '', on: x.on !== false });
  }
  return out;
}
