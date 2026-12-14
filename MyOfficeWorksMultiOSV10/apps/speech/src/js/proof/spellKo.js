// Hunspell engine for dictionaries that cannot be expanded up front — the Korean dictionary
// (hunspell-dict-ko: ~100 k stems × ~99 k suffix rules over conjoining jamo). DOM-free.
//
// What it implements from the .aff: SET, FLAG num, AF (flag aliases, used by .dic and by
// suffix continuation classes), ICONV / OCONV (input: syllables → jamo, output: jamo →
// syllables; greedy longest match), SFX / PFX with strip / add / condition and continuation
// classes (two-fold suffix stripping as Hunspell does), ONLYINCOMPOUND, FORBIDDENWORD, TRY,
// REP and MAP (suggestions). COMPOUNDRULE is used by the Korean file only for numbers and
// counters; a Hangul word written right after digits is accepted when it is a compound part.

/** Greedy longest-match conversion table (ICONV / OCONV). */
class ConvTable {
  constructor() { this.map = new Map(); this.max = 0; }
  add(from, to) { this.map.set(from, to); this.max = Math.max(this.max, from.length); }
  get size() { return this.map.size; }
  apply(s) {
    if (!this.map.size) return s;
    let out = '';
    for (let i = 0; i < s.length;) {
      let hit = false;
      for (let n = Math.min(this.max, s.length - i); n > 0; n--) {
        const r = this.map.get(s.substr(i, n));
        if (r !== undefined) { out += r; i += n; hit = true; break; }
      }
      if (!hit) { out += s[i]; i++; }
    }
    return out;
  }
}

const condCache = new Map();
function condRe(cond, prefix) {
  if (!cond || cond === '.') return null;
  const k = `${prefix ? 'P' : 'S'}${cond}`;
  let re = condCache.get(k);
  if (!re) { re = new RegExp(prefix ? `^${cond}` : `${cond}$`, 'u'); condCache.set(k, re); }
  return re;
}

export class AffixSpell {
  constructor(aff, dic) {
    this.aliases = [];            // AF index (1-based) → Set of flags
    this.sfxByAdd = new Map();    // add (converted) → [{ flag, strip, add, cond, cont: Set|null }]
    this.pfxByAdd = new Map();
    this.iconv = new ConvTable();
    this.oconv = new ConvTable();
    this.rep = [];
    this.map = [];                // [string of related characters]
    this.tryChars = '';
    this.onlyInCompound = null;
    this.forbidden = null;
    this.compoundFlags = new Set();
    this.compoundRules = [];      // [[{ flag, q: ''|'*'|'?' }]]
    this.words = new Map();       // stem (converted) → [Set of flags]
    this.user = new Set();
    this.maxAdd = 0;
    this.parseAff(aff);
    this.parseDic(dic);
  }

  flagsOf(field) {
    if (!field) return new Set();
    if (this.aliases.length && /^\d+$/.test(field)) return this.aliases[Number(field) - 1] || new Set();
    return new Set(field.split(',').filter(Boolean).map(Number));
  }

  parseAff(text) {
    const lines = String(text).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line || line[0] === '#') continue;
      const parts = line.trim().split(/\s+/);
      const key = parts[0];
      if (key === 'AF' && parts.length === 2 && i > 0 && !this._afStarted) { this._afStarted = true; continue; }
      if (key === 'AF') { this.aliases.push(new Set(parts[1].split(',').map(Number))); continue; }
      if (key === 'ICONV' && parts.length === 3) { this.iconv.add(parts[1], parts[2]); continue; }
      if (key === 'OCONV' && parts.length === 3) { this.oconv.add(parts[1], parts[2]); continue; }
      if (key === 'TRY') this.tryChars = parts[1] || '';
      else if (key === 'ONLYINCOMPOUND') this.onlyInCompound = Number(parts[1]);
      else if (key === 'FORBIDDENWORD') this.forbidden = Number(parts[1]);
      else if (key === 'REP' && parts.length === 3) this.rep.push([parts[1].replace(/_/g, ' '), parts[2].replace(/_/g, ' ')]);
      else if (key === 'MAP' && parts.length === 2 && !/^\d+$/.test(parts[1])) this.map.push(parts[1]);
      else if (key === 'COMPOUNDRULE' && parts.length === 2 && !/^\d+$/.test(parts[1])) {
        const toks = [...parts[1].matchAll(/\((\d+)\)([*?]?)/g)].map((m) => ({ flag: Number(m[1]), q: m[2] }));
        this.compoundRules.push(toks);
        for (const tk of toks) this.compoundFlags.add(tk.flag);
      }
      else if ((key === 'SFX' || key === 'PFX') && parts.length === 4 && /^[YN]$/.test(parts[2])) {
        const flag = Number(parts[1]);
        const table = key === 'SFX' ? this.sfxByAdd : this.pfxByAdd;
        const count = Number(parts[3]) || 0;
        for (let k = 0; k < count && i + 1 < lines.length; k++) {
          const r = lines[++i].trim().split(/\s+/);
          const [addRaw, contRaw] = (r[3] || '').split('/');
          const strip = r[2] === '0' ? '' : r[2];
          const add = addRaw === '0' ? '' : addRaw;
          const rule = { flag, strip, add, cond: condRe(r[4], key === 'PFX'), cont: contRaw ? this.flagsOf(contRaw) : null };
          let list = table.get(add);
          if (!list) { list = []; table.set(add, list); }
          list.push(rule);
          if (add.length > this.maxAdd) this.maxAdd = add.length;
        }
      }
    }
  }

  parseDic(text) {
    const lines = String(text).split(/\r?\n/);
    for (let i = /^\d+\s*$/.test(lines[0]) ? 1 : 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const slash = line.indexOf('/');
      const stem = (slash >= 0 ? line.slice(0, slash) : line.split(/\s/)[0]).trim();
      const flags = this.flagsOf(slash >= 0 ? line.slice(slash + 1).split(/\s/)[0] : '');
      const list = this.words.get(stem);
      if (list) list.push(flags); else this.words.set(stem, [flags]);
    }
  }

  setUserWords(list) { this.user = new Set((list || []).map((w) => String(w).normalize('NFC'))); }

  /** Root lookup: a stem with `flag` (or any usable stem when flag is null). */
  hasRoot(stem, flag, { compound = false } = {}) {
    const list = this.words.get(stem);
    if (!list) return false;
    return list.some((f) => {
      if (this.forbidden != null && f.has(this.forbidden)) return false;
      if (!compound && this.onlyInCompound != null && f.has(this.onlyInCompound)) return false;
      return flag == null || f.has(flag);
    });
  }

  /** Is the (already converted) word accepted: root, one suffix, two suffixes (continuation), prefix + suffix. */
  lookup(w, opts = {}) {
    if (this.hasRoot(w, null, opts)) return true;
    // suffixes
    for (let n = Math.min(this.maxAdd, w.length); n >= 0; n--) {
      const rules = this.sfxByAdd.get(w.slice(w.length - n));
      if (!rules) continue;
      const head = w.slice(0, w.length - n);
      for (const r of rules) {
        const base = head + r.strip;
        if (!base || (r.cond && !r.cond.test(base))) continue;
        if (this.hasRoot(base, r.flag, opts)) return true;
        // two-fold: base itself carries an inner suffix whose continuation class allows r
        if (this.innerSuffix(base, r.flag, opts)) return true;
      }
    }
    // prefixes (and prefix + suffix)
    for (let n = Math.min(this.maxAdd, w.length); n > 0; n--) {
      const rules = this.pfxByAdd.get(w.slice(0, n));
      if (!rules) continue;
      for (const r of rules) {
        const base = r.strip + w.slice(n);
        if (r.cond && !r.cond.test(base)) continue;
        if (this.hasRoot(base, r.flag, opts)) return true;
      }
    }
    return false;
  }

  innerSuffix(w, outerFlag, opts) {
    for (let n = Math.min(this.maxAdd, w.length); n > 0; n--) {
      const rules = this.sfxByAdd.get(w.slice(w.length - n));
      if (!rules) continue;
      const head = w.slice(0, w.length - n);
      for (const r of rules) {
        if (!r.cont || !r.cont.has(outerFlag)) continue;
        const base = head + r.strip;
        if (!base || (r.cond && !r.cond.test(base))) continue;
        if (this.hasRoot(base, r.flag, opts)) return true;
      }
    }
    return false;
  }

  /** Spelling check of a word as typed (syllables). opts.afterDigits: the word follows a number ("3개"). */
  check(word, opts = {}) {
    const raw = String(word).normalize('NFC').trim();
    if (!raw) return true;
    if (this.user.has(raw)) return true;
    const w = this.iconv.apply(raw);
    if (this.lookup(w)) return true;
    if (opts.afterDigits && this.lookup(w, { compound: true })) return true;
    return this.compound(w);
  }

  /** Flag sets of the stems w is made of: the stem itself (compound-only stems too) and, for the last part, stem + one suffix. */
  partFlags(w, last) {
    const out = [];
    for (const f of this.words.get(w) || []) if (this.forbidden == null || !f.has(this.forbidden)) out.push(f);
    if (!last) return out;
    for (let n = Math.min(this.maxAdd, w.length); n > 0; n--) {
      const rules = this.sfxByAdd.get(w.slice(w.length - n));
      if (!rules) continue;
      const head = w.slice(0, w.length - n);
      for (const r of rules) {
        const base = head + r.strip;
        if (!base || (r.cond && !r.cond.test(base))) continue;
        for (const f of this.words.get(base) || []) if (f.has(r.flag)) out.push(f);
      }
    }
    return out;
  }

  /** COMPOUNDRULE: w = stem + stem (+ …); the last part may carry a suffix (COMPOUNDMORESUFFIXES). */
  compound(w, parts = []) {
    if (!this.compoundRules.length || !w) return false;
    if (parts.length) for (const f of this.partFlags(w, true)) if (this.ruleMatch([...parts, f])) return true;
    if (parts.length >= 3) return false;
    for (let i = 2; i < w.length; i++) {
      for (const f of this.partFlags(w.slice(0, i), false)) {
        if (![...this.compoundFlags].some((c) => f.has(c))) continue;
        if (this.compound(w.slice(i), [...parts, f])) return true;
      }
    }
    return false;
  }

  ruleMatch(parts) {
    const m = (toks, ti, pi) => {
      if (ti === toks.length) return pi === parts.length;
      const tk = toks[ti];
      const here = pi < parts.length && parts[pi].has(tk.flag);
      if (tk.q === '*') return m(toks, ti + 1, pi) || (here && m(toks, ti, pi + 1));
      if (tk.q === '?') return m(toks, ti + 1, pi) || (here && m(toks, ti + 1, pi + 1));
      return here && m(toks, ti + 1, pi + 1);
    };
    return parts.length >= 2 && this.compoundRules.some((toks) => m(toks, 0, 0));
  }

  /** Suggestions (syllables), best first. */
  suggest(word, max = 8) {
    const raw = String(word).normalize('NFC').trim();
    const w = this.iconv.apply(raw);
    const out = new Map();
    const offer = (cand, score) => {
      if (!cand || cand === w) return;
      const ok = cand.includes(' ') ? cand.split(' ').every((p) => p && this.lookup(p)) : this.lookup(cand) || this.compound(cand);
      if (!ok) return;
      const s = this.oconv.apply(cand).normalize('NFC');
      if (/[ᄀ-ᇿ]/.test(s) || s === raw) return;   // a stray jamo: not a real syllable sequence
      if (!out.has(s) || out.get(s) > score) out.set(s, score);
    };
    for (const [from, to] of this.rep) {
      let i = w.indexOf(from);
      while (i >= 0) { offer(w.slice(0, i) + to + w.slice(i + from.length), 0.3); i = w.indexOf(from, i + 1); }
    }
    for (const group of this.map) {
      for (let i = 0; i < w.length; i++) if (group.includes(w[i])) for (const c of group) if (c !== w[i]) offer(w.slice(0, i) + c + w.slice(i + 1), 0.5);
    }
    const tryc = [...this.tryChars];
    for (let i = 0; i <= w.length; i++) {
      const a = w.slice(0, i), b = w.slice(i);
      if (b) offer(a + b.slice(1), 1);
      if (b.length > 1) offer(a + b[1] + b[0] + b.slice(2), 0.8);
      for (const c of tryc) { if (b) offer(a + c + b.slice(1), 1); offer(a + c + b, 1.1); }
    }
    // a missing space between two words (띄어쓰기): split at syllable boundaries
    const syl = [...raw];
    for (let k = 1; k < syl.length; k++) {
      const p1 = this.iconv.apply(syl.slice(0, k).join('')), p2 = this.iconv.apply(syl.slice(k).join(''));
      if (this.lookup(p1) && this.lookup(p2)) offer(`${p1} ${p2}`, 1.05 + (k === 1 || k === syl.length - 1 ? 0.4 : 0));
      for (let m = k + 1; m < syl.length && syl.length <= 8; m++) {
        const q2 = this.iconv.apply(syl.slice(k, m).join('')), q3 = this.iconv.apply(syl.slice(m).join(''));
        if (this.lookup(p1) && this.lookup(q2) && this.lookup(q3)) offer(`${p1} ${q2} ${q3}`, 1.2 + (k === 1 || m === syl.length - 1 ? 0.4 : 0));
      }
    }
    return [...out.entries()].sort((x, y) => x[1] - y[1] || x[0].length - y[0].length).slice(0, max).map((x) => x[0]);
  }
}
