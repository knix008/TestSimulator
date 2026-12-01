// E2E for the 'print' package: the print window (Printer, Pages, Layout, Page Setup, Header &
// Footer groups on the aligned grid, live preview with page navigation and zoom), every group
// changing the preview, saved settings (document + app default, reset) and the web PDF (page count
// and MediaBox). Driven with real mouse clicks and typing over CDP; selects are set like a pick.
// Nothing is sent to a printer: the page's test hook (window.__msmPrintTest) takes the print job.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const near = (a, b, eps, msg) => ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const Q = '#print-overlay';
    const box = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
    const clickSel = async (sel) => {
      await E(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' }); 1`);
      await sleep(60);
      const r = await box(sel);
      ok(r && r.w > 0, `no ${sel}`);
      await p.click(r.x, r.y);
      await sleep(180);
    };
    const settle = () => sleep(220);
    const pick = async (key, value) => {
      ok(await E(`(() => { const s = document.querySelector('${Q} select[data-k="${key}"]'); if (!s || s.disabled) return false; s.focus(); s.value = ${JSON.stringify(String(value))}; s.dispatchEvent(new Event('change')); return s.value === ${JSON.stringify(String(value))}; })()`), `select ${key}=${value}`);
      await settle();
    };
    const seg = (key, value) => clickSel(`${Q} .seg[data-k="${key}"] button[data-v="${value}"]`);
    const toggle = async (key, on) => {
      const cur = await E(`document.querySelector('${Q} input[data-k="${key}"]').checked`);
      if (cur !== on) await clickSel(`${Q} input[data-k="${key}"]`);
      ok(await E(`document.querySelector('${Q} input[data-k="${key}"]').checked`) === on, `toggle ${key}`);
      await settle();
    };
    const typeIn = async (key, text) => {
      await clickSel(`${Q} input[data-k="${key}"]`);
      await E(`(() => { const i = document.querySelector('${Q} input[data-k="${key}"]'); i.select(); return 1; })()`);
      if (text) await p.type(text);
      else await E(`(() => { const i = document.querySelector('${Q} input[data-k="${key}"]'); i.value = ''; i.dispatchEvent(new Event('input')); return 1; })()`);
      await settle();
    };
    const setNum = async (key, v) => {
      await E(`(() => { const i = document.querySelector('${Q} input[data-k="${key}"]'); i.value = '${v}'; i.dispatchEvent(new Event('change')); return 1; })()`);
      await settle();
    };
    const radio = (value) => clickSel(`${Q} input[data-k="range"][value="${value}"]`);
    /** What the preview shows now. */
    const view = () => E(`(() => {
      const wrap = document.querySelector('${Q} .print-preview > .pr-sheetwrap');
      const no = document.querySelector('${Q} .pr-pageno').textContent;
      const m = /(\\d+)\\D+(\\d+)/.exec(no);
      const pg = wrap && wrap.firstElementChild;
      const k = pg ? Number((/scale\\(([\\d.e-]+)\\)/.exec(pg.style.transform) || [0, 1])[1]) : 1;
      return { page: m ? +m[1] : 0, total: m ? +m[2] : 0, ratio: wrap ? wrap.offsetWidth / wrap.offsetHeight : 0, ww: wrap ? wrap.offsetWidth : 0, k,
        pw: pg ? pg.offsetWidth : 0, ph: pg ? pg.offsetHeight : 0, status: document.querySelector('${Q} .pr-status').textContent };
    })()`);
    /** Geometry of things inside the current sheet, in sheet px (unscaled). */
    const inSheet = (sel) => E(`(() => { const pg = document.querySelector('${Q} .pr-sheetwrap > .pp-page'); const k = pg.getBoundingClientRect().width / pg.offsetWidth; const o = pg.getBoundingClientRect();
      return [...pg.querySelectorAll(${JSON.stringify(sel)})].map((el) => { const r = el.getBoundingClientRect(); return { l: (r.left - o.left) / k, t: (r.top - o.top) / k, w: r.width / k, h: r.height / k, text: el.textContent, style: el.getAttribute('style') || '' }; }); })()`);
    const PX = 96 / 25.4;

    await test('setup', 'a deck with titles, notes, a hidden slide, a comment, ink and a custom show', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc', 5000);
      const n = await E(`(async () => {
        const M = await import('/js/core/model.js');
        __msm.store.change('build', (d) => {
          for (let i = 1; i < 7; i++) d.slides.push(M.makeSlide(d, 'title-content'));
          d.slides.forEach((s, i) => {
            const t = M.titleElement(s); if (t) t.text.paragraphs[0].runs = [{ text: 'Slide ' + (i + 1) }];
            s.notes = 'Notes for slide ' + (i + 1) + '\\nSecond line';
            const body = s.elements.find((e) => e !== t && e.text); if (body) body.text.paragraphs[0].runs = [{ text: 'Point ' + (i + 1) }];
          });
          d.slides[3].hidden = true;
          d.slides[0].comments.push({ id: 'c1', author: 'Kim', text: 'Check this number', time: new Date().toISOString(), x: 100, y: 80, target: null, resolved: false, mentions: [], replies: [{ id: 'r1', author: 'Lee', text: 'Done', time: new Date().toISOString(), mentions: [] }] });
          d.slides[1].elements.push(M.makeElement('freeform', { name: 'Ink', x: 100, y: 100, w: 200, h: 100, path: 'M0 0 L200 100', closed: false, ink: true, line: { color: '#ff0000', width: 4, dash: 'solid', head: 'none', tail: 'none' } }));
          d.customShows = [{ id: 'cs1', name: 'Short', slides: [d.slides[4].id, d.slides[0].id] }];
          d.title = 'Print Test';
        });
        __msm.store.goto(__msm.store.doc.slides[0].id);
        return __msm.store.doc.slides.length; })()`);
      ok(n === 7, `slides ${n}`);
      noErrors();
    });

    await test('window', 'the print window opens with a live preview, two option columns and five groups', async () => {
      await E('__msm.run("print")');
      await p.waitFor(`!!document.querySelector('${Q} .pr-sheetwrap > .pp-page')`, 8000);
      await sleep(500);
      const g = await E(`[...document.querySelectorAll('${Q} .pr-group')].map((x) => x.dataset.group)`);
      ok(['printer', 'pages', 'hf', 'layout', 'setup'].every((x) => g.includes(x)), `groups ${g}`);
      ok(await E(`document.querySelectorAll('${Q} .pr-col').length`) === 2, 'two columns');
      const v = await view();
      ok(v.total === 6 && v.page === 1, `6 sheets (7 slides, one hidden): ${JSON.stringify(v)}`);
      near(v.ratio, 297 / 210, 0.01, 'A4 landscape for a wide deck');
      ok(/6 sheet/.test(v.status) && /297 × 210 mm/.test(v.status), `status ${v.status}`);
      noErrors();
    });

    await test('window', 'every button has a coloured icon; labels and controls sit on one grid per column', async () => {
      const noIcon = await E(`[...document.querySelectorAll('${Q} button')].filter((b) => b.offsetParent && !b.querySelector('svg') && !b.closest('.num-field')).map((b) => b.title || b.textContent)`);
      ok(!noIcon.length, `buttons without icons: ${noIcon.join(', ')}`);
      const cols = await E(`[...document.querySelectorAll('${Q} .pr-col')].map((c) => {
        const rows = [...c.querySelectorAll('.pr-row:not(.pr-radio)')].filter((r) => r.offsetParent);
        return { lbl: [...new Set(rows.map((r) => Math.round(r.querySelector('.pr-lbl').getBoundingClientRect().left)))], ctl: [...new Set(rows.filter((r) => !r.classList.contains('pr-toggle')).map((r) => Math.round(r.querySelector('.pr-ctl').getBoundingClientRect().left)))],
          right: [...new Set(rows.map((r) => Math.round(r.querySelector('.pr-ctl').getBoundingClientRect().right)))] }; })`);
      for (const c of cols) ok(c.lbl.length === 1 && c.ctl.length === 1 && c.right.length === 1, `grid ${JSON.stringify(c)}`);
      const instr = await E(`[...document.querySelectorAll('${Q} .pr-row')].filter((r) => r.offsetParent && !r.title).length`);
      ok(instr === 0, 'every row has a tooltip');
    });

    await test('window', 'groups fold and unfold from their title, and stay folded next time', async () => {
      await clickSel(`${Q} .pr-group[data-group="hf"] > h3`);
      ok(await E(`document.querySelector('${Q} .pr-group[data-group="hf"]').classList.contains('collapsed') && !document.querySelector('${Q} input[data-k="header"]').offsetParent`), 'folded');
      ok(await E(`JSON.parse(localStorage.getItem('msm.printGroups')).hf === true`), 'remembered');
      await clickSel(`${Q} .pr-group[data-group="hf"] > h3`);
      ok(await E(`!!document.querySelector('${Q} input[data-k="header"]').offsetParent`), 'unfolded');
    });

    await test('preview', 'page navigation, zoom in / out / fit, equal gaps left and right', async () => {
      await clickSel(`${Q} .pr-navbar button[data-act="next"]`);
      ok((await view()).page === 2, 'next');
      await clickSel(`${Q} .pr-navbar button[data-act="last"]`);
      ok((await view()).page === 6, 'last');
      ok(await E(`document.querySelector('${Q} .pr-navbar button[data-act="next"]').disabled`), 'next disabled on the last page');
      await clickSel(`${Q} .pr-navbar button[data-act="first"]`);
      ok((await view()).page === 1, 'first');
      const fit = await view();
      await clickSel(`${Q} .pr-navbar button[data-act="zoomIn"]`);
      const big = await view();
      ok(big.ww > fit.ww, `zoom in ${fit.ww} → ${big.ww}`);
      await clickSel(`${Q} .pr-navbar button[data-act="zoomOut"]`);
      await clickSel(`${Q} .pr-navbar button[data-act="zoomOut"]`);
      ok((await view()).ww < fit.ww, 'zoom out');
      await clickSel(`${Q} .pr-navbar button[data-act="zoomFit"]`);
      near((await view()).ww, fit.ww, 1, 'fit again');
      const gaps = await E(`(() => { const pv = document.querySelector('${Q} .print-preview'); const r = pv.getBoundingClientRect(); const pg = pv.firstElementChild.getBoundingClientRect(); return { left: pg.left - r.left, right: r.right - pg.right }; })()`);
      ok(gaps.left >= 12 && Math.abs(gaps.left - gaps.right) <= 1.5, `gaps ${JSON.stringify(gaps)}`);
      noErrors();
    });

    await test('pages', 'all / hidden / current / selection / custom range / custom show / reverse change the sheets', async () => {
      await toggle('hidden', true);
      ok((await view()).total === 7, 'hidden slides printed');
      await toggle('hidden', false);
      await radio('current');
      ok((await view()).total === 1, 'current');
      await E(`__msm.store.slideSelection = [__msm.store.doc.slides[1].id, __msm.store.doc.slides[2].id]; 1`);
      await radio('selection');
      ok((await view()).total === 2, 'selection');
      await radio('custom');
      await typeIn('rangeText', '1-3, 6');
      ok((await view()).total === 4, `custom 1-3, 6: ${(await view()).total}`);
      await typeIn('rangeText', '2, 99');
      ok(await E(`document.querySelector('${Q} input[data-k="rangeText"]').classList.contains('pr-bad')`), 'a bad range is marked');
      ok((await view()).total === 1, 'the valid part still prints');
      await typeIn('rangeText', '5-');
      ok((await view()).total === 3, '5- runs to the end');
      await radio('show');
      await pick('show', 'cs1');
      ok((await view()).total === 2, 'custom show');
      await radio('all');
      await toggle('reverse', true);
      const last = await E(`document.querySelector('${Q} .pr-sheetwrap .slide').dataset.slide === __msm.store.doc.slides[6].id`);
      ok(last, 'reverse order starts with the last slide');
      await toggle('reverse', false);
      noErrors();
    });

    await test('layout', 'notes pages: the slide with its notes, notes font size', async () => {
      await pick('what', 'notes');
      const notes = await inSheet('.pp-notes');
      ok(notes.length === 1 && /Notes for slide 1/.test(notes[0].text), 'notes text');
      ok(/font-size:\s*12pt/.test(notes[0].style), `font ${notes[0].style}`);
      await setNum('notesFont', 20);
      ok(/font-size:\s*20pt/.test((await inSheet('.pp-notes'))[0].style), 'notes font 20');
      ok((await view()).total === 6, 'one page per slide');
    });

    await test('layout', 'handouts: 3 per page with lines, 6 per page, order and placement', async () => {
      await pick('what', 'h3');
      let v = await view();
      ok(v.total === 2, `3 per page: ${v.total}`);
      ok((await inSheet('.pp-slide')).length === 3 && (await inSheet('.pp-line')).length >= 6, 'slides and lines');
      await pick('what', 'h6');
      ok((await view()).total === 1 && (await inSheet('.pp-slide')).length === 6, '6 per page');
      // landscape A4: 3 columns × 2 rows; horizontal: 2nd to the right, vertical: 2nd below
      let s = await inSheet('.pp-slide');
      ok(s[1].l > s[0].l + 10 && Math.abs(s[1].t - s[0].t) < 2, 'horizontal order');
      await seg('handoutOrder', 'vertical');
      s = await inSheet('.pp-slide');
      ok(s[1].t > s[0].t + 10 && Math.abs(s[1].l - s[0].l) < 2, 'vertical order');
      const centred = s[0].t;
      await seg('placement', 'top');
      s = await inSheet('.pp-slide');
      ok(s[0].t < centred - 2, `top placement ${s[0].t} < ${centred}`);
      await seg('handoutOrder', 'horizontal');
      await seg('placement', 'center');
      v = await view();
      ok(v.total === 1, 'still one page');
    });

    await test('layout', 'outline: all levels and titles only', async () => {
      await pick('what', 'outline');
      const all = (await inSheet('.pp-outline > div')).length;
      await seg('outlineLevel', 'titles');
      const titles = (await inSheet('.pp-outline > div')).length;
      ok(titles === 6 && all > titles, `outline rows ${all} / ${titles}`);
      await seg('outlineLevel', 'all');
      await pick('what', 'slides');
    });

    await test('layout', 'pages per sheet 4 and 2 with both page orders', async () => {
      await pick('nup', 4);
      let v = await view();
      ok(v.total === 2, `6 pages on 4-up: ${v.total} sheets`);
      ok(/2 sheet\(s\) · 6 page/.test(v.status), v.status);
      let L = await inSheet('.pp-logical');
      ok(L.length === 4 && L[1].l > L[0].l + 10 && Math.abs(L[1].t - L[0].t) < 2, 'horizontal');
      await seg('nupOrder', 'vertical');
      L = await inSheet('.pp-logical');
      ok(L[1].t > L[0].t + 10, 'vertical');
      await pick('nup', 2);
      v = await view();
      ok(v.total === 3, '2-up');
      L = await inSheet('.pp-logical');
      ok(L.length === 2 && L[1].l > L[0].l + 10, 'side by side on a landscape sheet');
      near(L[0].w / L[0].h, 210 / 297, 0.02, 'pages turned to portrait');
      await seg('nupOrder', 'horizontal');
      await pick('nup', 1);
    });

    await test('layout', 'colour, grayscale, black and white, background, frame, quality, comments and ink', async () => {
      const sheetStyle = () => E(`document.querySelector('${Q} .pr-sheetwrap > .pp-page').style.filter`);
      await seg('color', 'gray');
      ok(/grayscale/.test(await sheetStyle()), 'grayscale');
      await seg('color', 'bw');
      ok(/contrast/.test(await sheetStyle()), 'black and white');
      await seg('color', 'color');
      ok(!(await sheetStyle()), 'colour');
      await toggle('background', false);
      ok(await E(`(() => { const s = document.querySelector('${Q} .pr-sheetwrap .slide'); return s.style.background.includes('255') || s.style.background.includes('#fff') || s.style.background === 'rgb(255, 255, 255)'; })()`), 'white slide background');
      await toggle('background', true);
      await toggle('frame', true);
      ok(/outline/.test((await inSheet('.pp-slide'))[0].style), `frame ${(await inSheet('.pp-slide'))[0].style}`);
      await toggle('frame', false);
      await toggle('highQuality', false);
      ok(await E(`!!document.querySelector('${Q} .pr-sheetwrap .pp-draft style')`), 'draft');
      await toggle('highQuality', true);
      await toggle('comments', true);
      ok((await view()).total === 7, 'a comments page after slide 1');
      ok((await inSheet('.pp-comment-mark')).length === 1, 'marker on the slide');
      await clickSel(`${Q} .pr-navbar button[data-act="next"]`);
      const c = await inSheet('.pp-comment');
      ok(c.length === 2 && /Check this number/.test(c[0].text) && /Done/.test(c[1].text), 'comment and reply');
      await toggle('comments', false);
      ok((await view()).page === 2, 'still on the second sheet (slide 2)');
      const inkId = await E(`__msm.store.doc.slides[1].elements.find((e) => e.ink).id`);
      ok((await E(`document.querySelectorAll('${Q} .pr-sheetwrap [data-id="${inkId}"]').length`)) === 1, 'ink printed');
      await toggle('ink', false);
      ok((await E(`document.querySelectorAll('${Q} .pr-sheetwrap [data-id="${inkId}"]').length`)) === 0, 'ink left out');
      await toggle('ink', true);
      await clickSel(`${Q} .pr-navbar button[data-act="first"]`);
      noErrors();
    });

    await test('setup-page', 'paper sizes and orientation change the page ratio', async () => {
      await seg('orient', 'portrait');
      near((await view()).ratio, 210 / 297, 0.01, 'A4 portrait');
      await pick('paper', 'letter');
      near((await view()).ratio, 215.9 / 279.4, 0.01, 'Letter');
      await pick('paper', 'legal');
      near((await view()).ratio, 215.9 / 355.6, 0.01, 'Legal');
      await pick('paper', 'slide');
      await seg('orient', 'landscape');
      near((await view()).ratio, 16 / 9, 0.01, 'slide sized');
      await pick('paper', 'custom');
      await setNum('customW', 100);
      await setNum('customH', 200);
      near((await view()).ratio, 2, 0.01, 'custom 200 × 100 landscape');
      await seg('unit', 'in');
      const shown = await E(`document.querySelector('${Q} input[data-k="customW"]').value`);
      ok(Math.abs(Number(shown) - 100 / 25.4) < 0.01, `in inches: ${shown}`);
      await setNum('customW', 5);
      ok(/127 × 100 mm|200 × 127 mm/.test((await view()).status), `5 in = 127 mm: ${(await view()).status}`);
      await seg('unit', 'mm');
      await pick('paper', 'a4');
      near((await view()).ratio, 297 / 210, 0.01, 'A4 landscape');
    });

    await test('setup-page', 'margins (presets and custom), centring and scale move the slide', async () => {
      const slide = async () => (await inSheet('.pp-slide'))[0];
      await pick('margin', 'none');
      let s = await slide();
      near(s.w, 297 * PX, 2, 'no margins: the slide spans the paper');
      await pick('margin', 'wide');
      s = await slide();
      near(s.l, 25.4 * PX, 1.5, 'wide margins');
      await pick('margin', 'custom');
      await setNum('mLeft', 40);
      await setNum('mRight', 10);
      await setNum('mTop', 30);
      s = await slide();
      ok(s.l >= 40 * PX - 1, `left margin ${s.l}`);
      near(s.w, (297 - 50) * PX, 2, 'width between custom margins');
      await seg('scaleMode', 'percent');
      await setNum('scale', 25);
      s = await slide();
      near(s.w, 1280 * 0.25, 1.5, '25 % of the actual size');
      await toggle('center', false);
      s = await slide();
      near(s.l, 40 * PX, 1.5, 'top left: left'); near(s.t, 30 * PX, 1.5, 'top left: top');
      await toggle('center', true);
      await seg('scaleMode', 'fit');
      await pick('margin', 'normal');
      noErrors();
    });

    await test('header-footer', 'date, page number position, header and footer text with fields, scope, watermark', async () => {
      ok((await inSheet('.pp-hf')).length === 0, 'full page slides have no header by default (notes and handouts only)');
      await pick('hfScope', 'all');
      await seg('dateMode', 'fixed');
      await typeIn('dateFixed', 'D-DAY');
      await typeIn('header', 'Hello {page}/{pages}');
      await typeIn('footer', '{title}');
      await pick('pageNumPos', 'tc');
      await clickSel(`${Q} .pr-navbar button[data-act="first"]`);
      const top = (await inSheet('.pp-hf-t'))[0];
      ok(top && /Hello 1\/6/.test(top.text) && /D-DAY/.test(top.text), `header ${top && top.text}`);
      const centre = (await inSheet('.pp-hf-t .pp-hf-c'))[0];
      ok(centre && centre.text === '1', 'page number at the top centre');
      ok(/Print Test/.test((await inSheet('.pp-hf-b'))[0].text), 'footer with the title');
      await toggle('pageNum', false);
      ok((await inSheet('.pp-hf-t .pp-hf-c'))[0].text === '', 'no page number');
      await typeIn('watermark', 'CONFIDENTIAL');
      ok((await inSheet('.pp-watermark'))[0]?.text === 'CONFIDENTIAL', 'watermark');
      await seg('dateMode', 'auto');
      await pick('dateFormat', 'iso');
      ok(/\d{4}-\d{2}-\d{2}/.test((await inSheet('.pp-hf-t'))[0].text), 'ISO date');
      noErrors();
    });

    await test('settings', 'Print keeps the settings in the document; they come back next time; reset and app default', async () => {
      await pick('what', 'h4');
      await E(`window.__msmPrintTest = { onPrint: (job, sheet) => { window.__printed = { job, sheets: sheet.querySelectorAll(':scope > .pp-page').length, css: [...document.querySelectorAll('style.print-page-css')].map((s) => s.textContent).join('') }; } }; 1`);
      await clickSel(`${Q} #pr-print`);
      await p.waitFor('!!window.__printed', 5000);
      const pr = await E('window.__printed');
      ok(pr.sheets === 2, `print view sheets ${pr.sheets}`);
      near(pr.job.widthMm, 297, 0.01, 'job width'); near(pr.job.heightMm, 210, 0.01, 'job height');
      ok(/size:297mm 210mm/.test(pr.css), `@page ${pr.css.slice(0, 60)}`);
      await sleep(400);
      ok(!(await E(`!!document.querySelector('${Q}.visible')`)), 'the window closes after printing');
      const saved = await E('__msm.store.doc.print');
      ok(saved && saved.what === 'handouts' && saved.perPage === 4 && saved.watermark === 'CONFIDENTIAL' && !('printer' in saved) && !('range' in saved), `doc.print ${JSON.stringify(saved)}`);
      await E('__msm.run("print")');
      await p.waitFor(`!!document.querySelector('${Q} .pr-sheetwrap > .pp-page')`, 8000);
      await sleep(400);
      ok(await E(`document.querySelector('${Q} select[data-k="what"]').value`) === 'h4', 'restored from the document');
      ok(await E(`document.querySelector('${Q} input[data-k="watermark"]').value`) === 'CONFIDENTIAL', 'watermark restored');
      await clickSel(`${Q} .pr-sidebar-foot button[data-act="reset"]`);
      ok(await E(`document.querySelector('${Q} select[data-k="what"]').value`) === 'slides' && await E(`document.querySelector('${Q} input[data-k="watermark"]').value`) === '', 'reset');
      ok((await view()).total === 6 && (await inSheet('.pp-watermark')).length === 0, 'reset preview');
      await pick('margin', 'narrow');
      await clickSel(`${Q} .pr-sidebar-foot button[data-act="saveDefault"]`);
      ok(await E(`__msm.settings.get('printDefaults').margin`) === 'narrow', 'app default saved');
      noErrors();
    });

    await test('pdf', 'Save as PDF (web): one PDF page per sheet with the paper size as MediaBox', async () => {
      await pick('nup', 2);
      await seg('orient', 'portrait');
      const v = await view();
      ok(v.total === 3, `3 sheets: ${v.total}`);
      await E(`window.__msmPrintTest = { onPdf: (bytes) => { window.__pdf = Array.from(bytes); } }; 1`);
      await clickSel(`${Q} #pr-pdf`);
      await p.waitFor('!!window.__pdf', 20000);
      const r = await E(`(async () => { const { pdfPageSizes } = await import('/js/io/printPdf.js'); const b = new Uint8Array(window.__pdf); return { n: (new TextDecoder('latin1').decode(b).match(/\\/Type \\/Page\\b(?!s)/g) || []).length, sizes: pdfPageSizes(b), head: new TextDecoder().decode(b.slice(0, 8)) }; })()`);
      ok(r.head === '%PDF-1.4' && r.n === 3 && r.sizes.length === 3, `pdf ${JSON.stringify(r)}`);
      near(r.sizes[0].w, 595.28, 0.1, 'A4 portrait width (pt)'); near(r.sizes[0].h, 841.89, 0.1, 'A4 portrait height (pt)');
      await sleep(300);
      ok(await E('__msm.store.doc.print.nup') === 2, 'saved with the document');
      noErrors();
    });

    await test('pdf', 'File › Export › PDF opens the same window with Save as PDF first', async () => {
      await E(`(async () => { const X = await import('/js/io/exporters.js'); X.exportPdf(); return 1; })()`);
      await p.waitFor(`!!document.querySelector('${Q} .pr-sheetwrap > .pp-page')`, 8000);
      ok(await E(`document.querySelector('${Q} #pr-pdf').classList.contains('primary') && !document.querySelector('${Q} #pr-print')`), 'PDF is the main button');
      await clickSel(`${Q} .dialog-close-btn`);
      await E('delete window.__msmPrintTest; 1');
      noErrors();
    });
    await test('notes', 'long speaker notes go on to following notes pages; the slide picture only on the first', async () => {
      await E(`(() => { const words = Array.from({ length: 900 }, (_, i) => 'word' + i).join(' '); __msm.store.change('notes', (d) => { d.slides[2].notes = 'START ' + words + ' END'; }); return 1; })()`);
      await E('__msm.run("print")');
      await p.waitFor(`!!document.querySelector('${Q} .pr-sheetwrap > .pp-page')`, 8000);
      await sleep(400);
      await clickSel(`${Q} .pr-sidebar-foot button[data-act="reset"]`);
      await pick('what', 'notes');
      const v = await view();
      ok(v.total >= 8, `long notes add pages: ${v.total}`);
      // page 3 = slide 3 with the start of its notes; the next page(s) continue without a slide
      const pages = await E(`(async () => { const out = []; const nav = (a) => document.querySelector('${Q} .pr-navbar button[data-act="' + a + '"]').click();
        nav('first'); await new Promise((r) => setTimeout(r, 120)); nav('next'); await new Promise((r) => setTimeout(r, 120)); nav('next');
        for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 150)); const pg = document.querySelector('${Q} .pr-sheetwrap > .pp-page'); const n = pg.querySelector('.pp-notes');
          out.push({ slide: pg.querySelectorAll('.pp-slide').length, cont: pg.classList.contains('pp-notes-cont'), text: n ? n.textContent : '', over: n ? n.scrollHeight > n.clientHeight + 1 : false }); nav('next'); }
        return out; })()`);
      ok(pages[0].slide === 1 && /^START/.test(pages[0].text) && !pages[0].cont, 'first page of slide 3: slide + start');
      ok(pages[1].slide === 0 && pages[1].cont, 'continuation page has no slide');
      const conts = []; for (let i = 1; i < pages.length && pages[i].cont; i++) conts.push(pages[i]);
      const all = [pages[0], ...conts].map((x) => x.text).join(' ').replace(/\s+/g, ' ');
      ok(/ END$/.test(all) && all.split(' ').length === 902, `nothing lost (${all.split(' ').length} words)`);
      ok([pages[0], ...conts].every((x) => !x.over), 'no notes text cut off');
      ok(pages[conts.length + 1].slide === 1 && /Notes for slide [45]/.test(pages[conts.length + 1].text), 'then the next slide');
      await clickSel(`${Q} .dialog-close-btn`);
      noErrors();
    });

    await test('guide', 'the user guide prints through the same window: document options, pictures loaded, paging, range, page setup, PDF', async () => {
      await E(`(async () => { const H = await import('/js/editor/help.js'); H.openGuide('guide'); return 1; })()`);
      await p.waitFor(`!!document.querySelector('#help-overlay .dialog-footer')`, 8000);
      await sleep(800);
      await E(`[...document.querySelectorAll('#help-overlay .dialog-footer button')].find((b) => /Print/.test(b.textContent)).click(); 1`);
      await p.waitFor(`!!document.querySelector('${Q} .pr-sheetwrap .pp-docpage')`, 20000);
      await sleep(600);
      ok(/User|Guide/i.test(await E(`document.querySelector('${Q} .dlg-title-text').textContent`)), 'title');
      ok(!(await E(`!!document.querySelector('${Q} select[data-k="what"]')`)) && !(await E(`!!document.querySelector('${Q} input[data-k="range"][value="current"]')`)), 'slide-only options are not offered');
      ok(await E(`!!document.querySelector('${Q} input[data-k="range"][value="custom"]') && !!document.querySelector('${Q} input[data-k="mTop"]') && !!document.querySelector('${Q} input[data-k="scale"]') && !!document.querySelector('${Q} input[data-k="header"]')`), 'document options');
      let v = await view();
      ok(v.total >= 4, `guide pages ${v.total}`);
      near(v.ratio, 210 / 297, 0.01, 'A4 portrait');
      const pics = await E(`(() => { const pg = [...document.querySelectorAll('${Q} .pr-sheetwrap img')]; return { n: pg.length, lazy: pg.filter((i) => i.loading === 'lazy').length }; })()`);
      ok(pics.lazy === 0, 'no lazy pictures');
      const hf = await inSheet('.pp-hf');
      ok(hf.some((x) => /User|Guide/i.test(x.text)) && hf.some((x) => /(^|\s)1$/.test(x.text.trim())), `header title + page number: ${hf.map((x) => x.text).join(' | ')}`);
      const total0 = v.total;
      await pick('margin', 'wide');
      await sleep(400);
      ok((await view()).total > total0, 'wider margins: more pages');
      await pick('margin', 'normal');
      await setNum('scale', 50);
      await sleep(400);
      ok((await view()).total < total0, 'scale 50 %: fewer pages');
      await setNum('scale', 100);
      await seg('orient', 'landscape');
      await sleep(300);
      near((await view()).ratio, 297 / 210, 0.01, 'landscape');
      await seg('orient', 'portrait');
      await sleep(400);
      ok((await view()).total === total0, 'back to the same paging');
      const cut = await E(`(async () => { let bad = 0; const nav = (a) => document.querySelector('${Q} .pr-navbar button[data-act="' + a + '"]').click(); nav('first');
        for (let i = 0; i < ${total0}; i++) { await new Promise((r) => setTimeout(r, 120)); const win = document.querySelector('${Q} .pr-sheetwrap .pp-docwin'); const wr = win.getBoundingClientRect();
          for (const im of win.querySelectorAll('img')) { const r = im.getBoundingClientRect(); if (r.height > 4 && r.height < wr.height && r.top < wr.bottom - 2 && r.bottom > wr.bottom + 2) bad++; } nav('next'); }
        return bad; })()`);
      ok(cut === 0, `pictures cut by page breaks: ${cut}`);
      await radio('custom');
      await typeIn('rangeText', '2-3');
      await sleep(300);
      v = await view();
      ok(v.total === 2, `range 2-3: ${v.total}`);
      ok((await inSheet('.pp-hf')).some((x) => /(^|\s)2$/.test(x.text.trim())), 'keeps the document page numbers');
      await pick('nup', 2);
      await sleep(300);
      ok((await view()).total === 1, '2 per sheet');
      await E(`window.__pdf = null; window.__msmPrintTest = { onPdf: (bytes) => { window.__pdf = Array.from(bytes); } }; 1`);
      await clickSel(`${Q} #pr-pdf`);
      await p.waitFor('!!window.__pdf', 30000);
      const r = await E(`(async () => { const { pdfPageSizes } = await import('/js/io/printPdf.js'); return pdfPageSizes(new Uint8Array(window.__pdf)); })()`);
      ok(r.length === 1, `pdf pages ${r.length}`);
      near(r[0].w, 595.28, 0.1, 'A4 portrait (pt)');
      ok(await E(`__msm.settings.get('printDocSetup').nup`) === 2, 'document print settings remembered (app)');
      await E(`document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); delete window.__msmPrintTest; 1`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
