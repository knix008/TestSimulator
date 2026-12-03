// A small Hunspell-compatible spelling engine (DOM-free, also used by the unit tests).
// It reads a Hunspell .aff/.dic pair (single-character flags, PFX/SFX rules with strip /
// add / condition, cross products, NOSUGGEST, ONLYINCOMPOUND, ICONV, REP, TRY), expands
// every root with its affixes into a word set (the "unmunch" approach: lookups are then a
// Set hit) and suggests corrections by a Damerau-Levenshtein distance whose substitution
// cost is lower for neighbouring keys on a QWERTY keyboard.

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const KEY_POS = new Map();
KEY_ROWS.forEach((row, r) => [...row].forEach((ch, c) => KEY_POS.set(ch, [r, c + r * 0.5])));

/** True when two letters sit next to each other on a QWERTY keyboard. */
export function adjacentKeys(a, b) {
  const p = KEY_POS.get(a), q = KEY_POS.get(b);
  if (!p || !q || a === b) return false;
  return Math.abs(p[0] - q[0]) <= 1 && Math.abs(p[1] - q[1]) <= 1.01;
}

/** Weighted Damerau-Levenshtein distance (transposition 0.5, neighbouring key 0.75, doubled letter 0.5, case-insensitive). Stops early above `max`. */
export function editDistance(a, b, max = Infinity) {
  a = a.toLowerCase(); b = b.toLowerCase();
  const n = a.length, m = b.length;
  if (Math.abs(n - m) > max) return Infinity;
  let prev2 = null, prev = new Array(m + 1), cur = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const ca = a[i - 1], cb = b[j - 1];
      const sub = ca === cb ? 0 : adjacentKeys(ca, cb) ? 0.75 : 1;
      // dropping / adding a doubled letter is a common slip: cheaper
      const del = i > 1 && a[i - 2] === ca ? 0.5 : 1, ins = j > 1 && b[j - 2] === cb ? 0.5 : 1;
      let v = Math.min(prev[j] + del, cur[j - 1] + ins, prev[j - 1] + sub);
      if (prev2 && i > 1 && j > 1 && ca === b[j - 2] && a[i - 2] === cb) v = Math.min(v, prev2[j - 2] + 0.5);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return Infinity;
    prev2 = prev.slice(); [prev, cur] = [cur, prev];
  }
  return prev[m];
}

const isUpper = (s) => s === s.toUpperCase() && s !== s.toLowerCase();
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** 'lower' | 'cap' | 'upper' | 'mixed' */
export function casePattern(w) {
  if (!/[A-Za-zÀ-ɏ]/.test(w)) return 'lower';
  if (w === w.toLowerCase()) return 'lower';
  if (isUpper(w) && w.length > 1) return 'upper';
  if (isUpper(w.charAt(0)) && w.slice(1) === w.slice(1).toLowerCase()) return 'cap';
  return 'mixed';
}
function applyCase(word, pattern) {
  if (pattern === 'upper') return word.toUpperCase();
  if (pattern === 'cap') return capitalize(word);
  return word;
}

export class SpellEngine {
  /** aff, dic: the file texts. */
  constructor(aff, dic) {
    this.pfx = new Map();   // flag → { cross, rules: [{ strip, add, cond: RegExp }] }
    this.sfx = new Map();
    this.rep = [];          // [from, to]
    this.iconv = [];
    this.tryChars = 'esianrtolcdugmphbyfvkwz';
    this.noSuggest = null;
    this.onlyInCompound = null;
    this.words = new Set();         // every accepted form, as written in the dictionary
    this.lower = new Map();         // lowercase form → forms (for case-insensitive checks)
    this.suggestable = new Set();   // forms that may be suggested
    this.byLen = new Map();         // length → suggestable forms (lowercase scans)
    this.user = new Set();          // custom dictionary (lowercase)
    this.parseAff(aff);
    this.parseDic(dic);
  }

  parseAff(text) {
    const lines = String(text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i].replace(/#.*$/, '').trim().split(/\s+/);
      const [key] = parts;
      if (!key) continue;
      if (key === 'TRY') this.tryChars = parts[1] || this.tryChars;
      else if (key === 'NOSUGGEST') this.noSuggest = parts[1];
      else if (key === 'ONLYINCOMPOUND') this.onlyInCompound = parts[1];
      else if (key === 'REP' && parts.length === 3) this.rep.push([parts[1].replace(/_/g, ' '), parts[2].replace(/_/g, ' ')]);
      else if (key === 'ICONV' && parts.length === 3) this.iconv.push([parts[1], parts[2]]);
      else if ((key === 'PFX' || key === 'SFX') && parts.length === 4 && /^[YN]$/.test(parts[2])) {
        const table = key === 'PFX' ? this.pfx : this.sfx;
        const entry = { cross: parts[2] === 'Y', rules: [] };
        table.set(parts[1], entry);
        const count = Number(parts[3]) || 0;
        for (let k = 0; k < count && i + 1 < lines.length; k++) {
          const r = lines[++i].replace(/#.*$/, '').trim().split(/\s+/);
          const strip = r[2] === '0' ? '' : r[2];
          const add = (r[3] || '').split('/')[0];
          const cond = r[4] && r[4] !== '.' ? r[4] : null;
          entry.rules.push({ strip, add: add === '0' ? '' : add, cond: cond ? new RegExp(key === 'PFX' ? `^${cond}` : `${cond}$`) : null });
        }
      }
    }
  }

  parseDic(text) {
    const lines = String(text).split(/\r?\n/);
    const start = /^\d+\s*$/.test(lines[0]) ? 1 : 0;
    for (let i = start; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const slash = line.search(/(?<!\\)\//);
      const word = (slash >= 0 ? line.slice(0, slash) : line.split(/\s/)[0]).replace(/\\\//g, '/');
      const flags = slash >= 0 ? line.slice(slash + 1).split(/\s/)[0] : '';
      this.addRoot(word, flags);
    }
  }

  addForm(w, suggest) {
    if (!w) return;
    this.words.add(w);
    const lw = w.toLowerCase();
    const list = this.lower.get(lw);
    if (list) { if (!list.includes(w)) list.push(w); } else this.lower.set(lw, [w]);
    if (suggest && !this.suggestable.has(w)) {
      this.suggestable.add(w);
      let b = this.byLen.get(w.length);
      if (!b) { b = []; this.byLen.set(w.length, b); }
      b.push(w);
    }
  }

  addRoot(word, flags) {
    if (this.onlyInCompound && flags.includes(this.onlyInCompound)) return;
    const suggest = !(this.noSuggest && flags.includes(this.noSuggest));
    this.addForm(word, suggest);
    const sfxForms = [];
    for (const f of flags) {
      const e = this.sfx.get(f);
      if (!e) continue;
      for (const r of e.rules) {
        if (r.cond && !r.cond.test(word)) continue;
        if (r.strip && !word.endsWith(r.strip)) continue;
        const form = word.slice(0, word.length - r.strip.length) + r.add;
        this.addForm(form, suggest);
        if (e.cross) sfxForms.push(form);
      }
    }
    for (const f of flags) {
      const e = this.pfx.get(f);
      if (!e) continue;
      for (const r of e.rules) {
        const apply = (w) => {
          if (r.cond && !r.cond.test(w)) return;
          if (r.strip && !w.startsWith(r.strip)) return;
          this.addForm(r.add + w.slice(r.strip.length), suggest);
        };
        apply(word);
        if (e.cross) for (const s of sfxForms) apply(s);
      }
    }
  }

  setUserWords(list) { this.user = new Set((list || []).map((w) => String(w).toLowerCase())); }

  normalize(w) {
    let s = String(w);
    for (const [a, b] of this.iconv) s = s.split(a).join(b);
    return s;
  }

  /** Is the word spelled correctly? (case rules as Hunspell: Capitalised / ALL CAPS forms of a lowercase word are fine.) */
  check(word) {
    let w = this.normalize(word).trim();
    if (!w) return true;
    if (this.user.has(w.toLowerCase())) return true;
    // numbers, ordinals, times, dates, amounts
    if (/^[\d.,:/%+-]+$/.test(w)) return true;
    if (/^\d*(?:1st|2nd|3rd|[04-9]th|1[123]th)s?$/i.test(w) || /^\d+(?:s|'s)$/.test(w)) return true;
    if (this.words.has(w)) return true;
    // possessive / trailing apostrophe
    if (/'$/.test(w) && this.check(w.slice(0, -1))) return true;
    const pat = casePattern(w);
    const forms = this.lower.get(w.toLowerCase()) || [];
    if (pat === 'cap') return forms.some((f) => f === w.toLowerCase() || f === w);
    if (pat === 'upper') return forms.length > 0;
    if (pat === 'mixed') return forms.some((f) => f === w);
    return false;
  }

  /** Up to `max` suggestions, best first. */
  suggest(word, max = 8) {
    const orig = this.normalize(word).trim();
    if (!orig) return [];
    const pat = casePattern(orig);
    const w = orig.toLowerCase();
    const scored = new Map();   // form → score (lower is better)
    const offer = (cand, score) => {
      if (!cand || cand.toLowerCase() === w) return;
      const ok = cand.includes(' ') ? cand.split(' ').every((p) => this.isSuggestable(p) && (this.lower.get(p) || []).includes(p)) : this.isSuggestable(cand);
      if (!ok) return;
      const out = this.caseFor(cand, pat);
      const prev = scored.get(out);
      if (prev === undefined || score < prev) scored.set(out, score);
    };
    // the same word in another case ("paris" → "Paris")
    for (const f of this.lower.get(w) || []) if (f !== orig && this.suggestable.has(f)) scored.set(this.caseFor(f, pat), -1);
    // REP table: common misspellings ("alot" → "a lot", "ei" ↔ "ie" …)
    for (const [from, to] of this.rep) {
      let i = w.indexOf(from);
      while (i >= 0) { offer(w.slice(0, i) + to + w.slice(i + from.length), 0.2); i = w.indexOf(from, i + 1); }
    }
    // one edit away (cheap: generated candidates, Set lookups)
    const letters = [...new Set((this.tryChars + 'abcdefghijklmnopqrstuvwxyz').toLowerCase())].filter((c) => /[a-z']/.test(c));
    for (let i = 0; i <= w.length; i++) {
      const a = w.slice(0, i), b = w.slice(i);
      if (b) offer(a + b.slice(1), a && a.at(-1) === b[0] ? 0.5 : 1);                      // delete
      if (b.length > 1) offer(a + b[1] + b[0] + b.slice(2), 0.5);                           // transpose
      for (const ch of letters) {
        if (b) offer(a + ch + b.slice(1), adjacentKeys(ch, b[0]) ? 0.75 : 1);               // replace
        offer(a + ch + b, (a && a.at(-1) === ch) || b[0] === ch ? 0.5 : 1);                  // insert
      }
      if (a && b && a.length > 1 && b.length > 1) offer(`${a} ${b}`, 1.5);                   // split
    }
    // farther away: scan dictionary forms of a similar length (n-gram filtered)
    if (scored.size < max) {
      const limit = w.length <= 4 ? 1.8 : w.length <= 8 ? 2.4 : 3;
      const grams = bigrams(w);
      for (let len = Math.max(1, w.length - 2); len <= w.length + 2; len++) {
        for (const cand of this.byLen.get(len) || []) {
          const lc = cand.toLowerCase();
          if (lc[0] !== w[0] && lc[1] !== w[1]) continue;
          if (sharedBigrams(grams, lc) < Math.max(1, grams.size - 3)) continue;
          const d = editDistance(w, lc, limit);
          if (d <= limit) offer(cand, d + 0.05);
        }
      }
    }
    return [...scored.entries()]
      .map(([cand, s]) => [cand, s + (cand[0].toLowerCase() !== w[0] ? 0.35 : 0) + Math.abs(cand.length - w.length) * 0.05 + (cand.includes(' ') ? 0.2 : 0) + (/'/.test(cand) && !/'/.test(w) ? 0.5 : 0) + (casePattern(cand) !== pat && pat !== 'upper' ? 0.1 : 0)])
      .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))
      .slice(0, max)
      .map(([cand]) => cand);
  }

  isSuggestable(form) {
    if (this.suggestable.has(form)) return true;
    const list = this.lower.get(form.toLowerCase());
    return !!list && list.some((f) => this.suggestable.has(f));
  }

  /** The dictionary spelling of a candidate in the case pattern of the misspelled word. */
  caseFor(cand, pat) {
    if (cand.includes(' ')) return cand.split(' ').map((p, i) => (i === 0 ? this.caseFor(p, pat) : this.caseFor(p, pat === 'cap' ? 'lower' : pat))).join(' ');
    const lc = cand.toLowerCase();
    const list = this.lower.get(lc) || [cand];
    if (list.includes(lc) && casePattern(cand) === 'lower') return applyCase(lc, pat);
    const dictForm = list.includes(cand) ? cand : list[0];
    if (casePattern(dictForm) === 'mixed' || pat === 'lower' || pat === 'mixed') return dictForm;
    return applyCase(dictForm, pat);
  }
}

function bigrams(s) { const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; }
function sharedBigrams(grams, s) { let n = 0; for (let i = 0; i < s.length - 1; i++) if (grams.has(s.slice(i, i + 2))) n++; return n; }

// ── words in text ──

const WORD_RE = /[A-Za-zÀ-ÖØ-öø-ɏ][A-Za-zÀ-ÖØ-öø-ɏ0-9]*(?:['’][A-Za-zÀ-ÖØ-öø-ɏ]+)*|[가-힣ᄀ-ᇿ㄰-㆏]+|[0-9][0-9A-Za-z]*/g;
const URLISH = /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+\.[\w.-]+|(?:[A-Za-z]:)?(?:[\\/][\w.-]+){2,}/g;

/** Words of a text: [{ word, start, end, script: 'latin'|'hangul'|'number' }]; URLs, e-mail addresses and paths are skipped. */
export function tokenize(text) {
  const skip = [];
  for (const m of String(text).matchAll(URLISH)) skip.push([m.index, m.index + m[0].length]);
  const out = [];
  for (const m of String(text).matchAll(WORD_RE)) {
    const start = m.index, end = start + m[0].length;
    if (skip.some(([a, b]) => start < b && end > a)) continue;
    let word = m[0];
    // a trailing apostrophe of a quote is not part of the word
    word = word.replace(/['’]+$/, '');
    const script = /[가-힣ᄀ-ᇿ㄰-㆏]/.test(word) ? 'hangul' : /^[0-9]/.test(word) ? 'number' : 'latin';
    out.push({ word, start, end: start + word.length, script });
  }
  return out;
}

/** Options: { ignoreUpper: true, ignoreDigits: true } — should this word be checked at all? */
export function shouldCheck(tok, opts = {}) {
  if (tok.script === 'number') return false;
  if (tok.word.length < 2) return false;
  if ((opts.ignoreUpper ?? true) && tok.script === 'latin' && casePattern(tok.word) === 'upper') return false;
  if ((opts.ignoreDigits ?? true) && /\d/.test(tok.word)) return false;
  return true;
}
