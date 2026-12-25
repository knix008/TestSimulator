// The print window: paper, direction, scale and pages, then straight to the printer.
import { setLanguage, L, problem } from './i18n.js';
import { applyTheme, resolveTheme } from './themes.js';
import { esc, $, button } from './ui.js';
import { icon } from './icons.js';
import { desktop, invoke } from './desktop.js';
import { watchNumbers } from './numbers.js';

const PAPER = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], Letter: [215.9, 279.4], Tabloid: [279.4, 431.8] };
const job = JSON.parse(localStorage.getItem('mybuildingsketch.print') ?? '{"title":"","pages":[]}');
const kept = JSON.parse(localStorage.getItem('mybuildingsketch.print.setup') ?? '{}');
const sizeOf = (svg) => /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)?.slice(1).map(Number) ?? [297, 210];
const s = { paper: 'A4', turn: 'auto', way: 'fit', percent: 100, margin: 5, printer: '', copies: 1, color: '', duplex: '', ...kept };
// Where the program prints by itself the printer is chosen here too.
const printers = desktop ? await invoke('list_printers').catch(() => ({ printers: [], defaultPrinter: '' })) : { printers: [], defaultPrinter: '' };
const direct = printers.printers.length > 0;
if (!printers.printers.includes(s.printer)) s.printer = printers.defaultPrinter || printers.printers[0] || '';
const on = job.pages.map(() => true);

setLanguage(job.language);
applyTheme(resolveTheme(job.theme, matchMedia('(prefers-color-scheme: dark)').matches));
document.title = `${L('인쇄', 'Print')} — ${job.title}`;
const pick = (k, label, list) => `<label class="field"><span>${label}</span><select data-k="${k}">${list.map(([v, n]) => `<option value="${esc(v)}" ${s[k] === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
$('#setup').innerHTML = `<h1>${icon('print')}${L('인쇄', 'Print')}</h1>
${direct ? pick('printer', L('프린터', 'Printer'), printers.printers.map((p) => [p, esc(p)])) + `<label class="field"><span>${L('부수', 'Copies')}</span><input type="number" data-unit="${L('부', '')}" data-k="copies" min="1" max="999" value="${s.copies}"></label>` + pick('color', L('색', 'Colour'), [['', L('프린터 설정대로', 'As the printer is set')], ['color', L('컬러', 'Colour')], ['gray', L('흑백', 'Greyscale')]]) + pick('duplex', L('양면', 'Two-sided'), [['', L('프린터 설정대로', 'As the printer is set')], ['one', L('한 면', 'One side')], ['long', L('양면, 긴 쪽 넘김', 'Both, long edge')], ['short', L('양면, 짧은 쪽 넘김', 'Both, short edge')]]) : ''}
${pick('paper', L('용지', 'Paper'), Object.keys(PAPER).map((p) => [p, p]))}
${pick('turn', L('방향', 'Orientation'), [['auto', L('자동', 'Automatic')], ['long', L('가로', 'Landscape')], ['tall', L('세로', 'Portrait')]])}
${pick('way', L('크기', 'Size'), [['fit', L('용지에 맞춤', 'Fit the paper')], ['true', L('축척 그대로', 'True to scale')], ['percent', L('비율로', 'By percent')]])}
<label class="field" data-percent><span>${L('비율', 'Percent')}</span><input type="number" data-unit="%" data-k="percent" min="5" max="400" value="${s.percent}"></label>
<label class="field"><span>${L('여백', 'Margin')}</span><input type="number" data-unit="mm" data-k="margin" min="0" max="40" value="${s.margin}"></label>
<h3>${L('인쇄할 장', 'Sheets to print')}</h3><div id="list">${job.pages.map((p, i) => `<label><input type="checkbox" data-page="${i}" checked><span>${esc(p.name)}</span></label>`).join('')}</div>
<p id="note"></p><footer>${button('print', 'print', L('인쇄', 'Print'), { cls: 'primary' })}${desktop && navigator.userAgent.includes('Windows') ? button('pdf', 'export', L('PDF로 저장…', 'Save as PDF…')) : ''}${button('close', 'close', L('닫기', 'Close'))}</footer>`;

const rule = document.head.appendChild(document.createElement('style'));
function draw() {
  $('[data-percent]').hidden = s.way !== 'percent';
  const list = job.pages.filter((_, i) => on[i]);
  // One direction for the whole job, as the printer takes one page size.
  const long = s.turn === 'long' || (s.turn === 'auto' && list.filter((p) => { const [w, h] = sizeOf(p.svg); return w > h; }).length * 2 >= list.length);
  const [a, b] = PAPER[s.paper];
  const [w, h] = long ? [b, a] : [a, b];
  rule.textContent = `@page { size: ${w}mm ${h}mm; margin: 0; } .page { width: ${w}mm; height: ${h - 0.2}mm; } @media screen { .page { zoom: ${Math.min(1, ($('#pages').clientWidth - 44) / (w * 96 / 25.4)).toFixed(4)}; } }`;
  let cut = 0;
  $('#pages').innerHTML = list.map((p) => {
    const [x, y] = sizeOf(p.svg);
    const room = [w - 2 * s.margin, h - 2 * s.margin];
    const k = s.way === 'fit' ? Math.min(room[0] / x, room[1] / y) : s.way === 'true' ? 1 : s.percent / 100;
    if (x * k > w + 0.5 || y * k > h + 0.5) cut++;
    return `<div class="page">${p.svg.replace(/<svg([^>]*)>/, (_, t) => `<svg${t.replace(/ (width|height)="[^"]*"/g, '')} width="${x * k}mm" height="${y * k}mm">`)}</div>`;
  }).join('');
  $('#note').textContent = cut ? L(`${cut}장이 용지보다 커서 가장자리가 잘립니다.`, `${cut} sheets are larger than the paper and lose their edges.`) : s.way === 'true' ? L('도면의 축척대로 나옵니다.', 'Comes out at the drawn scale.') : L(`${list.length}장`, `${list.length} sheets`);
  $('[data-act=print]').disabled = !list.length;
  localStorage.setItem('mybuildingsketch.print.setup', JSON.stringify(s));
}
/** What the program needs to know to print without a dialog. */
const wanted = () => { const [w, h] = /size: ([\d.]+)mm ([\d.]+)mm/.exec(rule.textContent).slice(1).map(Number); return { printer: s.printer, copies: s.copies, color: s.color, duplex: s.duplex, widthMm: w, heightMm: h }; };
const tell = (t) => { $('#note').textContent = t; };
const go = async () => {
  if ($('[data-act=print]').disabled) return;
  if (!desktop) { window.print(); return; }
  try {
    if (direct) { tell(L('보내는 중…', 'Sending…')); await invoke('print_page', { job: wanted() }); tell(L(`프린터로 보냈습니다: ${s.printer}`, `Sent to ${s.printer}.`)); } else await invoke('print_dialog');
  } catch (e) { tell(problem(e)); }
};
const pdf = async () => { try { const p = await invoke('print_pdf', { job: wanted(), name: `${(job.title || 'drawing').replace(/[\\/:*?"<>|]/g, '_')}.pdf` }); if (p) tell(L(`저장했습니다: ${p}`, `Saved: ${p}`)); } catch (e) { tell(problem(e)); } };
const close = () => (desktop ? window.__TAURI__.window.getCurrentWindow().close() : window.close());
window.__print = { wanted };
document.addEventListener('input', (e) => {
  const { k, page } = e.target.dataset;
  if (page) on[page] = e.target.checked; else if (k) s[k] = e.target.type === 'number' ? Math.min(Number(e.target.max), Math.max(Number(e.target.min), Number(e.target.value) || 0)) : e.target.value;
  draw();
});
document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]')?.dataset.act; if (a === 'print') go(); if (a === 'pdf') pdf(); if (a === 'close') close(); });
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'p') { e.preventDefault(); go(); } if (e.key === 'Escape') close(); });
addEventListener('resize', draw);
watchNumbers();
draw();
