// Review tools of the data editor (src/sheet.js), as pure functions: threaded comments (replies, resolve, mentions),
// change tracking (a log of who changed which cell, accept / reject), comparing and merging two copies of a sheet,
// the accessibility checker, Korean spelling and spacing rules, and the workbook password (a SHA-256 digest).
//   threads: { "r,c": [{ id, author, text, at, resolved? }] }   the first message opens the thread
//   book.changes: { on, log: [{ id, at, user, sheet, r, c, before, after, formulaBefore?, formulaAfter? }] }
import { cellText } from './table.js';
import { addressOf } from './formula.js';
import { cellKey, cloneSheet, emptySheet, splitKey } from './sheet.js';

// ───────────────────────── threaded comments

const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** Review › New Comment (or a reply when the cell has a thread): returns the new sheet. */
export function addComment(sheet, r, c, { author = '', text, at = new Date().toISOString() }) {
  const body = String(text ?? '').trim();
  if (!body) return null;
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = cellKey(r, c);
  s.threads = { ...(s.threads ?? {}) };
  s.threads[key] = [...(s.threads[key] ?? []), { id: newId(), author: String(author), text: body, at }];
  return s;
}
export function editComment(sheet, r, c, id, text) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = cellKey(r, c);
  if (!s.threads?.[key]) return null;
  s.threads = { ...s.threads, [key]: s.threads[key].map((m) => (m.id === id ? { ...m, text: String(text), edited: true } : m)) };
  return s;
}
/** Deletes one message (the first one deletes the whole thread). */
export function deleteComment(sheet, r, c, id = null) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = cellKey(r, c);
  const list = s.threads?.[key];
  if (!list) return null;
  const next = id && list[0].id !== id ? list.filter((m) => m.id !== id) : [];
  s.threads = { ...s.threads };
  if (next.length) s.threads[key] = next; else delete s.threads[key];
  if (!Object.keys(s.threads).length) delete s.threads;
  return s;
}
export function resolveThread(sheet, r, c, resolved = true) {
  const s = cloneSheet(sheet) ?? emptySheet();
  const key = cellKey(r, c);
  const list = s.threads?.[key];
  if (!list) return null;
  s.threads = { ...s.threads, [key]: list.map((m, i) => (i === 0 ? { ...m, resolved: Boolean(resolved) } : m)) };
  return s;
}
/** The @names a comment mentions. */
export const mentionsOf = (text) => [...String(text ?? '').matchAll(/@([\p{L}\p{N}_.-]+)/gu)].map((m) => m[1]);
/** Every thread in reading order: [{ r, c, key, messages, resolved }]. */
export function threadList(sheet) {
  return Object.entries(sheet?.threads ?? {}).map(([key, messages]) => { const [r, c] = splitKey(key); return { r, c, key, messages, resolved: Boolean(messages[0]?.resolved) }; })
    .sort((a, b) => a.r - b.r || a.c - b.c);
}
/** Old notes become comment threads (Review › Notes › Convert to Comments). */
export function notesToComments(sheet, author = '') {
  const s = cloneSheet(sheet) ?? emptySheet();
  const notes = s.notes ?? {};
  if (!Object.keys(notes).length) return null;
  s.threads = { ...(s.threads ?? {}) };
  for (const [key, text] of Object.entries(notes)) s.threads[key] = [...(s.threads[key] ?? []), { id: newId(), author, text, at: new Date().toISOString() }];
  delete s.notes;
  return s;
}

// ───────────────────────── track changes

/** The cells that differ between two versions of a sheet (values or formulas) as change records. */
export function diffCells(before, after, sheetBefore, sheetAfter, { sheetName = '', user = '', at = new Date().toISOString() } = {}) {
  const out = [];
  const rows = Math.max(before.length, after.length);
  for (let r = 0; r < rows; r++) {
    const cols = Math.max(before[r]?.length ?? 0, after[r]?.length ?? 0);
    for (let c = 0; c < cols; c++) {
      const key = cellKey(r, c);
      const fb = sheetBefore?.formulas?.[key] ?? null; const fa = sheetAfter?.formulas?.[key] ?? null;
      const vb = before[r]?.[c] ?? null; const va = after[r]?.[c] ?? null;
      // A formula cell whose result moved by itself is not a change.
      if (fb && fa && fb === fa) continue;
      if (fb === fa && cellText(vb) === cellText(va)) continue;
      out.push({ id: newId(), at, user, sheet: sheetName, r, c, before: vb, after: va, ...(fb ? { formulaBefore: fb } : {}), ...(fa ? { formulaAfter: fa } : {}) });
    }
  }
  return out;
}
/** Adds records to a book's change log (the newest record of a cell keeps the first "before"). */
export function logChanges(book, records) {
  const changes = { on: Boolean(book?.changes?.on), log: [...(book?.changes?.log ?? [])] };
  for (const rec of records) changes.log.push(rec);
  return { ...(book ?? {}), changes };
}
/** Pending changes of one sheet, oldest first, grouped by cell: [{ key, r, c, first, last, records }]. */
export function pendingChanges(book, sheetName) {
  const groups = new Map();
  for (const rec of book?.changes?.log ?? []) {
    if (rec.done || (sheetName != null && rec.sheet !== sheetName)) continue;
    const key = cellKey(rec.r, rec.c);
    if (!groups.has(key)) groups.set(key, { key, r: rec.r, c: rec.c, records: [] });
    groups.get(key).records.push(rec);
  }
  return [...groups.values()].map((g) => ({ ...g, first: g.records[0], last: g.records[g.records.length - 1] }));
}
/**
 * Accepts or rejects changes (`ids`, or all of a sheet). Rejecting puts the cell back as it was before its first
 * change. Returns { book, cells, sheet } (cells / sheet only change on a reject).
 */
export function resolveChanges(book, cells, sheet, sheetName, { accept, ids = null }) {
  const out = cells.map((row) => [...(row ?? [])]);
  const s = cloneSheet(sheet) ?? emptySheet();
  const pick = (rec) => !rec.done && rec.sheet === sheetName && (!ids || ids.includes(rec.id));
  const chosen = (book?.changes?.log ?? []).filter(pick);
  if (!accept) {
    const firsts = new Map();
    for (const rec of chosen) { const key = cellKey(rec.r, rec.c); if (!firsts.has(key)) firsts.set(key, rec); }
    for (const rec of firsts.values()) {
      while (out.length <= rec.r) out.push([]);
      out[rec.r][rec.c] = rec.before;
      const key = cellKey(rec.r, rec.c);
      if (rec.formulaBefore) s.formulas[key] = rec.formulaBefore; else delete s.formulas[key];
    }
  }
  const log = (book?.changes?.log ?? []).map((rec) => (pick(rec) ? { ...rec, done: accept ? 'accepted' : 'rejected' } : rec));
  return { book: { ...(book ?? {}), changes: { on: Boolean(book?.changes?.on), log } }, cells: out, sheet: s };
}
/** A history table of the log (Review › Track Changes › Highlight › List changes on a new sheet). */
export function historyTable(book, labels = {}) {
  const L = { when: 'When', who: 'Who', sheet: 'Sheet', cell: 'Cell', before: 'Old Value', after: 'New Value', state: 'Action', ...labels };
  return { names: [L.when, L.who, L.sheet, L.cell, L.before, L.after, L.state], rows: (book?.changes?.log ?? []).map((rec) => [rec.at.replace('T', ' ').slice(0, 19), rec.user, rec.sheet, addressOf(rec.r, rec.c), rec.formulaBefore ?? cellText(rec.before ?? null), rec.formulaAfter ?? cellText(rec.after ?? null), rec.done ?? '']) };
}

// ───────────────────────── compare and merge

/**
 * Compares two copies of a sheet: [{ r, c, mine, theirs, kind: 'added' | 'removed' | 'changed' }] (formulas count
 * as their text). Used by Compare and Merge Workbooks and by the comparison report.
 */
export function compareSheets(mine, theirs, mineSheet = null, theirSheet = null) {
  const out = [];
  const rows = Math.max(mine.length, theirs.length);
  const show = (cells, sheet, r, c) => sheet?.formulas?.[cellKey(r, c)] ?? cellText(cells[r]?.[c] ?? null);
  for (let r = 0; r < rows; r++) {
    const cols = Math.max(mine[r]?.length ?? 0, theirs[r]?.length ?? 0);
    for (let c = 0; c < cols; c++) {
      const a = show(mine, mineSheet, r, c); const b = show(theirs, theirSheet, r, c);
      if (a === b) continue;
      out.push({ r, c, mine: a, theirs: b, kind: a === '' ? 'added' : b === '' ? 'removed' : 'changed' });
    }
  }
  return out;
}
/** Merges their cells in: `mode` 'fill' (only where mine is empty) or 'theirs' (theirs wins). Returns { cells, sheet, merged, conflicts }. */
export function mergeSheets(mine, theirs, mineSheet, theirSheet, mode = 'fill') {
  const out = mine.map((row) => [...(row ?? [])]);
  const s = cloneSheet(mineSheet) ?? emptySheet();
  let merged = 0; const conflicts = [];
  for (const d of compareSheets(mine, theirs, mineSheet, theirSheet)) {
    if (d.kind === 'removed') continue;
    if (d.kind === 'changed' && mode !== 'theirs') { conflicts.push(d); continue; }
    while (out.length <= d.r) out.push([]);
    out[d.r][d.c] = theirs[d.r]?.[d.c] ?? null;
    const f = theirSheet?.formulas?.[cellKey(d.r, d.c)];
    if (f) s.formulas[cellKey(d.r, d.c)] = f; else delete s.formulas[cellKey(d.r, d.c)];
    merged++;
  }
  return { cells: out, sheet: s, merged, conflicts };
}

// ───────────────────────── accessibility checker

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a, b) {
  const lum = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? ''));
    if (!m) return null;
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const x = lum(a); const y = lum(b);
  if (x == null || y == null) return null;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/**
 * Review › Check Accessibility: [{ kind, level: 'error' | 'warning' | 'tip', r?, c?, id?, sheet? }] — pictures and
 * shapes without alternative text, merged cells, a header row with blanks, hard-to-read text colours, links whose
 * text is the address, blank rows inside a table, hidden or default-named sheets.
 */
export function checkAccessibility(cells, sheet, { sheetName = '', sheetNames = [], hidden = [] } = {}) {
  const out = [];
  for (const o of sheet?.objects ?? []) if (['image', 'chart', 'rect', 'roundRect', 'ellipse', 'equation'].includes(o.kind) && !o.alt) out.push({ kind: 'altText', level: 'error', id: o.id, r: o.r, c: o.c });
  for (const m of sheet?.merges ?? []) out.push({ kind: 'merged', level: 'warning', r: m.r0, c: m.c0 });
  const head = cells[0] ?? [];
  const width = Math.max(0, ...cells.map((row) => row?.length ?? 0));
  for (let c = 0; c < width; c++) if (cells.slice(1).some((row) => row?.[c] != null && row[c] !== '') && (head[c] == null || head[c] === '')) out.push({ kind: 'header', level: 'error', r: 0, c });
  for (const [key, f] of Object.entries(sheet?.formats ?? {})) {
    if (!f.color && !f.fill) continue;
    const ratio = contrast(f.color ?? '#000000', f.fill ?? '#ffffff');
    if (ratio != null && ratio < 4.5) { const [r, c] = splitKey(key); out.push({ kind: 'contrast', level: 'warning', r, c, ratio: Math.round(ratio * 100) / 100 }); }
  }
  for (const [key, link] of Object.entries(sheet?.links ?? {})) {
    const [r, c] = splitKey(key);
    const text = cellText(cells[r]?.[c] ?? null).trim();
    if (!text || text === link || /^(https?:|www\.)/i.test(text) || /^(click here|here|link|여기|클릭)$/i.test(text)) out.push({ kind: 'linkText', level: 'warning', r, c });
  }
  // Blank rows between filled ones (used to space a table out).
  let last = -1;
  for (let r = 1; r < cells.length; r++) {
    const filled = (cells[r] ?? []).some((v) => v != null && v !== '');
    if (filled) { if (last >= 0 && r - last > 1) out.push({ kind: 'blankRow', level: 'tip', r: last + 1, c: 0 }); last = r; }
  }
  if (/^(sheet|시트)\s*\d+$/i.test(sheetName)) out.push({ kind: 'sheetName', level: 'tip', sheet: sheetName });
  sheetNames.forEach((n, i) => { if (hidden[i]) out.push({ kind: 'hiddenSheet', level: 'tip', sheet: n }); });
  return out;
}

// ───────────────────────── Korean spelling and spacing

/** Common misspellings and spacing slips: [pattern, suggestion, kind]. */
const KO_RULES = [
  ['됬', '됐', 'spell'], ['몇일', '며칠', 'spell'], ['어떻해', '어떡해', 'spell'], ['할께', '할게', 'spell'], ['갈께', '갈게', 'spell'], ['줄께', '줄게', 'spell'], ['볼께', '볼게', 'spell'],
  ['금새', '금세', 'spell'], ['왠만', '웬만', 'spell'], ['웬지', '왠지', 'spell'], ['일일히', '일일이', 'spell'], ['깨끗히', '깨끗이', 'spell'], ['오랫만', '오랜만', 'spell'], ['설겆이', '설거지', 'spell'],
  ['희안', '희한', 'spell'], ['어의없', '어이없', 'spell'], ['뵈요', '봬요', 'spell'], ['되요', '돼요', 'spell'], ['되서', '돼서', 'spell'], ['됬다', '됐다', 'spell'], ['안되요', '안 돼요', 'spell'],
  ['바램', '바람', 'spell'], ['역활', '역할', 'spell'], ['곰곰히', '곰곰이', 'spell'], ['틈틈히', '틈틈이', 'spell'], ['숫가락', '숟가락', 'spell'], ['갯수', '개수', 'spell'], ['촛점', '초점', 'spell'],
  ['댓가', '대가', 'spell'], ['싯가', '시가', 'spell'], ['윗층', '위층', 'spell'], ['웃어른', '웃어른', null], ['윗어른', '웃어른', 'spell'], ['아뭏든', '아무튼', 'spell'], ['어쨋든', '어쨌든', 'spell'],
  ['짜집기', '짜깁기', 'spell'], ['닥달', '닦달', 'spell'], ['구지', '굳이', 'spell'], ['개념치', '괘념치', 'spell'], ['요컨데', '요컨대', 'spell'], ['예기', '얘기', 'spell'], ['몇 일', '며칠', 'spell'],
  ['떼다가', '떼다가', null], ['내노라', '내로라', 'spell'], ['문안하', '무난하', 'spell'], ['절대절명', '절체절명', 'spell'], ['임마', '인마', 'spell'], ['겉잡을', '걷잡을', 'spell'], ['며칠날', '며칟날', 'spell'],
  ['통채로', '통째로', 'spell'], ['앳띤', '앳된', 'spell'], ['애띤', '앳된', 'spell'], ['일부로', '일부러', 'spell'], ['쉽상', '십상', 'spell'], ['어줍잖', '어쭙잖', 'spell'], ['오랜동안', '오랫동안', 'spell'],
  ['안된다', '안 된다', 'space'], ['할수있', '할 수 있', 'space'], ['할수없', '할 수 없', 'space'], ['볼수있', '볼 수 있', 'space'], ['갈수있', '갈 수 있', 'space'], ['수있다', '수 있다', 'space'], ['수없다', '수 없다', 'space'],
  ['하는것', '하는 것', 'space'], ['한것', '한 것', 'space'], ['할것', '할 것', 'space'], ['하는데에', '하는 데에', 'space'], ['할때', '할 때', 'space'], ['그럴때', '그럴 때', 'space'], ['없을때', '없을 때', 'space'],
  ['뿐만아니라', '뿐만 아니라', 'space'], ['그런데도불구하고', '그런데도 불구하고', 'space'], ['한번더', '한 번 더', 'space'], ['좀더', '좀 더', 'space'], ['더이상', '더 이상', 'space'], ['이외에도', '이 외에도', 'space'],
];
/** Korean slips in a text: [{ from, to, word, suggestion, kind }]. */
export function checkKorean(text) {
  const s = String(text ?? '');
  const out = [];
  for (const [bad, good, kind] of KO_RULES) {
    if (!kind) continue;
    let i = s.indexOf(bad);
    while (i >= 0) { out.push({ from: i, to: i + bad.length, word: bad, suggestion: good, kind }); i = s.indexOf(bad, i + bad.length); }
  }
  // Double spaces and a space before punctuation.
  for (const m of s.matchAll(/ {2,}/g)) out.push({ from: m.index, to: m.index + m[0].length, word: m[0], suggestion: ' ', kind: 'space' });
  for (const m of s.matchAll(/ +([.,!?])/g)) out.push({ from: m.index, to: m.index + m[0].length, word: m[0], suggestion: m[1], kind: 'space' });
  return out.sort((a, b) => a.from - b.from).filter((x, i, arr) => i === 0 || x.from >= arr[i - 1].to);
}
export const hasHangul = (s) => /[가-힣]/.test(String(s ?? ''));

// ───────────────────────── workbook password

/** SHA-256 of a text (hex). */
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text));
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(bytes); padded[len] = 0x80;
  const bits = len * 8;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bits >>> 0); dv.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) { const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3); const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10); W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25); const ch = (e & f) ^ (~e & g); const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22); const mj = (a & b) ^ (a & c) ^ (b & c); const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0; H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}
/** Review › Protect Workbook: the structure (sheets cannot be added, deleted, renamed, moved, hidden). */
export function protectBook(book, password = '') { return { ...(book ?? {}), protect: { structure: true, ...(password ? { hash: sha256(`mychartmaster:${password}`) } : {}) } }; }
/** Unprotects when the password matches (or there is none); null when it does not. */
export function unprotectBook(book, password = '') {
  const p = book?.protect;
  if (!p?.structure) return book ?? {};
  if (p.hash && p.hash !== sha256(`mychartmaster:${password}`)) return null;
  const next = { ...book }; delete next.protect;
  return next;
}
export const bookLocked = (book) => Boolean(book?.protect?.structure);
