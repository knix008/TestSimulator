// Numbers as a document writes them (1, i, 가, ㄱ, 甲, ①, 일 …), the text round them ("제%1장", "(%1)")
// and the numbers of headings and lists on the page: the core's pagex.rs has the same rules.

/** What makes up a document's outline: headings, and paragraphs with a level of their own (data-ol). */
export const OUTLINE = 'h1, h2, h3, h4, h5, h6, p[data-ol]';
export const outlineLevel = (el) => Number(/^H[1-6]$/.test(el.tagName) ? el.tagName[1] : el.dataset.ol) || 0;

const cycle = (list, n) => { const all = [...list]; return all[(Math.max(1, n) - 1) % all.length]; };
const romanOf = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
const alphaOf = (n) => { let s = ''; while (n > 0) { n -= 1; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
/** 12 → 십이, 二十 … (up to 9999). */
function counted(n, digits, units) {
  let out = '';
  for (let place = 3; place >= 0; place -= 1) {
    const v = Math.floor(n / 10 ** place) % 10;
    if (!v) continue;
    if (v > 1 || place === 0) out += digits[v - 1];
    if (place > 0) out += units[place - 1];
  }
  return out || String(n);
}

/** Every number format, in the order of the lists. */
export const FORMATS = ['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman', 'hangul', 'hangul-jamo', 'circled', 'circled-hangul', 'circled-alpha', 'korean-digital', 'hanja', 'heavenly-stem', 'heavenly-stem-hanja', 'decimal-leading-zero', 'ordinal', 'symbol', 'none'];

/** A number as `format` writes it, with nothing round it. */
export function numberText(format, n) {
  const at = Math.max(1, Math.round(n));
  switch (format) {
    case 'lower-alpha': return alphaOf(at);
    case 'upper-alpha': return alphaOf(at).toUpperCase();
    case 'lower-roman': return romanOf(at);
    case 'upper-roman': return romanOf(at).toUpperCase();
    case 'hangul': return cycle('가나다라마바사아자차카타파하', at);
    case 'hangul-jamo': return cycle('ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ', at);
    case 'circled': return at <= 20 ? String.fromCodePoint(0x2460 + at - 1) : at <= 35 ? String.fromCodePoint(0x3251 + at - 21) : at <= 50 ? String.fromCodePoint(0x32b1 + at - 36) : String(at);
    case 'circled-hangul': return String.fromCodePoint(0x326e + Math.min(14, at) - 1);
    case 'circled-alpha': return String.fromCodePoint(0x24d0 + Math.min(26, at) - 1);
    case 'korean-digital': return counted(at, '일이삼사오육칠팔구', '십백천');
    case 'hanja': return counted(at, '一二三四五六七八九', '十百千');
    case 'heavenly-stem': return cycle('갑을병정무기경신임계', at);
    case 'heavenly-stem-hanja': return cycle('甲乙丙丁戊己庚辛壬癸', at);
    case 'decimal-leading-zero': return String(at).padStart(2, '0');
    case 'ordinal': { const [a, b] = [at % 10, at % 100]; return `${at}${a === 1 && b !== 11 ? 'st' : a === 2 && b !== 12 ? 'nd' : a === 3 && b !== 13 ? 'rd' : 'th'}`; }
    case 'symbol': return '*'.repeat(Math.min(10, at));
    case 'none': return '';
    default: return String(at);
  }
}

/** A list format and the text round its number: "decimal:(%1)" → ["decimal", "(%1)"]. */
export function listParts(format) {
  const at = String(format ?? '').indexOf(':');
  return at > 0 && at + 1 < format.length ? [format.slice(0, at), format.slice(at + 1)] : [format || 'decimal', null];
}

/** "%1.%2)" with the numbers of `counts`; formatOf(level) names each level's format. */
export function markerText(text, level, counts, formatOf) {
  return String(text).replace(/%([1-9])/g, (m, d) => { const k = Number(d) - 1; return k <= level ? numberText(formatOf(k), counts[k] ?? 1) : ''; });
}

/** Counts headings level by level. */
export function outlineCounter(levels) {
  const counts = [];
  const first = (k) => Math.max(1, levels[k]?.start || 1);
  return (level) => {
    if (!levels[level]) return '';
    while (counts.length <= level) { const k = counts.length; counts.push(k === level ? first(k) - 1 : first(k)); }
    counts.length = level + 1;
    counts[level] += 1;
    return markerText(levels[level].text, level, counts, (k) => levels[k]?.format ?? 'decimal');
  };
}

const CSS_TYPES = { 'lower-latin': 'lower-alpha', 'upper-latin': 'upper-alpha' };
const USUAL = new Set(['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman', 'hangul', 'decimal-leading-zero']);

/** Gives the headings and the list items of `body` the numbers they show (attributes the style sheet reads). */
export function numberAll(body, levels = []) {
  const next = levels.length ? outlineCounter(levels) : null;
  const set = (el, name, value) => { if (value) { if (el.getAttribute(name) !== value) el.setAttribute(name, value); } else if (el.hasAttribute(name)) el.removeAttribute(name); };
  for (const h of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    if (h.closest('.toc')) continue;
    set(h, 'data-hnum', next && h.textContent.trim() ? next(Number(h.tagName[1]) - 1) : '');
  }
  // Lists: only the ones whose numbers the browser cannot write itself.
  for (const ol of body.querySelectorAll('ol')) {
    const [format, text] = listParts(ol.dataset.lf ?? '');
    const ours = ol.dataset.lf && (text || !USUAL.has(format));
    let n = ol.start - 1;
    for (const li of ol.children) {
      if (li.tagName !== 'LI') continue;
      n = li.hasAttribute('value') ? li.value : n + 1;
      li.dataset.n = String(n);
      if (!ours) { set(li, 'data-marker', ''); delete li.dataset.n; continue; }
      if (!text) { set(li, 'data-marker', numberText(format, n) + (/^(circled|none)/.test(format) ? '' : '.')); continue; }
      const [formats, counts] = [[format], [n]];
      for (let up = ol.parentElement?.closest('li'); up && body.contains(up); up = up.parentElement.parentElement?.closest('li')) {
        const list = up.parentElement;
        formats.unshift(listParts(list.dataset?.lf || CSS_TYPES[list.style?.listStyleType] || list.style?.listStyleType || 'decimal')[0]);
        counts.unshift(Number(up.dataset.n) || [...list.children].filter((x) => x.tagName === 'LI').indexOf(up) + (list.start || 1));
      }
      set(li, 'data-marker', markerText(text, counts.length - 1, counts, (k) => formats[k]));
    }
  }
  for (const li of body.querySelectorAll('li[data-n]')) li.removeAttribute('data-n');
}
