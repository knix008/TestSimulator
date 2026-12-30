// The interface in Korean and English. Most words stand where they are used, as T('한국어', 'English');
// the parts shared with the other programs ask for theirs by a key: t(key, params, fallback).
import { WORDS } from './i18n/words.js';
import { ERRORS } from './i18n/errors.js';

let language = 'ko';
export function setLanguage(value) {
  language = value === 'en' ? 'en' : 'ko';
  if (globalThis.document?.documentElement) document.documentElement.lang = language;
}
export const getLanguage = () => language;
export const T = (ko, en) => (language === 'en' ? en : ko);
const fill = (text, params) => (params ? text.replace(/\{(\w+)\}/g, (all, name) => params[name] ?? all) : text);
export function t(key, params = null, fallback = undefined) {
  const w = WORDS[key];
  return w ? fill(w[language === 'en' ? 1 : 0], params) : fallback ?? key;
}

/** What the engine says went wrong, in the language of the interface. */
export function said(error) {
  const text = String(error?.message ?? error);
  if (language === 'en') return text.charAt(0).toUpperCase() + text.slice(1);
  for (const [from, to] of ERRORS) { const m = from.exec(text); if (m) return to.replace(/\$(\d)/g, (_, n) => m[n] ?? ''); }
  return text;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  for (const [unit, size] of [['GB', 2 ** 30], ['MB', 2 ** 20]]) if (n >= size) return `${(n / size).toFixed(1)} ${unit}`;
  return n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
}
