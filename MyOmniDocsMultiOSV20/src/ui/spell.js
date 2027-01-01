// Spelling for every editor. The checker itself is in the Rust core (crates/spellcore, spell.*): this
// module loads its dictionaries when they are first needed (public/spell/, about 1 MB packed), keeps the
// words to ignore, marks mistakes with wavy lines while typing (the highlight registry: nothing is
// written into the document) and gathers what the Spelling dialog (ui/spellwindow.js) goes through.
import * as native from '../platform/native.js';
import { installedKorean } from './spelldict.js';

const MARK = 'myomnidocs-spell';
const GRAMMAR_MARK = 'myomnidocs-grammar';
const BASE = new URL('../../', import.meta.url);

let settings = () => ({});
/** Says where the settings are read: spellcheck, spellEngine, spellLanguages, spellCapitals, userWords. */
export function useSettings(read) { settings = read; }

const ignored = new Set();
/** The words of the user's dictionary. */
export const userWords = (s = settings()) => String(s.userWords ?? '').split(/[\n,]+/).map((w) => w.trim()).filter(Boolean);
/** The user's dictionary with more words, as the setting's text (one a line, sorted). */
export const withWords = (words, s = settings()) => [...new Set([...userWords(s), ...words.map((w) => w.trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b)).join('\n');
/** "Ignore all": until the app is closed. */
export function ignoreWord(word) { ignored.add(word); changed(); }

const languages = (s = settings()) => ({ ko: ['ko'], en: ['en'] }[s.spellLanguages] ?? ['ko', 'en']);
const loading = {};
async function packed(name) {
  const response = await fetch(new URL(`spell/${name}.gz`, BASE));
  if (!response.ok) throw new Error(`spell/${name}.gz: ${response.status}`);
  return native.toBase64(new Uint8Array(await response.arrayBuffer()));
}
/** Reads the dictionaries of the chosen languages (once). */
export function ready() {
  return Promise.all(languages().map((lang) => (loading[lang] ??= (async () => {
    const loaded = await native.core('spell.loaded');
    if (loaded[lang]) return;
    // A Korean dictionary installed in Settings comes before the program's own.
    const own = lang === 'ko' ? await installedKorean() : null;
    if (own) { try { await native.core('spell.load', { lang, aff: own.aff, dic: own.dic }); return; } catch { /* the program's own */ } }
    const [aff, dic] = await Promise.all([packed(`${lang}.aff`), packed(`${lang}.dic`)]);
    await native.core('spell.load', { lang, aff, dic });
  })().catch((error) => { delete loading[lang]; throw error; }))));
}

/** What looks wrong in each text: [[{ at, len, word, kind, write? }]]. */
export async function check(texts) {
  await ready();
  const s = settings();
  const found = await native.core('spell.check', { texts, user: userWords(s), ignore: [...ignored], langs: languages(s), skipUpper: s.spellCapitals !== true, grammar: grammarGroups(s) });
  // (Ignore all also passes over the same grammar issue.)
  return ignored.size ? found.map((list) => list.filter((x) => !isGrammar(x) || !ignored.has(x.word))) : found;
}
/** The groups of grammar and style rules the settings turn on (spellcore grammar.rs). */
export function grammarGroups(s = settings()) {
  if (s.grammarCheck === false) return [];
  return [['grammar', true], ['confused', s.grammarConfused !== false], ['punct', s.grammarPunct !== false], ['style', s.grammarStyle === true], ['korean', s.grammarKorean !== false]].filter(([, on]) => on).map(([g]) => g);
}
/** Is an issue one of grammar or style (marked in blue), not of spelling? */
export const isGrammar = (issue) => String(issue?.kind ?? '').startsWith('g.');
export async function suggest(word) {
  await ready();
  return native.core('spell.suggest', { word, user: userWords() });
}

/** Can mistakes be marked here? (Engines without the highlight registry keep their own checker.) */
export const canMark = () => Boolean(globalThis.CSS?.highlights && globalThis.Highlight);
/** Does the app's checker mark the text (and not the system's, or none)? */
export const marking = (s = settings()) => Boolean(s.spellcheck && s.spellEngine !== 'system' && canMark());
/** The value of the editable elements' spellcheck attribute: the system's checker. */
export const systemChecks = (s = settings()) => Boolean(s.spellcheck && !marking(s));

// ───────────────────────── texts of a page

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, td, th, caption, figcaption, dt, dd, .sp-para';
const SKIP = 'del, pre, code, .field, .sp-field, .math, math, svg, script, style, sup.fn-ref, [contenteditable="false"], [data-no-spell]';

/** The text of one block with its text nodes; null when a nested block has it. */
export function blockText(block) {
  if (block.querySelector(BLOCKS) && !block.matches('p, h1, h2, h3, h4, h5, h6, .sp-para')) {
    if (![...block.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return null;
  }
  const nodes = [];
  let text = '';
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
      if (n.matches(SKIP)) { text += '\uFFFC'; return NodeFilter.FILTER_REJECT; }
      if (n.matches(BLOCKS)) return NodeFilter.FILTER_REJECT;
      if (n.tagName === 'BR') text += '\n';
      return NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push({ node, at: text.length }); text += node.data; }
  return text.trim() ? { block, nodes, text } : null;
}
/** Where a piece of a block's text is. */
function place(entry, at, len, Kind = Range) {
  const find = (offset, end) => {
    for (let i = entry.nodes.length - 1; i >= 0; i -= 1) {
      const { node, at: from } = entry.nodes[i];
      if (offset > from || (offset === from && !end) || i === 0) return [node, Math.max(0, Math.min(node.length, offset - from))];
    }
    return null;
  };
  const [a, ao] = find(at, false);
  const [b, bo] = find(at + len, true);
  if (Kind === Range) { const r = document.createRange(); r.setStart(a, ao); r.setEnd(b, bo); return r; }
  return new StaticRange({ startContainer: a, startOffset: ao, endContainer: b, endOffset: bo });
}
export const issueRange = (entry, issue) => place(entry, issue.at, issue.len);

// ───────────────────────── marks while typing

const watched = new Map(); // root element → { observer, dirty: Set, blocks: Map(block → { text, issues, entry }) }
let timer = 0;
let typedAt = 0;
let running = false;

/** Marks mistakes inside `root` (an editable text, or a drawing's texts) from now on. */
export function watch(root) {
  if (!root || watched.has(root) || !canMark()) return;
  const w = { dirty: new Set([root]), blocks: new Map(), observer: null };
  w.observer = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (el) w.dirty.add(el.closest(BLOCKS) ?? el);
    }
    typedAt = performance.now();
    schedule(350);
  });
  w.observer.observe(root, { childList: true, characterData: true, subtree: true });
  watched.set(root, w);
  schedule(120);
}
export function unwatch(root) {
  const w = watched.get(root);
  if (!w) return;
  w.observer.disconnect();
  watched.delete(root);
  paint();
}
/** The settings, the dictionary or the ignored words changed: everything is looked at again. */
export function changed() {
  for (const [root, w] of watched) { w.blocks.clear(); w.dirty.add(root); }
  schedule(30);
}
function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => { run().catch((error) => console.warn('spelling', error)); }, ms); }

async function run() {
  for (const root of [...watched.keys()]) if (!root.isConnected) unwatch(root);
  if (!marking()) { for (const w of watched.values()) w.blocks.clear(); paint(); return; }
  if (running) { schedule(200); return; }
  running = true;
  try {
    for (const [root, w] of watched) {
      if (!root.getClientRects().length) continue;
      const list = new Set();
      for (const el of w.dirty) {
        if (!root.contains(el)) continue;
        if (el !== root && el.matches(BLOCKS)) list.add(el);
        for (const b of el.querySelectorAll(BLOCKS)) list.add(b);
      }
      w.dirty.clear();
      for (const b of w.blocks.keys()) if (!root.contains(b)) w.blocks.delete(b);
      const work = [];
      for (const b of list) {
        const entry = blockText(b);
        if (!entry) { w.blocks.delete(b); continue; }
        const old = w.blocks.get(b);
        if (old?.entry.text === entry.text) { old.entry = entry; continue; }
        work.push(entry);
      }
      // A long document in portions: typing goes on between them.
      for (let i = 0; i < work.length; i += 150) {
        const part = work.slice(i, i + 150);
        const found = await check(part.map((e) => e.text));
        part.forEach((entry, n) => { if (entry.block.isConnected) w.blocks.set(entry.block, { entry, issues: found[n] }); });
        paint();
        if (i + 150 < work.length) await new Promise((r) => { setTimeout(r, 8); });
      }
      paint();
    }
  } finally { running = false; }
}

/** The word being typed is not marked yet. */
function beingTyped(range) {
  const sel = getSelection();
  return sel?.isCollapsed && performance.now() - typedAt < 1500 && range.endContainer === sel.anchorNode && range.endOffset === sel.anchorOffset;
}
function paint() {
  if (!canMark()) return;
  const ranges = [];
  const grammar = [];
  let waiting = false;
  for (const w of watched.values()) {
    for (const { entry, issues } of w.blocks.values()) {
      if (!issues.length || !entry.block.isConnected) continue;
      for (const issue of issues) {
        if (ranges.length >= 4000) break;
        try { const r = place(entry, issue.at, issue.len, StaticRange); if (beingTyped(r)) waiting = true; else (isGrammar(issue) ? grammar : ranges).push(r); } catch { /* the text changed: it is looked at again */ }
      }
    }
  }
  if (ranges.length) CSS.highlights.set(MARK, new Highlight(...ranges)); else CSS.highlights.delete(MARK);
  if (grammar.length) CSS.highlights.set(GRAMMAR_MARK, new Highlight(...grammar)); else CSS.highlights.delete(GRAMMAR_MARK);
  if (waiting) schedule(1600);
}
/** How many mistakes are marked now (for the tests and the status bar). */
export const marked = () => CSS.highlights?.get(MARK)?.size ?? 0;
/** How many grammar and style issues are marked now. */
export const markedGrammar = () => CSS.highlights?.get(GRAMMAR_MARK)?.size ?? 0;

/** The mistake under a point: { issue, range, root } or null. */
export function issueAt(x, y) {
  const at = document.caretPositionFromPoint ? (({ offsetNode, offset } = {}) => offsetNode && [offsetNode, offset])(document.caretPositionFromPoint(x, y) ?? {}) : ((r) => r && [r.startContainer, r.startOffset])(document.caretRangeFromPoint?.(x, y));
  if (!at) return null;
  for (const [root, w] of watched) {
    if (!root.contains(at[0])) continue;
    for (const { entry, issues } of w.blocks.values()) {
      if (!issues.length || !entry.block.contains(at[0])) continue;
      for (const issue of issues) {
        const range = issueRange(entry, issue);
        if (range.isPointInRange(at[0], at[1]) && range.toString() === issue.word) return { issue, range, root };
      }
    }
  }
  return null;
}

// ───────────────────────── what the dialog goes through

/** Every mistake of the texts: targets [{ text, place }] → [{ target (its index), at, len, word, kind, write, before, after, place }]. */
export async function collect(targets, most = 2000) {
  const out = [];
  for (let i = 0; i < targets.length && out.length < most; i += 400) {
    const part = targets.slice(i, i + 400);
    const found = await check(part.map((x) => x.text));
    found.forEach((issues, n) => {
      for (const issue of issues) out.push({ ...issue, target: i + n, place: part[n].place ?? '', before: part[n].text.slice(Math.max(0, issue.at - 60), issue.at), after: part[n].text.slice(issue.at + issue.len, issue.at + issue.len + 60) });
    });
  }
  return out.slice(0, most);
}
/** The decisions by target, the last place first, so that earlier places stay right: Map(target → [{ at, len, to }]). */
export function byTarget(issues, changes) {
  const map = new Map();
  for (const { index, to } of changes) {
    const x = issues[index];
    if (!map.has(x.target)) map.set(x.target, []);
    map.get(x.target).push({ at: x.at, len: x.len, to });
  }
  for (const list of map.values()) list.sort((a, b) => b.at - a.at);
  return map;
}
export const splice = (text, { at, len, to }) => text.slice(0, at) + to + text.slice(at + len);

/** Changes a piece of a paragraph made of runs ([{ text, … }]): the first run touched takes the new text. */
export function editRuns(runs, { at, len, to }) {
  let pos = 0;
  let put = false;
  for (const run of runs) {
    const n = (run.text ?? '').length;
    const from = Math.max(at, pos);
    const until = Math.min(at + len, pos + n);
    if (until > from || (!put && at === pos + n && len === 0)) {
      run.text = run.text.slice(0, from - pos) + (put ? '' : to) + run.text.slice(until - pos);
      put = true;
    }
    pos += n;
  }
}
