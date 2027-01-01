// The LaTeX examples of the start page: twenty different kinds of document out of those in New document (templates).
import { getLanguage } from '../i18n.js';

const SHOWN = ['article', 'report', 'letter', 'twocolumn', 'thesis', 'proposal', 'poster', 'koreng', 'korhum', 'ieee', 'homework', 'exam', 'labreport', 'notes', 'cv', 'slides', 'diagrams', 'plots', 'book', 'cheatsheet'];
// Two more kinds, shown among the new documents (the New card) alone.
const NEW_IDS = ['calendar', 'timetable'];
/** Those whose pages are wider than high. */
const WIDE = ['slides', 'cheatsheet', 'calendar', 'timetable'];
let index = null;
/** public/latex/index.json, read once: { groups, samples } */
export const sampleIndex = () => { index ??= fetch(new URL('latex/index.json', document.baseURI)).then((r) => { if (!r.ok) throw new Error(`latex/index.json: ${r.status}`); return r.json(); }).catch((error) => { index = null; throw error; }); return index; };
/** → [{ id, name, description, landscape }] in the language of the program */
export const latexExamples = () => infoOf(SHOWN);
export const latexTemplates = () => infoOf(NEW_IDS);
async function infoOf(ids) {
  const { samples } = await sampleIndex(); const ko = getLanguage() !== 'en';
  return ids.map((id) => samples.find((s) => s.id === id)).filter(Boolean).map((s) => ({ id: s.id, landscape: WIDE.includes(s.id), name: ko ? s.ko : s.en, description: (ko ? s.about_ko : s.about_en) ?? '' }));
}
/** The first page of an example, as it is typeset. */
export const sampleThumb = (id) => `latex/thumbs/${encodeURIComponent(id)}-${getLanguage() === 'en' ? 'en' : 'ko'}.png`;
