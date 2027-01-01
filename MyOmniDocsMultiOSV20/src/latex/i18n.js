// The words of the LaTeX editor stand where they are used, as T('한국어', 'English'); what the engine says went
// wrong (in English) is said in the language of the interface.
import { getLanguage } from '../i18n.js';
import { ERRORS } from './errors.js';

export { t, getLanguage, formatBytes } from '../i18n.js';
export const T = (ko, en) => (getLanguage() === 'en' ? en : ko);

/** What the engine says went wrong, in the language of the interface. */
export function said(error) {
  const text = String(error?.message ?? error);
  if (getLanguage() === 'en') return text.charAt(0).toUpperCase() + text.slice(1);
  for (const [from, to] of ERRORS) { const m = from.exec(text); if (m) return to.replace(/\$(\d)/g, (_, n) => m[n] ?? ''); }
  return text;
}
