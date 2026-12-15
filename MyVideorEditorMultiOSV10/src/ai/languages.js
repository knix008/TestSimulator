// The languages the speech model hears (and an AI server is asked to write), named in the app's language.
export const SPEECH_LANGUAGES = ('ko en ja zh es fr de vi ru pt tr pl ca nl ar sv it id hi fi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su').split(' ');
/** Codes Intl knows under another name. */
const ALIAS = { jw: 'jv' };
const FIRST = 8;

const names = new Map();
export function languageName(code, language = 'en') {
  if (!names.has(language)) { try { names.set(language, new Intl.DisplayNames([language], { type: 'language' })); } catch { names.set(language, null); } }
  try { return names.get(language)?.of(ALIAS[code] ?? code) ?? code; } catch { return code; }
}

/** [code, name] for a list: the common ones first, the others by name. */
export function languageOptions(language = 'en') {
  const all = SPEECH_LANGUAGES.map((code) => [code, languageName(code, language)]);
  return [...all.slice(0, FIRST), ...all.slice(FIRST).sort((a, b) => a[1].localeCompare(b[1], language))];
}
