// UI text in Korean and English. `t(key, params, fallback)` fills {name}
// placeholders. The dictionaries live in i18n/ko.js, i18n/en.js and i18n/pairs/.
import ko from './i18n/ko.js';
import en from './i18n/en.js';
import { PAIRS } from './i18n/pairs/index.js';

// The tools' texts are written as pairs, [Korean, English], side by side.
const side = (i) => Object.fromEntries(Object.entries(PAIRS).map(([key, pair]) => [key, pair[i]]));
export const DICTIONARIES = { ko: { ...ko, ...side(0) }, en: { ...en, ...side(1) } };
let language = 'ko';

export function setLanguage(value) {
  language = value === 'en' ? 'en' : 'ko';
  if (globalThis.document?.documentElement) document.documentElement.lang = language;
}

export const getLanguage = () => language;

export function t(key, params = null, fallback = undefined) {
  let text = DICTIONARIES[language][key] ?? DICTIONARIES.ko[key];
  if (text == null) return fallback ?? key;
  if (params) text = text.replace(/\{(\w+)\}/g, (match, name) => (params[name] ?? match));
  return text;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}
