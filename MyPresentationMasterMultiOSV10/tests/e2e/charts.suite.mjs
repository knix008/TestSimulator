// E2E for the 'charts' package: Insert Chart gallery (every family / subtype, real clicks), every
// chart type drawn on the canvas, the Task Pane (Chart Design: Quick Layout, Chart Styles, Change
// Colors, Switch Row/Column, Select Data, Chart Filters, Edit Data with formulas, templates;
// Chart Elements; Format with targets picked by clicking the chart), Change Chart Type with the
// combo editor, 3-D rotation, chart builds of the new types, menus and a PPTX round trip.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1600, height: 1000 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra });
    const click = async (x, y, wait = 250) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(40); await mouse('mouseReleased', x, y, 0); await sleep(wait); };
    const rectOf = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    /** Real click on an element (re-measured; the element under the point must be it). */
    const clickSel = async (sel, wait = 250) => {
      for (let i = 0; i < 4; i++) {
        const r = await rectOf(sel);
        ok(r && r.w > 0, `missing ${sel}`);
        const hit = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const u = document.elementFromPoint(${r.x}, ${r.y}); return !!u && (u === el || el.contains(u)); })()`);
        if (hit) { await click(r.x, r.y, wait); return; }
        // a stray dialog over the pane (a late click of an earlier step): close it, note it, go on
        const stray = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const u = document.elementFromPoint(${r.x}, ${r.y}); const o = u?.closest('.dialog-overlay'); if (!o || o.contains(el)) return null; o.querySelector('.dialog-close-btn')?.click(); return o.id; })()`);
        if (stray) console.log(`      (closed stray dialog ${stray} over ${sel})`);
        await sleep(200);
      }
      ok(false, `${sel} is covered by ${await E(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); const u = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return u ? u.tagName + '.' + u.className + '#' + u.id : 'nothing'; })()`)}`);
    };
    const openPop = async (sel, popSel) => {
      for (let i = 0; i < 3; i++) {
        await clickSel(sel, 350);
        if (await E(`!!document.querySelector(${JSON.stringify(popSel)})`)) return;
        await sleep(250);
      }
      ok(false, `${popSel} did not open`);
    };
    const openDlg = async (sel, inner) => {
      for (let i = 0; i < 3; i++) {
        await clickSel(sel, 400);
        try { await p.waitFor(`!!document.querySelector(${JSON.stringify(inner)})`, 2500); return; } catch { /* again */ }
      }
      ok(false, `${inner} did not open`);
    };
    /** Click a check box until it has the wanted state (a re-render can swallow a click). */
    const checkTo = async (sel, want) => {
      for (let i = 0; i < 4; i++) {
        if (await E(`document.querySelector(${JSON.stringify(sel)})?.checked`) === want) return;
        await clickSel(sel, 300);
      }
      ok(await E(`document.querySelector(${JSON.stringify(sel)})?.checked`) === want, `${sel} → ${want}`);
    };
    const chart = () => E('JSON.parse(JSON.stringify(__msm.store.selected().find((e) => e.type === "chart")?.chart || null))');
    const pane = (k) => `#inspector [data-chart="${k}"]`;
    const paneCheck = (k) => `#inspector [data-chart="${k}"] input[type=checkbox]`;
    const setSelect = async (sel, v) => { const r = await E(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change')); return s.value; })()`); await sleep(200); return r; };
    const dlgBtn = (text) => E(`(() => { const b = [...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return null; b.id ||= 'dlgbtn-' + Math.random().toString(36).slice(2); return '#' + b.id; })()`);
    const pressDlg = async (text) => {
      const id = await E('document.querySelector(".dialog-overlay.visible")?.id || ""');
      for (let i = 0; i < 3; i++) {
        const s = await dlgBtn(text);
        if (!s) break;
        await clickSel(s, 400);
        if (!id || !(await E(`!!document.getElementById(${JSON.stringify(id)})?.classList.contains('visible')`))) return;
      }
      ok(!(await E(`!!document.getElementById(${JSON.stringify(id)})?.classList.contains('visible')`)), `dialog ${id} still open after ${text}`);
    };
    const freshChart = async (id) => {
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); document.querySelectorAll(".msm-popover").forEach((x) => x._close?.()); window.ContextMenu?.hide?.(); document.querySelectorAll(".toast").forEach((t) => t.remove()); 1');
      await sleep(300);
      await E('document.querySelectorAll(".dialog-overlay").forEach((o) => o.querySelector(".dialog-close-btn")?.click()); 1');
      await sleep(120);
      const elId = await E(`(async () => { const ch = await import('/js/render/charts.js'); __msm.store.change('clear', () => { __msm.store.slide.elements = []; }); const e = __msm.ops.insertChart(ch.sampleChart(${JSON.stringify(id)})); __msm.store.change('pos', () => { const c = __msm.store.slide.elements.at(-1); c.x = 80; c.y = 60; c.w = 760; c.h = 460; }); __msm.store.select([__msm.store.slide.elements.at(-1).id]); return __msm.store.slide.elements.at(-1).id; })()`);
      await E('__msm.ui?.showPanel?.("right", true); 1').catch(() => {});
      await E(`import('/js/editor/inspector.js').then((m) => { m.showTab('format'); return 1; })`);
      await p.waitFor(`!!document.querySelector('#inspector [data-chart="type"][data-el="${elId}"]')`, 6000);
      await sleep(100);
      return elId;
    };

    await test('setup', 'boot and a new document', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      if (await E('!document.getElementById("start-page")?.hidden')) await E('__msm.run("new")');
      else await E('__msm.run("new")');
      await sleep(500);
      ok(await E('!!__msm.store.doc'), 'document');
      noErrors();
    });

    await test('insert', 'Insert Chart gallery: pick the Waterfall family and insert with real clicks', async () => {
      await E('__msm.store.change("clear", () => { __msm.store.slide.elements = []; }); 1');
      await E('__msm.run("chartInsert")');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible [data-fam=waterfall]")', 6000);
      ok(await E('document.querySelectorAll(".dialog-overlay.visible [data-fam]").length') === 18, 'families + templates');
      await clickSel('.dialog-overlay.visible [data-fam=column]');
      ok(await E('document.querySelectorAll(".dialog-overlay.visible [data-type]").length') === 7, 'seven column subtypes');
      await clickSel('.dialog-overlay.visible [data-type="column.3dStacked"]');
      ok(/3-D Stacked Column/.test(await E('document.querySelector(".dialog-overlay.visible .chart-preview").parentElement.textContent')), 'subtype title');
      await clickSel('.dialog-overlay.visible [data-fam=waterfall]');
      await clickSel('.dialog-overlay.visible [data-type="waterfall.waterfall"]');
      ok(await E('!!document.querySelector(".dialog-overlay.visible .chart-preview svg")'), 'preview');
      await pressDlg('Insert');
      await sleep(300);
      const c = await E('__msm.store.slide.elements.at(-1)?.chart?.kind');
      ok(c === 'waterfall', `inserted ${c}`);
      noErrors();
    });

    await test('insert', 'every gallery subtype draws on the canvas with build marks and no errors', async () => {
      const ids = await E(`import('/js/charts/types.js').then((m) => m.CHART_TYPES.map((t) => t.id))`);
      ok(ids.length >= 60, `${ids.length} types`);
      for (const id of ids) {
        await E(`(async () => { const ch = await import('/js/render/charts.js'); __msm.store.change('clear', () => { __msm.store.slide.elements = []; }); __msm.ops.insertChart(ch.sampleChart(${JSON.stringify(id)})); return 1; })()`);
        await sleep(60);
        const st = await E(`(() => { const n = document.querySelector('#canvas-slide-host .el-chart svg'); return n ? { marks: n.querySelectorAll('[data-c]').length, len: n.outerHTML.length } : null; })()`);
        ok(st && st.marks > 0 && st.len > 500, `${id}: ${JSON.stringify(st)}`);
      }
      noErrors();
    });

    await test('insert', 'Insert › Chart menu lists Insert Chart… and the families', async () => {
      await clickSel('#menubar-insert', 350);
      const row = await E(`(() => { const r = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'Chart'); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      ok(row, 'Chart row');
      // hover until the sub-menu shows (the row is measured again each time: the menu is still settling just
      // after it opened — its opening animation scales it)
      for (let k = 0; k < 8; k++) {
        const r2 = await E(`(() => { const r = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'Chart'); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 }; })()`) || row;
        await mouse('mouseMoved', r2.x - 4 + (k % 2) * 8, r2.y);
        await sleep(350);
        if (await E(`[...document.querySelectorAll('.ctx-submenu .ctx-label')].some((x) => x.textContent.trim() === 'Waterfall')`)) break;
      }
      await sleep(200);
      const labels = await E(`[...document.querySelectorAll('.ctx-submenu .ctx-label')].map((x) => x.textContent.trim())`);
      ok(labels.includes('Insert Chart…') && labels.includes('Waterfall') && labels.includes('X Y (Scatter)') && labels.includes('Combo'), `submenu ${labels.slice(0, 40)}`);
      await p.key('Escape'); await sleep(150); await p.key('Escape'); await sleep(150);
      await E(`document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 1`);
      noErrors();
    });

    await test('pane', 'Chart Elements: labels, data table, gridlines, axis titles, legend, error bars, trendline with real clicks', async () => {
      await freshChart('column.clustered');
      await clickSel(paneCheck('el-labels'));
      ok((await chart()).dataLabels?.show === true, 'data labels on');
      ok(await E('!!document.querySelector("#canvas-slide-host .el-chart svg .dl")'), 'labels drawn');
      await p.waitFor(`!!document.querySelector('${paneCheck('el-lbl-category')}')`, 4000);
      await clickSel(paneCheck('el-lbl-category'));
      ok((await chart()).dataLabels.category === true, 'category name in labels');
      await setSelect(pane('el-label-pos'), 'inEnd');
      ok((await chart()).dataLabels.position === 'inEnd', 'label position');
      await clickSel(paneCheck('el-datatable'));
      ok((await chart()).dataTable?.show === true && await E('!!document.querySelector("#canvas-slide-host [data-part=dataTable]")'), 'data table');
      await clickSel(paneCheck('el-grid-minor'));
      ok((await chart()).axes.y.minorGrid === true, 'minor gridlines');
      await clickSel(paneCheck('el-axtitle-y'));
      ok(!!(await chart()).axes.y.title, 'vertical axis title');
      await setSelect(pane('el-legend'), 'left');
      ok((await chart()).legend === 'left', 'legend left');
      await setSelect(pane('el-errorbars'), 'percent');
      const c1 = await chart();
      ok(c1.series.every((s) => s.errorBars?.type === 'percent'), 'error bars');
      ok(await E('document.querySelectorAll("#canvas-slide-host .errbar").length') >= 12, 'error bars drawn');
      await setSelect(pane('el-trendline'), 'linear');
      ok((await chart()).series[0].trendlines?.[0]?.type === 'linear' && await E('!!document.querySelector("#canvas-slide-host .trendline")'), 'trendline');
      await clickSel(paneCheck('el-title'));
      ok(!!(await chart()).title, 'chart title');
      noErrors();
    });

    await test('design', 'Quick Layout, Chart Styles and Change Colors galleries (real clicks)', async () => {
      await freshChart('column.clustered');
      await openPop(pane('quickLayout'), '.chart-gallery [data-gal]');
      ok(await E('document.querySelectorAll(".chart-gallery [data-gal]").length') === 11, 'eleven layouts');
      await clickSel('.chart-gallery [data-gal="5"]');
      let c = await chart();
      ok(c.dataTable?.show && c.title && c.quickLayout === 5, `layout 5 ${JSON.stringify({ dt: c.dataTable, t: c.title })}`);
      await openPop(pane('styles'), '.chart-gallery [data-gal]');
      ok(await E('document.querySelectorAll(".chart-gallery [data-gal]").length') === 16, 'sixteen styles');
      await clickSel('.chart-gallery [data-gal="8"]');
      c = await chart();
      ok(c.style === 8 && await E('document.querySelector("#canvas-slide-host .el-chart svg").innerHTML.includes("#262626")'), 'dark style 8');
      await openPop(pane('colors'), '.chart-colors [data-gal]');
      ok(await E('document.querySelectorAll(".chart-colors [data-gal]").length') === 17, 'colour sets');
      await clickSel('.chart-colors [data-gal="mono3"]');
      ok((await chart()).colors === 'mono3', 'monochromatic 3');
      noErrors();
    });

    await test('design', 'Switch Row/Column, Select Data (hide / rename / reorder) and Chart Filters', async () => {
      await freshChart('column.clustered');
      await clickSel(pane('switch'));
      let c = await chart();
      ok(c.categories.join() === 'Series 1,Series 2,Series 3' && c.series.length === 4 && c.series[0].name === 'Q1', 'switched');
      await clickSel(pane('switch'));
      await openDlg(pane('selectData'), '.dialog-overlay.visible [data-sd-series="1"]');
      await checkTo('.dialog-overlay.visible [data-sd-series="1"]', false);
      await E(`(() => { const i = document.querySelector('.dialog-overlay.visible [data-sd-name="0"]'); i.value = 'Revenue'; i.dispatchEvent(new Event('change')); return 1; })()`);
      await checkTo('.dialog-overlay.visible [data-sd-cat="3"]', false);
      ok(/Revenue/.test(await E('document.querySelector(".dialog-overlay.visible").textContent + [...document.querySelectorAll(".dialog-overlay.visible input")].map((i) => i.value).join()')), 'renamed in the dialog');
      await pressDlg('OK');
      c = await chart();
      ok(c.series[1].hidden === true && c.series[0].name === 'Revenue' && c.hiddenCats.includes(3), JSON.stringify({ h: c.series[1].hidden, n: c.series[0].name, hc: c.hiddenCats }));
      ok(await E('!document.querySelector("#canvas-slide-host .el-chart svg [data-c=\\"3\\"]")'), 'hidden category not drawn');
      await openDlg(pane('filters'), '.dialog-overlay.visible [data-fl-series]');
      await checkTo('.dialog-overlay.visible [data-fl-series="1"]', true);   // show series 2 again
      await checkTo('.dialog-overlay.visible [data-fl-cat="0"]', false);     // hide Q1
      await pressDlg('Apply');
      c = await chart();
      ok(!c.series[1].hidden && c.hiddenCats.includes(0), JSON.stringify({ h: c.series[1].hidden, hc: c.hiddenCats }));
      noErrors();
    });

    await test('design', 'Edit Data: the grid with a formula row, typed with the keyboard', async () => {
      await freshChart('column.clustered');
      await openDlg(pane('editData'), '.dialog-overlay.visible [data-cell=B2]');
      for (let i = 0; i < 4 && !(await E('!!document.querySelector(".dialog-overlay.visible [data-cell=A6]")')); i++) await clickSel('.dialog-overlay.visible .ibtn-row button', 400);   // Add Row
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible [data-cell=A6]")', 3000);
      for (let i = 0; i < 4 && await E('document.activeElement?.dataset?.cell') !== 'A6'; i++) await clickSel('.dialog-overlay.visible [data-cell=A6]', 300);
      ok(await E('document.activeElement?.dataset?.cell') === 'A6', 'A6 has the focus');
      await p.type('Total');
      await p.key('Tab');
      await sleep(150);
      if (await E('document.activeElement?.dataset.cell') !== 'B6') { await sleep(300); }
      ok(await E('document.activeElement?.dataset.cell') === 'B6', `Tab moves to B6 (${await E('document.activeElement?.dataset?.cell')}, A6=${await E('document.querySelector(".dialog-overlay.visible [data-cell=A6]")?.value')})`);
      await p.type('=SUM(B2:B5)');
      await p.key('Enter');
      await sleep(200);
      for (let i = 0; i < 4 && await E('document.activeElement?.dataset?.cell') !== 'C3'; i++) await clickSel('.dialog-overlay.visible [data-cell=C3]', 300);
      ok(await E('document.querySelector(".dialog-overlay.visible [data-cell=B6]").value') === '14.8', 'computed value shown');
      ok(await E('document.activeElement.dataset.cell') === 'C3' && await E('document.activeElement.selectionEnd - document.activeElement.selectionStart') === 3, 'the cell text is selected (typing replaces it)');
      await p.type('9');
      await p.key('Enter');
      await sleep(150);
      await pressDlg('Apply');
      const c = await chart();
      ok(c.categories.length === 5 && c.categories[4] === 'Total' && Math.abs(c.series[0].values[4] - 14.8) < 1e-9 && c.series[1].values[1] === 9, JSON.stringify(c.series.map((s) => s.values)));
      ok(c.formulas?.B6 === '=SUM(B2:B5)', 'formula kept');
      noErrors();
    });

    await test('type', 'Change Chart Type: combo editor with a line on the secondary axis', async () => {
      await freshChart('column.clustered');
      await openDlg(pane('type'), '.dialog-overlay.visible [data-fam=combo]');
      await clickSel('.dialog-overlay.visible [data-fam=combo]');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible [data-combo=\\"2\\"]")', 4000);
      await setSelect('.dialog-overlay.visible [data-combo="2"]', 'lineMarkers');
      await clickSel('.dialog-overlay.visible [data-combo-sec="2"]');
      await pressDlg('OK');
      const c = await chart();
      ok(c.kind === 'combo' && c.series[2].type === 'lineMarkers' && c.series[2].secondary === true && c.series[0].type === 'column', JSON.stringify(c.series.map((s) => [s.type, s.secondary])));
      ok(await E('!!document.querySelector("#canvas-slide-host [data-part=axis-y2]")'), 'secondary axis drawn');
      // back to a pie through the gallery
      await openDlg(pane('type'), '.dialog-overlay.visible [data-fam=pie]');
      await clickSel('.dialog-overlay.visible [data-fam=pie]');
      await clickSel('.dialog-overlay.visible [data-type="pie.3d"]');
      await pressDlg('OK');
      const p3 = await chart();
      ok(p3.kind === 'pie' && p3.threeD === true && !p3.series.some((s) => s.type), '3-D pie');
      noErrors();
    });

    await test('format', 'Format: clicking a bar targets the series, a second click the point; colours and options apply', async () => {
      const id = await freshChart('column.clustered');
      const bar = await E(`(() => { const r = document.querySelector('#canvas-slide-host .el[data-id="${id}"] rect[data-s="0"][data-c="1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height - 6 }; })()`);
      await click(bar.x, bar.y, 400);
      await p.waitFor(`document.querySelector('${pane('format-target')}')?.value === 'series:0'`, 4000);
      await clickSel(`${pane('series-secondary')} input`);
      ok((await chart()).series[0].secondary === true, 'series on the secondary axis');
      await sleep(200);
      const bar2 = await E(`(() => { const r = document.querySelector('#canvas-slide-host .el[data-id="${id}"] rect[data-s="0"][data-c="1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height - 6 }; })()`);
      await click(bar2.x, bar2.y, 400);
      await p.waitFor(`document.querySelector('${pane('format-target')}')?.value === 'point:0:1'`, 4000);
      await clickSel(pane('point-color'), 350);
      await p.waitFor('document.querySelectorAll(".msm-popover .fl-cell, .msm-popover .cp-cell").length > 10', 3000);
      await E(`(() => { const c = [...document.querySelectorAll('.msm-popover .fl-cell, .msm-popover .cp-cell')]; c[c.length - 3].id = 'pick-cell'; return 1; })()`);
      await clickSel('#pick-cell');
      const c = await chart();
      ok(!!c.series[0].points?.['1']?.color, `point colour ${JSON.stringify(c.series[0].points)}`);
      // axis target: log scale and reverse order
      await setSelect(pane('format-target'), 'y');
      await p.waitFor(`!!document.querySelector('${pane('axis-log-y')}')`, 3000);
      await clickSel(`${pane('axis-log-y')} input`);
      await clickSel(`${pane('axis-reverse-y')} input`);
      const a = (await chart()).axes.y;
      ok(a.logBase === 10 && a.reverse === true, JSON.stringify(a));
      await E(`(() => { const i = document.querySelector('${pane('axis-fmt-y')}'); i.value = '0.0'; i.dispatchEvent(new Event('change')); return 1; })()`);
      ok((await chart()).axes.y.numFmt === '0.0' && await E('document.querySelector("#canvas-slide-host [data-part=axis-y]").textContent.includes(".0")'), 'number format');
      noErrors();
    });

    await test('format', '3-D rotation, of-pie, histogram bins and waterfall totals through the pane', async () => {
      await freshChart('column.3dClustered');
      const rx = await E(`(() => { const rows = [...document.querySelectorAll('#inspector .insp-row')]; const r = rows.find((x) => x.querySelector('label')?.textContent === 'Y Rotation'); const i = r.querySelector('input'); i.value = '60'; i.dispatchEvent(new Event('change')); return 1; })()`);
      ok(rx && (await chart()).view3d.rotY === 60, 'Y rotation');
      await freshChart('histogram.histogram');
      await setSelect(pane('hist-mode'), 'count');
      await E(`(() => { const r = [...document.querySelectorAll('#inspector .insp-row')].find((x) => x.querySelector('label')?.textContent === 'Number of Bins'); const i = r.querySelector('input'); i.value = '4'; i.dispatchEvent(new Event('change')); return 1; })()`);
      const h = await chart();
      ok(h.hist.mode === 'count' && h.hist.count === 4 && await E('document.querySelectorAll("#canvas-slide-host .el-chart svg rect[data-c]").length') === 4, JSON.stringify(h.hist));
      const id = await freshChart('waterfall.waterfall');
      const bar = await E(`(() => { const r = document.querySelector('#canvas-slide-host .el[data-id="${id}"] rect[data-c="2"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(bar.x, bar.y, 400);
      await click(bar.x, bar.y, 400);
      await p.waitFor(`document.querySelector('${pane('format-target')}')?.value === 'point:0:2'`, 4000);
      await clickSel(`${pane('point-total')} input`);
      ok((await chart()).waterfall.totals.includes(2), 'set as total');
      noErrors();
    });

    await test('template', 'Save as Template and apply it through Change Chart Type › Templates', async () => {
      await freshChart('column.clustered');
      await openPop(pane('styles'), '.chart-gallery [data-gal="11"]');
      await clickSel('.chart-gallery [data-gal="11"]');
      await openDlg(pane('saveTemplate'), '.dialog-overlay.visible input[type=text], .dialog-overlay.visible textarea');
      await E(`(() => { const i = document.querySelector('.dialog-overlay.visible input[type=text], .dialog-overlay.visible textarea'); i.value = 'My Style 11'; i.dispatchEvent(new Event('input')); return 1; })()`);
      await pressDlg('OK');
      await sleep(300);
      ok((await E('__msm.settings.get("chartTemplates")'))?.some((t) => t.name === 'My Style 11'), 'template saved');
      await freshChart('line.markers');
      await openDlg(pane('type'), '.dialog-overlay.visible [data-fam=templates]');
      await clickSel('.dialog-overlay.visible [data-fam=templates]');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible [data-tpl]")', 3000);
      await clickSel('.dialog-overlay.visible [data-tpl]');
      await pressDlg('OK');
      const c = await chart();
      ok(c.kind === 'column' && c.style === 11, `template applied ${c.kind} ${c.style}`);
      noErrors();
    });

    await test('template', 'Office chart template files (.crtx): export a chart, read it back and apply it to another chart', async () => {
      await freshChart('bar.stacked');
      const r = await E(`(async () => {
        const m = await import('/js/charts/chartUi.js');
        const src = __msm.store.selected()[0];
        __msm.store.change('st', () => { src.chart.style = 9; src.chart.legend = 'top'; });
        const bytes = await m.templateFileBytes(src.chart, 'Bars 9');
        const head = String.fromCharCode(bytes[0], bytes[1]);
        const pl = await import('/js/io/platform.js'); const back = (await pl.core()).crtxRead(bytes);
        const ch = await import('/js/render/charts.js');
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const e = __msm.ops.insertChart(ch.sampleChart('pie')); __msm.store.select([e.id]);
        const tp = await m.applyTemplateFile(__msm.store.selected()[0], bytes, 'Bars 9');
        const c = __msm.store.selected()[0].chart;
        return { head, kind: back.chart.kind, grouping: back.chart.grouping, tpl: back.template?.name, applied: c.kind, style: c.style, legend: c.legend, listed: (__msm.settings.get('chartTemplates') || []).some((t) => t.name === tp.name) };
      })()`);
      ok(r.head === 'PK' && r.kind === 'bar' && r.grouping === 'stacked' && r.tpl === 'Bars 9', JSON.stringify(r));
      ok(r.applied === 'bar' && r.style === 9 && r.legend === 'top' && r.listed, JSON.stringify(r));
      const bad = await E(`import('/js/charts/chartUi.js').then((m) => m.applyTemplateFile(__msm.store.selected()[0], new Uint8Array([1, 2, 3]), 'x'))`);
      ok(bad === null, 'a broken file is refused');
      await E('document.querySelectorAll(".toast").forEach((t) => t.remove()); 1');
      noErrors();
    });

    await test('menus', 'chart context menu and Format › Chart commands', async () => {
      await p.key('Escape'); await sleep(150);
      const id = await freshChart('pie.pie');
      const r = await E(`(() => { const b = document.querySelector('#canvas-slide-host .el[data-id="${id}"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      await mouse('mouseMoved', r.x, r.y);
      await mouse('mousePressed', r.x, r.y, 2, { button: 'right' });
      await mouse('mouseReleased', r.x, r.y, 0, { button: 'right' });
      await sleep(400);
      const labels = await E(`[...document.querySelectorAll('#context-menu .ctx-label')].map((x) => x.textContent.trim())`);
      for (const l of ['Change Chart Type…', 'Select Data…', 'Edit Data…', 'Switch Row/Column', 'Chart Filters…', 'Quick Layout', 'Chart Styles', 'Change Colors', 'Save as Template…']) ok(labels.includes(l), `context menu ${l}: ${labels}`);
      ok(await E(`[...document.querySelectorAll('#context-menu .ctx-item')].filter((x) => x.getClientRects().length).every((x) => !x.classList.contains('separator') ? !!x.querySelector('.ctx-icon svg') || x.classList.contains('ctx-sep') : true)`), 'every row has an icon');
      await p.key('Escape');
      await sleep(150);
      await E('__msm.run("chartSwitchRowCol")');
      ok((await chart()).series.length === 4, 'command: switch row / column');
      await E('__msm.run("chartReset")');
      noErrors();
    });

    await test('show', 'chart builds by series / category work for the new chart types', async () => {
      const eng = 'await import("/js/show/engine.js")';
      for (const id of ['waterfall.waterfall', 'funnel.funnel', 'treemap.treemap', 'sunburst.sunburst', 'boxWhisker.box', 'histogram.histogram', 'map.filled', 'stock.ohlc', 'column.3d', 'pie.ofPie', 'scatter.bubble', 'combo.columnLine']) {
        const elId = await freshChart(id);
        const res = await E(`(async () => { const { chartUnits } = ${eng}; const el = __msm.store.slide.elements.find((x) => x.id === '${elId}'); const node = document.querySelector('#canvas-slide-host .el[data-id="${elId}"]');
          const out = {};
          for (const by of ['series', 'category']) { const u = chartUnits({ chartBy: by, chartBackground: false }, el); out[by] = u.map((sel) => node.querySelectorAll(sel).length); }
          return out; })()`);
        ok(res.series.length >= 1 && res.series.every((n) => n > 0), `${id} by series ${res.series}`);
        ok(res.category.length >= 1 && res.category.every((n) => n > 0), `${id} by category ${res.category}`);
      }
      noErrors();
    });

    await test('pptx', 'every chart type survives a PPTX export and import (native parts)', async () => {
      const r = await E(`(async () => {
        const ch = await import('/js/render/charts.js'); const t = await import('/js/charts/types.js');
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        for (const ty of t.CHART_TYPES) __msm.ops.insertChart(ch.sampleChart(ty.id));
        const want = __msm.store.slide.elements.map((e) => e.chart.kind);
        return { want };
      })()`);
      ok(r.want.length >= 60, 'charts inserted');
      const back = await E(`(async () => {
        const pl = await import('/js/io/platform.js'); const d = await import('/js/io/document.js');
        const core = await pl.core();
        const bytes = core.exportAs(d.docToBundle(__msm.store.doc, __msm.store.media || new Map()), { format: 'pptx' });
        const { doc } = d.bundleToDoc(core.open(bytes));
        return doc.slides.find((s) => s.elements.some((e) => e.type === 'chart')).elements.filter((e) => e.type === 'chart').map((e) => e.chart.kind);
      })()`);
      ok(back.join() === r.want.join(), `kinds after PPTX: ${back.join()}`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
