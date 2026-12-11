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

// Times and dates follow the program's language, not the system's.
const LOCALES = { ko: 'ko-KR', en: 'en-US' };
export const timeText = (date, seconds = false) => date.toLocaleTimeString(LOCALES[language], { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
export const dateTimeText = (date) => date.toLocaleString(LOCALES[language]);

export function t(key, params = null, fallback = undefined) {
  let text = DICTIONARIES[language][key] ?? DICTIONARIES.ko[key];
  if (text == null) return fallback ?? key;
  if (params) text = text.replace(/\{(\w+)\}/g, (match, name) => (params[name] ?? match));
  return text;
}

/**
 * A text written later, in whatever language is current then: the parameters are taken now,
 * and a parameter that is a function (a nested translation) is called when the text is made.
 */
export const later = (key, params = null) => () => t(key, params && Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'function' ? v() : v])));

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}
