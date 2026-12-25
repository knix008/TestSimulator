// The user's guide and the tutorial in a window of their own, read from doc/.
import { setLanguage, L } from './i18n.js';
import { applyTheme, resolveTheme } from './themes.js';
import { esc, $, button } from './ui.js';

const s = (() => { try { return JSON.parse(localStorage.getItem('mybuildingsketch.settings') ?? '{}'); } catch { return {}; } })();
const language = s.language ?? (navigator.language.startsWith('ko') ? 'ko' : 'en');
setLanguage(language);
document.documentElement.lang = language;
applyTheme(resolveTheme(s.theme ?? 'light', matchMedia('(prefers-color-scheme: dark)').matches, null));

const anchor = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
/** Words within a line: code, pictures, links, bold, italics. */
const inline = (t) => {
  const code = [];
  return esc(t).replace(/`([^`]+)`/g, (_, c) => { code.push(c); return `\u0000${code.length - 1}\u0000`; })
    .replace(/!\[([^\]]*)\]\(([\w./-]+)\)/g, (_, alt, src) => `<img src="./doc/${src}" alt="${alt}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, w, to) => (/^#/.test(to) ? `<a href="${to}">${w}</a>` : /Tutorial/.test(to) ? `<a href="#tutorial">${w}</a>` : /UsersGuide/.test(to) ? `<a href="#guide">${w}</a>` : w))
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[i]}</code>`);
};
/** Enough of Markdown for doc/: headings, lists, tables, code, paragraphs. */
export function markdown(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const heads = [];
  let html = '';
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    const h = /^(#{1,4}) (.+)$/.exec(l);
    if (h) { const id = anchor(h[2]); heads.push([h[1].length, h[2].replace(/[`*]/g, ''), id]); html += `<h${h[1].length} id="${id}">${inline(h[2])}</h${h[1].length}>`; i++; continue; }
    if (l.startsWith('```')) { const from = ++i; while (i < lines.length && !lines[i].startsWith('```')) i++; html += `<pre><code>${esc(lines.slice(from, i).join('\n'))}</code></pre>`; i++; continue; }
    if (l.startsWith('|')) { const rows = []; while (lines[i]?.startsWith('|')) rows.push(lines[i++].split('|').slice(1, -1).map((c) => inline(c.trim()))); html += `<table><thead><tr>${rows[0].map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`; continue; }
    const li = /^(-|\d+\.) /.exec(l);
    if (li) {
      const tag = li[1] === '-' ? 'ul' : 'ol'; const items = [];
      while (i < lines.length && (/^(-|\d+\.) /.test(lines[i]) || (/^ {2,}\S/.test(lines[i]) && items.length))) { if (/^\s/.test(lines[i])) items[items.length - 1] += ` ${lines[i].trim()}`; else items.push(lines[i].replace(/^(-|\d+\.) /, '')); i++; }
      html += `<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${tag}>`; continue;
    }
    if (!l.trim()) { i++; continue; }
    const part = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4} |```|\||- |\d+\. )/.test(lines[i])) part.push(lines[i++]);
    const p = inline(part.join(' '));
    html += /^<img[^>]*>$/.test(p) ? p : `<p>${p}</p>`;
  }
  return { html, heads };
}

const NAMES = { guide: ['UsersGuide', L('사용 설명서', 'User’s guide')], tutorial: ['Tutorial', L('튜토리얼', 'Tutorial')] };
let shown = '';
async function show(name) {
  shown = name;
  const [file, title] = NAMES[name];
  document.title = `${title} — MyBuildingSketch`;
  window.__TAURI__?.window.getCurrentWindow().setTitle(document.title);
  const r = await fetch(`./doc/${file}${language === 'ko' ? '' : '.en'}.md`);
  const { html, heads } = markdown(r.ok ? await r.text() : `# ${title}\n\n${L('문서를 찾을 수 없습니다.', 'The document cannot be found.')}`);
  $('#contents').innerHTML = `<div class="pair">${button('guide', 'guide', NAMES.guide[1], { on: name === 'guide' })}${button('tutorial', 'lesson', NAMES.tutorial[1], { on: name === 'tutorial' })}</div><nav>${heads.filter((h) => h[0] === 2 || h[0] === 3).map(([n, t, id]) => `<a href="#${id}" class="${n === 3 ? 'sub' : ''}">${esc(t)}</a>`).join('')}</nav>`;
  $('#text').innerHTML = html;
  $('#text').scrollTop = 0;
  mark();
}
/** The chapter being read is marked in the contents. */
function mark() {
  const top = $('#text').getBoundingClientRect().top + 40;
  const now = [...document.querySelectorAll('#text h2, #text h3')].filter((h) => h.getBoundingClientRect().top <= top).at(-1);
  for (const a of document.querySelectorAll('#contents a')) { const on = a.getAttribute('href') === `#${now?.id}`; if (on && !a.classList.contains('on')) a.scrollIntoView({ block: 'nearest' }); a.classList.toggle('on', on); }
}
$('#text').addEventListener('scroll', mark, { passive: true });
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) { show(act); return; }
  const a = e.target.closest('a[href^="#"]');
  if (!a) return;
  e.preventDefault();
  const id = decodeURIComponent(a.getAttribute('href').slice(1));
  if (NAMES[id] && id !== shown) show(id); else document.getElementById(id)?.scrollIntoView();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (window.__TAURI__) window.__TAURI__.window.getCurrentWindow().close(); else window.close(); } });
await show(location.hash === '#tutorial' ? 'tutorial' : 'guide');
window.__ready = true;
