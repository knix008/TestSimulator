// E2E for the user's guide / tutorial window (editor/help.js): the toolbar (Guide | Tutorial,
// text smaller · size % · larger, document language with flags, Print), the text size that is
// remembered, the language switch that changes only the document, Print opening the independent
// print window (printer, page setup, preview — closed without printing) and the layout that keeps
// the toolbar and the document inside a small window. Driven with real mouse clicks over CDP.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const H = '#help-overlay';

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    const click = async (x, y, wait = 250) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(60); await mouse('mouseReleased', x, y, 0); await sleep(wait); };
    // the element must be the one under the pointer (not covered, not cut off)
    const clickEl = async (sel, wait = 300) => {
      const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }; })()`);
      ok(r, `missing ${sel}`);
      ok(r.hit, `${sel} is covered at its centre`);
      await click(r.x, r.y, wait);
    };
    const bar = (sel) => `${H} .help-bar ${sel}`;
    const open = async (doc = 'guide') => {
      await E(`(async () => { const M = await import('/js/editor/help.js'); await M.openGuide(${JSON.stringify(doc)}); return 1; })()`);
      await p.waitFor(`!!document.querySelector('${H}.visible .help-content h2')`, 8000);
      await sleep(250);
    };
    const close = async () => {
      if (await E(`!!document.querySelector('${H}')`)) await clickEl(`${H} .dialog-close-btn`);
      await p.waitFor(`!document.querySelector('${H}')`, 3000);
    };
    const contentPx = () => E(`(() => { const c = document.querySelector('${H} .help-content'); const p = c.querySelector('p'); return { body: parseFloat(getComputedStyle(c).fontSize), p: parseFloat(getComputedStyle(p).fontSize), h2: parseFloat(getComputedStyle(c.querySelector('h2')).fontSize), label: document.querySelector('${H} [data-hv="font-reset"]').textContent.trim(), scale: c.dataset.scale }; })()`);
    const firstH1 = () => E(`document.querySelector('${H} .help-content h1')?.textContent || ''`);
    /** Every part of the window inside the window's box and the viewport. */
    const fits = () => E(`(() => {
      const box = document.querySelector('${H} .dialog-box').getBoundingClientRect();
      const vw = innerWidth, vh = innerHeight, out = [];
      const inside = (el, name) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) { out.push(name + ' empty'); return; }
        if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) out.push(name + ' outside the window ' + JSON.stringify([r.left, r.top, r.right, r.bottom].map(Math.round)));
        if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) out.push(name + ' off screen'); };
      inside(document.querySelector('${H} .dialog-header'), 'title row');
      inside(document.querySelector('${H} .help-bar'), 'toolbar');
      for (const b of document.querySelectorAll('${H} .help-bar button')) inside(b, 'button ' + b.dataset.hv + (b.dataset.value || ''));
      inside(document.querySelector('${H} .help-content'), 'document');
      const c = document.querySelector('${H} .help-content').getBoundingClientRect();
      if (c.height < 60) out.push('document too short ' + Math.round(c.height));
      return out;
    })()`);

    await test('setup', 'the page starts', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      noErrors();
    });

    await test('help', 'the guide window has a toolbar: guide / tutorial, text size, Korean and English with flags, print; every button has an icon', async () => {
      await open('guide');
      const info = await E(`(() => {
        const bs = [...document.querySelectorAll('${H} .help-bar button')];
        return { acts: bs.map((b) => b.dataset.hv + (b.dataset.value ? ':' + b.dataset.value : '')), noIcon: bs.filter((b) => !b.querySelector('svg')).map((b) => b.dataset.hv),
          flags: bs.filter((b) => b.dataset.hv === 'lang').map((b) => !!b.querySelector('svg.flag-icon')), on: bs.filter((b) => b.classList.contains('on')).map((b) => b.dataset.value),
          noTip: bs.filter((b) => !b.title).length, footer: !!document.querySelector('${H} .dialog-footer'), toc: document.querySelectorAll('${H} .help-toc a').length,
          pics: document.querySelectorAll('${H} .help-content img').length, barTop: document.querySelector('${H} .help-bar').getBoundingClientRect().top, docTop: document.querySelector('${H} .help-layout').getBoundingClientRect().top };
      })()`);
      ok(JSON.stringify(info.acts) === JSON.stringify(['doc:guide', 'doc:tutorial', 'font-down', 'font-reset', 'font-up', 'lang:ko', 'lang:en', 'print']), `buttons ${info.acts}`);
      ok(!info.noIcon.length, `buttons without an icon: ${info.noIcon}`);
      ok(info.flags.length === 2 && info.flags.every(Boolean), 'a flag on each language button');
      ok(info.on.includes('guide') && info.on.includes('en'), `selected ${info.on}`);
      ok(!info.noTip, 'every button has a tooltip');
      ok(!info.footer, 'no footer row: everything is in the toolbar');
      ok(info.barTop < info.docTop, 'the toolbar is above the document');
      ok(info.toc >= 5 && info.pics >= 3, `contents ${info.toc}, pictures ${info.pics}`);
      ok(/guide/i.test(await E(`document.querySelector('${H} .dlg-title-text').textContent`)), 'title');
      ok(!(await fits()).length, `layout: ${(await fits()).join('; ')}`);
      noErrors();
    });

    await test('help', 'the text size buttons change the document text and the size is remembered', async () => {
      // the settings are written on every change: watch them (the suite stubs localStorage writes)
      await E(`window.__hvSaved = []; Storage.prototype.setItem = function (k, v) { if (k === 'msm.settings') window.__hvSaved.push(JSON.parse(v).helpFontScale); }; 1`);
      const a = await contentPx();
      ok(a.scale === '100' && a.label === '100%', `starts at 100 % (${a.scale}, ${a.label})`);
      await clickEl(bar('[data-hv="font-up"]'));
      await clickEl(bar('[data-hv="font-up"]'));
      const b2 = await contentPx();
      ok(b2.scale === '120' && b2.label === '120%', `120 % (${b2.label})`);
      ok(Math.abs(b2.p / a.p - 1.2) < 0.03 && b2.h2 > a.h2 * 1.15, `paragraph ${a.p} → ${b2.p}, heading ${a.h2} → ${b2.h2}`);
      ok(await E(`__msm.settings.get('helpFontScale')`) === 120, 'kept in the settings');
      ok(await E(`window.__hvSaved.at(-1)`) === 120, 'saved');
      await clickEl(bar('[data-hv="font-down"]'));
      await clickEl(bar('[data-hv="font-down"]'));
      await clickEl(bar('[data-hv="font-down"]'));
      const c = await contentPx();
      ok(c.scale === '90' && Math.abs(c.p / a.p - 0.9) < 0.03, `90 % (${c.p})`);
      // a new window opens at the remembered size
      await close();
      await open('guide');
      ok((await contentPx()).scale === '90', 'reopened at 90 %');
      // keys: Ctrl+= larger, Ctrl+0 actual size; the smallest size disables the smaller button
      await E(`document.querySelector('${H} .help-content').focus(); 1`);
      await p.key('=', 'Equal', 2);
      await sleep(150);
      ok((await contentPx()).scale === '100', 'Ctrl+= → 100 %');
      for (let i = 0; i < 6; i++) await clickEl(bar('[data-hv="font-down"]'), 120);
      ok((await contentPx()).scale === '70' && await E(`document.querySelector('${H} [data-hv="font-down"]').getAttribute('aria-disabled') === 'true'`), 'smallest 70 %, button disabled');
      await p.key('0', 'Digit0', 2);
      await sleep(150);
      ok((await contentPx()).scale === '100', 'Ctrl+0 → 100 %');
      await E(`Storage.prototype.setItem = () => {}; 1`);
      noErrors();
    });

    await test('help', 'the flag buttons switch the document language; the program language stays', async () => {
      ok(/User'?s Guide/i.test(await firstH1()), `English guide: ${await firstH1()}`);
      await clickEl(bar('[data-hv="lang"][data-value="ko"]'));
      await p.waitFor(`/[가-힣]/.test(document.querySelector('${H} .help-content h1')?.textContent || '')`, 5000);
      ok(/사용 설명서/.test(await firstH1()), `Korean guide: ${await firstH1()}`);
      ok(/[가-힣]/.test(await E(`document.querySelector('${H} .help-toc a').textContent`)), 'Korean contents list');
      ok(await E(`document.querySelector('${H} [data-hv="lang"][data-value="ko"]').classList.contains('on') && !document.querySelector('${H} [data-hv="lang"][data-value="en"]').classList.contains('on')`), 'Korean selected');
      ok(await E(`document.querySelector('${H} .dlg-title-text').textContent`) === '사용 설명서', 'title follows the document');
      ok(await E(`__msm.settings.get('lang')`) === 'en' && await E(`document.documentElement.lang`) !== 'ko', 'program language unchanged');
      ok(/Print/.test(await E(`document.querySelector('${H} [data-hv="print"]').textContent`)), 'toolbar labels stay in the program language');
      await clickEl(bar('[data-hv="lang"][data-value="en"]'));
      await p.waitFor(`/User/.test(document.querySelector('${H} .help-content h1')?.textContent || '')`, 5000);
      noErrors();
    });

    await test('help', "the User's Guide and the Tutorial Document are separate windows (Help › Tutorial Document while the guide is open opens its own window)", async () => {
      const T = '#tutorial-overlay';
      await clickEl(bar('[data-hv="doc"][data-value="tutorial"]'));
      await p.waitFor(`!!document.querySelector('${T}.visible') && /Tutorial/i.test(document.querySelector('${T} .help-content h1')?.textContent || '')`, 5000);
      ok(/User/.test(await firstH1()), 'the guide window still shows the guide');
      ok(await E(`document.querySelector('${T} .dlg-title-text').textContent`) === 'Tutorial Document', 'tutorial title');
      ok(await E(`document.querySelector('${T} [data-hv="doc"][data-value="tutorial"]').getAttribute('aria-checked')`) === 'true', 'tutorial marked in its window');
      // Help › Tutorial Document / User's Guide again: each comes forward, still one of each
      await E(`(async () => { const M = await import('/js/editor/help.js'); await M.openGuide('guide'); await M.openGuide('tutorial'); return 1; })()`);
      await sleep(300);
      ok(await E(`document.querySelectorAll('#help-overlay').length === 1 && document.querySelectorAll('#tutorial-overlay').length === 1`), 'one window each');
      await E(`document.querySelector('${T} .dialog-close-btn').click(); 1`);
      await sleep(300);
      ok(!(await E(`!!document.querySelector('${T}.visible')`)) && await E(`!!document.querySelector('${H}.visible')`), 'closing the tutorial leaves the guide open');
      noErrors();
    });

    await test('help', 'Print opens the independent print window with printer, page setup and preview of the guide', async () => {
      await clickEl(bar('[data-hv="print"]'));
      await p.waitFor(`!!document.querySelector('#print-overlay .pr-sheetwrap .pp-docpage')`, 20000);
      await sleep(500);
      const pr = await E(`(() => { const Q = '#print-overlay'; return {
        title: document.querySelector(Q + ' .dlg-title-text').textContent,
        printer: /Printer|Browser print/.test(document.querySelector(Q + ' .pr-group[data-group="printer"]')?.textContent || ''), paper: !!document.querySelector(Q + ' select[data-k="paper"]'),
        orient: !!document.querySelector(Q + ' .seg[data-k="orient"]'), margins: !!document.querySelector(Q + ' input[data-k="mTop"]'),
        pages: document.querySelectorAll(Q + ' .pr-sheetwrap').length, pageNo: document.querySelector(Q + ' .pr-pageno').textContent,
        text: [...document.querySelectorAll(Q + ' .pr-sheetwrap h1, ' + Q + ' .pr-sheetwrap h2')].map((x) => x.textContent).join(' | ') }; })()`);
      ok(/Guide/i.test(pr.title), `title ${pr.title}`);
      ok(pr.printer && pr.paper && pr.orient && pr.margins, `printer / page setup ${JSON.stringify(pr)}`);
      ok(pr.pages >= 1 && /\d+\D+\d+/.test(pr.pageNo), `preview ${pr.pageNo}`);
      ok(/User/.test(pr.text), 'the preview shows the guide');
      // closed without printing (nothing is sent to a printer)
      await clickEl('#print-overlay .dialog-close-btn');
      await p.waitFor(`!document.querySelector('#print-overlay.visible')`, 3000);
      ok(await E(`!!document.querySelector('${H}.visible')`), 'the guide stays open');
      // Ctrl+P in the guide window opens the same print window
      await E(`document.querySelector('${H} .help-content').focus(); 1`);
      await p.key('p', 'KeyP', 2);
      await p.waitFor(`!!document.querySelector('#print-overlay .pr-sheetwrap .pp-docpage')`, 20000);
      await sleep(300);
      await clickEl('#print-overlay .dialog-close-btn');
      await p.waitFor(`!document.querySelector('#print-overlay.visible')`, 3000);
      noErrors();
    });

    await test('help', 'in a small window the title row, toolbar and document all fit, nothing is cut off', async () => {
      await close();
      for (const [w, hgt] of [[620, 420], [800, 520], [1100, 700]]) {
        await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile: false });
        await sleep(200);
        await open('guide');
        const bad = await fits();
        ok(!bad.length, `${w}×${hgt}: ${bad.join('; ')}`);
        const sc = await E(`(() => { const c = document.querySelector('${H} .help-content'); return c.scrollHeight > c.clientHeight && getComputedStyle(c).overflowY; })()`);
        ok(sc === 'auto' || sc === 'scroll', `${w}×${hgt}: the document scrolls (${sc})`);
        await clickEl(bar('[data-hv="print"]'), 100);   // reachable at this size
        await p.waitFor(`!!document.querySelector('#print-overlay.visible')`, 10000);
        await sleep(400);
        await E(`document.querySelector('#print-overlay .dialog-close-btn').click(); 1`);
        await p.waitFor(`!document.querySelector('#print-overlay.visible')`, 3000);
        await close();
      }
      await p.pinViewport();
      noErrors();
    });
  } finally {
    await b.close();
  }
}
