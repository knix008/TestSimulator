// The user's guide and the tutorial in a window of their own, read from doc/.
import { setLanguage, L, lang } from './i18n.js';
import { applyTheme, resolveTheme } from './themes.js';
import { esc, $, button, say } from './ui.js';
import { desktop, invoke } from './desktop.js';
import { watchNumbers } from './numbers.js';
import { isDocument, nameOfDocument, readDocument } from './markdown.js';
import { SIZE, reader, keepReader, settings, topBar } from './reader.js';

const theme = resolveTheme(settings.theme ?? 'light', matchMedia('(prefers-color-scheme: dark)').matches, null);
applyTheme(theme);

let shown = '';
async function show(name, chapter = 0) {
  shown = name;
  setLanguage(reader.language);
  document.title = `${nameOfDocument(name)} — MyBuildingSketch`;
  if (desktop) window.__TAURI__.window.getCurrentWindow().setTitle(document.title);
  const { html, heads } = await readDocument(name);
  $('#top').innerHTML = topBar(reader.size);
  $('#contents').innerHTML = `<div class="pair">${button('guide', 'guide', nameOfDocument('guide'), { on: name === 'guide' })}${button('tutorial', 'lesson', nameOfDocument('tutorial'), { on: name === 'tutorial' })}</div><nav>${heads.filter((h) => h[0] === 2 || h[0] === 3).map(([n, t, id]) => `<a href="#${id}" class="${n === 3 ? 'sub' : ''}">${esc(t)}</a>`).join('')}</nav>`;
  $('#text').innerHTML = html;
  large();
  // The same chapter in the other language.
  if (chapter > 0) chapters()[chapter]?.scrollIntoView({ behavior: 'instant' }); else $('#text').scrollTop = 0;
  mark();
}
const large = () => $('#text').style.setProperty('--large', reader.size / 100);
const chapters = () => [...document.querySelectorAll('#text h2, #text h3')];
const reading = () => { const top = $('#text').getBoundingClientRect().top + 40; return chapters().filter((h) => h.getBoundingClientRect().top <= top).length - 1; };
/** The chapter being read is marked in the contents. */
function mark() {
  const now = chapters()[reading()];
  for (const a of document.querySelectorAll('#contents a')) { const on = a.getAttribute('href') === `#${now?.id}`; if (on && !a.classList.contains('on')) a.scrollIntoView({ block: 'nearest' }); a.classList.toggle('on', on); }
}
/** The document goes to the print window, as large and in the language it is read. */
function print() {
  localStorage.setItem('mybuildingsketch.print', JSON.stringify({ title: nameOfDocument(shown), document: shown, size: reader.size, language: lang(), theme: settings.theme ?? 'light' }));
  if (desktop) invoke('open_window', { name: 'print', title: `${L('인쇄', 'Print')} — ${nameOfDocument(shown)}`, dark: Boolean(theme.dark) }).catch((e) => say(String(e), true));
  else if (!window.open('print.html', 'mybuildingsketch-print', 'width=1180,height=820')) say(L('팝업이 막혀 창을 열지 못했습니다.', 'The browser blocked the window.'), true);
}
$('#text').addEventListener('scroll', mark, { passive: true });
document.addEventListener('input', (e) => {
  if (e.target.dataset.k !== 'size') return;
  const v = Number(e.target.value);
  // Half a number while typing is not a size yet.
  if (!(v >= SIZE[0] && v <= SIZE[1])) return;
  const at = reading();
  keepReader({ size: v });
  large();
  if (at >= 0) chapters()[at].scrollIntoView({ behavior: 'instant' });
});
document.addEventListener('change', (e) => { if (e.target.dataset.k === 'size') e.target.value = reader.size; });
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'print') { print(); return; }
  if (act) { show(act); return; }
  const to = e.target.closest('[data-language]')?.dataset.language;
  if (to) { if (to !== lang()) { keepReader({ language: to }); show(shown, reading()); } return; }
  const a = e.target.closest('a[href^="#"]');
  if (!a) return;
  e.preventDefault();
  const id = decodeURIComponent(a.getAttribute('href').slice(1));
  if (isDocument(id) && id !== shown) show(id); else document.getElementById(id)?.scrollIntoView();
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'p') { e.preventDefault(); print(); }
  if (e.key === 'Escape') { if (desktop) window.__TAURI__.window.getCurrentWindow().close(); else window.close(); }
});

watchNumbers();
await show(location.hash === '#tutorial' ? 'tutorial' : 'guide');
window.__ready = true;
