// Offline English thesaurus: LibreOffice MyThes th_en_US_v2 (WordNet 2.1 data, Princeton
// licence in assets/dict/LICENSE-th_en_US_v2-WordNet.txt). DOM-free parser; the 18 MB file
// is fetched only the first time the Thesaurus pane looks up an English word.
//
// .dat format: line 1 = encoding; then "word|n" followed by n lines "(pos)|syn|syn (similar term)|… (antonym)".

export class MyThes {
  constructor(text) {
    this.lines = String(text).split(/\r?\n/);
    this.index = new Map();   // lowercase headword → line number
    for (let i = 1; i < this.lines.length; i++) {
      const line = this.lines[i];
      const bar = line.lastIndexOf('|');
      if (bar <= 0 || line[0] === '(') continue;
      const n = Number(line.slice(bar + 1));
      if (!Number.isInteger(n) || n <= 0) continue;
      const head = line.slice(0, bar).toLowerCase();
      if (!this.index.has(head)) this.index.set(head, i);
      i += n;
    }
  }

  /** Candidate headwords for an inflected form ("presentations" → "presentation"). */
  static stems(word) {
    const w = word.toLowerCase().trim();
    const out = [w];
    const add = (s) => { if (s && s.length > 1 && !out.includes(s)) out.push(s); };
    if (w.endsWith('ies')) add(`${w.slice(0, -3)}y`);
    if (w.endsWith('es')) add(w.slice(0, -2));
    if (w.endsWith('s')) add(w.slice(0, -1));
    if (w.endsWith('ied')) add(`${w.slice(0, -3)}y`);
    if (w.endsWith('ed')) { add(w.slice(0, -2)); add(w.slice(0, -1)); if (/(.)\1ed$/.test(w)) add(w.slice(0, -3)); }
    if (w.endsWith('ing')) { add(w.slice(0, -3)); add(`${w.slice(0, -3)}e`); if (/(.)\1ing$/.test(w)) add(w.slice(0, -4)); }
    if (w.endsWith('er')) add(w.slice(0, -2));
    if (w.endsWith('est')) add(w.slice(0, -3));
    if (w.endsWith('ly')) add(w.slice(0, -2));
    return out;
  }

  /** { word (headword found), senses: [{ sense, pos, synonyms: [] }], antonyms: [] } or null. */
  lookup(word) {
    for (const head of MyThes.stems(word)) {
      const at = this.index.get(head);
      if (at == null) continue;
      const n = Number(this.lines[at].slice(this.lines[at].lastIndexOf('|') + 1));
      const senses = [];
      const antonyms = [];
      for (let k = 1; k <= n; k++) {
        const parts = (this.lines[at + k] || '').split('|');
        const pos = (parts.shift() || '').replace(/[()]/g, '');
        const syn = [];
        for (const p of parts) {
          const m = /^(.*?)\s*\((similar term|related term|generic term|antonym)\)$/.exec(p);
          const term = m ? m[1] : p;
          if (!term || term.toLowerCase() === head) continue;
          if (m?.[2] === 'antonym') { if (!antonyms.includes(term)) antonyms.push(term); continue; }
          if (m?.[2] === 'generic term' && syn.length >= 4) continue;
          if (!syn.includes(term)) syn.push(term);
        }
        if (syn.length) senses.push({ pos, sense: `${pos}: ${syn.slice(0, 2).join(', ')}`, synonyms: syn.slice(0, 16) });
      }
      return { word: head, senses, antonyms };
    }
    return null;
  }
}

let thes = null, loading = null;
/** Load the English thesaurus once (browser). */
export function loadThesaurus() {
  if (thes) return Promise.resolve(thes);
  if (!loading) {
    loading = fetch(new URL('../../assets/dict/th_en_US_v2.dat', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error(`th_en_US_v2.dat: HTTP ${r.status}`); return r.text(); })
      .then((t) => { thes = new MyThes(t); return thes; })
      .catch((e) => { loading = null; throw e; });
  }
  return loading;
}
