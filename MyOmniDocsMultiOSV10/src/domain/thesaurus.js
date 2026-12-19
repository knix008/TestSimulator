// The thesaurus: synonyms and opposites in Korean and English (public/lexicon/thesaurus-*.txt.gz, see
// NOTICE.txt there). A list is kept as text and searched as it is: a line a group of words that mean
// the same ("n|meaning\tword\tword…"), then lines of opposites ("!word\tword…").
import { loadText } from './hanja.js';

const lists = new Map();
const loading = new Map();

export const languageOf = (word) => (/[가-힣]/.test(String(word ?? '')) ? 'ko' : 'en');

export function loadThesaurus(lang) {
  if (!loading.has(lang)) loading.set(lang, loadText(`lexicon/thesaurus-${lang}.txt.gz`).then((text) => { lists.set(lang, `\n${text}`); return true; }).catch((error) => { loading.delete(lang); throw error; }));
  return loading.get(lang);
}

/** The groups that have `word` among their words, the groups it leads first. */
function groupsOf(text, word) {
  const first = [];
  const rest = [];
  let at = -1;
  while ((at = text.indexOf(`\t${word}`, at + 1)) >= 0) {
    const next = text[at + word.length + 1];
    if (next !== '\t' && next !== '\n') continue;
    const start = text.lastIndexOf('\n', at) + 1;
    const end = text.indexOf('\n', at);
    at = end - 1;
    if (text[start] === '!') break;
    const [head, ...words] = text.slice(start, end).split('\t');
    const [kind, meaning = ''] = head.split('|');
    (words[0] === word ? first : rest).push({ kind, meaning, words: words.filter((w) => w !== word) });
  }
  return [...first, ...rest].slice(0, 40);
}

function oppositesOf(text, word) {
  const at = text.indexOf(`\n!${word}\t`);
  return at < 0 ? [] : text.slice(at + word.length + 3, text.indexOf('\n', at + 1)).split('\t');
}

// ───────────────────────── the form a word has in the dictionary

const PARTICLES = ['으로부터', '에서부터', '이라는', '에게서', '으로서', '으로써', '에서는', '까지', '부터', '에서', '에게', '으로', '이나', '처럼', '보다', '마다', '조차', '라는', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만'];
// Endings after a stem: what is left + 다 is the dictionary form.
const ENDINGS = ['었습니다', '았습니다', '습니다', '었지만', '았지만', '었다', '았다', '지만', '으면', '면서', '으며', '거나', '도록', '다가', '는데', '은데', '니까', '고', '는', '은', '을', '면', '며', '지', '게', '서', '니', '기', '네', '자', '아', '어', '던'];

/** The dictionary forms a Korean word in a text may have ("예쁜" → 예쁘다, "학교에서" → 학교). */
function koreanForms(word) {
  const out = [word];
  for (const p of PARTICLES) if (word.endsWith(p) && word.length > p.length) out.push(word.slice(0, -p.length));
  for (const e of ENDINGS) if (word.endsWith(e) && word.length > e.length) out.push(`${word.slice(0, -e.length)}다`);
  for (const [from, to] of [['했다', '하다'], ['했습니다', '하다'], ['합니다', '하다'], ['하여', '하다'], ['해서', '하다'], ['해', '하다'], ['한', '하다'], ['할', '하다'], ['하는', '하다'], ['됩니다', '되다'], ['된', '되다'], ['됐다', '되다'], ['운', 'ㅂ다'], ['웠다', 'ㅂ다'], ['워', 'ㅂ다'], ['와서', '오다']]) {
    if (!word.endsWith(from) || word.length <= from.length) continue;
    const stem = word.slice(0, -from.length);
    if (to !== 'ㅂ다') { out.push(stem + to); continue; }
    // 아름다운 → 아름답다: ㅂ goes back under the syllable before.
    const n = stem.charCodeAt(stem.length - 1) - 0xac00;
    if (n >= 0 && n % 28 === 0) out.push(`${stem.slice(0, -1)}${String.fromCharCode(0xac00 + n + 17)}다`);
  }
  // A final ㄴ, ㄹ, ㅂ니다 or ㅆ taken off the stem's last syllable: 예쁜 → 예쁘다, 갔다 → 가다.
  const bare = word.replace(/(니다|다|던)$/, '');
  const n = bare.charCodeAt(bare.length - 1) - 0xac00;
  if (n >= 0 && n <= 11171 && [4, 8, 17, 20].includes(n % 28)) out.push(`${bare.slice(0, -1)}${String.fromCharCode(0xac00 + n - (n % 28))}다`);
  return [...new Set(out)];
}

function englishForms(word) {
  const w = word.toLowerCase();
  const out = [word, w];
  const add = (...list) => out.push(...list);
  if (/ies$/.test(w)) add(`${w.slice(0, -3)}y`);
  if (/es$/.test(w)) add(w.slice(0, -2));
  if (/s$/.test(w)) add(w.slice(0, -1));
  if (/ied$/.test(w)) add(`${w.slice(0, -3)}y`);
  for (const [end, tail] of [['ed', ''], ['ed', 'e'], ['ing', ''], ['ing', 'e'], ['er', ''], ['er', 'e'], ['est', ''], ['est', 'e']]) {
    if (!w.endsWith(end) || w.length < end.length + 3) continue;
    const stem = w.slice(0, -end.length);
    add(stem + tail);
    if (!tail && stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
  }
  if (/i(er|est)$/.test(w)) add(w.replace(/i(er|est)$/, 'y'));
  return [...new Set(out)];
}

/** Looks a word up: { lang, word (the form found), groups: [{ kind, meaning, words }], opposites } (no groups: not in the list). */
export async function lookUp(word, lang = languageOf(word)) {
  await loadThesaurus(lang);
  const text = lists.get(lang);
  const asked = String(word ?? '').trim();
  if (!asked) return { lang, word: '', groups: [], opposites: [] };
  for (const form of lang === 'ko' ? koreanForms(asked) : englishForms(asked)) {
    const groups = groupsOf(text, form);
    const opposites = oppositesOf(text, form);
    if (groups.length || opposites.length) return { lang, word: form, groups, opposites };
  }
  return { lang, word: asked, groups: [], opposites: [] };
}

/** `to` written as `from` is: CAPITALS, a Capital, small letters. */
export function sameCase(from, to) {
  if (!/[a-z]/i.test(from)) return to;
  if (from.length > 1 && from === from.toUpperCase()) return to.toUpperCase();
  if (from[0] === from[0].toUpperCase()) return to[0].toUpperCase() + to.slice(1);
  return to;
}
