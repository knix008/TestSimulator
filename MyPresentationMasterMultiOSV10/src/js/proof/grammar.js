// Offline grammar & style rules (DOM-free, unit tested). Each rule finds a range of a
// paragraph's text and proposes a replacement; which rules run is chosen in Settings › Proofing.
// The AI grammar check (proofAi.js) adds deeper findings on request.
import { INCLUSIVE } from './coachCore.js';

/** Rule ids, their group and whether they are on by default. */
export const GRAMMAR_RULES = [
  { id: 'repeated', group: 'grammar', on: true },        // "the the"
  { id: 'aAn', group: 'grammar', on: true },             // "a orange", "an car"
  { id: 'agreement', group: 'grammar', on: true },       // "they was", "he were", "it are"
  { id: 'confused', group: 'grammar', on: true },        // "could of", "should of", "alot"
  { id: 'capital', group: 'punctuation', on: true },     // sentence starts with a lowercase letter
  { id: 'spaces', group: 'punctuation', on: true },      // double spaces, space before , . ! ?
  { id: 'koSpacing', group: 'grammar', on: true },       // 할수 있다 → 할 수 있다, 것같다 → 것 같다
  { id: 'wordy', group: 'style', on: false },            // "in order to" → "to"
  { id: 'passive', group: 'style', on: false },          // "was made by"
  { id: 'inclusive', group: 'style', on: true },         // "chairman" → "chair"
];
export const defaultRules = () => Object.fromEntries(GRAMMAR_RULES.map((r) => [r.id, r.on]));

const VOWEL_SOUND_EXCEPTIONS_AN = /^(hour|honest|honor|honour|heir|herb(?!al)|mba|mri|fbi|faq|sms|x-?ray|nda|llc)/i;
const CONSONANT_SOUND_EXCEPTIONS_A = /^(uni(?!nt|mp|nh|nf|ns)|use|usu|usa|euro|one|once|ubiq|util|uk\b|ufo|u-|uter|ura)/i;
const WORDY = [
  ['in order to', 'to'], ['due to the fact that', 'because'], ['at this point in time', 'now'], ['in the event that', 'if'],
  ['for the purpose of', 'for'], ['in spite of the fact that', 'although'], ['a large number of', 'many'], ['is able to', 'can'],
  ['are able to', 'can'], ['in the near future', 'soon'], ['at the present time', 'now'], ['with regard to', 'about'], ['in close proximity to', 'near'],
];
const CONFUSED = [[/\b(could|should|would|must|might) of\b/gi, (m, a) => `${a} have`], [/\balot\b/gi, () => 'a lot'], [/\bnoone\b/gi, () => 'no one'], [/\beachother\b/gi, () => 'each other'], [/\birregardless\b/gi, () => 'regardless']];
const AGREE = [[/\b(they|we|you) was\b/gi, (m, a) => `${a} were`], [/\b(he|she|it) were\b/gi, (m, a) => `${a} was`], [/\b(he|she|it) (don't|have)\b/gi, (m, a, b) => `${a} ${b === "don't" ? "doesn't" : 'has'}`], [/\b(I|they|we|you) (has|is|does)\b/g, (m, a, b) => `${a} ${{ has: 'have', is: a === 'I' ? 'am' : 'are', does: 'do' }[b]}`]];

const keepCase = (orig, rep) => (orig[0] && orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase() ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep);

/**
 * Grammar / style findings in one paragraph of text.
 * rules: { ruleId: bool } (missing = default) → [{ start, end, word, suggestion, rule }]
 */
export function grammarIssues(text, rules = {}) {
  const on = (id) => rules[id] ?? GRAMMAR_RULES.find((r) => r.id === id)?.on;
  const out = [];
  const push = (start, end, suggestion, rule) => { if (!out.some((o) => start < o.end && end > o.start)) out.push({ start, end, word: text.slice(start, end), suggestion, rule }); };
  const s = String(text);
  if (on('repeated')) for (const m of s.matchAll(/\b([A-Za-z]+|[가-힣]+)\s+\1\b/gi)) if (m[1].toLowerCase() !== 'that' && m[1].toLowerCase() !== 'had' && m[1] === m[0].split(/\s+/)[1]) push(m.index, m.index + m[0].length, m[1], 'repeated');
  if (on('aAn')) for (const m of s.matchAll(/\b(a|an|A|An)\s+([A-Za-z][\w-]*)/g)) {
    const w = m[2];
    if (/^[A-Z]{2,}$/.test(w)) continue;   // acronyms: skip (sound depends on letters)
    const vowel = (/^[aeiou]/i.test(w) && !CONSONANT_SOUND_EXCEPTIONS_A.test(w)) || VOWEL_SOUND_EXCEPTIONS_AN.test(w);
    const isAn = /^an$/i.test(m[1]);
    if (vowel !== isAn) push(m.index, m.index + m[1].length, keepCase(m[1], vowel ? 'an' : 'a'), 'aAn');
  }
  if (on('agreement')) for (const [re, fn] of AGREE) for (const m of s.matchAll(re)) push(m.index, m.index + m[0].length, keepCase(m[0], fn(...m)), 'agreement');
  if (on('confused')) for (const [re, fn] of CONFUSED) for (const m of s.matchAll(re)) push(m.index, m.index + m[0].length, keepCase(m[0], fn(...m)), 'confused');
  if (on('spaces')) {
    for (const m of s.matchAll(/(\S)( {2,})(?=\S)/g)) push(m.index + 1, m.index + 1 + m[2].length, ' ', 'spaces');
    for (const m of s.matchAll(/(\w) +([,.!?;:])(?=\s|$)/g)) push(m.index + 1, m.index + m[0].length, m[2], 'spaces');
  }
  if (on('capital')) {
    // a sentence after ". " inside a paragraph that starts with a lowercase letter (bullets may
    // start lowercase; not after abbreviations like "e.g.")
    for (const m of s.matchAll(/([.!?]\s+)([a-z][a-z]+)/g)) {
      if (/\b(e\.g|i\.e|etc|vs|approx|cf|no)\.\s*$/i.test(s.slice(Math.max(0, m.index - 6), m.index + m[1].length))) continue;
      const st = m.index + m[1].length;
      push(st, st + m[2].length, m[2][0].toUpperCase() + m[2].slice(1), 'capital');
    }
  }
  if (on('koSpacing')) {
    for (const m of s.matchAll(/([가-힣])(수)(\s?)(있|없)/g)) if (!/^(가|자|보|교|박|기|의|호|국|접|횟|점|변|정|함|인)$/.test(m[1])) push(m.index + 1, m.index + 2, m[3] ? ' 수' : ' 수 ', 'koSpacing');
    for (const m of s.matchAll(/([가-힣])(것)(같)/g)) push(m.index + 1, m.index + 3, '것 같', 'koSpacing');
    for (const m of s.matchAll(/(할|될|볼|갈|줄|알)(때)/g)) push(m.index, m.index + 2, `${m[1]} 때`, 'koSpacing');
  }
  if (on('wordy')) for (const [w, r] of WORDY) for (const m of s.matchAll(new RegExp(`\\b${w}\\b`, 'gi'))) push(m.index, m.index + m[0].length, keepCase(m[0], r), 'wordy');
  if (on('passive')) for (const m of s.matchAll(/\b(is|are|was|were|been|being|be)\s+(\w+ed|made|done|given|taken|written|shown|seen|built|sold|known)\s+by\b/gi)) push(m.index, m.index + m[0].length, null, 'passive');   // a hint: no automatic rewrite
  if (on('inclusive')) {
    const low = s.toLowerCase();
    for (const [found, suggest] of INCLUSIVE) {
      const hangul = /[가-힣]/.test(found);
      const re = hangul ? new RegExp(found, 'g') : new RegExp(`\\b${found.replace(/-/g, '[- ]?')}\\b`, 'gi');
      for (const m of (hangul ? s : low).matchAll(re)) push(m.index, m.index + m[0].length, keepCase(s.slice(m.index, m.index + m[0].length), suggest.split(',')[0].trim()), 'inclusive');
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

// ── whole document ──
import { slideTextBodies, paraText, runAt } from './proofCore.js';

/** Grammar findings of a document: [{ slideId, slideIndex, elId, cell, para, start, end, word, suggestion, rule, kind: 'grammar' }] */
export function documentGrammarIssues(doc, { rules = {}, ignoredOnce = new Set(), ignored = new Set(), notes = true } = {}) {
  const out = [];
  doc.slides.forEach((s, si) => {
    for (const { el, cell, tb } of slideTextBodies(s)) tb.paragraphs.forEach((p, para) => {
      const text = paraText(p);
      for (const g of grammarIssues(text, rules)) {
        const run = runAt(p, g.start);
        if (run?.noProof || run?.lang === 'zxx') continue;
        const it = { slideId: s.id, slideIndex: si, elId: el.id, cell, para, ...g, kind: 'grammar', notes: false };
        if (ignored.has(`${g.rule}|${g.word}`) || ignoredOnce.has(grammarKey(it))) continue;
        out.push(it);
      }
    });
    if (notes && s.notes) s.notes.split('\n').forEach((line, para) => {
      for (const g of grammarIssues(line, rules)) {
        const it = { slideId: s.id, slideIndex: si, elId: null, cell: null, para, ...g, kind: 'grammar', notes: true };
        if (!ignored.has(`${g.rule}|${g.word}`) && !ignoredOnce.has(grammarKey(it))) out.push(it);
      }
    });
  });
  return out;
}
export const grammarKey = (it) => `g|${it.slideId}|${it.elId || 'notes'}|${it.cell ? `${it.cell.r},${it.cell.c}` : ''}|${it.para}|${it.start}|${it.word}`;
