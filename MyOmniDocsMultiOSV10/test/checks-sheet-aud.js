// The spreadsheet's formula auditing, page layout and window commands: their checks (loaded by test/checks.js,
// which passes its helpers). Each check: [group, command id, what it shows, async fn, opts?].
// Every check also runs on the desktop: form dialogs are answered in their own windows there; the in-page
// dialogs (page setup, header and footer, evaluate, error checking) stay in the page.
export default function checks(h) {
  const { app, expect, until, settle, exec, officeExec, dialogBox, press, closeOffice, DESKTOP } = h;

  const ed = () => app().activeEditor('sheet');
  const core = async (method, args) => (await h.mod('/src/platform/native.js')).core(method, args);
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const pg = () => ed().sheet.page ?? {};
  // Key order does not matter (the core sends its keys sorted).
  const norm = (v) => (Array.isArray(v) ? v.map(norm) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : v);
  const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
  // A1:A3 numbers, A4 their sum, B4 uses A4, C1 the text "42", Sheet2!A1 uses A4.
  const DATA = [['1', '10', "'42"], ['2', '20', ''], ['3', '30', ''], ['=SUM(A1:A3)', '=A4*2', '']];

  async function sheetFresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  async function answerWindow(kind, result) {
    const tauri = globalThis.__TAURI__;
    const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith(`dlg-${kind}-`)), 6000, `the ${kind} window`);
    const id = win.label.slice(`dlg-${kind}-`.length);
    await tauri.event.emitTo('main', 'dialog-result', { id, result });
    await win.destroy().catch(() => {});
    await until(async () => !(await tauri.webviewWindow.getAllWebviewWindows()).some((w) => w.label === win.label), 4000, `the ${kind} window closed`);
  }
  async function runWindow(id, kind, result) {
    const command = app().commands[id];
    expect(command && (!command.enabled || command.enabled()), `${id} is disabled`);
    const done = Promise.resolve(command.run());
    await answerWindow(kind, result);
    await done;
    await settle();
  }
  /** A command whose form dialog gets `values`. */
  const formAnswer = (id, values) => (DESKTOP ? runWindow(id, 'form', values) : officeExec(id, { values }));
  /** A command with an in-page dialog: `answer` works in it, then `button` closes it. */
  async function withDialog(id, answer, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox('office');
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', { bubbles: true }));
  };

  return [
    // ── formula auditing
    ['sheet-aud', 'sh.focusCell', 'tints the active cell\'s row and column across the sheet, and stops', async () => {
      const e = await sheetFresh([['a', 'b']]);
      pick('C3');
      await settle();
      const at = (r, c) => { const b = e.cellRect(r, c); const d = e.dpr || 1; return [...e.canvas.getContext('2d').getImageData(Math.round((b.x + b.w / 2) * d), Math.round((b.y + b.h / 2) * d), 1, 1).data].join(); };
      const [row, col, off] = [at(2, 6), at(7, 2), at(7, 6)];
      expect(await app().commands['sh.focusCell'].run() === true, 'on');
      e.draw();
      await settle();
      expect(at(2, 6) !== row && at(7, 2) !== col, () => `row and column tinted: ${row}→${at(2, 6)} ${col}→${at(7, 2)}`);
      expect(at(7, 6) === off, 'other cells as they were');
      expect(await app().commands['sh.focusCell'].run() === false, 'off');
      e.draw();
      await settle();
      expect(at(2, 6) === row, 'back as it was');
    }],
    ['sheet-aud', 'sh.traceError', 'red arrows from an error back through the cells with errors to where it began', async () => {
      const e = await sheetFresh([['1', '0', '=A1/B1'], ['5', '', '=C1+A2'], ['', '', '=C2*2']]);
      pick('C3');
      await settle();
      const out = await app().commands['sh.traceError'].run();
      await settle();
      const froms = (out ?? []).map((a) => `${a.from.r1},${a.from.c1}`).sort();
      expect(out?.length === 2 && out.every((a) => a.error), () => `two red arrows: ${JSON.stringify(out)}`);
      expect(froms.join(' ') === '0,2 1,2', () => `C2 then C1, not the good cells: ${froms}`);
      expect(e.audit.arrows.filter((a) => a.error).length === 2, 'drawn');
      pick('A1');
      expect((await app().commands['sh.traceError'].run()).length === 0, 'no error: nothing');
    }],
    ['sheet-aud', 'sh.tracePrecedents', 'draws arrows to the cells a formula reads, one level more each time', async () => {
      const e = await sheetFresh();
      pick('B4');
      await exec('sh.tracePrecedents');
      await until(() => e.audit?.arrows?.length === 1, 3000, 'one arrow');
      expect(same(e.audit.arrows[0].from, { sheet: 0, r1: 3, c1: 0, r2: 3, c2: 0 }), () => JSON.stringify(e.audit.arrows));
      // Again: the level below (A4 reads A1:A3).
      await exec('sh.tracePrecedents');
      await until(() => e.audit.arrows.length === 2, 3000, 'the second level');
      expect(e.audit.arrows.some((a) => same(a.from, { sheet: 0, r1: 0, c1: 0, r2: 2, c2: 0 })), () => JSON.stringify(e.audit.arrows));
      // An off-sheet reference ends at a sheet icon.
      await e.apply('addSheet', [{ op: 'addSheet', at: 1 }]);
      await e.apply('test', [{ op: 'set', sheet: 1, r: 0, c: 0, input: `='${e.book.sheets[0].name}'!B4+1` }]);
      e.showSheet(1);
      e.select(0, 0);
      e.audit.arrows = [];
      await exec('sh.tracePrecedents');
      await until(() => e.audit.arrows.length === 1 && e.audit.arrows[0].from.sheet === 0, 3000, 'the off-sheet arrow');
      e.draw();
      await until(() => e.audit.icons?.length === 1, 3000, 'the sheet icon');
    }],
    ['sheet-aud', 'sh.traceDependents', 'draws arrows to the formulas that use the cell', async () => {
      const e = await sheetFresh();
      pick('A1');
      await exec('sh.traceDependents');
      await until(() => e.audit?.arrows?.length === 1 && e.audit.arrows[0].to.r === 3 && e.audit.arrows[0].to.c === 0, 3000, 'A1 → A4');
      await exec('sh.traceDependents');
      await until(() => e.audit.arrows.some((a) => a.to.r === 3 && a.to.c === 1), 3000, 'A4 → B4');
    }],
    ['sheet-aud', 'sh.removeArrows', 'takes the arrows away', async () => {
      const e = await sheetFresh();
      pick('B4');
      await exec('sh.tracePrecedents');
      await until(() => e.audit?.arrows?.length, 3000, 'arrows');
      await exec('sh.removeArrows');
      expect(!e.audit.arrows.length && !app().commands['sh.removeArrows'].enabled(), 'arrows left');
    }],
    ['sheet-aud', 'sh.showFormulas', 'shows the formulas in the cells (Ctrl+`), not an undo step', async () => {
      const e = await sheetFresh();
      expect(app().commands['sh.showFormulas'].key === 'Ctrl+`', 'no Ctrl+` key');
      const undo = e.undoState.undoLabel;
      await exec('sh.showFormulas');
      await until(() => e.sheet.showFormulas === true, 3000, 'formulas shown');
      expect(app().commands['sh.showFormulas'].checked() && e.undoState.undoLabel === undo, () => `undo ${e.undoState.undoLabel}`);
      await exec('sh.showFormulas');
      await until(() => !e.sheet.showFormulas, 3000, 'values again');
    }],
    ['sheet-aud', 'sh.evaluateFormula', 'evaluates the formula a part at a time, stepping into a cell', async () => {
      await sheetFresh();
      pick('B4');
      await withDialog('sh.evaluateFormula', async (box) => {
        const u = await until(() => box.querySelector('.aud-next'), 3000, 'the underlined part');
        expect(u.textContent === 'A4', () => u.textContent);
        const into = box.querySelector('[data-aud="in"]');
        expect(!into.disabled, 'cannot step into A4');
        into.click();
        await until(() => box.querySelectorAll('.aud-level').length === 2, 3000, 'the inner level');
        expect(box.querySelector('.aud-level.current').textContent.includes('SUM(A1:A3)'), () => box.textContent);
        box.querySelector('[data-aud="out"]').click();
        await until(() => box.querySelectorAll('.aud-level').length === 1, 3000, 'back out');
        // A4*2 → 6*2 → 12, then the result.
        for (let i = 0; i < 6 && box.querySelector('.aud-next'); i += 1) { box.querySelector('[data-aud="eval"]').click(); await settle(); }
        expect(!box.querySelector('.aud-next') && box.querySelector('.aud-value').textContent.includes('12'), () => box.querySelector('.aud-value').textContent);
      });
    }],
    ['sheet-aud', 'sh.errorChecking', 'goes through the problems of the sheet and ignores one', async () => {
      const e = await sheetFresh();
      await withDialog('sh.errorChecking', async (box) => {
        await until(() => box.querySelector('.aud-err-kind').textContent, 3000, 'a problem');
        expect(/C1/.test(box.querySelector('.aud-err-cell').textContent), () => box.textContent);
        box.querySelector('[data-aud="ignore"]').click();
        await until(() => (e.sheet.ignoredErrors ?? []).length === 1, 3000, 'the ignored error');
      });
      expect(same(e.sheet.ignoredErrors[0], { r: 0, c: 2, kind: 'numberText' }), () => JSON.stringify(e.sheet.ignoredErrors));
    }],
    ['sheet-aud', 'sh.errorMarks', 'marks problem cells with a green corner, and turns the marks off', async () => {
      const e = await sheetFresh();
      e.draw();
      await until(() => e.audit?.errors?.get('0,2') === 'numberText', 3000, 'the mark on C1');
      await exec('sh.errorMarks');
      expect(!app().commands['sh.errorMarks'].checked(), 'still on');
      await exec('sh.errorMarks');
      expect(app().commands['sh.errorMarks'].checked(), 'not back on');
    }],
    ['sheet-aud', 'sh.ignoreError', 'ignores the mark of the active cell', async () => {
      const e = await sheetFresh();
      e.draw();
      await until(() => e.audit?.errors?.get('0,2'), 3000, 'the mark');
      pick('C1');
      await exec('sh.ignoreError');
      await until(() => (e.sheet.ignoredErrors ?? []).some((x) => x.r === 0 && x.c === 2), 3000, 'ignored');
      e.draw();
      await until(() => !e.audit.errors.get('0,2'), 3000, 'the mark gone');
    }],
    ['sheet-aud', 'sh.watchWindow', 'opens and closes the watch window', async () => {
      const e = await sheetFresh();
      await exec('sh.watchWindow');
      e.draw();
      await until(() => e.body.querySelector('.sheet-watch'), 3000, 'the window');
      await exec('sh.watchWindow');
      e.draw();
      await until(() => !e.body.querySelector('.sheet-watch'), 3000, 'closed');
    }],
    ['sheet-aud', 'sh.addWatch', 'watches a cell: sheet, cell, value and formula follow changes', async () => {
      const e = await sheetFresh();
      pick('A4');
      await exec('sh.addWatch');
      const row = () => e.body.querySelector('.sheet-watch tbody tr')?.textContent ?? '';
      await until(() => row().includes('A4') && row().includes('6') && row().includes('=SUM(A1:A3)'), 3000, 'the watch row');
      await put('A1', [['100']]);
      e.draw();
      await until(() => row().includes('105'), 3000, 'the new value');
    }],
    ['sheet-aud', 'sh.goToSpecial', 'selects the formulas, then the constants', async () => {
      const e = await sheetFresh();
      await formAnswer('sh.goToSpecial', { kind: 'formulas' });
      await until(() => same(e.sel.ranges, [rg('A4:B4')]), 3000, 'the formulas selected');
      pick('A1');
      await formAnswer('sh.goToSpecial', { kind: 'constants', text: false, logicals: false, errors: false });
      await until(() => same(e.sel.ranges, [rg('A1:B3')]), 3000, () => `numbers ${JSON.stringify(e.sel.ranges)}`);
    }],
    // ── page layout
    ['sheet-pg', 'sh.pageSetup', 'sets paper, orientation, margins and scaling; printing uses them', async () => {
      const e = await sheetFresh();
      await withDialog('sh.pageSetup', (box) => {
        setField(box, '[data-pg="landscape"]', '1');
        setField(box, '[data-pg="paper"]', 'A3');
        setField(box, '[data-pg="fit"]', '1');
        setField(box, '[data-pg="fitWidth"]', 1);
        setField(box, '[data-pg="fitHeight"]', 0);
        setField(box, '[data-pg="left"]', 2.54);
        setField(box, '[data-pg="gridlines"]', true);
        setField(box, '[data-pg="titleRows"]', '$1:$1');
      });
      await until(() => pg().landscape && pg().paper === 'A3', 3000, 'the setup');
      expect(pg().fit && pg().fitWidth === 1 && pg().fitHeight === 0 && Math.abs(pg().margins.left - 1) < 0.001 && pg().gridlines && same(pg().titleRows, [0, 0]), () => JSON.stringify(pg()));
      const p = await core('sheet.printHtml', { id: e.id, sheet: 0, file: 'a.xlsx' });
      expect(p.width === 420 && p.height === 297 && p.pages === 1 && p.html.includes('class="sp grid"'), () => `${p.width}×${p.height} ${p.pages}`);
    }],
    ['sheet-pg', 'sh.headerFooter', 'writes header and footer sections with codes, a different first page', async () => {
      await sheetFresh();
      await withDialog('sh.headerFooter', (box) => {
        setField(box, '[data-hf="oddHeader:0"]', 'Report');
        const center = box.querySelector('[data-hf="oddFooter:1"]');
        center.focus();
        box.querySelector('[data-hf-code="&P"]').click();
        setField(box, '[data-hfopt="differentFirst"]', true);
        setField(box, '[data-hf="firstHeader:1"]', 'Cover');
      });
      await until(() => pg().headerFooter?.oddHeader === '&LReport', 3000, () => JSON.stringify(pg().headerFooter));
      expect(pg().headerFooter.oddFooter === '&C&P' && pg().headerFooter.differentFirst && pg().headerFooter.firstHeader === '&CCover', () => JSON.stringify(pg().headerFooter));
    }],
    ['sheet-pg', 'sh.landscape', 'turns the page', async () => {
      await sheetFresh();
      await exec('sh.landscape');
      await until(() => pg().landscape === true, 3000, 'landscape');
      expect(app().commands['sh.landscape'].checked(), 'not checked');
      await exec('sh.landscape');
      await until(() => !pg().landscape, 3000, 'portrait');
    }],
    ['sheet-pg', 'sh.printAreaSet', 'makes the selection the print area', async () => {
      await sheetFresh();
      pick('A1:B4');
      await exec('sh.printAreaSet');
      await until(() => same(pg().printArea, [rg('A1:B4')]), 3000, 'the print area');
    }],
    ['sheet-pg', 'sh.printAreaAdd', 'adds the selection to the print area', async () => {
      await sheetFresh();
      pick('A1:A2');
      await exec('sh.printAreaSet');
      pick('C1:C2');
      await exec('sh.printAreaAdd');
      await until(() => same(pg().printArea, [rg('A1:A2'), rg('C1:C2')]), 3000, 'two areas');
    }],
    ['sheet-pg', 'sh.printAreaClear', 'clears the print area', async () => {
      await sheetFresh();
      pick('A1:B2');
      await exec('sh.printAreaSet');
      await until(() => pg().printArea?.length === 1, 3000, 'an area');
      await exec('sh.printAreaClear');
      await until(() => !pg().printArea?.length, 3000, 'no area');
    }],
    ['sheet-pg', 'sh.printTitles', 'repeats rows and columns on every page', async () => {
      await sheetFresh();
      await formAnswer('sh.printTitles', { rows: '$1:$2', cols: '$A:$A' });
      await until(() => same(pg().titleRows, [0, 1]) && same(pg().titleCols, [0, 0]), 3000, () => JSON.stringify(pg()));
    }],
    ['sheet-pg', 'sh.breakInsert', 'puts a manual page break above and left of the cell', async () => {
      await sheetFresh();
      pick('C3');
      await exec('sh.breakInsert');
      await until(() => same(pg().rowBreaks, [2]) && same(pg().colBreaks, [2]), 3000, () => JSON.stringify(pg()));
    }],
    ['sheet-pg', 'sh.breakRemove', 'removes the break at the cell', async () => {
      await sheetFresh();
      pick('C3');
      await exec('sh.breakInsert');
      await until(() => pg().rowBreaks?.length, 3000, 'a break');
      await exec('sh.breakRemove');
      await until(() => !pg().rowBreaks?.length && !pg().colBreaks?.length, 3000, 'no break');
    }],
    ['sheet-pg', 'sh.breaksReset', 'resets every manual break', async () => {
      await sheetFresh();
      pick('C3');
      await exec('sh.breakInsert');
      pick('A10');
      await exec('sh.breakInsert');
      await until(() => pg().rowBreaks?.length === 2, 3000, 'two breaks');
      await exec('sh.breaksReset');
      await until(() => !pg().rowBreaks?.length && !pg().colBreaks?.length, 3000, 'none');
    }],
    ['sheet-pg', 'sh.viewBreaks', 'shows the page break preview; a dragged break moves', async () => {
      const e = await sheetFresh();
      pick('A3');
      await exec('sh.breakInsert');
      await exec('sh.viewBreaks');
      await until(() => e.pg?.layout?.pages?.length === 2, 3000, 'two pages');
      expect(app().commands['sh.viewBreaks'].checked(), 'not checked');
      // Drag the break at row 3 down to row 4.
      const g = e.geo;
      const y = e.toView(0, g.y(2), 2, null).y;
      const x = e.toView(g.x(0) + 20, 0, null, 0).x;
      const rect = e.body.getBoundingClientRect();
      const at = (yy) => ({ clientX: rect.left + x, clientY: rect.top + yy, bubbles: true, button: 0, buttons: 1, pointerId: 1 });
      e.scroller.dispatchEvent(new PointerEvent('pointerdown', at(y)));
      dispatchEvent(new PointerEvent('pointermove', at(y + g.h(2) + 2)));
      dispatchEvent(new PointerEvent('pointerup', at(y + g.h(2) + 2)));
      await until(() => same(pg().rowBreaks, [3]), 3000, () => `breaks ${JSON.stringify(pg().rowBreaks)}`);
    }],
    ['sheet-pg', 'sh.viewLayout', 'shows the printed pages with rulers and headers to type in', async () => {
      const e = await sheetFresh();
      await exec('sh.viewLayout');
      const frame = await until(() => e.body.querySelector('.sheet-pagelayout iframe'), 3000, 'the page view');
      const doc = await until(() => frame.contentDocument?.querySelector('.pl-page .pl-ruler-h') && frame.contentDocument, 4000, 'the rulers');
      const head = doc.querySelector('.pl-head [data-sec="1"]');
      expect(head, 'no header field');
      head.focus();
      head.textContent = 'Title &P';
      head.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await until(() => pg().headerFooter?.oddHeader === '&CTitle &P', 3000, () => JSON.stringify(pg().headerFooter));
    }],
    ['sheet-pg', 'sh.viewNormal', 'goes back to the normal view', async () => {
      const e = await sheetFresh();
      await exec('sh.viewLayout');
      await until(() => e.body.querySelector('.sheet-pagelayout'), 3000, 'the page view');
      await exec('sh.viewNormal');
      e.draw();
      await until(() => !e.body.querySelector('.sheet-pagelayout') && !e.pageView, 3000, 'normal');
      expect(app().commands['sh.viewNormal'].checked(), 'not checked');
    }],
    // ── windows
    ['sheet-pg', 'sh.split', 'splits the window into four panes that scroll on their own', async () => {
      const e = await sheetFresh();
      pick('A1');
      await exec('sh.split');
      expect(e.split && e.split.x > 0 && e.split.y > 0, () => JSON.stringify(e.split));
      // The wheel over the top-left pane scrolls it alone.
      const before = e.scroller.scrollTop;
      const rect = e.body.getBoundingClientRect();
      e.scroller.dispatchEvent(new WheelEvent('wheel', { clientX: rect.left + e.hw + 5, clientY: rect.top + e.hh + 5, deltaY: 100, bubbles: true, cancelable: true }));
      expect(e.split.sy === 100 && e.scroller.scrollTop === before, () => `sy ${e.split.sy} main ${e.scroller.scrollTop}/${before}`);
      // A click in the top pane picks the cell shown there.
      const hit = e.hit(e.hw + 5, e.hh + 5);
      expect(hit.r === e.geo.rowAt(100), () => JSON.stringify(hit));
      await exec('sh.split');
      expect(!e.split, 'still split');
    }],
    ['sheet-pg', 'sh.newWindow', 'opens a second view of the workbook that follows changes', async () => {
      const first = await sheetFresh();
      await exec('sh.newWindow');
      const second = await until(() => (ed() !== first ? ed() : null), 4000, 'the second view');
      expect(second.id === first.id && first.views().includes(second), 'not the same workbook');
      await second.apply('test', [{ op: 'set', sheet: 0, r: 0, c: 0, input: '7' }]);
      expect(first.cell(3, 0)?.d === '12', () => `A4 in the first view: ${first.cell(3, 0)?.d}`);
      // Closing the second view keeps the workbook open for the first.
      const doc = app().state.docs.find((d) => d.editor === second);
      second.dirty = false;
      await app().closeDocument(doc);
      await settle();
      const back = await core('sheet.snapshot', { id: first.id });
      expect(back?.id === first.id, 'the workbook was closed');
    }],
  ];
}
