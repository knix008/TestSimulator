// Spell checking for the web build (the desktop app checks in Rust with Hunspell, src-tauri/src/spell.rs).
// English only: nspell cannot use the Korean dictionary's rules (it accepted every Korean word) and
// loading it cost ~200 MB, so in a browser Korean words are not checked.
// Messages in: { id, type: 'check', language, words } → { id, wrong } | { id, type: 'suggest', language, word } → { id, suggestions }.
import nspell from 'nspell';

let english = null;
const load = () => (english ??= Promise.all([import('../../node_modules/dictionary-en/index.aff?raw'), import('../../node_modules/dictionary-en/index.dic?raw')]).then(([aff, dic]) => nspell(aff.default, dic.default)));

self.onmessage = async (event) => {
  const message = event.data;
  try {
    if (message.language !== 'en') {
      self.postMessage({ id: message.id, wrong: [], suggestions: [] });
      return;
    }
    const sp = await load();
    if (message.type === 'check') self.postMessage({ id: message.id, wrong: message.words.filter((word) => !sp.correct(word)) });
    else if (message.type === 'suggest') self.postMessage({ id: message.id, suggestions: sp.suggest(message.word).slice(0, 8) });
  } catch (error) {
    self.postMessage({ id: message.id, error: String(error?.message ?? error) });
  }
};
