// The print window: printer and page setup on the left, the sheets as they will come out on the right.
// Print prints at once: on the desktop the sheets go straight to the chosen printer (src-tauri/src/printing.rs);
// in a browser they become a PDF file that the browser's own print function takes.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import * as native from '../platform/native.js';
import { stem } from '../files.js';
import { esc, icon, options, small, show, recall, remember } from './kit.js';

export const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148], B4: [257, 364], B5: [182, 257], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
const USUAL = {
  printer: '', copies: 1, collate: true, color: 'color', duplex: 'one', quality: 300,
  range: 'all', pages: '', odd_even: '', reverse: false,
  paper: 'doc', w: 210, h: 297, landscape: 'auto', fit: 'auto', scale: 100, center: true, margins: [0, 0, 0, 0],
  per_sheet: 1, booklet: false, down_first: false, border: false, watermark: '',
};
/** The choices as the engine takes them. */
export function jobOf(o, { engine, page }) {
  const v = { pdf: engine, pages: o.range === 'all' ? '' : o.range === 'now' ? String(page + 1) : o.pages, odd_even: o.odd_even, reverse: o.reverse, per_sheet: Number(o.per_sheet), booklet: o.booklet, down_first: o.down_first, border: o.border, watermark: o.watermark, center: o.center, margins: { left: o.margins[0], right: o.margins[1], top: o.margins[2], bottom: o.margins[3] }, dpi: Math.min(300, o.quality) };
  const p = o.paper === 'own' ? [o.w, o.h] : o.paper === 'doc' && o.landscape !== 'auto' ? o.sheet : PAPERS[o.paper];
  if (p && o.landscape !== 'auto') v.turned = true; // chosen by hand: the sheet does not follow the page
  if (p) v.paper = o.landscape === 'wide' ? { w: Math.max(...p), h: Math.min(...p) } : o.landscape === 'tall' ? { w: Math.min(...p), h: Math.max(...p) } : { w: p[0], h: p[1] };
  if (o.fit === 'fit') v.scale = 'fit'; else if (o.fit === 'own') v.scale = Number(o.scale);
  return v;
}
const paperName = (w, h) => Object.entries(PAPERS).find(([, p]) => Math.abs(Math.min(w, h) - p[0]) < 1.5 && Math.abs(Math.max(w, h) - p[1]) < 1.5)?.[0] ?? T('사용자 용지', 'Own size');

export async function print({ engine, name, pages, page }, host, { width, height }) {
  const kept = recall('print', {});
  const o = { ...USUAL, ...Object.fromEntries(Object.entries(kept).filter(([k]) => ['printer', 'color', 'duplex', 'quality', 'collate'].includes(k))) };
  let printers = []; let list = []; let at = 0; let zoom = 0; let round = 0; let busy = false; let stop = false;
  // Asking for the printers can take seconds: the window opens first and is filled in.
  const learnPrinters = async () => {
    const r = await native.invokeCommand('printers').catch(() => ({ printers: [], usual: '' })); printers = r.printers; if (!printers.includes(o.printer)) o.printer = r.usual || printers[0] || '';
    const el = q('[data-o="printer"]'); if (!el) return; el.innerHTML = printers.length ? options(o.printer, printers.map((p) => [p, p])) : `<option value="">${T('프린터가 없습니다', 'There is no printer')}</option>`; el.value = o.printer; el.dispatchEvent(new Event('mylatex-filled', { bubbles: true })); await refresh();
  };
  const sel = (k, opts) => `<select data-o="${k}">${options(o[k], opts)}</select>`;
  const num = (k, min, max, step = 1, unit = '') => `<input type="number" data-o="${k}" min="${min}" max="${max}" step="${step}" value="${o[k]}" ${unit ? `data-unit="${unit}"` : ''}/>`;
  const on = (k) => `<label class="switch-wrap"><input type="checkbox" data-o="${k}" ${o[k] ? 'checked' : ''}/><span class="switch"></span></label>`;
  const line = (glyph, label, control, more = '', attr = '') => `<div class="print-row ${more}" ${attr}><span class="print-label">${icon(glyph)}<span>${label}</span></span><span class="print-control">${control}</span></div>`;
  const setup = `<section class="print-section"><h3>${icon('print')}<span>${T('프린터', 'Printer')}</span></h3>
      ${native.desktop ? line('print', T('프린터', 'Printer'), `<select data-o="printer">${options('', [['', T('프린터를 찾는 중…', 'Looking for printers…')]])}</select>`) : `<p class="print-note muted">${icon('info')}<span>${T('브라우저에서는 PDF로 만들어 브라우저의 인쇄 기능으로 보냅니다.', 'In a browser the sheets become a PDF file for the browser to print.')}</span></p>`}
      ${line('copy', T('부수', 'Copies'), num('copies', 1, 999))}${line('layers', T('한 부씩', 'Collated'), on('collate'), '', 'data-if="copies"')}
      ${line('palette', T('색', 'Colour'), sel('color', [['color', T('컬러', 'Colour')], ['gray', T('흑백', 'Greys')]]))}
      ${native.desktop ? line('pageFlip', T('양면', 'Both sides'), sel('duplex', [['one', T('단면', 'One side')], ['long', T('긴 쪽으로 넘기기', 'Turn on the long edge')], ['short', T('짧은 쪽으로 넘기기', 'Turn on the short edge')]])) + line('quality', T('품질', 'Quality'), sel('quality', [[150, T('빠르게 (150 dpi)', 'Draft (150 dpi)')], [300, T('보통 (300 dpi)', 'Normal (300 dpi)')], [600, T('곱게 (600 dpi)', 'Fine (600 dpi)')]])) : ''}</section>
    <section class="print-section"><h3>${icon('pagesPanel')}<span>${T('쪽', 'Pages')}</span></h3>
      ${line('pagesPanel', T('범위', 'Range'), sel('range', [['all', T(`모두 (${pages}쪽)`, `All (${pages})`)], ['now', T(`현재 쪽 (${page + 1})`, `This page (${page + 1})`)], ['some', T('고른 쪽', 'Chosen pages')]]))}
      ${line('edit', T('쪽 번호', 'Numbers'), '<input type="text" data-o="pages" placeholder="1-3, 5" spellcheck="false"/>', '', 'data-if="range"')}
      ${line('listNumber', T('홀짝', 'Odd or even'), sel('odd_even', [['', T('모두', 'Both')], ['odd', T('홀수 쪽', 'Odd pages')], ['even', T('짝수 쪽', 'Even pages')]]))}
      ${line('sort', T('거꾸로', 'Last first'), on('reverse'))}</section>
    <section class="print-section"><h3>${icon('paperSize')}<span>${T('용지', 'Paper')}</span></h3>
      ${line('paperSize', T('크기', 'Size'), sel('paper', [['doc', T('문서대로', 'As the document')], ...Object.entries(PAPERS).map(([id, p]) => [id, `${id} (${p[0]} × ${p[1]} mm)`]), ['own', T('직접 입력', 'Own size')]]))}
      ${line('resizeWidth', T('폭 × 높이', 'Width × height'), `${num('w', 30, 2000, 1, 'mm')}<span class="print-x">×</span>${num('h', 30, 2000, 1, 'mm')}`, 'two', 'data-if="own"')}
      ${line('orientation', T('방향', 'Orientation'), sel('landscape', [['auto', T('쪽에 맞게', 'As the page')], ['tall', T('세로', 'Portrait')], ['wide', T('가로', 'Landscape')]]))}
      ${line('fitPage', T('크기 맞춤', 'Scaling'), sel('fit', [['auto', T('넘칠 때만 줄이기', 'Shrink if too large')], ['fit', T('용지에 맞추기', 'Fit the paper')], ['own', T('배율 지정', 'Own scale')]]), '', 'data-if="single"')}
      ${line('percent', T('배율', 'Scale'), num('scale', 10, 400, 5, '%'), '', 'data-if="scale"')}
      ${line('alignCenter', T('가운데에', 'Centred'), on('center'))}
      ${line('pageMargins', T('여백 더하기', 'Added margin'), `<input type="number" data-margin="0" min="0" max="80" step="1" value="0" data-unit="mm" title="${T('왼쪽', 'Left')}"/><input type="number" data-margin="1" min="0" max="80" step="1" value="0" data-unit="mm" title="${T('오른쪽', 'Right')}"/>`, 'two')}
      ${line('rowAbove', T('위 · 아래', 'Top · bottom'), `<input type="number" data-margin="2" min="0" max="80" step="1" value="0" data-unit="mm" title="${T('위', 'Top')}"/><input type="number" data-margin="3" min="0" max="80" step="1" value="0" data-unit="mm" title="${T('아래', 'Bottom')}"/>`, 'two')}</section>
    <section class="print-section"><h3>${icon('grid')}<span>${T('모아 찍기', 'Several on a sheet')}</span></h3>
      ${line('grid', T('한 장에', 'On a sheet'), sel('per_sheet', [1, 2, 3, 4, 6, 8, 9, 12, 16].map((n) => [n, T(`${n}쪽`, n === 1 ? '1 page' : `${n} pages`)])), '', 'data-if="flat"')}
      ${line('printBooklet', T('소책자', 'Booklet'), on('booklet'))}
      ${line('sortDown', T('위에서 아래로', 'Down, then across'), on('down_first'), '', 'data-if="many"')}
      ${line('cellBorders', T('쪽 테두리', 'Border of pages'), on('border'))}
      ${line('watermark', T('워터마크', 'Watermark'), `<input type="text" data-o="watermark" placeholder="${T('예: 대외비', 'e.g. Confidential')}" spellcheck="false"/>`)}</section>`;
  const body = `<div class="print-layout"><div class="print-setup">${setup}</div>
    <div class="pw-view"><div class="pw-bar">${small('data-go="-1"', 'chevronLeft', T('이전', 'Back'))}<output class="pw-at"></output>${small('data-go="1"', 'chevronRight', T('다음', 'Next'))}<span class="grow"></span>${small('data-zoom="-1"', 'zoomOut', T('작게', 'Smaller'))}${small('data-zoom="0"', 'fitPage', T('맞춤', 'Fit'))}${small('data-zoom="1"', 'zoomIn', T('크게', 'Larger'))}</div>
      <div class="pw-stage"><div class="pw-paper-sheet"><img alt="${T('인쇄될 모습', 'The sheet as printed')}"/></div></div>
      <div class="pw-info"><span class="pw-doc">${icon('texFile')}<span>${esc(name)}</span></span><span class="pw-paper"></span><span class="print-status" role="status"></span></div></div></div>`;
  let box = null;
  const q = (s) => box.querySelector(s);
  const say = (text, kind = '') => { const el = q('.print-status'); if (el) { el.textContent = text; el.title = text; el.className = `print-status ${kind}`; } };
  const job = () => jobOf(o, { engine, page });

  async function draw() {
    const mine = ++round;
    const stage = q('.pw-stage'); const sheet = q('.pw-paper-sheet'); const s = list[at];
    q('.pw-at').textContent = list.length ? `${at + 1} / ${list.length}` : '0';
    for (const b of box.querySelectorAll('[data-go]')) b.disabled = !list[at + Number(b.dataset.go)];
    sheet.hidden = !s;
    if (!s) return;
    const mm = (x) => Math.round(x / 7200 * 25.4);
    q('.pw-paper').textContent = `${paperName(mm(s.w), mm(s.h))} · ${mm(s.w)} × ${mm(s.h)} mm · ${T(`${list.length * (o.copies > 1 ? o.copies : 1)}장`, `${list.length * o.copies} ${list.length * o.copies === 1 ? 'sheet' : 'sheets'}`)}`;
    const fit = Math.min((stage.clientWidth - 40) / s.w, (stage.clientHeight - 40) / s.h);
    const k = fit * 1.25 ** zoom;
    sheet.style.width = `${s.w * k}px`; sheet.style.height = `${s.h * k}px`;
    sheet.classList.toggle('gray', o.color === 'gray');
    try { const r = await host.engine('print_page', { ...job(), sheet: at, dots: Math.min(4, k * 100 * devicePixelRatio) }); if (mine === round) show(sheet.querySelector('img'), r.data); } catch (error) { if (mine === round) say(String(error.message ?? error), 'error'); }
  }
  async function refresh() {
    const when = { copies: o.copies > 1, range: o.range === 'some', own: o.paper === 'own', single: Number(o.per_sheet) === 1 && !o.booklet, scale: o.fit === 'own' && Number(o.per_sheet) === 1 && !o.booklet, flat: !o.booklet, many: Number(o.per_sheet) > 2 && !o.booklet };
    for (const el of box.querySelectorAll('[data-if]')) el.hidden = !when[el.dataset.if];
    try { list = (await host.engine('print_sheets', job())).value; if (!o.sheet && list[0]) o.sheet = [list[0].w, list[0].h].map((x) => x / 7200 * 25.4); say(''); } catch (error) { list = []; say(/no pages/.test(error.message) ? T('인쇄할 쪽이 없습니다', 'No pages are chosen') : String(error.message), 'error'); }
    at = Math.min(at, Math.max(0, list.length - 1));
    q('.popup-foot [data-dialog-button="ok"]').disabled = busy || !list.length || native.desktop && !printers.length;
    await draw();
  }
  async function send() {
    remember('print', { printer: o.printer, color: o.color, duplex: o.duplex, quality: o.quality, collate: o.collate });
    if (!native.desktop) {
      const { data } = await host.engine('print', { ...job(), copies: o.copies, collate: o.collate, spread_copies: true });
      const frame = document.createElement('iframe');
      frame.className = 'print-frame';
      frame.src = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
      document.querySelector('.print-frame')?.remove();
      document.body.append(frame);
      frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { native.download(`${stem(name)}.pdf`, data, 'application/pdf'); } };
      return true;
    }
    // Some printers write a file: where to is asked first.
    let file = '';
    if ((await native.invokeCommand('printer_info', { printer: o.printer }).catch(() => null))?.file) { file = await native.chooseSavePdf(`${stem(name)}.pdf`); if (!file) return false; const { data } = await host.engine('print', { ...job(), copies: o.copies, collate: o.collate, spread_copies: true }); await native.writeBytes({ path: file }, data, 'pdf', 'export'); return true; }
    const first = list[0];
    const id = await native.invokeCommand('print_begin', { job: { printer: o.printer, name, copies: o.copies, collate: o.collate, color: o.color === 'color', duplex: o.duplex, dpi: Number(o.quality), width_mm: first.w / 7200 * 25.4, height_mm: first.h / 7200 * 25.4 } });
    try {
      for (let i = 0; i < list.length; i += 1) {
        if (stop) throw new Error(T('인쇄를 그만두었습니다', 'Printing was stopped'));
        say(T(`${i + 1} / ${list.length}장을 보내는 중…`, `Sending sheet ${i + 1} of ${list.length}…`));
        const { data } = await host.engine('print_page', { ...job(), sheet: i, dots: o.quality / 72 });
        await native.invokeCommand('print_sheet', { id, png: native.toBase64(data), widthMm: list[i].w / 7200 * 25.4, heightMm: list[i].h / 7200 * 25.4 });
      }
      await native.invokeCommand('print_end', { id, keep: true });
    } catch (error) { await native.invokeCommand('print_end', { id, keep: false }).catch(() => {}); throw error; }
    return true;
  }
  await openDialog({
    id: 'print', title: `${T('인쇄', 'Print')} — ${name}`, icon: 'print', width, height, className: 'print-dialog', body,
    buttons: [{ id: 'pdf', label: T('PDF로 저장', 'Save as PDF'), icon: 'pdfFile' }, { id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('인쇄', 'Print'), icon: 'print', primary: true }],
    onMount: (el) => {
      box = el;
      requestAnimationFrame(refresh); if (native.desktop) learnPrinters();
      new ResizeObserver(() => draw()).observe(q('.pw-stage'));
      const take = (e) => {
        const k = e.target.dataset.o; const m = e.target.dataset.margin;
        if (m) o.margins[Number(m)] = Number(e.target.value) || 0; else if (k) o[k] = e.target.type === 'checkbox' ? e.target.checked : typeof USUAL[k] === 'number' ? Number(e.target.value) || USUAL[k] : e.target.value; else return;
        clearTimeout(box.timer); box.timer = setTimeout(refresh, e.type === 'input' ? 250 : 0);
      };
      box.addEventListener('change', take); box.addEventListener('input', (e) => { if (e.target.matches('input:not([type="checkbox"])')) take(e); });
      box.addEventListener('click', (e) => { const go = e.target.closest('[data-go]'); if (go) { at = Math.max(0, Math.min(list.length - 1, at + Number(go.dataset.go))); draw(); } const z = e.target.closest('[data-zoom]')?.dataset.zoom; if (z) { zoom = z === '0' ? 0 : Math.max(-2, Math.min(6, zoom + Number(z))); draw(); } });
      q('.pw-stage').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom = Math.max(-2, Math.min(6, zoom - Math.sign(e.deltaY))); draw(); } else if (!zoom) { const to = at + Math.sign(e.deltaY); if (list[to]) { at = to; draw(); } } }, { passive: false });
    },
    onButton: async (id) => {
      if (busy) return false;
      busy = true;
      try {
        if (id === 'pdf') { const { data } = await host.engine('print', job()); const path = await native.saveBytes(data, `${stem(name)}.pdf`, 'PDF', 'pdf'); if (path) say(T(`저장했습니다: ${native.baseName(path)}`, `Saved: ${native.baseName(path)}`)); return false; }
        const done = await send();
        if (done && native.desktop) host.notify(T(`‘${o.printer}’로 보냈습니다`, `Sent to “${o.printer}”`), 'success');
        return done;
      } catch (error) { say(String(error?.message ?? error), 'error'); return false; } finally { busy = false; }
    },
  });
  stop = true;
  return null;
}
