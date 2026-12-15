// Reading text aloud with voices made on this computer (pack.js VOICE_MODEL): the text is cut into
// sentences the model can take, each is spoken in turn, and the parts are joined with short rests.
import { runTask, VOICE_MODEL, voiceStyle } from './pack.js';

/** The languages the model speaks. */
export const VOICE_LANGUAGES = ['ko', 'en', 'es', 'pt', 'fr'];
/** F = women's voices, M = men's. */
export const VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];
/** Passes over the sound: more is cleaner and slower. */
export const VOICE_STEPS = { fast: 5, fine: 14 };
const LONGEST = { ko: 120 };

/** The speed for a rate of -10 … 10 (0 = the model's natural pace). */
export const speedOf = (rate) => Math.round((1.05 + Math.max(-10, Math.min(10, Number(rate) || 0)) * 0.04) * 100) / 100;

/** A guess from the letters and the commonest small words; `fallback` when nothing tells. */
export function languageOf(text, fallback = 'en') {
  const s = String(text).toLowerCase();
  if (/[\uac00-\ud7a3\u3131-\u318e]/.test(s)) return 'ko';
  const words = s.match(/[a-zà-ÿœ']+/g) ?? [];
  if (!words.length) return fallback;
  const marks = {
    es: [/[ñ¿¡]/g, ['el', 'los', 'las', 'y', 'es', 'una', 'con', 'por', 'del', 'está', 'muy', 'hola', 'gracias']],
    pt: [/[ãõ]/g, ['o', 'os', 'as', 'e', 'é', 'uma', 'com', 'não', 'do', 'da', 'em', 'você', 'muito', 'olá', 'obrigado']],
    fr: [/[œêèùûîï]/g, ['le', 'les', 'et', 'est', 'une', 'avec', 'pour', 'du', 'des', 'très', 'bonjour', 'merci', 'vous', 'je']],
    en: [/(?!)/g, ['the', 'and', 'is', 'a', 'with', 'for', 'of', 'to', 'in', 'this', 'you', 'hello', 'thank', 'it']],
  };
  const points = Object.entries(marks).map(([id, [letters, small]]) => [id, (s.match(letters)?.length ?? 0) * 2 + words.filter((w) => small.includes(w)).length]);
  points.sort((a, b) => b[1] - a[1]);
  return points[0][1] > 0 && points[0][1] > points[1][1] ? points[0][0] : 'en';
}

/**
 * The text in parts of at most `longest` characters: by line, by sentence, then at a comma or a space.
 * Returns [{ text, rest }], `rest` the seconds of silence after it.
 */
export function partsOf(text, { longest = 220 } = {}) {
  const out = [];
  for (const line of String(text).split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    const sentences = line.match(/[^.!?。！？…]+(?:[.!?。！？…]+["'”’)\]]*(?=\s|$)|[.!?。！？…]+|$)/g) ?? [line];
    // A dot inside a number or a name (3.5) is not an end.
    const whole = [];
    for (const s of sentences) { if (whole.length && !/[\s]$/.test(whole.at(-1)) && !/^\s/.test(s)) whole[whole.length - 1] += s; else whole.push(s); }
    let now = '';
    const push = (rest) => { if (/[\p{L}\p{N}]/u.test(now)) out.push({ text: now.trim(), rest }); now = ''; };
    for (const sentence of whole.map((s) => s.trim()).filter(Boolean)) {
      if (now && now.length + sentence.length + 1 > longest) push(0.3);
      let left = now ? `${now} ${sentence}` : sentence;
      while (left.length > longest) {
        const head = left.slice(0, longest);
        const at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf('、'));
        const cut = at > longest * 0.4 ? at + 1 : head.lastIndexOf(' ') > longest * 0.3 ? head.lastIndexOf(' ') : longest;
        now = left.slice(0, cut);
        push(0.12);
        left = left.slice(cut).trim();
      }
      now = left;
    }
    push(0.5);
  }
  if (out.length) out.at(-1).rest = 0;
  return out;
}

/** The spoken parts in one track: the quiet ends of each are cut, the rests put between. */
export function joinParts(sounds, rests, rate) {
  const trimmed = sounds.map((sound) => {
    let from = 0;
    let to = sound.length;
    while (from < to && Math.abs(sound[from]) < 0.004) from += 1;
    while (to > from && Math.abs(sound[to - 1]) < 0.004) to -= 1;
    const pad = Math.round(rate * 0.04);
    return sound.subarray(Math.max(0, from - pad), Math.min(sound.length, to + pad));
  });
  const gap = (i) => (i < sounds.length - 1 ? Math.round((rests[i] ?? 0) * rate) : 0);
  const out = new Float32Array(trimmed.reduce((n, s, i) => n + s.length + gap(i), 0));
  let at = 0;
  trimmed.forEach((s, i) => { out.set(s, at); at += s.length + gap(i); });
  return out;
}

/** → { audio: Float32Array (one channel), rate, language }. */
export async function speakText(text, { voice = 'F1', language = '', rate = 0, fine = false } = {}, { onProgress, signal, run = runTask, style = voiceStyle } = {}) {
  const lang = VOICE_LANGUAGES.includes(language) ? language : languageOf(text);
  const parts = partsOf(text, { longest: LONGEST[lang] ?? 220 });
  if (!parts.length) throw new Error('nothing to read');
  const sounds = [];
  let hertz = 44100;
  const shape = await style(VOICES.includes(voice) ? voice : 'F1');
  for (let i = 0; i < parts.length; i += 1) {
    onProgress?.({ done: i, total: parts.length });
    const clean = parts[i].text.replace(/[<>]/g, ' ');
    const said = await run('speak', { text: `<${lang}>${/[.!?。！？…,]["'”’)\]]*$/.test(clean) ? clean : `${clean}.`}</${lang}>`, style: shape, steps: fine ? VOICE_STEPS.fine : VOICE_STEPS.fast, speed: speedOf(rate), model: VOICE_MODEL }, { signal });
    sounds.push(said.data);
    hertz = said.rate;
  }
  onProgress?.({ done: parts.length, total: parts.length });
  return { audio: joinParts(sounds, parts.map((p) => p.rest), hertz), rate: hertz, language: lang };
}
