// The character sets of Encoding › Character sets, grouped by script as the menu shows them. The ids
// are WHATWG labels; the desktop app reads and writes them in Rust (src-tauri/src/files.rs CHARSETS).

export const CHARSET_GROUPS = [
  { id: 'western', ko: '서유럽', en: 'Western European', sets: ['windows-1252', 'iso-8859-15', 'iso-8859-3', 'iso-8859-14', 'macintosh'] },
  { id: 'central', ko: '중앙 유럽', en: 'Central European', sets: ['windows-1250', 'iso-8859-2', 'iso-8859-16'] },
  { id: 'cyrillic', ko: '키릴 문자', en: 'Cyrillic', sets: ['windows-1251', 'iso-8859-5', 'koi8-r', 'koi8-u', 'ibm866', 'x-mac-cyrillic'] },
  { id: 'baltic', ko: '발트어', en: 'Baltic', sets: ['windows-1257', 'iso-8859-4', 'iso-8859-13'] },
  { id: 'nordic', ko: '북유럽', en: 'Nordic', sets: ['iso-8859-10'] },
  { id: 'greek', ko: '그리스어', en: 'Greek', sets: ['windows-1253', 'iso-8859-7'] },
  { id: 'turkish', ko: '터키어', en: 'Turkish', sets: ['windows-1254'] },
  { id: 'hebrew', ko: '히브리어', en: 'Hebrew', sets: ['windows-1255', 'iso-8859-8'] },
  { id: 'arabic', ko: '아랍어', en: 'Arabic', sets: ['windows-1256', 'iso-8859-6'] },
  { id: 'vietnamese', ko: '베트남어', en: 'Vietnamese', sets: ['windows-1258'] },
  { id: 'thai', ko: '태국어', en: 'Thai', sets: ['windows-874'] },
  { id: 'japanese', ko: '일본어', en: 'Japanese', sets: ['shift_jis', 'euc-jp', 'iso-2022-jp'] },
  { id: 'chineseSimplified', ko: '중국어 간체', en: 'Chinese Simplified', sets: ['gbk', 'gb18030'] },
  { id: 'chineseTraditional', ko: '중국어 번체', en: 'Chinese Traditional', sets: ['big5'] },
  { id: 'korean', ko: '한국어', en: 'Korean', sets: ['euc-kr'] },
];

export const CHARSETS = CHARSET_GROUPS.flatMap((g) => g.sets);

const NAMES = {
  'windows-1252': 'Windows-1252', 'iso-8859-15': 'ISO 8859-15', 'iso-8859-3': 'ISO 8859-3', 'iso-8859-14': 'ISO 8859-14', macintosh: 'Mac Roman',
  'windows-1250': 'Windows-1250', 'iso-8859-2': 'ISO 8859-2', 'iso-8859-16': 'ISO 8859-16',
  'windows-1251': 'Windows-1251', 'iso-8859-5': 'ISO 8859-5', 'koi8-r': 'KOI8-R', 'koi8-u': 'KOI8-U', ibm866: 'OEM 866', 'x-mac-cyrillic': 'Mac Cyrillic',
  'windows-1257': 'Windows-1257', 'iso-8859-4': 'ISO 8859-4', 'iso-8859-13': 'ISO 8859-13', 'iso-8859-10': 'ISO 8859-10',
  'windows-1253': 'Windows-1253', 'iso-8859-7': 'ISO 8859-7', 'windows-1254': 'Windows-1254', 'windows-1255': 'Windows-1255', 'iso-8859-8': 'ISO 8859-8',
  'windows-1256': 'Windows-1256', 'iso-8859-6': 'ISO 8859-6', 'windows-1258': 'Windows-1258', 'windows-874': 'Windows-874 (TIS-620)',
  shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'iso-2022-jp': 'ISO-2022-JP', gbk: 'GBK (GB2312)', gb18030: 'GB18030', big5: 'Big5', 'euc-kr': 'EUC-KR (CP949)',
};

/** The menu / status bar name of a character set id (or the id itself). */
export const charsetName = (id) => NAMES[id] ?? id;
