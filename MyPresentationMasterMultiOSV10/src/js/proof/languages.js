// Languages for proofing, translation, dictation and read aloud — each with a flag
// (the user's rule: every language choice shows its flag). Flags are small simplified SVGs.
import { flag as koEnFlag } from '../editor/uiIcons.js';

function star(cx, cy, r, color, rot = -90) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = ((rot + i * 36) * Math.PI) / 180, rr = i % 2 ? r * 0.4 : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
}
const svg = (body) => `<svg class="flag-icon" viewBox="0 0 36 24"><g>${body}</g><rect width="36" height="24" fill="none" stroke="#0002"/></svg>`;
const h3 = (a, b, c) => svg(`<rect width="36" height="8" fill="${a}"/><rect y="8" width="36" height="8" fill="${b}"/><rect y="16" width="36" height="8" fill="${c}"/>`);
const v3 = (a, b, c) => svg(`<rect width="12" height="24" fill="${a}"/><rect x="12" width="12" height="24" fill="${b}"/><rect x="24" width="12" height="24" fill="${c}"/>`);
const h2 = (a, b) => svg(`<rect width="36" height="12" fill="${a}"/><rect y="12" width="36" height="12" fill="${b}"/>`);
const nordic = (bg, cross, inner) => svg(`<rect width="36" height="24" fill="${bg}"/><rect x="10" width="6" height="24" fill="${cross}"/><rect y="9" width="36" height="6" fill="${cross}"/>${inner ? `<rect x="11.5" width="3" height="24" fill="${inner}"/><rect y="10.5" width="36" height="3" fill="${inner}"/>` : ''}`);

const FLAGS = {
  us: () => svg(`${Array.from({ length: 7 }, (_, i) => `<rect y="${(i * 24) / 7}" width="36" height="${24 / 14}" fill="#b22234"/>`).join('')}<rect y="${12 / 7}" width="36" height="${12 / 7}" fill="#fff"/><rect width="15" height="13" fill="#3c3b6e"/>${[3, 7.5, 12].map((x) => [3, 6.5, 10].map((y) => `<circle cx="${x}" cy="${y}" r=".9" fill="#fff"/>`).join('')).join('')}`)
    .replace('<g>', `<g><rect width="36" height="24" fill="#fff"/>`),
  jp: () => svg('<rect width="36" height="24" fill="#fff"/><circle cx="18" cy="12" r="7" fill="#bc002d"/>'),
  cn: () => svg(`<rect width="36" height="24" fill="#de2910"/>${star(7, 6.5, 4, '#ffde00')}${star(13, 3, 1.2, '#ffde00')}${star(15, 6, 1.2, '#ffde00')}${star(15, 9.5, 1.2, '#ffde00')}${star(13, 12, 1.2, '#ffde00')}`),
  tw: () => svg(`<rect width="36" height="24" fill="#fe0000"/><rect width="18" height="12" fill="#000095"/><circle cx="9" cy="6" r="3.4" fill="#fff"/>`),
  fr: () => v3('#0055a4', '#fff', '#ef4135'),
  de: () => h3('#000', '#dd0000', '#ffce00'),
  es: () => svg('<rect width="36" height="24" fill="#aa151b"/><rect y="6" width="36" height="12" fill="#f1bf00"/>'),
  it: () => v3('#009246', '#fff', '#ce2b37'),
  br: () => svg('<rect width="36" height="24" fill="#009c3b"/><polygon points="18,3 33,12 18,21 3,12" fill="#ffdf00"/><circle cx="18" cy="12" r="5" fill="#002776"/>'),
  pt: () => svg('<rect width="36" height="24" fill="#ff0000"/><rect width="14" height="24" fill="#006600"/><circle cx="14" cy="12" r="4" fill="#ffcc00"/>'),
  ru: () => h3('#fff', '#0039a6', '#d52b1e'),
  nl: () => h3('#ae1c28', '#fff', '#21468b'),
  pl: () => h2('#fff', '#dc143c'),
  se: () => nordic('#006aa7', '#fecc00'),
  dk: () => nordic('#c8102e', '#fff'),
  fi: () => nordic('#fff', '#002f6c'),
  no: () => nordic('#ba0c2f', '#fff', '#00205b'),
  tr: () => svg('<rect width="36" height="24" fill="#e30a17"/><circle cx="13" cy="12" r="6" fill="#fff"/><circle cx="14.6" cy="12" r="4.8" fill="#e30a17"/>' + star(21.5, 12, 2.6, '#fff', 0)),
  sa: () => svg('<rect width="36" height="24" fill="#006c35"/><rect x="8" y="9" width="20" height="2" rx="1" fill="#fff"/><rect x="9" y="15" width="18" height="1.2" fill="#fff"/>'),
  in: () => svg('<rect width="36" height="8" fill="#ff9933"/><rect y="8" width="36" height="8" fill="#fff"/><rect y="16" width="36" height="8" fill="#138808"/><circle cx="18" cy="12" r="3" fill="none" stroke="#000080" stroke-width=".8"/>'),
  th: () => svg('<rect width="36" height="24" fill="#a51931"/><rect y="4" width="36" height="16" fill="#f4f5f8"/><rect y="8" width="36" height="8" fill="#2d2a4a"/>'),
  vn: () => svg(`<rect width="36" height="24" fill="#da251d"/>${star(18, 12.5, 6, '#ffff00')}`),
  id: () => h2('#ce1126', '#fff'),
  ua: () => h2('#0057b7', '#ffd700'),
  cz: () => svg('<rect width="36" height="12" fill="#fff"/><rect y="12" width="36" height="12" fill="#d7141a"/><polygon points="0,0 16,12 0,24" fill="#11457e"/>'),
  gr: () => svg(`${Array.from({ length: 9 }, (_, i) => `<rect y="${(i * 24) / 9}" width="36" height="${24 / 9}" fill="${i % 2 ? '#fff' : '#0d5eaf'}"/>`).join('')}<rect width="13.3" height="13.3" fill="#0d5eaf"/><rect x="5.3" width="2.7" height="13.3" fill="#fff"/><rect y="5.3" width="13.3" height="2.7" fill="#fff"/>`),
  il: () => svg('<rect width="36" height="24" fill="#fff"/><rect y="2.5" width="36" height="3.5" fill="#0038b8"/><rect y="18" width="36" height="3.5" fill="#0038b8"/><polygon points="18,7.5 22,14.3 14,14.3" fill="none" stroke="#0038b8" stroke-width="1"/><polygon points="18,16.5 22,9.7 14,9.7" fill="none" stroke="#0038b8" stroke-width="1"/>'),
  hu: () => h3('#ce2939', '#fff', '#477050'),
  ro: () => v3('#002b7f', '#fcd116', '#ce1126'),
  ms: () => svg(`${Array.from({ length: 7 }, (_, i) => `<rect y="${(i * 24) / 7}" width="36" height="${12 / 7}" fill="#cc0001"/>`).join('')}<rect width="16" height="13" fill="#010066"/><circle cx="6.5" cy="6.5" r="4" fill="#fc0"/><circle cx="7.7" cy="6.5" r="3.3" fill="#010066"/>`).replace('<g>', '<g><rect width="36" height="24" fill="#fff"/>'),
  ph: () => svg('<rect width="36" height="12" fill="#0038a8"/><rect y="12" width="36" height="12" fill="#ce1126"/><polygon points="0,0 18,12 0,24" fill="#fff"/><circle cx="6" cy="12" r="2.2" fill="#fcd116"/>'),
};

/**
 * code: BCP 47 tag; name: [Korean, English, native]; flag: FLAGS key or 'ko'/'en';
 * ai: the language name told to the AI.
 */
export const LANGUAGES = [
  { code: 'ko-KR', ko: '한국어', en: 'Korean', native: '한국어', flag: 'ko', ai: 'Korean' },
  { code: 'en-US', ko: '영어(미국)', en: 'English (US)', native: 'English (US)', flag: 'us', ai: 'English' },
  { code: 'en-GB', ko: '영어(영국)', en: 'English (UK)', native: 'English (UK)', flag: 'en', ai: 'British English' },
  { code: 'ja-JP', ko: '일본어', en: 'Japanese', native: '日本語', flag: 'jp', ai: 'Japanese' },
  { code: 'zh-CN', ko: '중국어(간체)', en: 'Chinese (Simplified)', native: '简体中文', flag: 'cn', ai: 'Simplified Chinese' },
  { code: 'zh-TW', ko: '중국어(번체)', en: 'Chinese (Traditional)', native: '繁體中文', flag: 'tw', ai: 'Traditional Chinese' },
  { code: 'fr-FR', ko: '프랑스어', en: 'French', native: 'Français', flag: 'fr', ai: 'French' },
  { code: 'de-DE', ko: '독일어', en: 'German', native: 'Deutsch', flag: 'de', ai: 'German' },
  { code: 'es-ES', ko: '스페인어', en: 'Spanish', native: 'Español', flag: 'es', ai: 'Spanish' },
  { code: 'it-IT', ko: '이탈리아어', en: 'Italian', native: 'Italiano', flag: 'it', ai: 'Italian' },
  { code: 'pt-BR', ko: '포르투갈어(브라질)', en: 'Portuguese (Brazil)', native: 'Português (Brasil)', flag: 'br', ai: 'Brazilian Portuguese' },
  { code: 'pt-PT', ko: '포르투갈어(포르투갈)', en: 'Portuguese (Portugal)', native: 'Português', flag: 'pt', ai: 'European Portuguese' },
  { code: 'ru-RU', ko: '러시아어', en: 'Russian', native: 'Русский', flag: 'ru', ai: 'Russian' },
  { code: 'uk-UA', ko: '우크라이나어', en: 'Ukrainian', native: 'Українська', flag: 'ua', ai: 'Ukrainian' },
  { code: 'nl-NL', ko: '네덜란드어', en: 'Dutch', native: 'Nederlands', flag: 'nl', ai: 'Dutch' },
  { code: 'pl-PL', ko: '폴란드어', en: 'Polish', native: 'Polski', flag: 'pl', ai: 'Polish' },
  { code: 'cs-CZ', ko: '체코어', en: 'Czech', native: 'Čeština', flag: 'cz', ai: 'Czech' },
  { code: 'hu-HU', ko: '헝가리어', en: 'Hungarian', native: 'Magyar', flag: 'hu', ai: 'Hungarian' },
  { code: 'ro-RO', ko: '루마니아어', en: 'Romanian', native: 'Română', flag: 'ro', ai: 'Romanian' },
  { code: 'el-GR', ko: '그리스어', en: 'Greek', native: 'Ελληνικά', flag: 'gr', ai: 'Greek' },
  { code: 'sv-SE', ko: '스웨덴어', en: 'Swedish', native: 'Svenska', flag: 'se', ai: 'Swedish' },
  { code: 'da-DK', ko: '덴마크어', en: 'Danish', native: 'Dansk', flag: 'dk', ai: 'Danish' },
  { code: 'nb-NO', ko: '노르웨이어', en: 'Norwegian', native: 'Norsk', flag: 'no', ai: 'Norwegian (Bokmål)' },
  { code: 'fi-FI', ko: '핀란드어', en: 'Finnish', native: 'Suomi', flag: 'fi', ai: 'Finnish' },
  { code: 'tr-TR', ko: '튀르키예어', en: 'Turkish', native: 'Türkçe', flag: 'tr', ai: 'Turkish' },
  { code: 'ar-SA', ko: '아랍어', en: 'Arabic', native: 'العربية', flag: 'sa', ai: 'Arabic' },
  { code: 'he-IL', ko: '히브리어', en: 'Hebrew', native: 'עברית', flag: 'il', ai: 'Hebrew' },
  { code: 'hi-IN', ko: '힌디어', en: 'Hindi', native: 'हिन्दी', flag: 'in', ai: 'Hindi' },
  { code: 'th-TH', ko: '태국어', en: 'Thai', native: 'ไทย', flag: 'th', ai: 'Thai' },
  { code: 'vi-VN', ko: '베트남어', en: 'Vietnamese', native: 'Tiếng Việt', flag: 'vn', ai: 'Vietnamese' },
  { code: 'id-ID', ko: '인도네시아어', en: 'Indonesian', native: 'Bahasa Indonesia', flag: 'id', ai: 'Indonesian' },
  { code: 'ms-MY', ko: '말레이어', en: 'Malay', native: 'Bahasa Melayu', flag: 'ms', ai: 'Malay' },
  { code: 'fil-PH', ko: '필리핀어', en: 'Filipino', native: 'Filipino', flag: 'ph', ai: 'Filipino (Tagalog)' },
];

/** The language entry for a tag (exact, else by primary subtag). */
export function langInfo(code) {
  if (!code) return null;
  return LANGUAGES.find((l) => l.code.toLowerCase() === String(code).toLowerCase())
    || LANGUAGES.find((l) => l.code.split('-')[0] === String(code).split('-')[0].toLowerCase()) || null;
}

/** Flag SVG markup for a language tag. */
export function langFlag(code) {
  const l = langInfo(code);
  if (!l) return svg('<rect width="36" height="24" fill="#cbd5e1"/><circle cx="18" cy="12" r="7" fill="none" stroke="#64748b" stroke-width="1.4"/><path d="M11 12h14M18 5c-3 4-3 10 0 14M18 5c3 4 3 10 0 14" fill="none" stroke="#64748b" stroke-width="1"/>');
  if (l.flag === 'ko' || l.flag === 'en') return koEnFlag(l.flag);
  return FLAGS[l.flag]();
}

/** Display name in the UI language (with the native name when it differs). */
export function langName(code, uiLang = 'en') {
  const l = langInfo(code);
  if (!l) return code || '';
  const n = uiLang === 'ko' ? l.ko : l.en;
  return n === l.native || l.native.startsWith(n) ? n : `${n} · ${l.native}`;
}
