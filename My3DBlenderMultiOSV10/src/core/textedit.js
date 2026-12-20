// Typing in a text object: plain functions on its data, without the document around them.
//   body: the text · chars: [{ b, i, u, s, kern, mat }], one for each character of it (or absent: all plain)
//   caret: where typing goes (0 … length) · mark: the other end of a selection, or absent · typing: the style of what is typed next
// text3d.js draws it; `lines` below is what it says about where its lines break.
export const STYLES = { BOLD: 'b', ITALIC: 'i', UNDERLINE: 'u', SMALL_CAPS: 's' };
const STYLE_KEYS = Object.values(STYLES);
const split = (text) => Array.from(text ?? '');
const same = (a) => (a && Object.values(a).some(Boolean) ? Object.fromEntries(Object.entries(a).filter(([, v]) => v)) : null);

/** The text as characters with their looks, the caret inside its bounds. */
export function readText(data) { const text = split(data.body); return { text, looks: text.map((_, i) => data.chars?.[i] ?? null), caret: Math.max(0, Math.min(text.length, data.caret ?? text.length)), mark: data.mark == null ? null : Math.max(0, Math.min(text.length, data.mark)) }; }
export function writeText(data, t) {
  data.body = t.text.join(''); const looks = t.looks.map(same); if (looks.some(Boolean)) data.chars = looks; else delete data.chars;
  data.caret = t.caret; if (t.mark == null || t.mark === t.caret) delete data.mark; else data.mark = t.mark; return data;
}
export const selection = (t) => (t.mark == null || t.mark === t.caret ? null : [Math.min(t.mark, t.caret), Math.max(t.mark, t.caret)]);
const change = (data, fn) => { const t = readText(data); const r = fn(t); if (r === false) return false; writeText(data, t); return r ?? true; };
const styleNow = (data, t) => { const look = data.typing ?? (t.caret ? t.looks[t.caret - 1] : t.looks[0]); return look ? { ...Object.fromEntries(STYLE_KEYS.filter((k) => look[k]).map((k) => [k, true])), ...(look.mat ? { mat: look.mat } : {}) } : null; };

const cut = (t, a, b) => { t.text.splice(a, b - a); t.looks.splice(a, b - a); t.caret = a; t.mark = null; };
/** Puts text in at the caret, in place of what is selected. `looks` are the looks it was copied with. */
export function insertText(data, text, looks = null) {
  return change(data, (t) => { const put = split(text.replace(/\r\n?/g, '\n')); if (!put.length) return false; const s = selection(t); const look = styleNow(data, t); if (s) cut(t, ...s); t.text.splice(t.caret, 0, ...put); t.looks.splice(t.caret, 0, ...put.map((_, i) => (looks ? looks[i] ?? null : look && { ...look }))); t.caret += put.length; t.mark = null; return true; });
}

const SPACE = /\s/; const WORD = /[\p{L}\p{N}_]/u;
/** The place a word further: one character on, then to the end of whatever run begins there. Signs and gaps are runs of their own. */
export function wordStep(text, at, way) {
  const n = text.length; const kind = (i) => (SPACE.test(text[i]) ? 0 : WORD.test(text[i]) ? 1 : 2); if (way > 0) { if (at >= n) return n; at++; if (at < n) for (const k = kind(at); at < n && kind(at) === k;) at++; return at; }
  if (at <= 0) return 0; at--; if (at > 0) for (const k = kind(at - 1); at > 0 && kind(at - 1) === k;) at--; return at;
}
/** Lines as [start, end): from the layout when there is one, else by line breaks alone. */
export function linesOf(text, layout = null) {
  if (layout?.chars?.length === text.length + 1) { const out = []; layout.chars.forEach((c, i) => { const last = out.at(-1); if (!last || last.line !== c.line) out.push({ line: c.line, start: i, end: i }); else last.end = i; }); return out.map((l) => [l.start, l.end]); }
  const out = [[0, 0]]; text.forEach((c, i) => { if (c === '\n') { out.at(-1)[1] = i; out.push([i + 1, i + 1]); } }); out.at(-1)[1] = text.length; return out;
}
export const MOVES = ['LINE_BEGIN', 'LINE_END', 'TEXT_BEGIN', 'TEXT_END', 'PREVIOUS_CHARACTER', 'NEXT_CHARACTER', 'PREVIOUS_WORD', 'NEXT_WORD', 'PREVIOUS_LINE', 'NEXT_LINE', 'PREVIOUS_PAGE', 'NEXT_PAGE'];
const PAGE = 10;
function target(t, type, layout) {
  const { text, caret } = t; const n = text.length;
  switch (type) {
    case 'TEXT_BEGIN': return 0; case 'TEXT_END': return n;
    case 'PREVIOUS_CHARACTER': return Math.max(0, caret - 1); case 'NEXT_CHARACTER': return Math.min(n, caret + 1);
    case 'PREVIOUS_WORD': return wordStep(text, caret, -1); case 'NEXT_WORD': return wordStep(text, caret, 1);
    default: {
      const lines = linesOf(text, layout); let at = lines.findIndex(([a, b]) => caret >= a && caret <= b); if (at < 0) at = lines.length - 1;
      if (type === 'LINE_BEGIN') return lines[at][0]; if (type === 'LINE_END') return lines[at][1];
      const to = at + (type.startsWith('NEXT') ? 1 : -1) * (type.endsWith('PAGE') ? PAGE : 1); const page = type.endsWith('PAGE');
      if (page && to < 0 && at > 0) return 0; if (page && to >= lines.length) return n; if (!lines[to]) return to < 0 ? caret : n;
      // The place in the other line that is nearest to straight above or below; without a layout, the same count of characters.
      const [a, b] = lines[to]; if (!layout) return Math.min(b, a + caret - lines[at][0]); const x = layout.chars[caret].x; let best = a; for (let i = a; i <= b; i++) if (Math.abs(layout.chars[i].x - x) < Math.abs(layout.chars[best].x - x)) best = i; return best;
    }
  }
}
/** Moves the caret; `select` leaves the other end of the selection where it was. */
export function moveCaret(data, type, { select = false, layout = null } = {}) {
  const t = readText(data); const s = selection(t);
  if (select) { t.mark ??= t.caret; t.caret = target(t, type, layout); } else { t.caret = s && (type === 'PREVIOUS_CHARACTER' || type === 'NEXT_CHARACTER') ? s[type === 'NEXT_CHARACTER' ? 1 : 0] : target(t, type, layout); t.mark = null; }
  delete data.typing; writeText(data, t); if (select && data.mark === undefined && t.mark != null) data.mark = t.mark; return true;
}
export function setCaret(data, at, select = false) { const t = readText(data); if (select) t.mark ??= t.caret; else t.mark = null; t.caret = Math.max(0, Math.min(t.text.length, at)); delete data.typing; writeText(data, t); if (select) data.mark = t.mark; }
export function selectAllText(data) { const n = split(data.body).length; if (!n) return false; data.caret = n; data.mark = 0; return true; }
/** Selects the run at the caret: letters before signs, signs before gaps when two kinds meet there. */
export function selectWord(data) {
  return change(data, (t) => { const { text, caret } = t; if (!text.length) return false; const kind = (i) => (text[i] === undefined ? 0 : WORD.test(text[i]) ? 3 : SPACE.test(text[i]) ? 1 : 2); const k = Math.max(kind(caret), kind(caret - 1)); let [a, b] = [caret, caret]; while (kind(a - 1) === k) a--; while (kind(b) === k) b++; t.mark = a; t.caret = b; return true; });
}
export const DELETES = ['NEXT_CHARACTER', 'PREVIOUS_CHARACTER', 'NEXT_WORD', 'PREVIOUS_WORD', 'SELECTION', 'NEXT_OR_SELECTION', 'PREVIOUS_OR_SELECTION'];
export function deleteText(data, type = 'PREVIOUS_CHARACTER') {
  return change(data, (t) => {
    const s = selection(t); if (type.endsWith('SELECTION')) { if (s) { cut(t, ...s); return true; } if (type === 'SELECTION') return false; }
    const to = type.startsWith('NEXT') ? (type.endsWith('WORD') ? wordStep(t.text, t.caret, 1) : t.caret + 1) : type.endsWith('WORD') ? wordStep(t.text, t.caret, -1) : t.caret - 1; if (to < 0 || to > t.text.length || to === t.caret) return false; cut(t, Math.min(to, t.caret), Math.max(to, t.caret)); return true;
  });
}
/** Steps the character before the caret through the character codes; those of one byte stay among themselves. Code 0 would end the text. */
export function changeCharacter(data, delta) { return change(data, (t) => { if (!t.caret) return false; const was = t.text[t.caret - 1].codePointAt(0); const code = was < 256 ? Math.min(255, was + delta) : was + delta; if (code < 1 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return false; t.text[t.caret - 1] = String.fromCodePoint(code); return true; }); }
/** Widens or narrows the space after the character before the caret, or after each selected one and the one before them. */
export function changeSpacing(data, delta) { return change(data, (t) => { const s = selection(t); const [a, b] = s ? [s[0] - 1, s[1] - 1] : [t.caret - 1, t.caret - 1]; if (b < 0) return false; for (let i = Math.max(0, a); i <= b; i++) t.looks[i] = { ...t.looks[i], kern: (t.looks[i]?.kern ?? 0) + delta }; return true; }); }
/** Turning over makes the selection small while the text has any small letter (a to z) at all, and capital otherwise. */
export function setCase(data, kind) { return change(data, (t) => { const s = selection(t); if (!s) return false; const lower = kind === 'LOWER' || (kind === 'TOGGLE' && t.text.some((c) => c >= 'a' && c <= 'z')); const turn = (c) => { const to = lower ? c.toLowerCase() : c.toUpperCase(); return split(to).length === 1 ? to : c; }; for (let i = s[0]; i < s[1]; i++) t.text[i] = turn(t.text[i]); return true; }); }
/** Switches a style of the selection; `on` null turns it round, and without a selection does so for what is typed next. */
export function setStyle(data, style, on = null) {
  const key = STYLES[style]; const t = readText(data); const s = selection(t);
  if (!s) { if (on !== null) return false; const now = styleNow(data, t) ?? {}; const next = { ...now, [key]: !now[key] }; if (!next[key]) delete next[key]; data.typing = next; return true; }
  if (on !== null) data.typing ??= styleNow(data, t) ?? {}; // what is typed over the selection keeps the style it would have had
  const value = on ?? !t.looks.slice(...s).every((l) => l?.[key]); for (let i = s[0]; i < s[1]; i++) { const l = { ...t.looks[i] }; if (value) l[key] = true; else delete l[key]; t.looks[i] = l; } writeText(data, t); return true;
}
export function setTextMaterial(data, slot) { return change(data, (t) => { const s = selection(t); if (!s) { data.typing = { ...styleNow(data, t), mat: slot }; return true; } for (let i = s[0]; i < s[1]; i++) t.looks[i] = { ...t.looks[i], mat: slot }; return true; }); }
/** What is selected, with its looks. */
export function copyText(data) { const t = readText(data); const s = selection(t); return s ? { text: t.text.slice(...s).join(''), looks: t.looks.slice(...s) } : null; }

// ─────────────── frames the text runs through
export function addBox(data) {
  const list = data.boxes ?? [data.box ? { x: data.box.x ?? 0, y: data.box.y ?? 0, width: data.box.width ?? 0, height: data.box.height ?? 0 } : { x: 0, y: 0, width: 0, height: 0 }];
  const at = Math.min(list.length - 1, data.activeBox ?? 0); data.boxes = [...list.slice(0, at + 1), { ...list[at] }, ...list.slice(at + 1)]; data.activeBox = at + 1;
}
export function removeBox(data, index) { const list = data.boxes ?? []; if (list.length < 2 || !list[index]) return false; data.boxes = list.filter((_, i) => i !== index); data.activeBox = Math.max(0, Math.min(data.boxes.length - 1, (data.activeBox ?? 0) - (index <= (data.activeBox ?? 0) ? 1 : 0))); return true; }
