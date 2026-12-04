// Package tables E2E with the real mouse / keyboard through CDP: insert a table, select cells by
// dragging / Shift+click / Shift+arrows, merge and split, the borders menu, the Table Styles
// gallery and options, live column / row border resizing, Draw Borders and the Eraser, distribute,
// cell formatting from the Task Pane, calculated-table formulas (recalc) / number formats / sort /
// conditional highlighting, paste of TSV and HTML tables, the spreadsheet (XLSX) worksheet object, PPTX export.
import { launch, page, sleep } from './cdp.mjs';
import { AUDIT_JS } from './paneAudit.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__tt = {
  tbl() { return __msm.store.slide.elements.find((e) => e.type === 'table'); },
  tables() { return __msm.store.slide.elements.filter((e) => e.type === 'table'); },
  clear() { __msm.store.select([]); const s = __msm.store.slide; __msm.store.change('clear', () => { s.elements = []; s.animations = []; }); return 1; },
  td(r, c, id) { const el = id ? __msm.store.slide.elements.find((e) => e.id === id) : this.tbl(); const n = document.querySelector('#canvas-slide-host .slide-layer .el[data-id="' + el.id + '"] td[data-r="' + r + '"][data-c="' + c + '"]'); if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; },
  scr(x, y) { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return { x: r.left + x * z, y: r.top + y * z }; },
  text(r, c) { const e = this.tbl(); return (e.rows[r].cells[c].text.paragraphs || []).map((p) => p.runs.map((x) => x.text).join('')).join('\\n'); },
  sel() { return import('./js/tables/tableOps.js').then((m) => { const el = m.curTable(); const r = el && m.curRect(el); return r ? [r.r0, r.c0, r.r1, r.c1] : null; }); },
  menuRow(text) { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && getComputedStyle(r).visibility !== 'hidden'); const lab = (r) => (r.querySelector('.ctx-label')?.textContent || '').trim(); const r = rows.reverse().find((r) => lab(r) === text); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + Math.min(40, b.width / 2), y: b.top + b.height / 2 }; },
  paneBtn(title) { const b = [...document.querySelectorAll('#inspector button')].find((x) => x.title === title || x.textContent.trim() === title); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  paneRow(label) { const r = [...document.querySelectorAll('#inspector .insp-row')].find((x) => x.querySelector(':scope > label')?.textContent.trim() === label); r?.scrollIntoView({ block: 'center' }); return r; },
};
1`;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.waitFor('document.body.dataset.ready === "1"', 20000).catch((e) => { throw new Error(`${e.message} ${p.errors.join(' | ')}`); });
    await p.eval(`__msm.settings.save = () => {}; localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|requestIdleCallback/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
    const mouse = (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? (extra.right ? 'right' : 'left') : 'none') : (extra.right ? 'right' : 'left'), buttons, clickCount: type === 'mouseMoved' ? 0 : (extra.count || 1), modifiers: extra.modifiers || 0 });
    const click = async (x, y, extra = {}) => { await mouse('mouseMoved', x, y, 0, extra); await mouse('mousePressed', x, y, extra.right ? 2 : 1, extra); await sleep(50); await mouse('mouseReleased', x, y, 0, extra); await sleep(extra.wait ?? 200); };
    const dblclick = async (x, y) => { await click(x, y, { wait: 30 }); await mouse('mousePressed', x, y, 1, { count: 2 }); await mouse('mouseReleased', x, y, 0, { count: 2 }); await sleep(250); };
    const drag = async (a, z, { steps = 12, modifiers = 0, wait = 8 } = {}) => {
      await mouse('mouseMoved', a.x, a.y, 0, { modifiers });
      await mouse('mousePressed', a.x, a.y, 1, { modifiers });
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', a.x + ((z.x - a.x) * i) / steps, a.y + ((z.y - a.y) * i) / steps, 1, { modifiers }); await sleep(wait); }
      await mouse('mouseReleased', z.x, z.y, 0, { modifiers });
      await sleep(220);
    };
    const key = async (k, code, mods = 0, vk) => { await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk }); await sleep(120); };
    const VK = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27, Enter: 13, Delete: 46, Tab: 9 };
    const arrow = (k, mods = 0) => key(k, k, mods, VK[k]);
    const td = (r, c) => E(`__tt.td(${r}, ${c})`);
    const paneClick = async (title) => { await sleep(120); const r = await E(`__tt.paneBtn(${JSON.stringify(title)})`); ok(r, `pane button ${title}`); await click(r.x, r.y); };
    let lastMenuAt = null;
    const openMenuAt = async (x, y) => {
      lastMenuAt = { x, y };
      for (let i = 0; i < 3; i++) {
        await click(x, y, { right: true, wait: 350 });
        if (await E(`(() => { const m = document.getElementById('context-menu'); return !!m && getComputedStyle(m).display !== 'none' && [...m.querySelectorAll('.ctx-item')].some((r) => r.getClientRects().length); })()`)) return;
        await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1`);
        await sleep(150);
      }
    };
    const pickMenu = async (text, { hover = false } = {}) => {
      await sleep(150);
      for (let i = 0; i < 5; i++) {
        let r = await E(`__tt.menuRow(${JSON.stringify(text)})`);
        if (!r && lastMenuAt && i === 2) { await openMenuAt(lastMenuAt.x, lastMenuAt.y); r = await E(`__tt.menuRow(${JSON.stringify(text)})`); }
        if (!r) { await sleep(150); continue; }
        const under = await E(`(() => { const el = document.elementFromPoint(${r.x}, ${r.y}); return (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(); })()`);
        if (under === text) { if (hover) { await mouse('mouseMoved', r.x, r.y); await sleep(450); } else await click(r.x, r.y, { wait: 300 }); return; }
        await sleep(120);
      }
      ok(false, `menu row "${text}" not found: ${await E("[...document.querySelectorAll('#context-menu .ctx-label')].map((x) => x.textContent).join('|')")}`);
    };
    const fillTable = (rows) => E(`(() => { const el = __tt.tbl(); __msm.store.change('fill', () => { const t = __msm.store.slide.elements.find((e) => e.id === el.id); ${JSON.stringify(rows)}.forEach((row, r) => row.forEach((v, c) => { t.rows[r].cells[c].text.paragraphs = [{ ...t.rows[r].cells[c].text.paragraphs[0], runs: [{ text: v }] }]; delete t.rows[r].cells[c].raw; })); }); return 1; })()`);
    const newTable = async (r = 4, c = 4) => {
      await E('__tt.clear(); 1');
      await E('__msm.run("table")');
      await p.waitFor('!!document.querySelector("#table-overlay.visible")', 5000);
      // the dialog may still be building its fields: set the sizes until they read back
      for (let i = 0; i < 10; i++) {
        await sleep(100);
        const okv = await E(`(() => { const ins = document.querySelectorAll('#table-overlay input[type=number]'); if (ins.length < 2) return false; ins[0].value = ${r}; ins[0].dispatchEvent(new Event('change')); ins[1].value = ${c}; ins[1].dispatchEvent(new Event('change')); const again = document.querySelectorAll('#table-overlay input[type=number]'); return Number(again[0].value) === ${r} && Number(again[1].value) === ${c}; })()`);
        if (okv) break;
      }
      const btn = await E(`(() => { const b = document.querySelector('#table-overlay .dialog-footer button.primary'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(btn.x, btn.y, { wait: 400 });
      ok(await E('__tt.tables().length') === 1, 'table inserted');
      const size = await E('[__tt.tbl().rows.length, __tt.tbl().rows[0].cells.length]');
      ok(size[0] === r && size[1] === c, `table ${r}×${c}: ${size}`);
    };
    /** Selects the table and then a cell range with a real drag. */
    const selectCells = async (r0, c0, r1, c1) => {
      const a = await td(r0, c0);
      if (!(await E('__msm.store.selection.length === 1 && __msm.store.selection[0] === __tt.tbl().id && !__msm.canvas.editing'))) { await E('__msm.canvas.editing && __msm.canvas.endEdit(); 1'); await click(a.x, a.y); }
      const a2 = await td(r0, c0), z = await td(r1, c1);
      await drag({ x: a2.x - 3, y: a2.y }, { x: z.x, y: z.y });
    };

    await test('setup', 'boot and a blank slide', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      if (await E('!__msm.store.doc || !document.getElementById("start-page").hidden')) { await E('__msm.run("new")'); await sleep(600); }
      await E('__tt.clear(); 1');
      noErrors();
    });

    await test('insert', '[F:TBL-040] Insert › Table: the new table has the standard default style (Medium Style 2 - Accent 1) drawn from the theme', async () => {
      await newTable(4, 4);
      const st = await E('__tt.tbl().style');
      ok(st.styleId === '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' && st.header && st.banded, JSON.stringify(st));
      const bg = await E(`(() => { const td = document.querySelector('#canvas-slide-host td[data-r="0"][data-c="0"]'); const td2 = document.querySelector('#canvas-slide-host td[data-r="1"][data-c="0"]'); return [getComputedStyle(td).backgroundColor, getComputedStyle(td2).backgroundColor, getComputedStyle(td).borderBottomWidth]; })()`);
      ok(bg[0] !== bg[1] && bg[0] !== 'rgba(0, 0, 0, 0)' && parseFloat(bg[2]) >= 3, `header fill, band fill, thick header line ${bg}`);
      noErrors();
    });

    await test('cells', '[F:TBL-043][F:TBL-063] a click on a cell of the selected table edits it; typing goes into the cell', async () => {
      const a = await td(1, 1);
      await click(a.x, a.y);   // selects the table
      await click(a.x, a.y);   // edits the cell
      ok(await E('!!__msm.canvas.editing && __msm.canvas.editing.cell.r === 1 && __msm.canvas.editing.cell.c === 1'), 'editing cell 1,1');
      await p.type('Hello');
      await arrow('Escape');
      await sleep(200);
      ok(await E('__tt.text(1, 1)') === 'Hello', await E('__tt.text(1, 1)'));
      noErrors();
    });

    await test('cells', '[F:TBL-043] dragging across cells selects a range (overlay shows it)', async () => {
      await selectCells(0, 0, 1, 2);
      const s = await E('__tt.sel()');
      ok(JSON.stringify(s) === '[0,0,1,2]', `selection ${JSON.stringify(s)}`);
      ok(await E('!!document.querySelector("#overlay-layer .tbl-cellsel")'), 'selection overlay');
      noErrors();
    });

    await test('cells', '[F:TBL-044] Shift+click and Shift+arrows extend the cell selection', async () => {
      await selectCells(1, 1, 1, 1);
      // a click without moving on one cell edits it; Escape leaves the cell selected
      if (await E('!!__msm.canvas.editing')) { await arrow('Escape'); await sleep(100); }
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })');
      const z = await td(2, 2);
      await click(z.x, z.y, { modifiers: MOD.shift });
      ok(JSON.stringify(await E('__tt.sel()')) === '[1,1,2,2]', `shift+click ${JSON.stringify(await E('__tt.sel()'))}`);
      await arrow('ArrowRight', MOD.shift);
      ok(JSON.stringify(await E('__tt.sel()')) === '[1,1,2,3]', `shift+right ${JSON.stringify(await E('__tt.sel()'))}`);
      await arrow('ArrowDown', MOD.shift);
      ok(JSON.stringify(await E('__tt.sel()')) === '[1,1,3,3]', `shift+down ${JSON.stringify(await E('__tt.sel()'))}`);
      await arrow('ArrowLeft');
      ok(JSON.stringify(await E('__tt.sel()')) === '[1,0,1,0]', `arrow moves the cell ${JSON.stringify(await E('__tt.sel()'))}`);
      noErrors();
    });

    await test('merge', '[F:TBL-023][F:TBL-024] Merge Cells from the Task Pane, then Split Cells (2 columns × 2 rows) from the dialog', async () => {
      await selectCells(1, 1, 2, 2);
      await paneClick('Merge Cells');
      let c = await E('(() => { const t = __tt.tbl(); return { a: [t.rows[1].cells[1].rowSpan, t.rows[1].cells[1].colSpan], m: [t.rows[1].cells[2].merged, t.rows[2].cells[1].merged, t.rows[2].cells[2].merged], text: __tt.text(1, 1) }; })()');
      ok(c.a.join() === '2,2' && c.m.every(Boolean) && c.text === 'Hello', JSON.stringify(c));
      ok(await E('document.querySelector(\'#canvas-slide-host td[data-r="1"][data-c="1"]\').rowSpan') === 2, 'rendered rowspan');
      await paneClick('Split Cells…');
      await p.waitFor('!!document.querySelector("#tblsplit-overlay.visible")', 5000);
      await E(`(() => { const ins = document.querySelectorAll('#tblsplit-overlay input[type=number]'); ins[0].value = 2; ins[0].dispatchEvent(new Event('change')); ins[1].value = 2; ins[1].dispatchEvent(new Event('change')); return 1; })()`);
      const okb = await E(`(() => { const r = document.querySelector('#tblsplit-overlay .dialog-footer button.primary').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(okb.x, okb.y, { wait: 400 });
      c = await E('(() => { const t = __tt.tbl(); return [1, 2].flatMap((r) => [1, 2].map((k) => [t.rows[r].cells[k].merged, t.rows[r].cells[k].rowSpan, t.rows[r].cells[k].colSpan].join())); })()');
      ok(c.every((x) => x === 'false,1,1'), JSON.stringify(c));
      noErrors();
    });

    await test('borders', '[F:TBL-007][F:TBL-012][F:TBL-042] the borders menu (context menu › Borders) applies the pen to the selected cells', async () => {
      await selectCells(0, 0, 0, 1);
      // pen: dash, 3 pt, red — set in the Task Pane
      await E(`(() => { const set = (label, v) => { const s = __tt.paneRow(label).querySelector('select'); s.value = v; s.dispatchEvent(new Event('change')); }; set('Pen Style', 'dash'); set('Pen Weight', '3'); return 1; })()`);
      await E('import("./js/tables/tableOps.js").then((m) => { m.pen.color = "#ff0000"; return 1; })');
      const a = await td(0, 1);
      await openMenuAt(a.x, a.y);
      await pickMenu('Borders', { hover: true });
      await pickMenu('Bottom Border');
      const bd = await E('(() => { const t = __tt.tbl(); return [t.rows[0].cells[0].borders?.b, t.rows[0].cells[1].borders?.b, t.rows[1].cells[0].borders?.t, t.rows[0].cells[0].borders?.t]; })()');
      ok(bd[0]?.width === 4 && bd[0].dash === 'dash' && bd[0].color === '#ff0000' && bd[1]?.width === 4 && bd[2]?.width === 4 && !bd[3], JSON.stringify(bd));
      const css = await E(`getComputedStyle(document.querySelector('#canvas-slide-host td[data-r="0"][data-c="0"]')).borderBottom`);
      ok(/dashed/.test(css) && /255, 0, 0/.test(css), css);
      // pane buttons: no border on the whole table, then all borders and a diagonal
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); return 1; })');
      await paneClick('No Border');
      ok(await E('__tt.tbl().rows.every((r) => r.cells.every((c) => !c.borders || Object.values(c.borders).every((b) => b.width === 0)))'), 'no borders');
      await E('import("./js/tables/tableOps.js").then((m) => { m.pen.dash = "solid"; m.pen.width = 1.33; m.pen.color = "#000000"; return 1; })');
      await paneClick('All Borders');
      ok(await E('__tt.tbl().rows.every((r) => r.cells.every((c) => c.merged || ["t", "b", "l", "r"].every((s) => c.borders?.[s]?.width > 1)))'), 'all borders');
      await selectCells(3, 3, 3, 3);
      if (await E('!!__msm.canvas.editing')) { await arrow('Escape'); await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 3, c: 3 }); return 1; })'); }
      await paneClick('Diagonal Down Border');
      ok(await E('__tt.tbl().rows[3].cells[3].borders?.d1?.width > 0'), 'diagonal');
      ok(await E(`!!document.querySelector('#canvas-slide-host td[data-r="3"][data-c="3"] svg.tc-diag line')`), 'diagonal drawn');
      noErrors();
    });

    await test('styles', '[F:TBL-001][F:TBL-002][F:TBL-040][F:TBL-041] the Table Styles gallery (82 styles) and the style options', async () => {
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); __msm.store.select([__tt.tbl().id]); return 1; })');
      await sleep(200);
      const btn = await E(`(() => { const b = document.querySelector('[data-testid="tbl-style-btn"]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(btn.x, btn.y, { wait: 400 });
      const n = await E('document.querySelectorAll(".msm-popover .tbl-style-cell").length');
      ok(n >= 82, `gallery cells ${n}`);
      const cell = await E(`(() => { const b = document.querySelector('.msm-popover .tbl-style-cell[data-style="{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}"]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, t: b.title }; })()`);
      ok(cell.t === 'Light Style 1 - Accent 2', cell.t);
      await click(cell.x, cell.y, { wait: 400 });
      ok(await E('__tt.tbl().style.styleId') === '{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}', 'style applied');
      ok(await E('document.querySelector("#canvas-slide-host table.el-table").dataset.tstyle') === '{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}', 'rendered');
      // options: Total Row, First Column, Banded Columns (real clicks on the check boxes)
      for (const label of ['Total Row', 'First Column', 'Banded Columns']) {
        const r = await E(`(() => { const l = [...document.querySelectorAll('#inspector .tbl-opts label.dlg-check')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); l.scrollIntoView({ block: 'center' }); const b = l.querySelector('input').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
        await click(r.x, r.y, { wait: 300 });
      }
      const st = await E('__tt.tbl().style');
      ok(st.totalRow && st.firstCol && st.bandedCols, JSON.stringify(st));
      const last = await E(`getComputedStyle(document.querySelector('#canvas-slide-host td[data-r="3"][data-c="2"]')).fontWeight`);
      ok(Number(last) >= 600 || last === 'bold' || await E('__tt.text(3, 2)') === '', `total row bold ${last}`);
      // Showcase style + Clear Table
      await E('__msm.run("tblStyles")');
      await p.waitFor('!!document.querySelector("#tblstyles-overlay.visible .tbl-style-cell")', 5000);
      const k = await E(`(() => { const b = document.querySelector('#tblstyles-overlay .tbl-style-cell[data-style="{7A1F3C10-4B2E-4C51-9E10-4B4559000003}"]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(k.x, k.y, { wait: 400 });
      ok(await E('__tt.tbl().style.styleId') === '{7A1F3C10-4B2E-4C51-9E10-4B4559000003}', 'Showcase style');
      await E('__msm.run("tblClear")');
      ok(await E('__tt.tbl().style.styleId') === '{2D5ABB26-0587-4C30-8999-92F81FD0307C}', 'Clear Table = No Style, No Grid');
      await E('__msm.run("undo")');
      noErrors();
    });

    await test('resize', '[F:TBL-050] dragging a column border with the mouse resizes the columns live; a row border too', async () => {
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); __msm.store.select([__tt.tbl().id]); return 1; })');
      const cols0 = await E('__tt.tbl().cols.slice()');
      const a = await td(0, 0), c1 = await td(0, 1);
      const x = a.r, y = a.y;
      const cur = await (async () => { await mouse('mouseMoved', x - 1, y); await sleep(100); return E('document.getElementById("canvas-scroll").style.cursor'); })();
      ok(cur === 'col-resize', `hover cursor ${cur}`);
      await mouse('mousePressed', x, y, 1);
      for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', x + i * 5, y, 1); await sleep(15); }
      const live = await E(`parseFloat(document.querySelector('#canvas-slide-host col').style.width)`);
      ok(live > cols0[0] + 20, `live width ${live} vs ${cols0[0]}`);
      await mouse('mouseReleased', x + 40, y, 0);
      await sleep(250);
      const cols = await E('__tt.tbl().cols');
      const z = await E('__msm.canvas.zoom');
      ok(Math.abs(cols[0] - cols0[0] - 40 / z) < 3 && Math.abs(cols[1] - (cols0[1] - 40 / z)) < 3, `cols ${cols} from ${cols0} (zoom ${z})`);
      ok(c1.w > 0, 'cell measured');
      // row border
      const h0 = await E('__tt.tbl().rows[1].h');
      const r1 = await td(1, 0);
      await drag({ x: r1.x, y: r1.b - 0.5 }, { x: r1.x, y: r1.b + 30 });
      const h1 = await E('__tt.tbl().rows[1].h');
      ok(h1 > h0 + 20 / z, `row height ${h0} → ${h1}`);
      noErrors();
    });

    await test('layout', '[F:TBL-016][F:TBL-017][F:TBL-018][F:TBL-019][F:TBL-020][F:TBL-021] Insert Above / Below / Left / Right and Delete Rows / Columns from the Task Pane', async () => {
      await selectCells(1, 1, 1, 1);
      if (await E('!!__msm.canvas.editing')) { await arrow('Escape'); await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })'); }
      const n0 = await E('[__tt.tbl().rows.length, __tt.tbl().cols.length]');
      await paneClick('Insert Above');
      await paneClick('Insert Below');
      await paneClick('Insert Left');
      await paneClick('Insert Right');
      const n1 = await E('[__tt.tbl().rows.length, __tt.tbl().cols.length]');
      ok(n1[0] === n0[0] + 2 && n1[1] === n0[1] + 2, `${n0} → ${n1}`);
      ok(await E('__tt.text(1, 2)') === '' && await E('__tt.text(2, 1)') === '' && await E('__tt.tbl().rows.every((r) => r.cells.length === __tt.tbl().cols.length)'), 'grid consistent');
      await paneClick('Delete Rows');
      await paneClick('Delete Columns');
      const n2 = await E('[__tt.tbl().rows.length, __tt.tbl().cols.length]');
      ok(n2[0] === n1[0] - 1 && n2[1] === n1[1] - 1, `${n1} → ${n2}`);
      noErrors();
    });

    await test('layout', '[F:TBL-030][F:TBL-029][F:TBL-049] Distribute Columns / Rows and the numeric row height / column width fields', async () => {
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); __msm.store.select([__tt.tbl().id]); return 1; })');
      await sleep(150);
      await paneClick('Distribute Columns');
      const cols = await E('__tt.tbl().cols');
      ok(cols.every((w) => Math.abs(w - cols[0]) < 0.01), `cols ${cols}`);
      await paneClick('Distribute Rows');
      const rows = await E('__tt.tbl().rows.map((r) => r.h)');
      ok(rows.every((h) => Math.abs(h - rows[0]) < 0.5), `rows ${rows}`);
      await selectCells(0, 0, 0, 0);
      if (await E('!!__msm.canvas.editing')) { await arrow('Escape'); await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 0, c: 0 }); return 1; })'); }
      await sleep(150);
      await E(`(() => { const i = __tt.paneRow('Column Width').querySelector('input'); i.value = 150; i.dispatchEvent(new Event('change')); return 1; })()`);
      await E(`(() => { const i = __tt.paneRow('Row Height').querySelector('input'); i.value = 45; i.dispatchEvent(new Event('change')); return 1; })()`);
      const s = await E('[__tt.tbl().cols[0], __tt.tbl().rows[0].h]');
      ok(Math.abs(s[0] - 200) < 0.5 && Math.abs(s[1] - 60) < 0.5, `150 pt = 200 px, 45 pt = 60 px: ${s}`);
      noErrors();
    });

    await test('cellfmt', '[F:TBL-045][F:TBL-046][F:TBL-047][F:TBL-048][F:TBL-051][F:TBL-052] shading, margins, text direction, vertical alignment, cell bevel, table shadow / reflection', async () => {
      await selectCells(1, 0, 2, 1);
      await E(`(() => { const set = (label, v) => { const s = __tt.paneRow(label).querySelector('select'); s.value = v; s.dispatchEvent(new Event('change')); }; set('Cell Margins', 'wide'); return 1; })()`);
      await sleep(150);
      await E(`(() => { const s = __tt.paneRow('Text Direction').querySelector('select'); s.value = 'vert'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      await E(`(() => { const s = __tt.paneRow('Cell Bevel').querySelector('select'); s.value = 'circle'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      await sleep(300);
      const seg = await E(`(() => { const x = document.querySelector('#inspector .seg button[title="Align Bottom"]'); x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const under = await E(`document.elementFromPoint(${seg.x}, ${seg.y})?.closest('button')?.title`);
      ok(under === 'Align Bottom', `under the pointer: ${under}`);
      await click(seg.x, seg.y);
      await sleep(200);
      await E(`import("./js/tables/tableOps.js").then((m) => { m.setShading('#ffff00'); return 1; })`);
      const c = await E('(() => { const c = __tt.tbl().rows[2].cells[1]; return { ins: c.text.inset.l, dir: c.text.dir, va: c.text.vAlign, bv: c.bevel?.kind, fill: c.fill?.color }; })()');
      ok(Math.abs(c.ins - 19.2) < 0.01 && c.dir === 'vert' && c.va === 'bottom' && c.bv === 'circle' && c.fill === '#ffff00', JSON.stringify(c));
      const css = await E(`(() => { const td = document.querySelector('#canvas-slide-host td[data-r="2"][data-c="1"]'); return [getComputedStyle(td).paddingLeft, getComputedStyle(td).verticalAlign, getComputedStyle(td).boxShadow !== 'none', !!td.querySelector('.tc-dir'), getComputedStyle(td).backgroundColor]; })()`);
      ok(css[0] === '19.2px' && css[1] === 'bottom' && css[2] && css[3] && css[4] === 'rgb(255, 255, 0)', JSON.stringify(css));
      await E('import("./js/tables/tableOps.js").then((m) => { m.setTableShadow("outer"); m.setTableReflection("half"); return 1; })');
      ok(await E('!!__tt.tbl().shadow && !!__tt.tbl().reflection'), 'table effects');
      noErrors();
    });

    await test('draw', '[F:TBL-014][F:TBL-015][F:TBL-042] Draw Borders: drawing along a grid line sets the pen; across a cell splits it; the Eraser merges two cells', async () => {
      await newTable(3, 3);
      await E('__msm.store.select([__tt.tbl().id]); 1');
      await sleep(150);
      await paneClick('Draw Table');
      ok(await E('import("./js/tables/tableOps.js").then((m) => m.tool.kind)') === 'draw', 'draw tool on');
      await E('import("./js/tables/tableOps.js").then((m) => { m.pen.color = "#00aa00"; m.pen.width = 4; m.pen.dash = "solid"; return 1; })');
      // along the line between row 0 and row 1 over column 1
      const a = await td(0, 1);
      await drag({ x: a.l + 6, y: a.b }, { x: a.r - 6, y: a.b });
      const bd = await E('[__tt.tbl().rows[0].cells[1].borders?.b, __tt.tbl().rows[1].cells[1].borders?.t]');
      ok(bd[0]?.color === '#00aa00' && bd[0].width === 4 && bd[1]?.width === 4, JSON.stringify(bd));
      // a vertical stroke through cell (2, 0) splits it in two columns
      const c = await td(2, 0);
      const cols0 = await E('__tt.tbl().cols.length');
      await drag({ x: c.x, y: c.t + c.h * 0.36 }, { x: c.x, y: c.b - c.h * 0.36 });   // clear of the borders (5 px tolerance) however small the table is drawn
      ok(await E('__tt.tbl().cols.length') === cols0 + 1, 'a column added by the split');
      ok(await E('__tt.tbl().rows[0].cells[0].colSpan') === 2 && await E('__tt.tbl().rows[2].cells[0].colSpan') === 1 && await E('__tt.tbl().rows[2].cells[1].merged') === false, 'only the drawn cell is split');
      // Eraser over the line between (2,0) and (2,1) merges them again
      await paneClick('Eraser (Table)');
      ok(await E('import("./js/tables/tableOps.js").then((m) => m.tool.kind)') === 'erase', 'eraser on');
      const e0 = await td(2, 0);
      await drag({ x: e0.r, y: e0.t + 5 }, { x: e0.r, y: e0.b - 5 }, { steps: 6 });
      ok(await E('__tt.tbl().rows[2].cells[0].colSpan') === 2, `merged by the eraser ${await E('JSON.stringify(__tt.tbl().rows[2].cells.map((c) => [c.colSpan, c.merged]))')}`);
      await arrow('Escape');
      ok(await E('import("./js/tables/tableOps.js").then((m) => m.tool.kind)') === null, 'Escape ends the tool');
      // Draw Table on an empty spot makes a new table
      await paneClick('Draw Table').catch(() => {});
      if (!(await E('import("./js/tables/tableOps.js").then((m) => m.tool.kind)'))) await E('__msm.run("tblDrawTable")');
      const p0 = await E('__tt.scr(60, 560)'), p1 = await E('__tt.scr(360, 690)');
      await drag(p0, p1);
      ok(await E('__tt.tables().length') === 2, 'drawn table');
      await E('import("./js/tables/tableOps.js").then((m) => { m.setTableTool(null); m.tool.kind = null; return 1; })');
      noErrors();
    });

    await test('layout', '[F:TBL-025][F:TBL-026][F:TBL-027][F:TBL-031][F:TBL-062][F:TBL-022] Select Row / Column / Table, custom cell margins, rows grow with their text, Delete Table', async () => {
      await newTable(3, 3);
      await selectCells(1, 1, 1, 1);
      if (await E('!!__msm.canvas.editing')) { await arrow('Escape'); await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })'); }
      await paneClick('Select Row');
      ok(JSON.stringify(await E('__tt.sel()')) === '[1,0,1,2]', `row ${JSON.stringify(await E('__tt.sel()'))}`);
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })');
      await paneClick('Select Column');
      ok(JSON.stringify(await E('__tt.sel()')) === '[0,1,2,1]', `column ${JSON.stringify(await E('__tt.sel()'))}`);
      await paneClick('Select Table');
      ok(JSON.stringify(await E('__tt.sel()')) === '[0,0,2,2]', 'table');
      // custom margins (dialog, points)
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 0, c: 0 }); return 1; })');
      await E('__msm.run("tblCellMargins")');
      await p.waitFor('!!document.querySelector("#tblmargins-overlay.visible")', 5000);
      await E(`(() => { const ins = document.querySelectorAll('#tblmargins-overlay input[type=number]'); ins.forEach((i, k) => { i.value = [3, 6, 9, 12][k]; i.dispatchEvent(new Event('change')); }); return 1; })()`);
      const okb = await E(`(() => { const r = document.querySelector('#tblmargins-overlay .dialog-footer button.primary').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(okb.x, okb.y, { wait: 400 });
      const ins = await E('__tt.tbl().rows[0].cells[0].text.inset');
      ok(ins.l === 4 && ins.r === 8 && ins.t === 12 && ins.b === 16, JSON.stringify(ins));
      // a long text makes the row taller
      const h0 = await E('__tt.tbl().rows[2].h');
      const c = await td(2, 0);
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); return 1; })');
      await click(c.x, c.y);
      if (!(await E('!!__msm.canvas.editing'))) await click(c.x, c.y);
      await p.type('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen');
      await arrow('Escape');
      await sleep(400);
      const h1 = await E('__tt.tbl().rows[2].h');
      ok(h1 > h0 + 20, `row grew ${h0} → ${h1}`);
      ok(Math.abs(await E('__tt.tbl().h - __tt.tbl().rows.reduce((s, r) => s + r.h, 0)')) < 1, 'table height follows');
      await paneClick('Delete Table');
      ok(await E('__tt.tables().length') === 0, 'deleted');
      noErrors();
    });

    await test('showcase', '[F:TBL-053][F:TBL-032] formulas: =SUM / =AVERAGE / arithmetic are evaluated and recalculated when a number changes', async () => {
      await newTable(4, 3);
      await fillTable([['Item', 'Q1', 'Q2'], ['A', '10', '20'], ['B', '5', '7'], ['Total', '', '']]);
      const cell = await td(3, 1);
      await click(cell.x, cell.y);
      await click(cell.x, cell.y);
      ok(await E('!!__msm.canvas.editing?.cell'), 'editing');
      await p.type('=SUM(B2:B3)');
      await arrow('Escape');
      await sleep(250);
      ok(await E('__tt.text(3, 1)') === '15' && await E('__tt.tbl().rows[3].cells[1].raw') === '=SUM(B2:B3)', `sum ${await E('__tt.text(3, 1)')}`);
      // re-editing shows the formula
      const c2 = await td(3, 1);
      await click(c2.x, c2.y);
      ok(await E('__msm.canvas.editing?.el.textContent') === '=SUM(B2:B3)', `formula while editing: ${await E('__msm.canvas.editing?.el.textContent')}`);
      await arrow('Escape');
      // change B2 → the total follows
      const b2 = await td(1, 1);
      await click(b2.x, b2.y);
      await E('(() => { const r = document.createRange(); r.selectNodeContents(__msm.canvas.editing.el); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()');
      await p.type('100');
      await arrow('Escape');
      await sleep(250);
      ok(await E('__tt.text(3, 1)') === '105', `recalc ${await E('__tt.text(3, 1)')} B2=${await E('__tt.text(1, 1)')} ${await E('JSON.stringify(__tt.tbl().rows.map((r) => r.cells.map((c) => c.raw ?? null)))')}`);
      // quick formula from the Task Pane (calculated table): AVERAGE of the column above
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 3, c: 2 }); return 1; })');
      await sleep(150);
      await E(`(() => { const s = __tt.paneRow('Formula').querySelector('select'); s.value = 'AVERAGE'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await paneClick('Insert Formula (Sum)');
      ok(await E('__tt.tbl().rows[3].cells[2].raw') === '=AVERAGE(C2:C3)' && await E('__tt.text(3, 2)') === '13.5', `average ${await E('__tt.text(3, 2)')}`);
      noErrors();
    });

    await test('showcase', '[F:TBL-054][F:TBL-033] number formats: currency / percentage / date from the Task Pane', async () => {
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }, { r: 3, c: 1 }); return 1; })');
      await sleep(150);
      await E(`(() => { const s = __tt.paneRow('Data Format').querySelector('select'); s.value = 'currency'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      ok(await E('__tt.text(1, 1)') === '$100.00' && await E('__tt.text(3, 1)') === '$105.00', `${await E('__tt.text(1, 1)')} ${await E('__tt.text(3, 1)')}`);
      ok(await E('__tt.tbl().rows[1].cells[1].raw') === '100', 'typed value kept');
      await E(`import("./js/tables/tableOps.js").then((m) => { m.setNumFmt({ kind: 'percent', decimals: 1 }); return 1; })`);
      ok(await E('__tt.text(1, 1)') === '10,000.0%', await E('__tt.text(1, 1)'));
      await E(`import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 0 }); return m.setNumFmt({ kind: 'date', date: 'iso' }); })`);
      const c = await td(1, 0);
      await E('__msm.store.select([__tt.tbl().id]); 1');
      await click(c.x, c.y);
      await E('(() => { const r = document.createRange(); r.selectNodeContents(__msm.canvas.editing.el); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()');
      await p.type('12/2/2026');
      await arrow('Escape');
      await sleep(200);
      ok(await E('__tt.text(1, 0)') === '2026-12-02', await E('__tt.text(1, 0)'));
      noErrors();
    });

    await test('showcase', '[F:TBL-034][F:TBL-035][F:TBL-036][F:TBL-055][F:TBL-056] sort, conditional highlighting (dialog), header/footer counts, alternating row colour', async () => {
      await newTable(5, 2);
      await fillTable([['Name', 'Score'], ['Kim', '70'], ['Lee', '95'], ['Park', '82'], ['Sum', '']]);
      await E(`(() => { const s = __tt.paneRow('Footer rows'); return 1; })()`);
      await E('__msm.store.select([__tt.tbl().id]); 1');
      await sleep(150);
      await E(`(() => { const i = __tt.paneRow('Footer rows').querySelector('input'); i.value = 1; i.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await E('__tt.tbl().style.totalRow && __tt.tbl().style.footerRows === 1'), 'footer row');
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })');
      await sleep(150);
      await paneClick('Sort Descending');
      ok(JSON.stringify(await E('[1, 2, 3].map((r) => __tt.text(r, 0))')) === '["Lee","Park","Kim"]', JSON.stringify(await E('[0, 1, 2, 3, 4].map((r) => __tt.text(r, 0))')));
      ok(await E('__tt.text(4, 0)') === 'Sum', 'footer stays');
      await paneClick('Conditional Highlighting…');
      await p.waitFor('!!document.querySelector("#tblrules-overlay.visible")', 5000);
      const add = await E(`(() => { const b = [...document.querySelectorAll('#tblrules-overlay button')].find((x) => x.textContent.trim() === 'Add Rule'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(add.x, add.y);
      await E(`(() => { const row = document.querySelector('#tblrules-overlay .tbl-rule'); row.querySelector('.tbl-rule-range').value = 'B2:B4'; row.querySelector('.tbl-rule-range').dispatchEvent(new Event('change')); const v = row.querySelector('.tbl-rule-v1'); v.value = '80'; v.dispatchEvent(new Event('change')); return 1; })()`);
      const apply = await E(`(() => { const r = document.querySelector('#tblrules-overlay .dialog-footer button.primary').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(apply.x, apply.y, { wait: 400 });
      const ruled = await E(`[...document.querySelectorAll('#canvas-slide-host td[data-rule]')].map((td) => td.dataset.r + ',' + td.dataset.c)`);
      ok(JSON.stringify(ruled) === '["1,1","2,1"]', `highlighted ${JSON.stringify(ruled)}`);
      await E(`import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); m.setBandColor('#ffe4e6'); return 1; })`);
      ok(await E(`getComputedStyle(document.querySelector('#canvas-slide-host td[data-r="3"][data-c="0"]')).backgroundColor`) === 'rgb(255, 228, 230)', 'alternating row colour');
      await E(`(() => { const i = __tt.paneRow('Header rows').querySelector('input'); i.value = 2; i.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await E('__tt.tbl().style.headerRows') === 2, 'two header rows');
      noErrors();
    });

    await test('paste', '[F:TBL-057][F:TBL-058][F:TBL-039] paste: TSV into the selected cells, a spreadsheet HTML table as a new table, copy cells as TSV', async () => {
      await newTable(3, 3);
      await E('import("./js/tables/tableOps.js").then((m) => { __msm.store.select([__tt.tbl().id]); m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }); return 1; })');
      await sleep(100);
      const paste = (data) => E(`(() => { const dt = new DataTransfer(); ${Object.entries(data).map(([k, v]) => `dt.setData(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(' ')} document.getElementById('canvas-scroll').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
      await paste({ 'text/plain': 'a\tb\tc\n1\t2\t3\n' });
      await sleep(200);
      const t = await E('[[1, 1], [1, 2], [1, 3], [2, 1], [2, 3]].map(([r, c]) => __tt.text(r, c))');
      ok(JSON.stringify(t) === '["a","b","c","1","3"]' && await E('__tt.tbl().cols.length') === 4, `filled + grew: ${JSON.stringify(t)}`);
      // copy the range (Ctrl+C) as TSV
      await E('import("./js/tables/tableOps.js").then((m) => { m.setCellSel(__tt.tbl().id, { r: 1, c: 1 }, { r: 2, c: 2 }); return 1; })');
      await E(`window.__copied = null; document.addEventListener('copy', (e) => setTimeout(() => {}, 0), { once: true }); 1`);
      const copied = await E(`(() => { let out = null; const h = (e) => { setTimeout(() => {}, 0); }; document.addEventListener('copy', h, { once: true }); const orig = DataTransfer.prototype.setData; DataTransfer.prototype.setData = function (k, v) { if (k === 'text/plain') out = v; return orig.call(this, k, v); }; document.getElementById('canvas-scroll').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true, bubbles: true, cancelable: true })); DataTransfer.prototype.setData = orig; return out; })()`);
      ok(copied === 'a\tb\n1\t2', `copied ${JSON.stringify(copied)}`);
      // Paste as Table (menu command): without clipboard permission it uses the cells copied in the app
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); __msm.store.select([]); return 1; })');
      const n0 = await E('__tt.tables().length');
      await E('__msm.run("tblPasteTable")');
      await p.waitFor(`__tt.tables().length === ${n0 + 1}`, 5000);
      const pt = await E('(() => { const t = __tt.tables().at(-1); return [t.rows.length, t.cols.length, t.rows[0].cells[0].text.paragraphs[0].runs[0].text]; })()');
      ok(pt.join() === '2,2,a', `pasted table ${pt}`);
      await E('(() => { const t = __tt.tables().at(-1); __msm.store.change("rm", () => { __msm.store.slide.elements = __msm.store.slide.elements.filter((e) => e.id !== t.id); }); return 1; })()');
      // a spreadsheet HTML table with nothing selected → a new table with the bold / fill
      await E('import("./js/tables/tableOps.js").then((m) => { m.clearCellSel(); __msm.store.select([]); return 1; })');
      await paste({ 'text/html': '<html><style>.xl65{font-weight:700;background:#FFFF00}</style><body><table><tr><td class=xl65>Region</td><td class=xl65>Sales</td></tr><tr><td>East</td><td align=right>1,200</td></tr><tr><td colspan=2>note</td></tr></table></body></html>', 'text/plain': 'Region\tSales\nEast\t1,200\nnote\n' });
      await sleep(250);
      ok(await E('__tt.tables().length') === 2, 'new table');
      const nt = await E('(() => { const t = __tt.tables()[1]; const c = t.rows[0].cells[0]; return { n: [t.rows.length, t.cols.length], b: c.text.paragraphs[0].runs[0].b, fill: c.fill?.color, span: t.rows[2].cells[0].colSpan, al: t.rows[1].cells[1].text.paragraphs[0].align, sel: __msm.store.selection[0] === t.id }; })()');
      ok(nt.n.join() === '3,2' && nt.b && nt.fill === '#ffff00' && nt.span === 2 && nt.al === 'right' && nt.sel, JSON.stringify(nt));
      noErrors();
    });

    await test('sheet', '[F:TBL-037][F:TBL-038][F:TBL-061] Insert › Spreadsheet (XLSX): the worksheet editor (formulas) and the sheet on the slide', async () => {
      await E('__tt.clear(); __msm.run("tblSheet"); 1');
      await p.waitFor('!!document.querySelector("#worksheet-overlay.visible [data-testid=ws-editor]")', 6000);
      ok(await E('__msm.store.slide.elements.some((e) => e.type === "worksheet")'), 'worksheet inserted');
      // type into B2 and a formula into A5
      const inp = await E(`(() => { const i = document.querySelector('#worksheet-overlay input[data-ref="B2"]'); const r = i.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(inp.x, inp.y);
      await E(`(() => { const i = document.activeElement; i.select(); return 1; })()`);
      await p.type('200');
      await E(`(() => { const i = document.querySelector('#worksheet-overlay input[data-ref="B2"]'); i.dispatchEvent(new Event('input')); return 1; })()`);
      const prev = await E(`document.querySelector('#worksheet-overlay .ws-preview td[data-ref="E2"]').textContent`);
      ok(prev === '485', `preview recalculated ${prev}`);
      const apply = await E(`(() => { const r = document.querySelector('#worksheet-overlay .dialog-footer button.primary').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(apply.x, apply.y, { wait: 400 });
      const shown = await E(`document.querySelector('#canvas-slide-host .el-worksheet td[data-ref="E2"]')?.textContent`);
      ok(shown === '485', `slide shows ${shown}`);
      ok(await E('__msm.store.slide.elements.find((e) => e.type === "worksheet").cells[1][1]') === '200', 'model');
      noErrors();
    });

    await test('pptx', '[F:TBL-059][F:TBL-060][F:TBL-061] PPTX export → import keeps styles, borders, spans, margins, direction; the sheet is an embedded workbook', async () => {
      await newTable(3, 3);
      await E(`(() => { const id = __tt.tbl().id; __msm.store.change('prep', () => { const t = __msm.store.slide.elements.find((e) => e.id === id); t.style.styleId = '{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}'; t.style.lastCol = true; t.rows[0].cells[0].colSpan = 2; t.rows[0].cells[1].merged = true; t.rows[1].cells[1].borders = { b: { color: '#ff0000', width: 4, dash: 'dash' }, d1: { color: '#0000ff', width: 2, dash: 'solid' } }; t.rows[2].cells[1].borders = { t: { color: '#ff0000', width: 4, dash: 'dash' } }; t.rows[1].cells[2].text.dir = 'vert270'; t.rows[1].cells[2].text.inset = { l: 19.2, r: 19.2, t: 19.2, b: 19.2 }; t.rows[2].cells[2].bevel = { kind: 'circle', w: 4, h: 4 }; }); return 1; })()`);
      await E(`(() => { const id = __tt.tbl().id; __msm.store.change('extras', () => { const t = __msm.store.slide.elements.find((e) => e.id === id); t.style.rules = [{ range: '', op: 'eq', value: 'x', fill: '#00ff00' }]; t.rows[2].cells[2].text.paragraphs[0].runs[0].text = 'x'; }); return 1; })()`);
      await E('__msm.run("tblSheet"); 1');
      await p.waitFor('!!document.querySelector("#worksheet-overlay.visible")', 6000);
      await E('document.querySelector("#worksheet-overlay .dialog-close-btn").click(); 1');
      await sleep(200);
      const r = await E(`(async () => {
        const { docToBundle, bundleToDoc } = await import('./js/io/document.js');
        const { forExport } = await import('./js/io/formats.js');
        const P = await import('./js/io/platform.js');
        const copy = await forExport(__msm.store.doc);
        const t0 = copy.slides.flatMap((s) => s.elements).find((e) => e.type === 'table' && e.style.rules?.length);
        const w0 = copy.slides.flatMap((s) => s.elements).find((e) => e.type === 'worksheet');
        const bytes = await P.packBundle(docToBundle(copy, __msm.store.media), 'pptx');
        const back = bundleToDoc(await P.openDocumentBytes(bytes, 'x.pptx')).doc;
        const els = back.slides.flatMap((s) => s.elements);
        const t = els.find((e) => e.type === 'table' && e.style.styleId === '{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}');
        const w = els.find((e) => e.type === 'worksheet');
        return { bake: !!t0._tblBake?.[2]?.[2]?.fill, png: (w0._sheetPng || '').startsWith('iVBOR'), cached: w0._sheet?.[1]?.[4]?.v, size: bytes.length,
          t: t && { span: t.rows[0].cells[0].colSpan, b: t.rows[1].cells[1].borders?.b?.dash, dir: t.rows[1].cells[2].text.dir, bevel: t.rows[2].cells[2].bevel?.kind, rules: t.style.rules.length, bake: '_tblBake' in t },
          w: w && { f: w.cells[1][4], png: '_sheetPng' in w } };
      })()`);
      ok(r.bake && r.png && r.cached === 405 && r.size > 5000, JSON.stringify(r));
      ok(r.t && r.t.span === 2 && r.t.b === 'dash' && r.t.dir === 'vert270' && r.t.bevel === 'circle' && r.t.rules === 1 && !r.t.bake, JSON.stringify(r.t));
      ok(r.w && r.w.f === '=SUM(B2:D2)' && !r.w.png, JSON.stringify(r.w));
      noErrors();
    });

    await test('audit', 'the table sections of the Task Pane keep the pane grid (labels / controls aligned, 26 px controls, nothing clipped)', async () => {
      await newTable(3, 3);
      await E('__msm.store.select([__tt.tbl().id]); 1');
      await sleep(300);
      const a = await E(AUDIT_JS);
      ok(!a.problems.length, a.problems.slice(0, 8).join('\n'));
      const noIcon = await E('[...document.querySelectorAll("#inspector .insp-sec")].filter((sec) => ["Table Design", "Borders", "Shading & Effects", "Rows & Columns", "Cell", "Data (calculated table)"].includes(sec.querySelector("h4")?.textContent.trim())).flatMap((sec) => [...sec.querySelectorAll("button")]).filter((b) => b.offsetParent && !b.querySelector("svg") && !b.closest(".num-field") && !b.classList.contains("color-btn")).map((b) => b.title || b.textContent).slice(0, 5)');
      ok(!noIcon.length, `buttons without an icon: ${noIcon}`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
