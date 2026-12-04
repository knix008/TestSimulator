// Spell checking in the editor: misspelled words of the visible text are underlined (wavy red).
// Desktop: Hunspell in the app process (src-tauri/src/spell.rs, English + Korean dictionaries, which
// keeps ~200 MB of dictionary out of the page). Browser: spell.worker.js, English only.
// Code (inline, blocks), URLs, tags and attribute values are skipped. Words in the user's dictionary
// (domain/userdict.js) and words ignored for this session are never marked.
import { Facet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import * as native from '../platform/native.js';

// ───────────────────────── the engine (Rust on the desktop, a worker in a browser)

let worker = null;
let nextId = 1;
const waiting = new Map();

function askWorker(message) {
  worker ??= createWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ ...message, id });
  });
}

function createWorker() {
  const w = new Worker(new URL('./spell.worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (event) => {
    const { id, error, ...rest } = event.data;
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    if (error) job.reject(new Error(error)); else job.resolve(rest);
  };
  return w;
}

const engine = {
  misspelled: (language, words) => (native.desktop ? native.spellMisspelled(language, words) : askWorker({ type: 'check', language, words }).then((r) => r.wrong ?? [])),
  suggest: (language, word) => (native.desktop ? native.spellSuggest(language, word) : askWorker({ type: 'suggest', language, word }).then((r) => r.suggestions ?? [])),
};

// ───────────────────────── which words are checked, and with which dictionary

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힣]/;
const LATIN = /^[A-Za-zÀ-ɏ'’]+$/;

/** The dictionary for a word: 'ko' (Hangul only), 'en' (Latin letters only) or null (not checked: other scripts, mixed words like "Tauri를"). */
export function languageOf(word) {
  if (HANGUL.test(word)) return /^[ᄀ-ᇿ㄰-㆏가-힣]+$/.test(word) ? 'ko' : null;
  return LATIN.test(word) ? 'en' : null;
}

/** Names and codes, not misspellings: CamelCase (MyTextMaster), capitals (HTML), letters with digits. */
const isName = (word) => /[a-z][A-Z]/.test(word) || /^[A-Z]{2,}$/.test(word) || /\d/.test(word);

let userWords = new Set();
const ignored = new Set(); // "Ignore all": this session only
const known = new Map(); // word → correct?, per dictionary (the user's words are not in it)

const accepted = (word) => userWords.has(word) || userWords.has(word.toLowerCase()) || ignored.has(word);

/** The words of `words` that are misspelled in the given languages ('en', 'ko'). */
export async function misspelledWords(words, languages) {
  const wrong = new Set();
  const ask = { en: [], ko: [] };
  for (const word of words) {
    if (accepted(word)) continue;
    const language = languageOf(word);
    if (!language || !languages.includes(language)) continue;
    if (language === 'en' && isName(word)) continue;
    const key = `${language}:${word}`;
    if (known.has(key)) { if (!known.get(key)) wrong.add(word); continue; }
    ask[language].push(word);
  }
  for (const language of ['en', 'ko']) {
    if (!ask[language].length) continue;
    let bad = await engine.misspelled(language, ask[language]);
    // "Hello" at the start of a sentence is checked as written; a capitalised word may also be a plain word.
    const capitals = language === 'en' ? bad.filter((w) => w !== w.toLowerCase()) : [];
    if (capitals.length) {
      const lowerBad = new Set(await engine.misspelled('en', capitals.map((w) => w.toLowerCase())));
      const fine = new Set(capitals.filter((w) => !lowerBad.has(w.toLowerCase())));
      bad = bad.filter((w) => !fine.has(w));
    }
    const badSet = new Set(bad);
    for (const word of ask[language]) { known.set(`${language}:${word}`, !badSet.has(word)); if (badSet.has(word)) wrong.add(word); }
  }
  return [...wrong];
}

/** Suggestions for a misspelled word (empty when its language has no dictionary). */
export async function suggest(word) {
  const language = languageOf(word);
  return language ? engine.suggest(language, word) : [];
}

function recheck() {
  for (const view of views) view.plugin(spellPlugin)?.schedule(0);
}

/** The user's dictionary changed: check again. */
export function setUserWords(words) {
  userWords = new Set(words);
  recheck();
}

/** "Ignore all": the word is not marked again until the app is closed. */
export function ignoreWord(word) {
  ignored.add(word);
  recheck();
}

export const ignoredWords = () => [...ignored];

/** The words of a text that could go into the user's dictionary (the "add selection" command). */
export function wordsIn(text) {
  return [...new Set([...String(text).matchAll(WORD)].map((m) => m[0].replace(/^['’]+|['’]+$/g, '')).filter(Boolean))];
}

const WORD = /[\p{L}][\p{L}'’]*[\p{L}]|[\p{L}]/gu;
const SKIP = /Code|URL|Url|Link(Mark|Label)?$|Tag|Attribute|Comment|Processing|Meta|HTMLBlock|HTMLTag|Escape|Entity/;

const setMarks = StateEffect.define();
const marks = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(setMarks)) value = effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const misspelled = Decoration.mark({ class: 'cm-misspelled' });
const views = new Set();

const spellPlugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.timer = 0;
    this.version = 0;
    views.add(view);
    this.schedule(300);
  }
  update(update) {
    if (update.docChanged || update.viewportChanged) this.schedule(update.docChanged ? 500 : 150);
  }
  schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), delay);
  }
  /** Words of the visible ranges outside code, with their positions. */
  collect() {
    const { state } = this.view;
    const tree = syntaxTree(state);
    const found = [];
    for (const { from, to } of this.view.visibleRanges) {
      const text = state.sliceDoc(from, to);
      for (const match of text.matchAll(WORD)) {
        const start = from + match.index;
        const end = start + match[0].length;
        let skip = false;
        for (let node = tree.resolveInner(start, 1); node; node = node.parent) if (SKIP.test(node.name)) { skip = true; break; }
        // Bare web addresses and e-mail addresses in plain text.
        if (!skip) {
          const line = state.doc.lineAt(start);
          const around = line.text;
          const offset = start - line.from;
          const token = /\S+/g;
          let m;
          while ((m = token.exec(around))) if (m.index <= offset && offset < m.index + m[0].length) { skip = /:\/\/|@|^www\./.test(m[0]); break; }
        }
        if (!skip) found.push({ from: start, to: end, word: match[0] });
      }
    }
    return found;
  }
  async run() {
    const version = ++this.version;
    const config = this.view.state.facet(spellConfig);
    const found = this.collect();
    const words = [...new Set(found.map((f) => f.word))];
    let wrong;
    try {
      wrong = await misspelledWords(words, config.languages);
    } catch {
      return;
    }
    if (version !== this.version || !this.view.dom.isConnected) return;
    const bad = new Set(wrong);
    const builder = new RangeSetBuilder();
    for (const f of found.sort((a, b) => a.from - b.from)) if (bad.has(f.word)) builder.add(f.from, f.to, misspelled);
    this.view.dispatch({ effects: setMarks.of(builder.finish()) });
    config.onResult?.(wrong);
  }
  destroy() { clearTimeout(this.timer); views.delete(this.view); }
});

const spellConfig = Facet.define({ combine: (values) => values[values.length - 1] ?? { languages: ['en', 'ko'] } });

/** The spell checking extension (languages: which dictionaries; onResult(wrong words) for the Problems panel). */
export function spellCheck(config) {
  return [spellConfig.of(config), marks, spellPlugin];
}

/** The misspelled word under a position, or null. */
export function misspelledAt(view, pos) {
  let hit = null;
  view.state.field(marks, false)?.between(pos, pos, (from, to) => { hit = { from, to, word: view.state.sliceDoc(from, to) }; });
  return hit;
}

/** The next (or previous) marked word after (before) a position, wrapping around; null when there is none. */
export function nextMisspelling(view, pos, backwards = false) {
  const all = misspellings(view);
  if (!all.length) return null;
  if (backwards) return [...all].reverse().find((m) => m.to < pos) ?? all[all.length - 1];
  return all.find((m) => m.from > pos) ?? all[0];
}

/** All misspelled words the view has marked (the Problems panel). */
export function misspellings(view) {
  const out = [];
  const set = view.state.field(marks, false);
  if (!set) return out;
  const iter = set.iter();
  while (iter.value) { out.push({ from: iter.from, to: iter.to, word: view.state.sliceDoc(iter.from, iter.to) }); iter.next(); }
  return out;
}
