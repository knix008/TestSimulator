// Package textmore — Unicode data for Insert › Symbol (DOM-free, unit-tested): the subsets
// (Unicode blocks), the Special Characters list, character names (unicodeNames.json + computed
// Hangul / CJK names), search by name or code, character-code parsing.
/** Unicode blocks offered as subsets: [first, last, ko, en]. */
export const BLOCKS = [
  [0x0020, 0x007F, '기본 라틴 문자', 'Basic Latin'], [0x00A0, 0x00FF, '라틴-1 보충', 'Latin-1 Supplement'], [0x0100, 0x017F, '라틴 확장-A', 'Latin Extended-A'], [0x0180, 0x024F, '라틴 확장-B', 'Latin Extended-B'],
  [0x0250, 0x02AF, 'IPA 확장', 'IPA Extensions'], [0x02B0, 0x02FF, '공백 수정 문자', 'Spacing Modifier Letters'], [0x0300, 0x036F, '결합 분음 기호', 'Combining Diacritical Marks'],
  [0x0370, 0x03FF, '그리스 문자 및 콥트 문자', 'Greek and Coptic'], [0x0400, 0x04FF, '키릴 문자', 'Cyrillic'], [0x0530, 0x058F, '아르메니아 문자', 'Armenian'], [0x0590, 0x05FF, '히브리 문자', 'Hebrew'],
  [0x0600, 0x06FF, '아랍 문자', 'Arabic'], [0x0900, 0x097F, '데바나가리 문자', 'Devanagari'], [0x0E00, 0x0E7F, '타이 문자', 'Thai'], [0x10A0, 0x10FF, '조지아 문자', 'Georgian'], [0x1100, 0x11FF, '한글 자모', 'Hangul Jamo'],
  [0x1E00, 0x1EFF, '라틴 확장 추가', 'Latin Extended Additional'], [0x1F00, 0x1FFF, '그리스 문자 확장', 'Greek Extended'], [0x2000, 0x206F, '일반 문장 부호', 'General Punctuation'],
  [0x2070, 0x209F, '위 첨자 및 아래 첨자', 'Superscripts and Subscripts'], [0x20A0, 0x20CF, '통화 기호', 'Currency Symbols'], [0x20D0, 0x20FF, '기호용 결합 분음 기호', 'Combining Marks for Symbols'],
  [0x2100, 0x214F, '문자 모양 기호', 'Letterlike Symbols'], [0x2150, 0x218F, '숫자 형식', 'Number Forms'], [0x2190, 0x21FF, '화살표', 'Arrows'], [0x2200, 0x22FF, '수학 연산자', 'Mathematical Operators'],
  [0x2300, 0x23FF, '기타 기술 기호', 'Miscellaneous Technical'], [0x2400, 0x243F, '제어 그림 문자', 'Control Pictures'], [0x2460, 0x24FF, '괄호 영숫자', 'Enclosed Alphanumerics'], [0x2500, 0x257F, '상자 그리기', 'Box Drawing'],
  [0x2580, 0x259F, '블록 요소', 'Block Elements'], [0x25A0, 0x25FF, '도형', 'Geometric Shapes'], [0x2600, 0x26FF, '기타 기호', 'Miscellaneous Symbols'], [0x2700, 0x27BF, '딩뱃 기호', 'Dingbats'],
  [0x27C0, 0x27EF, '기타 수학 기호-A', 'Miscellaneous Mathematical Symbols-A'], [0x27F0, 0x27FF, '보충 화살표-A', 'Supplemental Arrows-A'], [0x2800, 0x28FF, '점자 패턴', 'Braille Patterns'],
  [0x2900, 0x297F, '보충 화살표-B', 'Supplemental Arrows-B'], [0x2980, 0x29FF, '기타 수학 기호-B', 'Miscellaneous Mathematical Symbols-B'], [0x2A00, 0x2AFF, '보충 수학 연산자', 'Supplemental Mathematical Operators'],
  [0x2B00, 0x2BFF, '기타 기호 및 화살표', 'Miscellaneous Symbols and Arrows'], [0x3000, 0x303F, 'CJK 기호 및 문장 부호', 'CJK Symbols and Punctuation'], [0x3040, 0x309F, '히라가나', 'Hiragana'], [0x30A0, 0x30FF, '가타카나', 'Katakana'],
  [0x3130, 0x318F, '한글 호환 자모', 'Hangul Compatibility Jamo'], [0x3200, 0x32FF, '괄호 CJK 문자 및 월', 'Enclosed CJK Letters and Months'], [0x3300, 0x33FF, 'CJK 호환용 문자', 'CJK Compatibility'],
  [0x4E00, 0x9FFF, 'CJK 통합 한자', 'CJK Unified Ideographs'], [0xAC00, 0xD7A3, '한글 음절', 'Hangul Syllables'], [0xFB00, 0xFB4F, '알파벳 표시 형태', 'Alphabetic Presentation Forms'],
  [0xFE30, 0xFE4F, 'CJK 호환용 형태', 'CJK Compatibility Forms'], [0xFF00, 0xFFEF, '반자 및 전자 형태', 'Halfwidth and Fullwidth Forms'], [0xFFF0, 0xFFFD, '특수 문자', 'Specials'],
  [0x1D400, 0x1D7FF, '수학 영숫자 기호', 'Mathematical Alphanumeric Symbols'], [0x1F000, 0x1F02F, '마작 타일', 'Mahjong Tiles'], [0x1F100, 0x1F1FF, '괄호 영숫자 보충', 'Enclosed Alphanumeric Supplement'],
  [0x1F300, 0x1F5FF, '기타 기호 및 그림 문자', 'Miscellaneous Symbols and Pictographs'], [0x1F600, 0x1F64F, '이모티콘', 'Emoticons'], [0x1F680, 0x1F6FF, '교통 및 지도 기호', 'Transport and Map Symbols'],
  [0x1F900, 0x1F9FF, '보충 기호 및 그림 문자', 'Supplemental Symbols and Pictographs'], [0x1FA70, 0x1FAFF, '기호 및 그림 문자 확장-A', 'Symbols and Pictographs Extended-A'],
];
export const blockOf = (cp) => BLOCKS.find((b) => cp >= b[0] && cp <= b[1]) || null;

/** Special Characters tab: [char, name key, shortcut]. */
export const SPECIALS = [
  ['—', 'sym.sp.emDash', 'Alt+Ctrl+Num -'], ['–', 'sym.sp.enDash', 'Ctrl+Num -'], ['‑', 'sym.sp.nbHyphen', 'Ctrl+Shift+_'], ['­', 'sym.sp.optHyphen', 'Ctrl+-'],
  [' ', 'sym.sp.emSpace', ''], [' ', 'sym.sp.enSpace', ''], [' ', 'sym.sp.qSpace', ''], [' ', 'sym.sp.nbSpace', 'Ctrl+Shift+Space'],
  ['©', 'sym.sp.copyright', 'Alt+Ctrl+C'], ['®', 'sym.sp.registered', 'Alt+Ctrl+R'], ['™', 'sym.sp.trademark', 'Alt+Ctrl+T'], ['§', 'sym.sp.section', ''], ['¶', 'sym.sp.paragraph', ''],
  ['…', 'sym.sp.ellipsis', 'Alt+Ctrl+.'], ['‘', 'sym.sp.lsquo', "Ctrl+`,`"], ['’', 'sym.sp.rsquo', "Ctrl+','"], ['“', 'sym.sp.ldquo', 'Ctrl+`,"'], ['”', 'sym.sp.rdquo', "Ctrl+',\""],
  ['†', 'sym.sp.dagger', ''], ['‡', 'sym.sp.ddagger', ''], ['•', 'sym.sp.bullet', ''], ['°', 'sym.sp.degree', ''], ['​', 'sym.sp.zwsp', ''], ['‌', 'sym.sp.zwnj', ''], ['‍', 'sym.sp.zwj', ''],
];

const JAMO_L = ['G', 'GG', 'N', 'D', 'DD', 'R', 'M', 'B', 'BB', 'S', 'SS', '', 'J', 'JJ', 'C', 'K', 'T', 'P', 'H'];
const JAMO_V = ['A', 'AE', 'YA', 'YAE', 'EO', 'E', 'YEO', 'YE', 'O', 'WA', 'WAE', 'OE', 'YO', 'U', 'WEO', 'WE', 'WI', 'YU', 'EU', 'YI', 'I'];
const JAMO_T = ['', 'G', 'GG', 'GS', 'N', 'NJ', 'NH', 'D', 'L', 'LG', 'LM', 'LB', 'LS', 'LT', 'LP', 'LH', 'M', 'B', 'BS', 'S', 'SS', 'NG', 'J', 'C', 'K', 'T', 'P', 'H'];
/** The Unicode name of a code point ('' when unknown). */
export function charName(cp, table = null) {
  if (cp >= 0xAC00 && cp <= 0xD7A3) { const s = cp - 0xAC00; return `HANGUL SYLLABLE ${JAMO_L[Math.floor(s / 588)]}${JAMO_V[Math.floor((s % 588) / 28)]}${JAMO_T[s % 28]}`; }
  if (cp >= 0x4E00 && cp <= 0x9FFF) return `CJK UNIFIED IDEOGRAPH-${cp.toString(16).toUpperCase()}`;
  return table?.[cp.toString(16).toUpperCase()] || '';
}
/** Search by name (all words must appear), by the character itself or by a code ("U+00A9", "00A9"). */
export function searchChars(q, table = null, limit = 600) {
  const s = String(q || '').trim();
  if (!s) return [];
  const out = [];
  const code = /^(?:u\+|0x)?([0-9a-f]{2,6})$/i.exec(s);
  if (code) out.push(parseInt(code[1], 16));
  if ([...s].length === 1) out.push(s.codePointAt(0));
  const words = s.toUpperCase().split(/\s+/).filter(Boolean);
  for (const [hex, name] of Object.entries(table || {})) {
    if (words.every((w) => name.includes(w))) out.push(parseInt(hex, 16));
    if (out.length >= limit) break;
  }
  if (/^HANGUL|^한글/.test(s.toUpperCase())) for (let cp = 0xAC00; cp < 0xAC00 + 200; cp++) out.push(cp);
  return [...new Set(out)];
}
export function parseCharCode(text, from = 'unicode') {
  const v = String(text || '').trim().replace(/^u\+/i, '');
  if (!v) return null;
  const n = from === 'ascii' ? parseInt(v, 10) : parseInt(v, 16);
  if (!Number.isFinite(n) || n < 0x20 || n > 0x10FFFF || (n >= 0xD800 && n <= 0xDFFF)) return null;
  return n;
}

