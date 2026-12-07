// AutoCorrect and AutoFormat as you type (as in Word and Pages). After each typed character:
//  · symbols: (c) © (r) ® (tm) ™ ... … -> → <- ← => ⇒ <=> ⇔ != ≠ +- ± 1/2 ½ 1/4 ¼ 3/4 ¾
//  · dashes: "word--word" becomes an em dash, " -- " an en dash
//  · smart quotes: ' and " become ‘ ’ and “ ” (opening after a space or bracket, else closing)
//  · lists: "1. ", "1) ", "a. " at the start of a paragraph start a numbered list; "* ", "- ", "• " a
//    bulleted one; "[ ] " a checklist (the marker goes, the command runs)
//  · links: a web address followed by a space or Enter becomes a link
//  · sentence capitals (off by default): the first letter of a sentence becomes a capital
// Each part can be turned off in the settings. autoFormat() changes the text where it is (the change
// joins the typing's undo step) and returns the command to run for a list, or ''.

const SYMBOLS = [
  ['<=>', '⇔'], ['(tm)', '™'], ['(TM)', '™'], ['(c)', '©'], ['(C)', '©'], ['(r)', '®'], ['(R)', '®'],
  ['...', '…'], ['->', '→'], ['<-', '←'], ['=>', '⇒'], ['!=', '≠'], ['+-', '±'],
];
const FRACTIONS = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/3': '⅓', '2/3': '⅔' };
const LISTS = [
  [/^\d{1,3}[.)]$/, 'numbering'],
  [/^[a-z][.)]$/, 'numbering'],
  [/^[*\-•]$/, 'bullets'],
  [/^\[[ xX]?\]$/, 'checklist'],
];
const OPENERS = /[\s([{<“‘ —–-]/;

/** The text node and offset of a collapsed caret inside `root`, or null. */
function caretText(root) {
  const sel = getSelection();
  if (!sel?.rangeCount || !sel.isCollapsed) return null;
  const { startContainer: node, startOffset: offset } = sel.getRangeAt(0);
  if (node.nodeType !== Node.TEXT_NODE || !root.contains(node)) return null;
  if (node.parentElement?.closest('code, pre, .math, .field, a, [contenteditable="false"]')) return null;
  return { node, offset };
}

/** Replaces `length` characters before `offset` in text node `node` with `text`; the caret goes after it. */
function replaceBefore(node, offset, length, text) {
  node.replaceData(offset - length, length, text);
  const at = offset - length + text.length;
  const range = document.createRange();
  range.setStart(node, at);
  range.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  return at;
}

/** The paragraph-like block holding `node`. */
const blockOf = (node, root) => {
  const el = node.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote');
  return el && root.contains(el) ? el : null;
};

/** The text of `block` before the caret (`node`, `offset`). */
function textBefore(block, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(block);
  range.setEnd(node, offset);
  return range.toString();
}

/**
 * Runs after the character `typed` went in at the caret in `root`. options: { autoCorrect, smartQuotes,
 * autoLists, autoLinks, capitalize } (true = on). Returns the list command to run ('numbering',
 * 'bullets', 'checklist') or ''.
 */
export function autoFormat(root, typed, options = {}) {
  if (typeof typed !== 'string' || [...typed].length !== 1) return '';
  const at = caretText(root);
  if (!at) return '';
  let { node, offset } = at;
  const before = node.data.slice(0, offset);
  // Smart quotes.
  if (options.smartQuotes && (typed === '"' || typed === "'") && before.endsWith(typed)) {
    const prev = before.slice(-2, -1);
    const open = !prev || OPENERS.test(prev);
    const curly = typed === '"' ? (open ? '“' : '”') : (open ? '‘' : '’');
    replaceBefore(node, offset, 1, curly);
    return '';
  }
  if (options.autoCorrect !== false) {
    for (const [from, to] of SYMBOLS) {
      if (before.endsWith(from)) {
        replaceBefore(node, offset, from.length, to);
        return '';
      }
    }
    // Dashes: "a--b" (on the letter after) and " -- " (on the space after).
    const dash = /(\S)--([^\s-])$/.exec(before);
    if (dash) { replaceBefore(node, offset, 4, `${dash[1]}—${dash[2]}`); return ''; }
    if (/\s--\s$/.test(before) || /^--\s$/.test(before)) { replaceBefore(node, offset, 3, '– '); return ''; }
    if (typed === ' ' || /[.,;:!?)]/.test(typed)) {
      const frac = /(^|\s)(\d\/\d)(\s|[.,;:!?)])$/.exec(before);
      if (frac && FRACTIONS[frac[2]]) { replaceBefore(node, offset, frac[2].length + 1, FRACTIONS[frac[2]] + frac[3]); return ''; }
    }
  }
  const block = blockOf(node, root);
  if (!block) return '';
  const lineBefore = textBefore(block, node, offset);
  // Lists: a marker and a space at the start of a plain paragraph.
  // (A space typed at the end of a line comes in as a no-break space.)
  if (options.autoLists !== false && (typed === ' ' || typed === ' ') && block.tagName === 'P' && !block.closest('li, td, th')) {
    const marker = lineBefore.slice(0, -1);
    const hit = LISTS.find(([re]) => re.test(marker));
    if (hit && /[  ]$/.test(lineBefore) && node.data.startsWith(marker) && offset === marker.length + 1) {
      replaceBefore(node, offset, marker.length + 1, '');
      // An emptied paragraph keeps a line (and the caret in it), so the next letter goes into the list.
      if (!block.textContent) {
        node.remove();
        block.innerHTML = '<br>';
        const caret = document.createRange();
        caret.setStart(block, 0);
        caret.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(caret);
      }
      return hit[1];
    }
  }
  // Links: an address ended by a space.
  if (options.autoLinks !== false && (typed === ' ' || typed === ' ')) {
    const word = /(?:^|\s)((?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)])\s$/.exec(before);
    if (word) {
      const url = word[1];
      const start = offset - 1 - url.length;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + url.length);
      const a = document.createElement('a');
      a.href = url.startsWith('www.') ? `https://${url}` : url;
      range.surroundContents(a);
      // The caret after the space that followed.
      const after = a.nextSibling;
      if (after?.nodeType === Node.TEXT_NODE) {
        const caret = document.createRange();
        caret.setStart(after, Math.min(1, after.length));
        caret.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(caret);
      }
      return '';
    }
  }
  // Sentence capitals: the word just ended starts a sentence.
  if (options.capitalize && /[\s.,;:!?]/.test(typed)) {
    const m = /(^|[.!?]\s+)([a-z])([a-z]*)[\s.,;:!?]$/.exec(lineBefore);
    if (m && !/\b(e\.g|i\.e|etc|vs|cf)\.\s+[a-z]+.$/i.test(lineBefore)) {
      const word = m[2] + m[3];
      const local = before.length - 1 - word.length;
      if (local >= 0 && node.data.slice(local, local + word.length) === word) node.replaceData(local, 1, m[2].toUpperCase());
    }
  }
  return '';
}
