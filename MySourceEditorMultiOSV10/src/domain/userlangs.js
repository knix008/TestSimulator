// The user's languages: wordfiles kept in local storage (one entry may define several languages, as old UltraEdit
// wordfiles do), parsed into definitions that the editor highlights and the symbol window lists.
import { USERLANG_KEY, loadList, saveList } from './settings.js';
import { languageEntry, parseWordfile, userLanguageFor } from './wordfile.js';

const newId = () => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** onChange(defs): the definitions changed (register them with the editor and the menus). */
export function createUserLanguages(onChange = () => {}) {
  const entries = () => loadList(USERLANG_KEY);
  const parsed = () => entries().map((e) => ({ entry: e, defs: parseWordfile(e.text) }));

  function defs() {
    const seen = new Set();
    const out = [];
    for (const { defs: list } of parsed()) for (const d of list) if (!seen.has(d.id)) { seen.add(d.id); out.push(d); }
    return out;
  }

  function list() {
    return parsed().flatMap(({ entry, defs: list }) => list.map((d) => ({ id: entry.id, langId: d.id, name: d.name, exts: d.exts, groups: d.groups.filter(Boolean).length, functions: d.functions.length })));
  }

  function save(id, text) {
    const langs = parseWordfile(text);
    if (!langs.length) throw new Error('no language (/L line) in the wordfile');
    const entry = { id: id ?? newId(), text, at: Date.now() };
    saveList(USERLANG_KEY, [entry, ...entries().filter((e) => e.id !== entry.id)]);
    onChange(defs());
    return { list: list(), id: entry.id, names: langs.map((l) => l.name) };
  }

  function remove(id) {
    saveList(USERLANG_KEY, entries().filter((e) => e.id !== id));
    onChange(defs());
  }

  const text = (id) => entries().find((e) => e.id === id)?.text ?? '';
  const languageIdFor = (path) => userLanguageFor(defs(), path)?.id ?? null;
  const menuEntries = () => defs().map(languageEntry);

  return { defs, list, save, remove, text, languageIdFor, menuEntries };
}
