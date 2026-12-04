// UI text in Korean and English. `t(key, params, fallback)` fills {name} placeholders. The shell's
// dictionary is i18n/shell.js, the simulation's i18n/sim.js (it wins where a key is in both).
import { ko as koShell, en as enShell } from './i18n/shell.js';
import { ko as koSim, en as enSim } from './i18n/sim.js';

// The simulation app's own texts win over the shell's.
export const DICTIONARIES = { ko: { ...koShell, ...koSim }, en: { ...enShell, ...enSim } };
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
