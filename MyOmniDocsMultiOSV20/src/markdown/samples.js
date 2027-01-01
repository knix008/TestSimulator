// The Markdown examples of the start page: public/markdown/<language>/<id>.md with the pictures beside them.
import * as native from '../platform/native.js';
import { t, getLanguage } from '../i18n.js';

const IDS = ['tour', 'todo', 'tables', 'pictures', 'recipe', 'minutes', 'resume', 'travel', 'faq', 'readme', 'changes', 'news', 'plan', 'lesson', 'report', 'quote'];
const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');
// Two more kinds, shown among the new documents (the New card) alone.
const NEW_IDS = ['weekly', 'reading'];
const infoOf = (id) => ({ id, name: t(`markdown.example.${id}`), description: t(`markdown.example.${id}.tip`) });
export const markdownExamples = () => IDS.map(infoOf);
export const markdownTemplates = () => NEW_IDS.map(infoOf);
/** One of either list, or null. */
export const markdownSample = (id) => (IDS.includes(id) || NEW_IDS.includes(id) ? infoOf(id) : null);

export async function exampleText(id) {
  const r = await fetch(`markdown/${lang()}/${encodeURIComponent(id)}.md`);
  if (!r.ok) throw new Error(`markdown/${id}: ${r.status}`);
  return (await r.text()).replace(/\r\n/g, '\n');
}
const drawn = new Map();
/** The top of an example's page as HTML, for its tile (kept for each language). */
export async function exampleLook(id) {
  const key = `${lang()}:${id}`;
  if (!drawn.has(key)) {
    const { html } = await native.core('markdownView', { text: (await exampleText(id)).split('\n').slice(0, 34).join('\n'), plain: true, lang: lang() });
    const box = document.createElement('template');
    box.innerHTML = html;
    for (const i of box.content.querySelectorAll('img')) { i.src = `markdown/${i.dataset.src}`; delete i.dataset.src; }
    for (const x of box.content.querySelectorAll('a, input, summary, [id]')) { x.removeAttribute('href'); x.removeAttribute('id'); x.tabIndex = -1; }
    drawn.set(key, box.innerHTML);
  }
  return drawn.get(key);
}
