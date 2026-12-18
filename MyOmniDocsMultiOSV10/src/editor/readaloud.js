// Read aloud (Review → Read aloud): the system's speech voices read the selection, or the
// document from the caret's paragraph to the end, one paragraph at a time. The word being read is
// marked with a CSS highlight (no change to the document, so nothing is saved or undone).

const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, pre';
export const HIGHLIGHT = 'read-aloud';

const hangul = /\p{Script=Hangul}/u;

/** The language a piece of text is read in: Korean when it has Hangul, else the app's language. */
export function speechLang(text, appLang = 'en') {
  if (hangul.test(text)) return 'ko-KR';
  return appLang === 'ko' ? 'en-US' : (navigator.language || 'en-US');
}

/** The paragraphs to read, from the one holding `node` (or the first) to the end. */
export function blocksFrom(body, node) {
  const all = [...body.querySelectorAll(BLOCKS)].filter((b) => !b.closest('.toc, [data-field]') && !b.querySelector(BLOCKS) && b.textContent.trim());
  if (!node) return all;
  // The caret's paragraph, else the first one after the caret.
  const start = all.findIndex((b) => b.contains(node) || (node.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  return start < 0 ? all : all.slice(start);
}

/** The DOM range of characters [from, to) of a block's text. */
function rangeOf(block, from, to) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let pos = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = pos + node.data.length;
    if (!started && from < end) { range.setStart(node, from - pos); started = true; }
    if (started && to <= end) { range.setEnd(node, to - pos); return range; }
    pos = end;
  }
  return started ? range : null;
}

function mark(range) {
  const highlights = globalThis.CSS?.highlights;
  if (!highlights) return;
  if (range && typeof Highlight === 'function') highlights.set(HIGHLIGHT, new Highlight(range));
  else highlights.delete(HIGHLIGHT);
}

/**
 * Reads `items` ([{ text, block }] — a block's text, or a selection's with no block) aloud.
 * → { stop() }; `onDone` runs when it ends (read to the end, stopped or failed).
 */
export function speak(items, { lang = 'en', rate = 1, onDone, onBlock } = {}) {
  const synth = globalThis.speechSynthesis;
  let index = -1;
  let stopped = false;
  const finish = () => {
    if (stopped) return;
    stopped = true;
    mark(null);
    onDone?.();
  };
  const next = () => {
    if (stopped) return;
    index += 1;
    const item = items[index];
    if (!item) { finish(); return; }
    const text = item.block ? item.block.textContent : item.text;
    if (!text.trim()) { next(); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLang(text, lang);
    const voice = synth.getVoices?.().find((v) => v.lang?.replace('_', '-').toLowerCase().startsWith(utterance.lang.slice(0, 2).toLowerCase()));
    if (voice) utterance.voice = voice;
    utterance.rate = rate;
    onBlock?.(item.block);
    if (item.block) mark(rangeOf(item.block, 0, text.length));
    utterance.onboundary = (event) => {
      if (stopped || !item.block || event.name === 'sentence') return;
      const length = event.charLength || (/^\S+/.exec(text.slice(event.charIndex))?.[0].length ?? 0);
      const range = rangeOf(item.block, event.charIndex, event.charIndex + length);
      if (range) mark(range);
    };
    utterance.onend = next;
    utterance.onerror = (event) => { if (event.error !== 'interrupted' && event.error !== 'canceled') finish(); };
    synth.speak(utterance);
  };
  next();
  return {
    stop() {
      if (stopped) return;
      finish();
      synth.cancel();
    },
  };
}
