// The print window: printer, paper, margins and pages on the left, the sheets as they will come out on
// the right. It prints drawings, which arrive as pictures, and the documents of doc/, which it lays out.
import { setLanguage, L, lang, problem } from './i18n.js';
import { applyTheme, resolveTheme } from './themes.js';
import { esc, $, button } from './ui.js';
import { icon } from './icons.js';
import { desktop, invoke } from './desktop.js';
import { watchNumbers } from './numbers.js';
import { nameOfDocument, readDocument } from './markdown.js';
import { paginate } from './paginate.js';
import { SIZE, topBar } from './reader.js';

const PAPER = { A5: [148, 210], A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], B5: [182, 257], B4: [257, 364], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8] };
const MARGINS = { none: 0, narrow: 5, usual: 15, wide: 25 };
/** Pages on one sheet: across and down for upright pages. */
const GRID = { 1: [1, 1], 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] };
const job = JSON.parse(localStorage.getItem('mygeography.print') ?? '{"title":"","pages":[]}');
const doc = job.document ?? '';
const pagesOf = job.pages ?? [];
const KEY = `mygeography.print.setup${doc ? '.text' : ''}`;
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();
const sizeOf = (svg) => /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)?.slice(1).map(Number) ?? [297, 210];
const m = doc ? kept.margin ?? 15 : 0;
// Sheets of maps have their own paper and margins; anything but their true size would belie the scale written on them.
if (!doc) for (const k of ['paper', 'way', 'turn', 'top', 'bottom', 'left', 'right', 'together']) delete kept[k];
const s = {
  paper: job.paper ?? 'A4', wide: 210, high: 297, turn: doc ? 'tall' : 'auto', way: 'true', percent: 100, top: m, bottom: m, left: m, right: m, together: 1, frame: false,
  printer: '', copies: 1, collate: true, color: '', duplex: '', which: 'all', range: '', head: Boolean(doc), foot: Boolean(doc), date: false, pictures: true, contents: true, zoom: 'width', ...kept, size: job.size ?? 100,
};
// Where the program prints by itself the printer is chosen here too.
const printers = desktop ? await invoke('list_printers').catch(() => ({ printers: [], defaultPrinter: '' })) : { printers: [], defaultPrinter: '' };
const direct = printers.printers.length > 0;
if (!printers.printers.includes(s.printer)) s.printer = printers.defaultPrinter || printers.printers[0] || '';
const on = pagesOf.map(() => true);

setLanguage(job.language);
applyTheme(resolveTheme(job.theme, matchMedia('(prefers-color-scheme: dark)').matches));

// ───────────── the page of the window

const title = () => (doc ? nameOfDocument(doc) : job.title);
const pick = (k, glyph, label, list) => `<label class="field">${icon(glyph)}<span>${label}</span><select data-k="${k}">${list.map(([v, n]) => `<option value="${esc(v)}" ${String(s[k]) === String(v) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
const number = (k, glyph, label, min, max, unit, by = 1) => `<label class="field" data-for="${k}">${icon(glyph)}<span>${label}</span><input type="number" data-k="${k}" data-unit="${unit}" min="${min}" max="${max}" step="${by}" value="${s[k]}"></label>`;
const yes = (k, glyph, label) => `<label class="field yes">${icon(glyph)}<span>${label}</span><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}></label>`;
const part = (name, inside) => `<section><h3>${name}</h3>${inside}</section>`;
const marginName = () => Object.keys(MARGINS).find((k) => ['top', 'bottom', 'left', 'right'].every((e) => s[e] === MARGINS[k])) ?? 'own';

function build() {
  document.title = `${L('인쇄', 'Print')} — ${title()}`;
  if (desktop) window.__TAURI__.window.getCurrentWindow().setTitle(document.title);
  $('#top').innerHTML = topBar(s.size, desktop && navigator.userAgent.includes('Windows') ? button('pdf', 'export', L('PDF로 저장…', 'Save as PDF…')) : '');
  const usual = L('프린터 설정대로', 'As the printer is set');
  $('#setup').innerHTML = `<div class="parts">
${part(L('프린터', 'Printer'), direct ? pick('printer', 'print', L('프린터 선택', 'Printer'), printers.printers.map((p) => [p, esc(p)])) + number('copies', 'copy', L('부수', 'Copies'), 1, 999, L('부', '')) + yes('collate', 'layers', L('한 부씩 묶어서', 'Whole copies in turn')) + pick('color', 'colours', L('색', 'Colour'), [['', usual], ['color', L('컬러', 'Colour')], ['gray', L('흑백', 'Greyscale')]]) + pick('duplex', 'swap', L('양면', 'Two-sided'), [['', usual], ['one', L('한 면', 'One side')], ['long', L('양면, 긴 쪽 넘김', 'Both, long edge')], ['short', L('양면, 짧은 쪽 넘김', 'Both, short edge')]])
    : `<p class="asked">${icon('print')}<span>${L('인쇄를 누르면 시스템의 인쇄 창에서 프린터를 고릅니다.', 'The printer is chosen in the dialog of the system, after Print.')}</span></p>`)}
${part(L('페이지 설정', 'Page setup'), pick('paper', 'file', L('용지', 'Paper'), [...Object.keys(PAPER).map((p) => [p, `${p} (${PAPER[p].join(' × ')})`]), ['own', L('직접 입력', 'Own size')]])
    + number('wide', 'width', L('용지 너비', 'Paper width'), 50, 1500, 'mm') + number('high', 'height', L('용지 높이', 'Paper height'), 50, 1500, 'mm')
    + pick('turn', 'rotate', L('방향', 'Orientation'), [...(doc ? [] : [['auto', L('자동', 'Automatic')]]), ['tall', L('세로', 'Portrait')], ['long', L('가로', 'Landscape')]])
    + (doc ? '' : pick('way', 'fit', L('크기', 'Size'), [['fit', L('용지에 맞춤', 'Fit the paper')], ['true', L('축척 그대로', 'True to scale')], ['percent', L('비율로', 'By percent')]]) + number('percent', 'scalebar', L('비율', 'Percent'), 5, 400, '%', 5))
    + pick('together', 'onpage', L('한 장에', 'On one sheet'), Object.keys(GRID).map((n) => [n, L(`${n}쪽`, n === '1' ? '1 page' : `${n} pages`)])) + yes('frame', 'rectwall', L('쪽 테두리', 'Frame around pages')))}
${part(L('여백', 'Margins'), `<label class="field">${icon('margins')}<span>${L('여백 종류', 'Margins')}</span><select data-margins>${[['none', L('없음', 'None')], ['narrow', L('좁게 (5 mm)', 'Narrow (5 mm)')], ['usual', L('보통 (15 mm)', 'Usual (15 mm)')], ['wide', L('넓게 (25 mm)', 'Wide (25 mm)')], ['own', L('직접 입력', 'Own')]].map(([v, n]) => `<option value="${v}" ${marginName() === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`
    + number('top', 'margintop', L('위쪽', 'Top'), 0, 100, 'mm') + number('bottom', 'marginbottom', L('아래쪽', 'Bottom'), 0, 100, 'mm') + number('left', 'marginleft', L('왼쪽', 'Left'), 0, 100, 'mm') + number('right', 'marginright', L('오른쪽', 'Right'), 0, 100, 'mm'))}
${part(L('머리글·바닥글', 'Header and footer'), yes('head', 'text', L('위에 제목', 'Title at the top')) + yes('foot', 'number', L('아래에 쪽 번호', 'Page numbers below')) + yes('date', 'calendar', L('아래에 날짜', 'Date below')))}
${part(L('인쇄할 쪽', 'Pages to print'), pick('which', 'sheet', L('범위', 'Pages'), [['all', L('모두', 'All')], ['odd', L('홀수 쪽', 'Odd pages')], ['even', L('짝수 쪽', 'Even pages')], ['range', L('직접 입력', 'Chosen pages')]])
    + `<label class="field" data-for="range">${icon('pen')}<span>${L('쪽 번호', 'Numbers')}</span><input type="text" data-k="range" placeholder="1-3, 5" value="${esc(s.range)}"></label>`
    + (doc ? yes('pictures', 'image', L('그림 넣기', 'With pictures')) + yes('contents', 'table', L('차례 넣기', 'With contents')) : `<div id="list">${pagesOf.map((p, i) => `<label><input type="checkbox" data-page="${i}" ${on[i] ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</div>`))}
</div><footer>${button('usual', 'reset', L('기본값으로', 'Usual settings'))}${button('close', 'close', L('닫기', 'Close'))}</footer>`;
  $('#look').innerHTML = `<p id="note"></p><span class="group">${button('back', 'prevsheet', L('앞 장', 'Previous sheet'), { text: false })}<output id="where"></output>${button('next', 'nextsheet', L('다음 장', 'Next sheet'), { text: false })}</span><span class="group"><label class="field">${icon('search')}<input type="number" data-zoom data-unit="%" min="10" max="300" step="10" aria-label="${L('미리보기 크기', 'Size of the preview')}" value="100"></label>${button('zoom-width', 'width', L('너비에 맞춤', 'Fit the width'), { text: false })}${button('zoom-page', 'fit', L('한 장 모두 보기', 'Whole sheet'), { text: false })}</span>`;
}

// ───────────── the sheets

const rule = document.head.appendChild(document.createElement('style'));
let sheet = [210, 297];
let count = 0;
const paper = () => (s.paper === 'own' ? [Math.min(s.wide, s.high), Math.max(s.wide, s.high)] : PAPER[s.paper] ?? PAPER.A4);
/** "1-3, 5" as a test of a page number. Nothing sensible means every page. */
export function inRange(text, n) {
  const l = text.split(/[,\s]+/).map((t) => /^(\d+)?(-)?(\d+)?$/.exec(t)).filter((x) => x && (x[1] || x[3])).map(([, a, to, b]) => (to ? [Number(a ?? 1), Number(b ?? Infinity)] : [Number(a), Number(a)]));
  return !l.length || l.some(([a, b]) => n >= a && n <= b);
}
const wantedPage = (n) => (s.which === 'odd' ? n % 2 === 1 : s.which === 'even' ? n % 2 === 0 : s.which === 'range' ? inRange(s.range, n) : true);

/** Header and footer stand in the margin; without room there they take some from the page. */
const BAND = 6;
const edges = () => ({ top: Math.max(s.top, s.head ? BAND + 4 : 0), bottom: Math.max(s.bottom, s.foot || s.date ? BAND + 4 : 0), left: s.left, right: s.right });

let laid = { key: '', pages: [] };
async function documentPages(room) {
  const key = JSON.stringify([lang(), room, s.size, s.pictures, s.contents]);
  if (laid.key !== key) laid = { key, pages: await paginate(await readDocument(doc), { room, size: s.size / 100, pictures: s.pictures, contents: s.contents }) };
  return laid.pages;
}
let drawing = 0;
async function draw() {
  const turn = ++drawing;
  const flags = { wide: s.paper === 'own', high: s.paper === 'own', percent: s.way === 'percent', range: s.which === 'range' };
  for (const [k, v] of Object.entries(flags)) { const el = $(`[data-for=${k}]`); if (el) el.hidden = !v; }
  localStorage.setItem(KEY, JSON.stringify({ ...s, margin: undefined }));
  const chosen = pagesOf.filter((_, i) => on[i]);
  // One direction for the whole job, as the printer takes one page size.
  const long = s.turn === 'long' || (s.turn === 'auto' && chosen.filter((p) => { const [w, h] = sizeOf(p.svg); return w > h; }).length * 2 >= chosen.length);
  const [a, b] = paper();
  const [w, h] = long ? [b, a] : [a, b];
  const e = edges();
  const room = [Math.max(20, w - e.left - e.right), Math.max(20, h - e.top - e.bottom)];
  let cut = 0;
  const bodies = doc ? await documentPages(room) : chosen.map((p) => {
    const [x, y] = sizeOf(p.svg);
    const k = s.way === 'fit' ? Math.min(room[0] / x, room[1] / y) : s.way === 'true' ? 1 : s.percent / 100;
    if (x * k > w + 0.5 || y * k > h + 0.5) cut++;
    const el = document.createElement('div');
    el.className = 'sheet';
    el.innerHTML = p.svg.replace(/<svg([^>]*)>/, (_, t) => `<svg${t.replace(/ (width|height)="[^"]*"/g, '')} width="${x * k}mm" height="${y * k}mm">`);
    if (s.size !== 100) for (const t of el.querySelectorAll('text, tspan')) { const f = parseFloat(t.getAttribute('font-size')); if (f) t.setAttribute('font-size', f * s.size / 100); }
    return el;
  });
  // Something newer was asked for while this one was laid out.
  if (turn !== drawing) return;
  const date = new Date().toLocaleDateString(lang() === 'ko' ? 'ko-KR' : 'en-GB');
  const leaves = bodies.map((el, i) => {
    if (!wantedPage(i + 1)) return null;
    const leaf = document.createElement('div');
    leaf.className = `leaf ${s.frame ? 'framed' : ''}`;
    leaf.style.cssText = `width: ${w}mm; height: ${h}mm; padding: ${e.top}mm ${e.right}mm ${e.bottom}mm ${e.left}mm`;
    leaf.append(el);
    const band = (cls, l, r) => leaf.insertAdjacentHTML('beforeend', `<p class="band ${cls}" style="left: ${Math.max(e.left, 4)}mm; right: ${Math.max(e.right, 4)}mm"><span>${esc(l)}</span><span>${esc(r)}</span></p>`);
    if (s.head) band('head', title(), doc ? 'MyGeography' : chosen[i].name);
    if (s.foot || s.date) band('foot', s.date ? date : '', s.foot ? `${i + 1} / ${bodies.length}` : '');
    return leaf;
  }).filter(Boolean);
  // Two and six pages lie across a sheet that is turned.
  const n = GRID[s.together] ? Number(s.together) : 1;
  const across = n === 2 || n === 6;
  sheet = across ? [h, w] : [w, h];
  const [cols, rows] = across && w > h ? [GRID[n][1], GRID[n][0]] : GRID[n];
  const k = Math.min(sheet[0] / (cols * w), sheet[1] / (rows * h));
  rule.textContent = `@page { size: ${sheet[0]}mm ${sheet[1]}mm; margin: 0; } .page { width: ${sheet[0]}mm; height: ${sheet[1] - 0.2}mm; grid-template: repeat(${rows}, minmax(0, 1fr)) / repeat(${cols}, minmax(0, 1fr)); } .leaf { zoom: ${k.toFixed(5)}; }`;
  const top = $('#pages').scrollTop / Math.max(1, $('#pages').scrollHeight);
  const pages = [];
  for (let i = 0; i < leaves.length; i += n) { const p = document.createElement('div'); p.className = 'page'; p.append(...leaves.slice(i, i + n)); pages.push(p); }
  $('#pages').replaceChildren(...pages);
  $('#pages').classList.toggle('gray', s.color === 'gray');
  count = pages.length;
  tell(cut ? L(`${cut}장이 용지보다 커서 가장자리가 잘립니다.`, `${cut} sheets are larger than the paper and lose their edges.`) : !doc && s.way === 'true' && n === 1 ? L('적힌 축척 그대로 나옵니다.', 'Comes out at the scale written on it.') : !doc ? L('적힌 축척과 다르게 나옵니다.', 'Comes out at another scale than written.') : L(`종이 ${count}장`, count === 1 ? '1 sheet' : `${count} sheets`));
  for (const b of document.querySelectorAll('[data-act=print], [data-act=pdf]')) b.disabled = !count;
  fit();
  $('#pages').scrollTop = top * $('#pages').scrollHeight;
  where();
  ready = turn;
}
let ready = 0;

// ───────────── the preview

/** How large the sheets are shown: as wide as the window, as a whole, or as chosen. */
function fit() {
  const box = $('#pages');
  const px = sheet.map((v) => v * 96 / 25.4);
  const wide = (box.clientWidth - 44) / px[0];
  const k = s.zoom === 'width' ? Math.min(wide, 2) : s.zoom === 'page' ? Math.min(wide, (box.clientHeight - 44) / px[1]) : s.zoom / 100;
  box.style.setProperty('--zoom', Math.max(0.05, k).toFixed(4));
  const f = $('[data-zoom]');
  if (document.activeElement !== f) f.value = Math.round(k * 100);
  for (const z of ['width', 'page']) $(`[data-act=zoom-${z}]`).classList.toggle('on', s.zoom === z);
}
/** The sheet in the middle of the preview. */
function current() {
  const r = $('#pages').getBoundingClientRect();
  const mid = r.top + r.height / 2;
  const l = [...document.querySelectorAll('.page')];
  let best = 0;
  l.forEach((p, i) => { if (p.getBoundingClientRect().top <= mid) best = i; });
  return best;
}
function where() {
  const at = current();
  $('#where').textContent = count ? `${at + 1} / ${count}` : '0';
  $('[data-act=back]').disabled = at <= 0; $('[data-act=next]').disabled = at >= count - 1;
}
const turnTo = (i) => { document.querySelectorAll('.page')[i]?.scrollIntoView({ block: 'start', behavior: 'instant' }); where(); };

// ───────────── printing

/** What the program needs to know to print without a dialog. */
const wanted = () => ({ printer: s.printer, copies: s.copies, collate: s.collate, color: s.color, duplex: s.duplex, widthMm: sheet[0], heightMm: sheet[1] });
const tell = (t) => { $('#note').textContent = t; };
const go = async () => {
  if ($('[data-act=print]').disabled) return;
  if (!desktop) { window.print(); return; }
  try {
    if (direct) { tell(L('보내는 중…', 'Sending…')); await invoke('print_page', { job: wanted() }); tell(L(`프린터로 보냈습니다: ${s.printer}`, `Sent to ${s.printer}.`)); } else await invoke('print_dialog');
  } catch (e) { tell(problem(e)); }
};
const pdf = async () => { try { const p = await invoke('print_pdf', { job: wanted(), name: `${(title() || 'drawing').replace(/[\\/:*?"<>|]/g, '_')}.pdf` }); if (p) tell(L(`저장했습니다: ${p}`, `Saved: ${p}`)); } catch (e) { tell(problem(e)); } };
const close = () => (desktop ? window.__TAURI__.window.getCurrentWindow().close() : window.close());
window.__print = { wanted, settled: () => ready === drawing, s };

let soon = 0;
/** Typing and holding − or + ask for many pictures: the last one counts. */
const later = () => { clearTimeout(soon); drawing++; soon = setTimeout(draw, 60); };
document.addEventListener('input', (e) => {
  const t = e.target;
  const { k, page } = t.dataset;
  if ('zoom' in t.dataset) { const v = Number(t.value); if (v >= Number(t.min) && v <= Number(t.max)) { s.zoom = v; fit(); where(); } return; }
  if ('margins' in t.dataset) { if (t.value !== 'own') for (const x of ['top', 'bottom', 'left', 'right']) { s[x] = MARGINS[t.value]; $(`#setup [data-k=${x}]`).value = s[x]; } later(); return; }
  if (page) on[page] = t.checked;
  else if (k === 'size') { const v = Number(t.value); if (!(v >= SIZE[0] && v <= SIZE[1])) return; s.size = v; localStorage.setItem('mygeography.print', JSON.stringify({ ...job, size: v, language: lang() })); }
  else if (k) s[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || 0)) : t.value;
  if (['top', 'bottom', 'left', 'right'].includes(k)) $('[data-margins]').value = marginName();
  if (doc) later(); else draw();
});
document.addEventListener('change', (e) => { const { k } = e.target.dataset; if (e.target.type === 'number' && k) e.target.value = s[k]; if ('zoom' in e.target.dataset) { e.target.blur(); fit(); } });
document.addEventListener('click', (e) => {
  const to = e.target.closest('[data-language]')?.dataset.language;
  if (to && to !== lang()) { setLanguage(to); localStorage.setItem('mygeography.print', JSON.stringify({ ...job, size: s.size, language: to })); build(); draw(); return; }
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'print') go(); if (a === 'pdf') pdf(); if (a === 'close') close();
  if (a === 'back') turnTo(current() - 1); if (a === 'next') turnTo(current() + 1);
  if (a === 'zoom-width' || a === 'zoom-page') { const at = current(); s.zoom = a.slice(5); fit(); turnTo(at); draw(); }
  if (a === 'usual') { localStorage.removeItem(KEY); localStorage.setItem('mygeography.print', JSON.stringify({ ...job, size: 100, language: lang() })); location.reload(); }
});
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key.toLowerCase() === 'p') { e.preventDefault(); go(); } if (e.key === 'Escape') close(); });
addEventListener('resize', () => { fit(); where(); });
build();
$('#pages').addEventListener('scroll', where, { passive: true });
watchNumbers();
await draw();
window.__ready = true;
