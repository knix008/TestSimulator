// Package textmore — AutoCorrect and AutoFormat As You Type (DOM-free, unit-tested).
//   correctTyped(before, typed, opts) → an action after a character was typed, or null:
//     { kind: 'replace', del, ins }               replace the last `del` characters before the caret
//     { kind: 'list', del, bullet }                "- " / "1. " at the start of a paragraph → a list
//     { kind: 'link', del, url }                   a typed URL / e-mail address → hyperlink (del = its length + the boundary)
//     { kind: 'super', from, to }                  ordinal suffix (1st → 1ˢᵗ): characters [from, to) before the caret end
//   `before` is the paragraph's text up to the caret, the typed character included.
//   opts = acSettings() (settings key 'autoCorrect').

export const AC_DEFAULTS = {
  enabled: true,
  quotes: true,          // "straight quotes" → “smart quotes”
  dashes: true,          // -- → —, " - " → " – "
  fractions: true,       // 1/2 → ½
  ordinals: true,        // 1st → 1ˢᵗ (superscript)
  bullets: true,         // "- " / "* " / "1. " / "a) " → automatic bulleted / numbered lists
  urls: true,            // internet and network paths → hyperlinks
  capitalize: true,      // capitalise the first letter of sentences
  twoCaps: true,         // CApitals → Capitals
  days: true,            // monday → Monday
  replace: true,         // the replacement list
  list: null,            // the user's list [[from, to], …] (null = the built-in list)
  autofit: true,         // the AutoFit Options button (text overflowing its placeholder)
};

/** The built-in replacement list (PowerPoint's symbols, common English and Korean typos). */
export const AC_BUILTIN = [
  ['(c)', '©'], ['(C)', '©'], ['(r)', '®'], ['(R)', '®'], ['(tm)', '™'], ['(TM)', '™'], ['(e)', '€'], ['...', '…'],
  [':)', '☺'], [':-)', '☺'], [':(', '☹'], [':-(', '☹'], [':|', '😐'], ['<3', '♥'],
  ['-->', '→'], ['<--', '←'], ['<->', '↔'], ['==>', '⇒'], ['<==', '⇐'], ['<=>', '⇔'], ['=>', '⇒'], ['!=', '≠'], ['+-', '±'], ['<=', '≤'], ['>=', '≥'],
  ['abotu', 'about'], ['acheive', 'achieve'], ['accomodate', 'accommodate'], ['adn', 'and'], ['alot', 'a lot'], ['agian', 'again'], ['becuase', 'because'], ['beleive', 'believe'],
  ['calender', 'calendar'], ['comming', 'coming'], ['definately', 'definitely'], ['dont', "don't"], ['doesnt', "doesn't"], ['enviroment', 'environment'], ['existance', 'existence'],
  ['freind', 'friend'], ['goverment', 'government'], ['hte', 'the'], ['i', 'I'], ["i'm", "I'm"], ["i've", "I've"], ["i'll", "I'll"], ["i'd", "I'd"], ['im', "I'm"], ['isnt', "isn't"],
  ['knowlege', 'knowledge'], ['managment', 'management'], ['neccessary', 'necessary'], ['occured', 'occurred'], ['occurence', 'occurrence'], ['peice', 'piece'], ['probly', 'probably'],
  ['recieve', 'receive'], ['seperate', 'separate'], ['succesful', 'successful'], ['teh', 'the'], ['thier', 'their'], ['tomorow', 'tomorrow'], ['untill', 'until'], ['wierd', 'weird'],
  ['wich', 'which'], ['wont', "won't"], ['yuo', 'you'], ['thats', "that's"], ['cant', "can't"], ['didnt', "didn't"], ['youre', "you're"], ['shoudl', 'should'], ['waht', 'what'],
  ['됬다', '됐다'], ['됬어요', '됐어요'], ['됬습니다', '됐습니다'], ['안됬다', '안 됐다'], ['몇일', '며칠'], ['어떻해', '어떡해'], ['왠만하면', '웬만하면'], ['금새', '금세'], ['오랫만에', '오랜만에'],
  ['희안하다', '희한하다'], ['설겆이', '설거지'], ['일일히', '일일이'], ['깨끗히', '깨끗이'], ['곰곰히', '곰곰이'], ['역활', '역할'], ['어의없다', '어이없다'], ['문안하다', '무난하다'],
  ['뵈요', '봬요'], ['되요', '돼요'], ['않되', '안 돼'], ['구지', '굳이'], ['할께요', '할게요'], ['할께', '할게'], ['갈께요', '갈게요'], ['있슴', '있음'], ['없슴', '없음'], ['낳았다', '나았다'],
];

const BOUNDARY = /[\s.,;:!?)\]}"'”’»]/;
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const CAP_EXCEPT = new Set(['e.g.', 'i.e.', 'etc.', 'vs.', 'cf.', 'approx.', 'no.', 'p.', 'pp.', 'fig.', 'mr.', 'mrs.', 'ms.', 'dr.', 'jr.', 'sr.', 'st.']);
const FRACTIONS = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/3': '⅓', '2/3': '⅔', '1/5': '⅕', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };

export function acList(opts) { return Array.isArray(opts?.list) ? opts.list : AC_BUILTIN; }

/** Paragraph prefixes that start a list ("- ", "1. " …) → bullet. */
export function listPrefix(text) {
  const m = /^\s*([-*•>–]|(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})([.)]))[  ]$/.exec(text);
  if (!m) return null;
  if (!m[3]) {
    const ch = { '-': '–', '*': '•', '•': '•', '>': '➢', '–': '–' }[m[1]];
    return { type: 'char', char: ch };
  }
  const tok = m[2], sep = m[3];
  let style, start = 1;
  if (/^\d+$/.test(tok)) { style = sep === ')' ? '1)' : '1.'; start = Number(tok); }
  else if (/^[ivx]+$/.test(tok) && tok !== 'v' && tok !== 'x' || tok === 'i') { style = sep === ')' ? 'i)' : 'i.'; }
  else if (/^[IVX]+$/.test(tok) && tok.length > 1 || tok === 'I') { style = 'I.'; }
  else if (/^[a-z]$/.test(tok)) { style = sep === ')' ? 'a)' : 'a.'; start = tok.charCodeAt(0) - 96; }
  else if (/^[A-Z]$/.test(tok)) { style = 'A.'; start = tok.charCodeAt(0) - 64; }
  else return null;
  return { type: 'num', style, start };
}

/** Smart quote for a typed straight quote: opening after a space / start / opening bracket. */
export function smartQuote(prevChar, q) {
  const opening = !prevChar || /[\s([{<—–-]/.test(prevChar) || prevChar === '“' || prevChar === '‘';
  if (q === '"') return opening ? '“' : '”';
  return opening ? '‘' : '’';
}

export function correctTyped(before, typed, opts = AC_DEFAULTS) {
  const o = { ...AC_DEFAULTS, ...(opts || {}) };
  if (!o.enabled || !typed) return null;
  const text = String(before);
  // 1. smart quotes (as the quote is typed)
  if (o.quotes && (typed === '"' || typed === "'")) {
    const prev = text.slice(-2, -1);
    // an apostrophe inside a word stays an apostrophe (don't → don’t)
    const q = smartQuote(prev, typed);
    return { kind: 'replace', del: 1, ins: q };
  }
  // 2. list at the start of a paragraph
  if (o.bullets && (typed === ' ' || typed === ' ')) {
    const b = listPrefix(text);
    if (b) return { kind: 'list', del: text.length, bullet: b };
  }
  // 3. replacement-list entries that end in a symbol fire right away: (c) → ©, --> → →
  if (o.replace) {
    for (const [from, to] of acList(o)) {
      if (!from || /[\p{L}\p{N}]$/u.test(from)) continue;
      if (text.endsWith(from)) {
        const pre = text.slice(0, text.length - from.length);
        // "=>" etc. only after a space or at the start (keeps code like a<=b readable when typed with spaces)
        if (/^[<>=!+-]/.test(from) && pre && !/\s$/.test(pre)) continue;
        return { kind: 'replace', del: from.length, ins: to };
      }
    }
  }
  if (!BOUNDARY.test(typed)) return null;
  // the word just finished (between the last whitespace and the boundary)
  const body = text.slice(0, -1);
  const m = /(\S+)$/.exec(body);
  if (!m) return null;
  let word = m[1];
  const wStart = body.length - word.length;
  // trailing punctuation of the word itself ("teh," typed as "teh" + ",")
  // 4. URLs and e-mail addresses
  if (o.urls && /\s/.test(typed)) {
    const url = /^(https?:\/\/[^\s]+|www\.[^\s]+\.[a-z]{2,}[^\s]*|[\w.+-]+@[\w-]+\.[\w.-]+)$/i.exec(word);
    if (url) {
      const w = word.replace(/[.,;:!?]+$/, '');
      const href = /@/.test(w) && !/^https?:/i.test(w) ? `mailto:${w}` : /^www\./i.test(w) ? `http://${w}` : w;
      return { kind: 'link', start: wStart, end: wStart + w.length, del: text.length - wStart, url: href };
    }
  }
  // 5. dashes: word--word → word—word; " - " between words → " – "
  if (o.dashes && /\s/.test(typed)) {
    const d = /^(\S*[^\s-])--([^\s-]\S*)$/.exec(word);
    if (d) return { kind: 'replace', del: word.length + 1, ins: `${d[1]}—${d[2]}${typed}` };
    const en = /(\S) - (\S+)$/.exec(body);
    if (en) return { kind: 'replace', del: en[0].length - 1 + 1, ins: ` – ${en[2]}${typed}` };
  }
  // 6. fractions and ordinals
  if (o.fractions && FRACTIONS[word]) return { kind: 'replace', del: word.length + 1, ins: FRACTIONS[word] + typed };
  if (o.ordinals && /^\d+(st|nd|rd|th)$/i.test(word)) {
    const n = Number(word.slice(0, -2));
    const want = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    if (word.slice(-2).toLowerCase() === want) return { kind: 'super', from: body.length - 2, to: body.length };
  }
  // 7. the replacement list (whole words)
  if (o.replace) {
    const hit = acList(o).find(([from]) => from && /[\p{L}\p{N}]$/u.test(from) && from === word);
    if (hit) word = hit[1];
    const hitCI = !hit && acList(o).find(([from]) => from && /^[a-z]+$/.test(from) && from === word.toLowerCase() && /^[A-Z][a-z]+$/.test(word));
    if (hitCI) word = hitCI[1][0].toUpperCase() + hitCI[1].slice(1);
  }
  // 8. two initial capitals, days of the week, first letter of a sentence
  if (o.twoCaps && /^[A-Z]{2}[a-z]{2,}$/.test(word)) word = word[0] + word[1].toLowerCase() + word.slice(2);
  if (o.days && DAYS.includes(word.toLowerCase()) && /^[a-z]/.test(word)) word = word[0].toUpperCase() + word.slice(1);
  if (o.capitalize && /^[a-z]/.test(word) && /[.!?\s]/.test(typed)) {
    const pre = body.slice(0, wStart);
    const prevWord = /(\S+)\s+$/.exec(pre)?.[1] || '';
    const sentenceStart = !pre.trim() || (/[.!?]["”’)]?\s+$/.test(pre) && !CAP_EXCEPT.has(prevWord.toLowerCase()) && !/^\w\.$/.test(prevWord));
    const looksLikeUrl = /[/@\\]|\.\w/.test(word) || /^www/i.test(word);
    if (sentenceStart && !looksLikeUrl && !(typed === '.' && CAP_EXCEPT.has(`${word}.`.toLowerCase()))) word = word[0].toUpperCase() + word.slice(1);
  }
  if (word !== m[1]) return { kind: 'replace', del: m[1].length + 1, ins: word + typed };
  return null;
}

/** "AutoFit Options" — does the text need the button? (rendered text taller than its box) */
export function overflows(textHeight, boxHeight, fit = 1) { return textHeight > boxHeight + 1 || fit < 0.999; }

/**
 * Split Text Between Two Slides: the paragraphs of a body divided in two halves by text length.
 * → [firstParagraphs, secondParagraphs]
 */
export function splitParagraphs(paragraphs) {
  const len = (p) => Math.max(1, p.runs.map((r) => r.text).join('').length);
  const total = paragraphs.reduce((a, p) => a + len(p), 0);
  let acc = 0, cut = paragraphs.length;
  for (let i = 0; i < paragraphs.length; i++) { acc += len(paragraphs[i]); if (acc >= total / 2) { cut = i + 1; break; } }
  cut = Math.min(Math.max(1, cut), paragraphs.length - 1);
  return [paragraphs.slice(0, cut), paragraphs.slice(cut)];
}
