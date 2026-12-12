// Spelling for the data editor (Review › Spelling, F7): English words are looked up in the bundled en_US
// Hunspell word list (assets/dict, SCOWL licence in assets/dict/LICENSE) through nspell, loaded on first use.
// Words with digits, underscores, dots, "@" or "/", camelCase and short all-caps words (codes) are not checked;
// Korean and other scripts are left alone.

/** The words of a text worth checking: [{ word, at }]. */
export function wordsOf(text) {
  const out = [];
  const re = /[A-Za-z][A-Za-z']*[A-Za-z]|[A-Za-z]/g;
  const s = String(text ?? '');
  let m;
  while ((m = re.exec(s))) {
    const word = m[0];
    const before = s[m.index - 1] ?? '';
    const after = s[m.index + word.length] ?? '';
    if (/[0-9_@/.\\]/.test(before) || /[0-9_@/\\]/.test(after) || (after === '.' && /[A-Za-z]/.test(s[m.index + word.length + 1] ?? ''))) continue;
    if (word.length < 2) continue;
    if (/^[A-Z]{2,5}$/.test(word)) continue;
    if (/[a-z][A-Z]/.test(word)) continue;
    out.push({ word: word.replace(/'+$/, ''), at: m.index });
  }
  return out;
}

/** A checker over a dictionary ({ correct, suggest }): (text) => [{ word, suggest }] for the words it does not know. */
export function makeChecker(dict, { maxSuggest = 5 } = {}) {
  const cache = new Map();
  return (text) => {
    const seen = new Set();
    const out = [];
    for (const { word } of wordsOf(text)) {
      if (seen.has(word)) continue;
      seen.add(word);
      let ok = cache.get(word);
      if (ok === undefined) { ok = dict.correct(word) || dict.correct(word.toLowerCase()); cache.set(word, ok); }
      if (!ok) out.push({ word, suggest: dict.suggest(word).slice(0, maxSuggest) });
    }
    return out;
  };
}

let loading = null;
/** The bundled English checker (loaded once). */
export function loadChecker() {
  loading ??= Promise.all([import('nspell'), import('../../../assets/dict/en.aff?raw'), import('../../../assets/dict/en.dic?raw')])
    .then(([ns, aff, dic]) => makeChecker((ns.default ?? ns)({ aff: aff.default, dic: dic.default })))
    .catch((error) => { loading = null; throw error; });
  return loading;
}
