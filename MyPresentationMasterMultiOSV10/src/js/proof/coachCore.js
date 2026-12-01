// Presenter Coach analysis (DOM-free, unit tested): pace (words per minute), filler words,
// repetitive language, reading the slide text aloud, inclusive-language hints and timings.
import { tokenize } from './spellEngine.js';

export const PACE = { slow: 100, fast: 165 };   // words per minute (PowerPoint Presenter Coach uses about the same band)

const FILLERS = {
  en: ['um', 'umm', 'uh', 'uhm', 'erm', 'er', 'ah', 'hmm', 'like', 'basically', 'actually', 'literally', 'you know', 'i mean', 'kind of', 'sort of', 'so yeah', 'okay so', 'you see', 'right'],
  ko: ['음', '어', '아', '에', '저', '그', '뭐', '이제', '약간', '그러니까', '막', '그냥', '사실', '진짜', '있잖아요', '뭐랄까', '그니까'],
};
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'is', 'are', 'was', 'were', 'be', 'it', 'this', 'that', 'we', 'you', 'i', 'they', 'he', 'she', 'our', 'your', 'as', 'by', 'from', 'so', 'if', 'not', 'can', 'will', 'do', 'have', 'has', 'there', 'their', 'what', 'which', 'about',
  '그리고', '그래서', '하지만', '이', '그', '저', '것', '수', '등', '및', '를', '을', '는', '은', '가', '에', '의', '도', '로', '으로', '있습니다', '합니다', '입니다', '있는', '하는', '우리', '저희']);

/** [found, suggestion, lang] — inclusive, non-ableist, gender-neutral alternatives. */
export const INCLUSIVE = [
  ['chairman', 'chair, chairperson'], ['chairmen', 'chairs'], ['mankind', 'humankind, people'], ['manpower', 'workforce, staff'], ['man-hours', 'person-hours'],
  ['man hours', 'person-hours'], ['manmade', 'artificial, synthetic'], ['man-made', 'artificial, synthetic'], ['policeman', 'police officer'], ['policemen', 'police officers'],
  ['fireman', 'firefighter'], ['firemen', 'firefighters'], ['businessman', 'businessperson, executive'], ['businessmen', 'businesspeople'], ['salesman', 'salesperson'],
  ['spokesman', 'spokesperson'], ['stewardess', 'flight attendant'], ['mailman', 'mail carrier'], ['foreman', 'supervisor'], ['workmanship', 'craft, quality of work'],
  ['guys', 'everyone, folks, team'], ['ladies and gentlemen', 'everyone, distinguished guests'], ['blacklist', 'blocklist, denylist'], ['whitelist', 'allowlist'],
  ['master and slave', 'primary and replica'], ['slave', 'replica, secondary'], ['crazy', 'surprising, wild'], ['insane', 'incredible, extreme'], ['lame', 'weak, disappointing'],
  ['dumb', 'pointless, silly'], ['crippled', 'impaired, slowed'], ['blind spot', 'gap, oversight'], ['tone-deaf', 'insensitive'], ['grandfathered', 'legacy, exempt'],
  ['handicapped', 'disabled, person with a disability'], ['the elderly', 'older people'], ['illegal alien', 'undocumented person'],
  ['미망인', '고인의 배우자'], ['처녀작', '첫 작품'], ['학부형', '학부모'], ['살색', '살구색'], ['벙어리장갑', '손모아장갑'], ['결손가정', '한부모가정'], ['장애자', '장애인'],
  ['유모차', '유아차'], ['정상인', '비장애인'], ['저출산', '저출생'], ['몰래카메라', '불법 촬영'], ['여직원', '직원'], ['여교사', '교사'], ['맹인', '시각장애인'], ['귀머거리', '청각장애인'],
];

const words = (s) => tokenize(s).filter((x) => x.script !== 'number' || true).map((x) => x.word.toLowerCase());

export function paceOf(wpm) { return wpm < PACE.slow ? 'slow' : wpm > PACE.fast ? 'fast' : 'good'; }

/** Count fillers in a transcript: [{ word, count }] */
export function countFillers(text, lang = 'en') {
  const list = [...FILLERS.en, ...(/^ko/.test(lang) ? FILLERS.ko : [])];
  const toks = words(text);
  const joined = ` ${toks.join(' ')} `;
  const out = [];
  for (const f of list) {
    let n;
    if (f.includes(' ')) n = joined.split(` ${f} `).length - 1;
    else n = toks.filter((w) => w === f).length;
    // "like" / "right" / "actually" are often fine: only count them when frequent
    if (['like', 'right', 'actually'].includes(f) && n < 3) n = 0;
    if (n) out.push({ word: f, count: n });
  }
  return out.sort((a, b) => b.count - a.count);
}

/** Repeated phrases (2–3 words) and words (≥ 3 letters, not stop words): [{ phrase, count }] */
export function repetitive(text) {
  const toks = words(text);
  const counts = new Map();
  for (let n = 3; n >= 2; n--) {
    for (let i = 0; i + n <= toks.length; i++) {
      const g = toks.slice(i, i + n);
      if (g.every((w) => STOP.has(w)) || g.some((w) => FILLERS.en.includes(w) || FILLERS.ko.includes(w))) continue;
      const k = g.join(' ');
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  const phrases = [...counts].filter(([, c]) => c >= 3).map(([phrase, count]) => ({ phrase, count }));
  const wc = new Map();
  for (const w of toks) if (w.length >= 3 && !STOP.has(w) && !FILLERS.en.includes(w) && !FILLERS.ko.includes(w)) wc.set(w, (wc.get(w) || 0) + 1);
  const limit = Math.max(5, Math.ceil(toks.length * 0.04));
  const single = [...wc].filter(([w, c]) => c >= limit && !phrases.some((p) => p.phrase.split(' ').includes(w))).map(([phrase, count]) => ({ phrase, count }));
  // keep the longest phrases (drop 2-word phrases inside an equally frequent 3-word one)
  const kept = phrases.filter((p) => !phrases.some((q) => q !== p && q.phrase.includes(p.phrase) && q.count >= p.count));
  return [...kept, ...single].sort((a, b) => b.count - a.count).slice(0, 12);
}

/** Share (0..1) of the slide's word triples that were spoken verbatim. */
export function readingRatio(spoken, slideText) {
  const tri = (s) => { const w = words(s); const g = new Set(); for (let i = 0; i + 3 <= w.length; i++) g.add(w.slice(i, i + 3).join(' ')); return g; };
  const a = tri(slideText);
  if (a.size < 4) return 0;
  const b = tri(spoken);
  let n = 0;
  for (const g of a) if (b.has(g)) n++;
  return n / a.size;
}

export function inclusiveHints(text) {
  const low = ` ${String(text).toLowerCase().replace(/\s+/g, ' ')} `;
  const out = [];
  for (const [found, suggest] of INCLUSIVE) {
    const hangul = /[가-힣]/.test(found);
    const hit = hangul ? low.includes(found) : new RegExp(`(^|[^a-z])${found.replace(/[-]/g, '[- ]?')}([^a-z]|$)`).test(low);
    if (hit) out.push({ found, suggest });
  }
  return out;
}

/**
 * segments: [{ slideIndex, text }] (final recognition results in order)
 * slideSeconds: { [slideIndex]: seconds }  slideTexts: [string]  durationSec
 */
export function analyzeRehearsal({ segments = [], slideSeconds = {}, slideTexts = [], durationSec = 0, lang = 'en' }) {
  const all = segments.map((s) => s.text).join(' ');
  const totalWords = words(all).length;
  const spokenSec = durationSec || Object.values(slideSeconds).reduce((a, b) => a + b, 0);
  const wpm = spokenSec > 0 ? Math.round(totalWords / (spokenSec / 60)) : 0;
  const perSlide = [];
  const idxs = new Set([...Object.keys(slideSeconds).map(Number), ...segments.map((s) => s.slideIndex)]);
  for (const i of [...idxs].sort((a, b) => a - b)) {
    const text = segments.filter((s) => s.slideIndex === i).map((s) => s.text).join(' ');
    const w = words(text).length;
    const sec = slideSeconds[i] || 0;
    const swpm = sec > 5 ? Math.round(w / (sec / 60)) : 0;
    const ratio = readingRatio(text, slideTexts[i] || '');
    perSlide.push({ index: i, seconds: Math.round(sec * 10) / 10, words: w, wpm: swpm, pace: swpm ? paceOf(swpm) : null, readingRatio: Math.round(ratio * 100) / 100, reading: ratio >= 0.5, fillers: countFillers(text, lang).reduce((a, f) => a + f.count, 0), text });
  }
  const fillers = countFillers(all, lang);
  return {
    totalWords, durationSec: Math.round(spokenSec), wpm, pace: totalWords ? paceOf(wpm) : null,
    fillers, fillerTotal: fillers.reduce((a, f) => a + f.count, 0),
    repeats: repetitive(all), inclusive: inclusiveHints(all),
    readingSlides: perSlide.filter((p) => p.reading).map((p) => p.index),
    perSlide, transcript: all,
  };
}
