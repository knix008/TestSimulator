// The encodings the core reads and writes (crates/srccore/src/encoding.rs ENCODINGS, the same ids), for windows
// that have no core of their own (the settings popup).
export const ENCODING_CHOICES = [
  ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['euc-kr', 'Korean (EUC-KR / CP949)'], ['shift_jis', 'Japanese (Shift_JIS)'],
  ['euc-jp', 'Japanese (EUC-JP)'], ['iso-2022-jp', 'Japanese (ISO-2022-JP)'], ['gbk', 'Chinese Simplified (GBK)'], ['gb18030', 'Chinese (GB18030)'],
  ['big5', 'Chinese Traditional (Big5)'], ['windows-1252', 'Western (Windows-1252)'], ['iso-8859-1', 'Western (ISO-8859-1)'], ['iso-8859-15', 'Western (ISO-8859-15)'],
  ['windows-1250', 'Central European (Windows-1250)'], ['iso-8859-2', 'Central European (ISO-8859-2)'], ['windows-1251', 'Cyrillic (Windows-1251)'], ['koi8-r', 'Cyrillic (KOI8-R)'],
  ['koi8-u', 'Cyrillic (KOI8-U)'], ['iso-8859-5', 'Cyrillic (ISO-8859-5)'], ['windows-1253', 'Greek (Windows-1253)'], ['iso-8859-7', 'Greek (ISO-8859-7)'],
  ['windows-1254', 'Turkish (Windows-1254)'], ['windows-1255', 'Hebrew (Windows-1255)'], ['windows-1256', 'Arabic (Windows-1256)'], ['windows-1257', 'Baltic (Windows-1257)'],
  ['windows-1258', 'Vietnamese (Windows-1258)'], ['windows-874', 'Thai (Windows-874)'], ['ibm866', 'DOS Cyrillic (CP866)'], ['macintosh', 'Mac Roman'],
];
