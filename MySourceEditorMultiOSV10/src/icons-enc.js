// A picture for every text encoding: a coloured tag with the encoding's short code (U8, U16L, 1252, 88-1, SJIS …).
// The colour tells the script family (Unicode green, Western blue, Cyrillic purple …), the code tells the encoding,
// so every entry of the encoding menus, the status bar and the encoding window looks different.
import { registerIcons } from './icons.js';

const FAMILY = {
  unicode: '#2e9d57', korean: '#c62f4a', japanese: '#d8452f', chinese: '#d08a00', western: '#2f6fd6', central: '#11867f',
  cyrillic: '#7b4fd0', greek: '#1e88c7', turkish: '#b23a3a', hebrew: '#3f51b5', arabic: '#2b7a3d', baltic: '#0097a7',
  vietnamese: '#e06a10', thai: '#c2408f', dos: '#5f6b7a', mac: '#7d6a55',
};

// id → [code, family]
export const ENC_BADGES = {
  'utf-8': ['U8', 'unicode'], 'utf-16le': ['U16L', 'unicode'], 'utf-16be': ['U16B', 'unicode'],
  'euc-kr': ['KR', 'korean'], shift_jis: ['SJIS', 'japanese'], 'euc-jp': ['EUCJ', 'japanese'], 'iso-2022-jp': ['JIS', 'japanese'],
  gbk: ['GBK', 'chinese'], gb18030: ['GB18', 'chinese'], big5: ['BIG5', 'chinese'],
  'windows-1252': ['1252', 'western'], 'iso-8859-1': ['88-1', 'western'], 'iso-8859-15': ['88-15', 'western'],
  'windows-1250': ['1250', 'central'], 'iso-8859-2': ['88-2', 'central'],
  'windows-1251': ['1251', 'cyrillic'], 'koi8-r': ['KOIR', 'cyrillic'], 'koi8-u': ['KOIU', 'cyrillic'], 'iso-8859-5': ['88-5', 'cyrillic'],
  'windows-1253': ['1253', 'greek'], 'iso-8859-7': ['88-7', 'greek'], 'windows-1254': ['1254', 'turkish'], 'windows-1255': ['1255', 'hebrew'],
  'windows-1256': ['1256', 'arabic'], 'windows-1257': ['1257', 'baltic'], 'windows-1258': ['1258', 'vietnamese'], 'windows-874': ['874', 'thai'],
  ibm866: ['866', 'dos'], macintosh: ['MAC', 'mac'],
};

/** The icon name of an encoding (`enc-<id>`; the globe for encodings without a tag). */
export const encIcon = (id) => (id && ENC_BADGES[String(id).toLowerCase()] ? `enc-${String(id).toLowerCase()}` : 'globe');

function tag([code, family]) {
  const n = code.length;
  const size = n >= 5 ? 6 : n === 4 ? 7 : 8.4;
  return `<rect x="2.5" y="5" width="19" height="14" rx="3" fill="${FAMILY[family]}" stroke="none"/>`
    + `<text x="12" y="${n >= 5 ? 14.2 : 14.6}" font-size="${size}" font-weight="800" text-anchor="middle" fill="#fff" stroke="none" font-family="Segoe UI, Arial, sans-serif" letter-spacing="-0.3">${code}</text>`;
}

export const ENC_ICONS = Object.fromEntries(Object.entries(ENC_BADGES).map(([id, b]) => [`enc-${id}`, tag(b)]));

registerIcons(ENC_ICONS);
