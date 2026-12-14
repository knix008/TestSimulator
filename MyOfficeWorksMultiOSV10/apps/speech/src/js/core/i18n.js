// UI strings: one table of [Korean, English] pairs, so both languages always have every key.
// t(key, vars) → the string in the current language with {name} placeholders filled.
import { STRINGS } from './strings.js';

let lang = 'ko';
const listeners = new Set();

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'ko';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  for (const fn of listeners) fn(lang);
}
export const getLang = () => lang;
export const onLang = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function t(key, vars) {
  const pair = STRINGS[key];
  let s = pair ? pair[lang === 'en' ? 1 : 0] : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  return s;
}
/** ko/en object picker for model tables ({ ko, en }). */
export const L = (o) => (o ? (lang === 'en' ? o.en : o.ko) ?? o.en ?? '' : '');

/** data-i18n / data-i18n-title / data-i18n-ph attributes in root. */
export function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-ph]')) el.setAttribute('placeholder', t(el.dataset.i18nPh));
}
