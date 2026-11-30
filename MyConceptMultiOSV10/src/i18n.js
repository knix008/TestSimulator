// UI text in Korean and English. `t(key, params, fallback)` fills {name} placeholders.
// The dictionaries are split by area so each can grow on its own:
//   i18n/ko.js · en.js          shell, menus, commands, sidebar, editor, blocks, start page, notices
//   i18n/db.js                  databases: views, properties, filters, sorts, cells   ({ ko, en })
//   i18n/popups.js              popup windows: settings, search, templates, print …  ({ ko, en })
import ko from './i18n/ko.js';
import en from './i18n/en.js';
import db from './i18n/db.js';
import popups from './i18n/popups.js';

export const DICTIONARIES = {
  ko: { ...popups.ko, ...db.ko, ...ko },
  en: { ...popups.en, ...db.en, ...en },
};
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
