// The guide and the tutorial, from doc/.
import { L, lang } from './i18n.js';
import { icon } from './icons.js';
import { $, esc } from './ui.js';
import { head } from './kit.js';

const span = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/!\[([^\]]*)\]\((images\/[\w/.-]+)\)/g, '<img src="./doc/$2" alt="$1" loading="lazy">').replace(/\[([^\]]+)\]\((#[^)\s]+)\)/g, '<a href="$2">$1</a>').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
const slug = (t) => t.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').trim().replace(/ /g, '-');
/** Just what our own documents use: headings, lists, tables, code, pictures, bold. */
export function markdown(text) {
  const out = []; let list = ''; const lines = text.replace(/\r/g, '').split('\n');
  const end = () => { if (list) out.push(`</${list}>`); list = ''; };
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]; let m;
    if (l.startsWith('```')) { end(); const c = []; while (++i < lines.length && !lines[i].startsWith('```')) c.push(lines[i]); out.push(`<pre>${esc(c.join('\n'))}</pre>`); } else if ((m = /^(#{1,4}) (.*)/.exec(l))) { end(); out.push(`<h${m[1].length} id="${slug(m[2])}">${span(m[2])}</h${m[1].length}>`); } else if (l.startsWith('|')) { end(); const r = []; while (lines[i]?.startsWith('|')) { r.push(lines[i].slice(1, -1).split('|').map((c) => c.trim())); i += 1; } i -= 1; out.push(`<table class="list plain"><thead><tr>${r[0].map((c) => `<th>${span(c)}</th>`).join('')}</tr></thead><tbody>${r.slice(2).map((x) => `<tr>${x.map((c) => `<td>${span(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); } else if ((m = /^(?:([-*])|\d+\.) (.*)/.exec(l))) { const k = m[1] ? 'ul' : 'ol'; if (list !== k) { end(); out.push(`<${k}>`); list = k; } out.push(`<li>${span(m[2])}</li>`); } else if (list && /^ {2,}\S/.test(l)) out.push(out.pop().replace(/<\/li>$/, `<br>${span(l.trim())}</li>`)); else if (l.trim()) { end(); out.push(`<p>${span(l)}</p>`); } else if (list && !/^(?:[-*]|\d+\.| {2,})/.test(lines[i + 1] ?? '')) end();
  }
  end();
  return out.join('\n');
}
export async function draw(host, app) {
  const page = app.filters.page === 'tutorial' ? 'Tutorial' : 'UsersGuide';
  const text = await (await fetch(`./doc/${page}${lang() === 'en' ? '.en' : ''}.md`)).text();
  if (!host.isConnected) return;
  const tab = (p, g, t) => `<button type="button" class="btn ${(p === 'tutorial') === (page === 'Tutorial') ? 'on' : ''}" data-page="${p}">${icon(g)}<span>${t}</span></button>`;
  const html = markdown(text);
  host.innerHTML = `${head(L('도움말', 'Help'), `<span class="segment">${tab('guide', 'guide', L('사용 설명서', 'User’s guide'))}${tab('tutorial', 'learn', L('튜토리얼', 'Tutorial'))}</span>`)}<div class="reader"><nav></nav><article class="card scroll">${html}</article></div>`;
  $('.reader nav', host).innerHTML = [...host.querySelectorAll('article h2')].map((h) => `<button type="button" data-to="${esc(h.id)}">${esc(h.textContent)}</button>`).join('');
  host.onclick = (e) => {
    const p = e.target.closest('[data-page]'); if (p) app.go('help', { page: p.dataset.page });
    const a = e.target.closest('a[href^="#"]'); if (a) e.preventDefault();
    const to = e.target.closest('[data-to]')?.dataset.to ?? a?.getAttribute('href').slice(1); if (to) document.getElementById(to)?.scrollIntoView({ behavior: 'smooth' });
  };
}
