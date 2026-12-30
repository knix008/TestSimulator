// Hanja conversion: the dictionary (public/lexicon/hanja.txt.gz, see NOTICE.txt there), the user's own
// words, the candidates of a word, and back from Hanja to Hangul.
//
// The dictionary is kept as one text, a line a reading ("한자\t漢字|…\t…"), and searched as it is.

const STORE = 'myhanguldocs.hanja';
const FILE = 'lexicon/hanja.txt.gz';

/** A packed word list (gzip, or already unpacked by the server) as text. */
export async function loadText(path) {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

let text = null;
let loading = null;
/** Reads the dictionary (once). */
export function loadHanja() {
  loading ??= loadText(FILE).then((t) => { text = `\n${t}`; return true; }).catch((error) => { loading = null; throw error; });
  return loading;
}

const isHangul = (c) => c >= '가' && c <= '힣';
export const isHan = (c) => /\p{Script=Han}/u.test(c);
export const hasHan = (s) => /\p{Script=Han}/u.test(String(s ?? ''));
export const hasHangul = (s) => /[가-힣]/.test(String(s ?? ''));

// ───────────────────────── the user's words and what was chosen last

const read = () => { try { const v = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '{}'); return { words: Array.isArray(v.words) ? v.words : [], last: v.last && typeof v.last === 'object' ? v.last : {} }; } catch { return { words: [], last: {} }; } };
const write = (v) => { try { globalThis.localStorage?.setItem(STORE, JSON.stringify(v)); } catch { /* no storage: kept for this run only */ } };
/** The user's words: [{ reading, han, gloss }]. */
export const userWords = () => read().words;
export function addUserWord(reading, han, gloss = '') {
  const r = String(reading ?? '').trim();
  const h = String(han ?? '').trim();
  if (!r || !h || !hasHan(h)) return false;
  const v = read();
  v.words = [{ reading: r, han: h, gloss: String(gloss ?? '').trim() }, ...v.words.filter((w) => w.reading !== r || w.han !== h)].slice(0, 2000);
  write(v);
  return true;
}
export function removeUserWord(reading, han) {
  const v = read();
  v.words = v.words.filter((w) => w.reading !== reading || w.han !== han);
  write(v);
}
/** Remembers the choice: it comes first next time. */
export function rememberChoice(reading, han) {
  const v = read();
  v.last[reading] = han;
  const keys = Object.keys(v.last);
  if (keys.length > 500) delete v.last[keys[0]];
  write(v);
}

// ───────────────────────── looking up

/** A word without a meaning of its own: what each of its letters means ("學 배울 학 · 校 학교 교"). */
const letterMeaning = new Map();
function meanings(han) {
  const letters = [...han];
  if (letters.length < 2) return '';
  return letters.map((c) => {
    if (!letterMeaning.has(c)) {
      const at = text.indexOf(`\t${c}|`);
      letterMeaning.set(c, at < 0 ? '' : text.slice(at + c.length + 2, text.slice(at + 1, at + 400).search(/[\t\n]/) + at + 1));
    }
    const said = letterMeaning.get(c);
    return said ? `${c} ${said.split(/[,;]/)[0].trim()}` : c;
  }).join(' · ');
}

/** The candidates of a reading: [{ han, gloss, own }], the user's and the last chosen first. */
export function lookup(reading) {
  const key = String(reading ?? '').trim();
  if (!key) return [];
  const own = userWords().filter((w) => w.reading === key).map((w) => ({ han: w.han, gloss: w.gloss, own: true }));
  const at = text ? text.indexOf(`\n${key}\t`) : -1;
  const found = at < 0 ? [] : text.slice(at + key.length + 2, text.indexOf('\n', at + 1)).split('\t').map((c) => { const [han, gloss = ''] = c.split('|'); return { han, gloss: gloss || meanings(han) }; });
  const list = [...own, ...found.filter((f) => !own.some((o) => o.han === f.han))];
  const last = read().last[key];
  const i = list.findIndex((c) => c.han === last);
  if (i > 0) list.unshift(...list.splice(i, 1));
  return list;
}

/**
 * The parts of a text to convert: the longest words the dictionary has, from the left; what it does not
 * have (particles, spaces, other letters) as it is. → [{ text, words: candidates or [] }]
 */
export function segments(source) {
  const out = [];
  const plain = (c) => { const last = out[out.length - 1]; if (last && !last.words.length) last.text += c; else out.push({ text: c, words: [] }); };
  const s = String(source ?? '');
  let at = 0;
  while (at < s.length) {
    if (!isHangul(s[at])) { plain(s[at]); at += 1; continue; }
    let end = at;
    while (end < s.length && isHangul(s[end]) && end - at < 12) end += 1;
    let words = [];
    let size = end - at;
    for (; size > 1; size -= 1) { words = lookup(s.slice(at, at + size)); if (words.length) break; }
    if (!words.length) {
      // A single syllable is converted only when it stands alone ("한"), not inside a Korean word.
      size = 1;
      const alone = !isHangul(s[at - 1] ?? '') && !isHangul(s[at + 1] ?? '');
      if (alone) words = lookup(s[at]);
    }
    if (words.length) out.push({ text: s.slice(at, at + size), words }); else for (const c of s.slice(at, at + size)) plain(c);
    at += size;
  }
  return out;
}

/** The forms a converted word can be written in. */
export const FORMS = ['han', 'hanHangul', 'hangulHan', 'ruby'];
export function formText(hangul, han, form) {
  return form === 'hanHangul' ? `${han}(${hangul})` : form === 'hangulHan' ? `${hangul}(${han})` : han;
}

// ───────────────────────── back to Hangul

/** A syllable as it is read at the start of a word (녀 → 여, 락 → 낙). */
function atStart(c) {
  const n = c.charCodeAt(0) - 0xac00;
  if (n < 0 || n > 11171) return c;
  const lead = Math.floor(n / 588);
  const vowel = Math.floor((n % 588) / 28);
  const soft = [2, 3, 6, 7, 12, 17, 20].includes(vowel); // ㅑ ㅒ ㅕ ㅖ ㅛ ㅠ ㅣ
  if (lead === 2 && [6, 12, 17, 20].includes(vowel)) return String.fromCharCode(0xac00 + 11 * 588 + (n % 588));
  if (lead === 5) return String.fromCharCode(0xac00 + (soft ? 11 : 2) * 588 + (n % 588));
  return c;
}

/** Where `han` is a whole candidate, the reading of that line (null: not in the list). */
function readingOfWord(han) {
  const own = userWords().find((w) => w.han === han);
  if (own) return own.reading;
  if (!text) return null;
  let at = -1;
  let other = null;
  while ((at = text.indexOf(`\t${han}`, at + 1)) >= 0) {
    const next = text[at + han.length + 1];
    if (next === '\t' || next === '\n' || next === '|') { 
      const start = text.lastIndexOf('\n', at) + 1;
      const reading = text.slice(start, text.indexOf('\t', start));
      // (A word is listed with both spellings, 력사 and 역사: the one written at the start of a word.)
      if ([...han].length === 1 || atStart(reading[0]) === reading[0]) return reading;
      other ??= reading;
    }
  }
  return other && atStart(other[0]) + other.slice(1);
}

/** A text's Hanja read as Hangul: words by the dictionary (the longest first), other characters one by one. */
export function toHangul(source) {
  let s = String(source ?? '');
  // 漢字(한자) and 한자(漢字): one of the two is already the Hangul.
  s = s.replace(/(\p{Script=Han}+)\(([가-힣]+)\)/gu, (m, han, kor) => (kor.length === [...han].length ? kor : m));
  s = s.replace(/([가-힣]+)\((\p{Script=Han}+)\)/gu, (m, kor, han) => (kor.length >= [...han].length ? kor : m));
  return s.replace(/[\p{Script=Han}]+/gu, (run) => {
    const chars = [...run];
    let out = '';
    let at = 0;
    while (at < chars.length) {
      let size = Math.min(8, chars.length - at);
      let reading = null;
      for (; size > 1; size -= 1) { reading = readingOfWord(chars.slice(at, at + size).join('')); if (reading) break; }
      if (!reading) { size = 1; reading = readingOfWord(chars[at]); if (reading && at === 0) reading = atStart(reading[0]) + reading.slice(1); }
      out += reading ?? chars[at];
      at += size;
    }
    return out;
  });
}

/** A text converted with each word's first candidate (choices: [{ text, han }] from the dialog win). */
export function convert(source, form = 'han') {
  return segments(source).map((s) => (s.words.length ? formText(s.text, s.words[0].han, form) : s.text)).join('');
}
