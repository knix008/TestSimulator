// The printed pages of a presentation: slides, notes pages, handouts and the outline, as HTML a page each.
import { fillCssBackground } from './look.js';
import { SLIDE_CSS, fitText, plainText, prepareShapes, slideHtml, slideTitle, todayText } from './render.js';
import { notesBody, notesPage, notesPageHtml, pageLines } from './viewparts.js';
import { escapeHtml } from '../ui/dom.js';

const MM = 96 / 25.4; // px a millimetre
const K = 96 / 72; // px a point

/** Also for the notes page on the screen. */
export const PAGE_CSS = `
.np-page { position: relative; overflow: hidden; box-sizing: border-box; background: #fff; color: #000; font-family: 'Malgun Gothic', 'Segoe UI', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.np-slide { position: absolute; outline: 1px solid #999; overflow: hidden; }
.np-slide.bare { outline: none; }
.np-notes.sp-slide { position: absolute; background: none; overflow: hidden; }
.np-text { outline: none; min-height: 100%; line-height: 1.3; white-space: pre-wrap; }
.np-line { position: absolute; max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #444; }
.np-line.tl { left: 5%; top: 2.5%; } .np-line.tr { right: 5%; top: 2.5%; } .np-line.bl { left: 5%; bottom: 2.5%; } .np-line.br { right: 5%; bottom: 2.5%; }
.np-rules { position: absolute; display: flex; flex-direction: column; justify-content: space-around; }
.np-rules i { display: block; border-bottom: 1px solid #999; }
.np-number { position: absolute; font-size: 11px; color: #444; }
.np-outline { position: absolute; line-height: 1.35; overflow: hidden; }
.np-outline b { display: block; margin-top: 10px; } .np-outline b span { display: inline-block; min-width: 30px; } .np-outline p { margin: 0; }
.tone-gray .sp-slide { filter: grayscale(1); }
.tone-bw .sp-slide { background: #fff !important; filter: grayscale(1); }
.tone-bw .sp-slide *:not(img):not(video):not(.sp-comment) { color: #000 !important; background: transparent !important; text-shadow: none !important; box-shadow: none !important; -webkit-text-fill-color: currentColor !important; }
.tone-bw .sp-shape path:not([fill="none"]) { fill: #fff !important; stroke: #000 !important; }
.tone-bw .sp-shape path[fill="none"], .tone-bw .sp-line svg path:not(.sp-grab) { stroke: #000 !important; }
.tone-bw .sp-tbl td { border: 1px solid #000 !important; }
`;

/** Slide numbers of a range as typed ("1,3,5-8"), from 0; an empty range is every slide. */
export function slideRange(textValue, count) {
  const out = new Set();
  for (const part of String(textValue ?? '').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)?(?:(-)(\d+)?)?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1] ?? 1); const b = m[2] ? Number(m[3] ?? count) : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i += 1) if (i >= 1 && i <= count) out.add(i - 1);
  }
  return out.size ? [...out].sort((x, y) => x - y) : Array.from({ length: count }, (_, i) => i);
}

/** Columns and rows of a handout page. */
export const handoutGrid = (per, landscape) => { const [c, r] = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 9: [3, 3] }[per] ?? [2, 3]; return landscape ? [r, c] : [c, r]; };

/** Draws pages off the screen so that text can shrink and be measured, and gives their HTML back. */
function settled(pages, measure = null) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-30000px;top:0';
  document.body.append(host);
  try {
    host.innerHTML = pages.join('');
    host.querySelectorAll('.sp-slide').forEach((s) => fitText(s));
    return measure ? measure(host) : [...host.children].map((n) => n.outerHTML);
  } finally { host.remove(); }
}

/** A slide's notes over as many pages as they need. */
function notesPages(pres, slide, number, date) {
  const body = notesBody(slide);
  const whole = [];
  let rest = body.paragraphs ?? [];
  const bg = pres.notesMaster?.background ? fillCssBackground(pres.notesMaster.background, K) : '#fff';
  do {
    const html = notesPageHtml(pres, slide, number, K, { date, body: { ...body, paragraphs: rest }, background: bg, picture: !whole.length });
    const fits = settled([html], (host) => {
      const box = host.querySelector('.np-notes'); const top = box.getBoundingClientRect();
      const paras = [...box.querySelectorAll('.sp-para')];
      const n = paras.findIndex((p) => p.getBoundingClientRect().bottom > top.bottom + 1);
      return n < 0 ? paras.length : Math.max(1, n);
    });
    whole.push(fits < rest.length ? notesPageHtml(pres, slide, number, K, { date, body: { ...body, paragraphs: rest.slice(0, fits) }, background: bg, picture: !whole.length }) : html);
    rest = rest.slice(fits);
  } while (rest.length && whole.length < 50);
  return whole;
}

function handoutPages(pres, list, opts, name) {
  const m = { number: true, ...(pres.handoutMaster ?? {}) };
  const per = Number(opts.per) || m.per || 6;
  const landscape = opts.landscape ?? m.landscape;
  const w = landscape ? 841.89 : 595.28; const h = landscape ? 595.28 : 841.89;
  const [cols, rows] = handoutGrid(per, landscape);
  const lines = per === 3 && opts.lines !== false && !landscape;
  const mx = w * 0.06; const top = h * 0.06; const gap = 14;
  const cw = ((w - 2 * mx) - gap * ((lines ? 2 : cols) - 1)) / (lines ? 2 : cols); const ch = (h - 2 * top - gap * (rows - 1)) / rows;
  const ratio = pres.width / pres.height;
  const bg = m.background ? fillCssBackground(m.background, K) : '#fff';
  const pages = [];
  const px = (v) => `${(v * K).toFixed(1)}px`;
  for (let k = 0; k < list.length; k += per) {
    const items = list.slice(k, k + per).map(({ s, i }, n) => {
      const down = opts.order === 'down' && !lines;
      const c = lines ? 0 : down ? Math.floor(n / rows) : n % cols; const r = lines ? n : down ? n % rows : Math.floor(n / cols);
      const sw = Math.min(cw, (ch - 16) * ratio); const sh = sw / ratio;
      const x = mx + c * (cw + gap) + (cw - sw) / 2; const y = top + r * (ch + gap) + (ch - 16 - sh) / 2;
      return `<div class="handout-item"><div class="np-slide${opts.frame === false ? ' bare' : ''}" style="left:${px(x)};top:${px(y)};width:${px(sw)};height:${px(sh)}">${slideHtml(pres, s, sw * K, { number: i + 1 })}</div><span class="np-number" style="left:${px(x)};top:${px(y + sh + 2)}">${i + 1}</span>${lines ? `<div class="np-rules handout-lines" style="left:${px(mx + cw + gap)};top:${px(y)};width:${px(cw)};height:${px(sh)}">${'<i></i>'.repeat(7)}</div>` : ''}</div>`;
    }).join('');
    const own = (m.elements ?? []).length ? `<div style="position:absolute;inset:0">${slideHtml({ ...pres, width: w, height: h, layouts: [], master: null }, { elements: m.elements, background: { type: 'none' } }, w * K)}</div>` : '';
    pages.push(`<div class="np-page print-handout" style="width:${px(w)};height:${px(h)};background:${bg}">${own}${pageLines({ ...m, header: m.header || name }, k / per + 1, K, { date: todayText() })}${items}</div>`);
  }
  return { pages, w, h };
}

/** Titles and text of the slides, a page after another. */
function outlinePages(pres, list, name) {
  const w = 595.28; const h = 841.89;
  const blocks = list.flatMap(({ s, i }) => {
    const rest = (s.elements ?? []).filter((x) => x.text && x.placeholder !== 'title' && !['date', 'footer', 'slideNumber'].includes(x.placeholder)).flatMap((x) => (x.text.paragraphs ?? []).map((p) => [p.level ?? 0, (p.runs ?? []).map((r) => r.text ?? '').join('')])).filter(([, x]) => x.trim());
    return [`<b><span>${i + 1}</span>${escapeHtml(slideTitle(s))}</b>`, ...rest.map(([level, x]) => `<p style="margin-left:${30 + level * 22}px">${level ? '–' : '•'} ${escapeHtml(x)}</p>`)];
  });
  const page = (inner, n) => `<div class="np-page" style="width:${w * K}px;height:${h * K}px">${pageLines({ header: name, number: true }, n, K, { date: '' })}<div class="np-outline" style="left:8%;top:6%;width:84%;height:88%;font-size:${11 * K}px">${inner.join('')}</div></div>`;
  return settled([page(blocks, 1)], (host) => {
    const box = host.querySelector('.np-outline'); const room = box.clientHeight;
    const out = []; let from = 0; let start = box.children[0]?.offsetTop ?? 0;
    [...box.children].forEach((el, i) => { if (el.offsetTop + el.offsetHeight - start > room) { out.push(page(blocks.slice(from, i), out.length + 1)); from = i; start = el.offsetTop; } });
    out.push(page(blocks.slice(from), out.length + 1));
    return out;
  });
}

/** What to print: opts { what: slides|notes|handouts|outline, range, hidden, frame, tone, per, lines, order, landscape }.
 *  → { pages, html, width, height } in millimetres. */
export async function printPlan(pres, opts = {}, name = '') {
  await prepareShapes(pres);
  const wanted = new Set(slideRange(opts.range, pres.slides.length));
  const list = pres.slides.map((s, i) => ({ s, i })).filter(({ s, i }) => wanted.has(i) && (opts.hidden || !s.hidden));
  const what = opts.what ?? 'slides';
  let pages; let width; let height;
  if (what === 'notes') {
    const p = notesPage(pres);
    width = p.w / 72 * 25.4; height = p.h / 72 * 25.4;
    pages = list.flatMap(({ s, i }) => notesPages(pres, s, i + 1, todayText()));
    pages = settled(pages);
  } else if (what === 'handouts') {
    const r = handoutPages(pres, list, opts, name);
    width = r.w / 72 * 25.4; height = r.h / 72 * 25.4;
    pages = settled(r.pages);
  } else if (what === 'outline') { pages = outlinePages(pres, list, name); width = 210; height = 297; } else {
    width = pres.width / 72 * 25.4; height = pres.height / 72 * 25.4;
    pages = settled(list.map(({ s, i }) => `<div class="np-page" style="width:${width * MM}px;height:${height * MM}px${opts.frame ? ';outline:1px solid #000;outline-offset:-1px' : ''}">${slideHtml(pres, s, width * MM, { number: i + 1 })}</div>`));
  }
  const css = `${SLIDE_CSS} ${PAGE_CSS} html, body { margin: 0; background: #fff; } section { break-after: page; height: ${(height - 0.4).toFixed(2)}mm; overflow: hidden; } section:last-child { break-after: auto; }`;
  const tone = ['gray', 'bw'].includes(opts.tone) ? ` class="tone-${opts.tone}"` : '';
  return { pages, width, height, html: `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body${tone}>${pages.map((p) => `<section>${p}</section>`).join('')}</body></html>` };
}
export { plainText };
