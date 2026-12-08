// UI text in Korean and English. `t(key, params, fallback)` fills {name}
// placeholders. The dictionaries live in i18n/ko.js and i18n/en.js.
import ko from './i18n/ko.js';
import en from './i18n/en.js';

export const DICTIONARIES = { ko, en };
let language = 'ko';

export function setLanguage(value) {
  language = value === 'en' ? 'en' : 'ko';
  if (globalThis.document?.documentElement) document.documentElement.lang = language;
}

export const getLanguage = () => language;

/** Keys asked for that the current language lacks and no fallback covered (the GUI test checks that it stays empty). */
export const MISSING_TEXT = new Set();

export function t(key, params = null, fallback = undefined) {
  if (DICTIONARIES[language][key] == null && fallback === undefined) MISSING_TEXT.add(`${language}:${key}`);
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
