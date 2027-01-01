// The spreadsheet's sheets from right to left, surface charts, chart sheets, pointing at cells from a window, parts of a
// text in their own size while typed, files put together and refreshed, recorded looks, macros and deleted sheets
// (loaded by test/checks.js, which passes its helpers). Each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, sleep, expect, until, settle, exec, officeExec, dialogBox, press, closeOffice, WEB } = h;

  const ed = () => app().activeEditor('sheet');
  const core = async (method, args) => (await h.mod('/src/platform/native.js')).core(method, args);
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const name = (g) => { const one = (r, c) => `${String.fromCharCode(65 + c)}${r + 1}`; return g.r1 === g.r2 && g.c1 === g.c2 ? one(g.r1, g.c1) : `${one(g.r1, g.c1)}:${one(g.r2, g.c2)}`; };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const picked = () => ed().sel.ranges.map(name).join(',');
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  const DATA = [['Name', 'Qty', 'Price'], ['Apple', '3', '1.5'], ['Banana', '5', '0.5'], ['Cherry', '2', '4']];
  async function fresh(rows = DATA) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** The workbook written to a file of `format` and read back. */
  async function reread(format) {
    const file = await core('sheet.save', { id: ed().id, format });
    const book = await core('sheet.open', { name: `x.${format}`, data: file });
    await core('sheet.close', { id: book.id });
    return book;
  }
  async function withDialog(id, answer, button = 'ok') {
    const done = typeof id === 'function' ? id() : exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' || ['checkbox', 'color'].includes(el.type) ? 'change' : 'input', { bubbles: true }));
  };
  const key = (k, more = {}) => ed().input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more }));
  const typeIn = (text) => { const e = ed(); e.beginEdit('edit', text); e.input.focus(); return e; };
  /** Presses at `from`, moves over `to`, lets go (viewport pixels of the grid). */
  async function drag(from, to, more = {}) {
    const e = ed();
    const box = e.scroller.getBoundingClientRect();
    const ev = (type, p) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: box.left + e.fromLeft(p.x), clientY: box.top + p.y, button: more.button ?? 0, buttons: 1, pointerId: 1, ...more });
    e.scroller.dispatchEvent(ev('pointerdown', from));
    dispatchEvent(ev('pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }));
    dispatchEvent(ev('pointermove', to));
    dispatchEvent(ev('pointerup', to));
    await settle();
    await sleep(150);
  }
  const middle = (ref) => { const b = ed().boxOf(rg(ref)); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };

  /** Whether a right click on the active cell offers the command. */
  async function offered(id) {
    const e = ed();
    const at = middle(name(e.sel.ranges[0]).split(':')[0]);
    const box = e.scroller.getBoundingClientRect();
    e.scroller.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: box.left + e.fromLeft(at.x), clientY: box.top + at.y }));
    const label = (await h.mod('/src/i18n.js')).t(app().commands[id].label);
    const menu = await until(() => document.querySelector('.popup-menu'), 3000, 'the menu');
    const there = [...menu.querySelectorAll('button')].some((b) => [b.title, b.getAttribute('aria-label'), b.textContent].some((x) => (x ?? '').includes(label)));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    return there;
  }
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const addChart = async (type) => {
    const id = `c_${type}`;
    await ed().apply('chart', [{ op: 'chart', sheet: ed().sheetIndex, id, chart: { id, type, data: 'A1:C4', headers: true, legend: 'right', title: type, x: 260, y: 10, w: 420, h: 280 } }]);
    return until(() => document.querySelector(`.sheet-objects [data-object="${id}"] svg, [data-id="${id}"] svg, .sheet-chart svg`), 4000, `the chart ${type}`);
  };
  let problems = null;
  /** Rows and columns of the open window line up, in both languages. */
  async function aligned(box, what) {
    problems ??= (await import(h.partUrl('align.js'))).alignmentProblems;
    await settle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const list = problems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] });
    expect(!list.length, () => `${what}: ${list.join(' | ')}`);
  }
  async function bothLanguages(run) {
    const { language } = app().state.settings;
    try { for (const l of ['ko', 'en']) { app().updateSettings({ language: l }, { quiet: true }); await settle(); await run(l); } } finally { app().updateSettings({ language }, { quiet: true }); await settle(); }
  }

  return [
    ['sheet nxt', 'sh.sheetRtl', 'the sheet from the right: cells, headings, pointer, keys, scrolling, objects, print and files', async () => {
      const e = await fresh();
      const x = (ref) => { const b = e.boxOf(rg(ref)); return e.fromLeft(b.x, b.w); };
      // The row headings: a band of another colour than the cells, at the side the sheet begins.
      const colour = (px) => { const c = e.el.querySelector('canvas'); const k = c.width / c.clientWidth; return [...c.getContext('2d').getImageData(Math.round(px * k), Math.round((middle('A6').y + 6) * k), 1, 1).data.slice(0, 3)].join(); };
      const head = colour(3);
      expect(x('B2') > x('A2'), 'it began from the right already');
      await exec('sh.sheetRtl');
      await settle();
      expect(e.rtl && app().commands['sh.sheetRtl'].checked() && x('A2') > x('B2') && x('A2') > e.viewW / 2, () => `${x('A2')} ${x('B2')} of ${e.viewW}`);
      expect(colour(e.viewW - 3) === head && colour(3) !== head, () => `the headings: ${head}, left ${colour(3)}, right ${colour(e.viewW - 3)}`);
      // The pointer finds the cells, a drag goes over them, a header takes its column.
      await drag(middle('B2'), middle('C4'));
      expect(picked() === 'B2:C4', picked());
      const a1 = middle('A1');
      await drag({ x: 10, y: middle('A3').y }, { x: 10, y: middle('A3').y });
      expect(e.sel.ranges[0].r1 === 2, () => JSON.stringify(e.sel.ranges));
      await drag({ x: middle('B1').x, y: a1.y - e.boxOf(rg('A1')).h }, { x: middle('B1').x, y: a1.y - e.boxOf(rg('A1')).h });
      expect(e.sel.ranges[0].c1 === 1 && e.sel.ranges[0].c2 === 1 && e.sel.ranges[0].r2 > 1000, () => JSON.stringify(e.sel.ranges));
      // The arrow to the left goes to the next column.
      pick('B2'); e.input.focus(); key('ArrowLeft'); await settle();
      expect(picked() === 'C2', picked());
      // Scrolling away from the right edge.
      const before = x('C2');
      e.scrollX += 80; e.draw(); await settle();
      expect(Math.abs(x('C2') - before - 80) < 2, () => `${before} → ${x('C2')}`);
      e.scrollX = 0; e.draw();
      const html = await core('sheet.printHtml', { id: e.id, sheet: 0, file: 'a.xlsx' });
      expect(JSON.stringify(html).includes('dir=\\"rtl\\"'), 'printed from the left');
      for (const f of ['xlsx', 'xls', 'ods']) expect((await reread(f)).sheets[0].view?.rtl === true, f);
      await exec('sh.sheetRtl');
      expect(!e.rtl && x('B2') > x('A2'), 'it does not go back');
    }],
    ['sheet nxt', 'sh.chart', 'surfaces: a plane of the values in space and from above, filled or as wires', async () => {
      await fresh([['', 'a', 'b'], ['1', '2', '25'], ['2', '14', '39'], ['3', '31', '3']]);
      const seen = new Set();
      for (const type of ['surface', 'surfaceWire', 'contour', 'contourWire']) {
        const svg = await addChart(type);
        seen.add(svg.innerHTML);
        expect(svg.querySelectorAll('path, polygon, line, polyline').length > 3, `${type}: ${svg.innerHTML.slice(0, 200)}`);
        for (const f of ['xlsx', 'xls', 'ods']) expect((await reread(f)).sheets[0].charts[0].type === type, `${f} ${type}`);
        await ed().apply('chart', [{ op: 'chart', sheet: 0, id: `c_${type}`, chart: null }]);
      }
      expect(seen.size === 4, 'two kinds look the same');
    }],
    ['sheet nxt', 'sh.chartSheet', 'a chart on a sheet of its own: one chart, no cells, kept in .xlsx, .xls and .ods', async () => {
      const e = await fresh();
      pick('A1:C4');
      await bothLanguages(async (l) => { await withDialog('sh.chartSheet', (box) => aligned(box, `${l} chart sheet`), 'cancel'); });
      await withDialog('sh.chartSheet', () => {});
      await until(() => e.book.sheets.length === 2 && e.chartSheet, 4000, 'the chart sheet');
      const svg = await until(() => e.el.querySelector('.sheet-chart svg'), 3000, 'its chart');
      expect(svg.getBoundingClientRect().width > e.viewW * 0.5, 'the chart does not fill the sheet');
      expect(document.querySelector('.sheet-tab.of-chart'), 'no mark on its tab');
      expect(!(await e.apply('x', [{ op: 'set', sheet: 1, r: 0, c: 0, input: '1' }])) && !e.cells[1].size, 'a cell went in');
      for (const f of ['xlsx', 'xls', 'ods']) { const b = await reread(f); expect(b.sheets[1]?.view?.chart && b.sheets[1].charts.length === 1 && b.sheets[1].charts[0].data.includes('!'), () => `${f}: ${JSON.stringify(b.sheets[1]?.view)}`); }
    }],
    ['sheet nxt', 'sh.functionArgs', 'a press on the sheet, another sheet too, writes the reference into the field', async () => {
      const e = await fresh();
      await e.apply('s', [{ op: 'addSheet', name: 'Two', at: 1 }]);
      await e.apply('s', [{ op: 'setMany', sheet: 1, r: 0, c: 0, rows: [['8'], ['9']] }]);
      e.showSheet(0);
      pick('E1'); typeIn('=SUM('); e.input.setSelectionRange(5, 5);
      await bothLanguages(async (l) => {
        if (l === 'en') return;
        await withDialog('sh.functionArgs', async (box) => {
          await aligned(box, `${l} arguments`);
          const at = (i) => box.querySelector(`[data-fa="${i}"]`);
          at(0).focus();
          await drag(middle('B2'), middle('B4'));
          expect(at(0).value === 'B2:B4', () => `the field says ${at(0).value}`);
          // Pointing again at once replaces it.
          await drag(middle('C2'), middle('C3'));
          expect(at(0).value === 'C2:C3', () => `then ${at(0).value}`);
          // The window folds to the one field; Enter opens it again.
          box.querySelector('[data-fa-pick="1"]').click();
          await settle();
          expect(document.querySelector('.fa-folded') && at(0).getBoundingClientRect().height === 0, 'it is not folded');
          press(box, 'ok'); await settle();
          expect(!document.querySelector('.fa-folded') && document.querySelector('.fa-dialog'), 'the window closed or stayed folded');
          at(1).focus();
          e.showSheet(1); await settle();
          await drag(middle('A1'), middle('A2'));
          expect(at(1).value === 'Two!A1:A2', () => `the second says ${at(1).value}`);
          await until(() => box.querySelector('output[data-fa="result"]').textContent.includes('19'), 3000, 'the result');
        });
      });
      expect(e.sheetIndex === 0, 'the other sheet stayed');
      expect(e.input.value === '=SUM(C2:C3,Two!A1:A2)', e.input.value);
      await e.commitEdit(1, 0);
      expect(d('E1') === '19', d('E1'));
      pick('E1');
      expect(await offered('sh.functionArgs'), 'a cell with a formula does not offer its arguments');
    }, { inPage: true }],
    ['sheet nxt', 'sh.fontGrow', 'a part of a typed text shows its size and font at once; the caret and the pointer follow the letters', async () => {
      const e = await fresh([['small BIG end']]);
      pick('A1'); e.beginEdit('edit'); e.input.focus();
      const view = document.querySelector('.sheet-rich-view');
      const low = e.input.offsetHeight;
      e.input.setSelectionRange(6, 9);
      await e.styleSelection('style', { size: 28, font: 'Georgia' });
      await settle();
      const spans = [...view.querySelectorAll('span')];
      const big = spans.find((s) => s.textContent === 'BIG');
      expect(big && getComputedStyle(big).fontFamily.includes('Georgia') && parseFloat(getComputedStyle(big).fontSize) > 30, () => view.innerHTML);
      await until(() => e.input.offsetHeight > low + 8, 3000, 'the field to grow');
      expect(view.querySelector('.rich-sel'), 'the selection is not shown');
      const b = big.getBoundingClientRect();
      const s = view.querySelector('.rich-sel').getBoundingClientRect();
      expect(Math.abs(s.left - b.left) < 3 && Math.abs(s.right - b.right) < 3, () => `selection ${s.left}–${s.right}, letters ${b.left}–${b.right}`);
      // A press between the B and the I puts the caret there.
      e.input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: b.left + b.width * 0.36, clientY: b.top + b.height / 2 }));
      dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      expect(e.input.selectionStart === 7 && view.querySelector('.rich-caret'), () => `the caret is at ${e.input.selectionStart}`);
      // What is typed there is as large; a look given to the caret is for what comes next.
      const type = (text) => { const at = e.input.selectionStart; e.input.setRangeText(text, at, at, 'end'); e.input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text })); };
      type('x');
      expect([...view.querySelectorAll('span')].some((x) => x.textContent === 'BxIG'), () => view.innerHTML);
      e.input.setSelectionRange(14, 14);
      await e.styleSelection('style', { bold: true }); type('!');
      await e.commitEdit(1, 0);
      const c = cell('A1');
      expect(d('A1') === 'small BxIG end!' && c.rich?.some((r) => r.at === 6 && r.size === 28) && c.rich.some((r) => r.at === 14 && r.bold), () => JSON.stringify(c));
    }],
    ['sheet nxt', 'sh.evaluateFormula', 'CELL("filename") tells the file once there is one', async () => {
      const e = await fresh([['=CELL("filename",A1)']]);
      expect(d('A1') === '', d('A1'));
      await e.fileIs('C:\\work\\plan.xlsx');
      expect(d('A1') === `C:\\work\\[plan.xlsx]${e.sheet.name}`, d('A1'));
      // The app tells it, too, for the document it shows.
      const doc = app().activeDoc();
      const { path } = doc;
      doc.path = 'C:/work/other.xlsx';
      app().renderAll?.();
      await until(() => d('A1').includes('[other.xlsx]'), 3000, 'the new name').catch((err) => { if (app().renderAll) throw err; });
      doc.path = path;
    }],
    ['sheet nxt', 'sh.importFiles', 'the files are remembered; refreshing reads them again with the same choices', async () => {
      const e = await fresh(null);
      globalThis.__miscFiles = [{ name: 'a.csv', data: b64('Name,Qty\nApple,3\nPear,1\n') }, { name: 'b.csv', data: b64('Qty,Name\n5,Fig\n') }];
      await withDialog('sh.importFiles', (box) => { box.querySelector('[data-mf="dest"]').value = 'A1'; });
      await until(() => d('B4') === 'Fig', 3000, 'the rows');
      expect(e.sheet.queries?.[0]?.kind === 'files' && e.sheet.queries[0].options.files.length === 2, () => JSON.stringify(e.sheet.queries));
      globalThis.__miscFiles = [{ name: 'a.csv', data: b64('Name,Qty\nApple,9\n') }, { name: 'b.csv', data: b64('Qty,Name\n6,Fig\n') }];
      pick('B2');
      expect(await offered('sh.refreshData'), 'no refresh in the menu of its cells');
      await exec('sh.refreshData');
      await until(() => d('C2') === '9' && d('B3') === 'Fig' && d('C3') === '6' && d('B4') === '', 3000, 'the new rows');
      for (const f of ['xlsx', 'ods']) expect((await reread(f)).sheets[0].queries?.[0]?.options?.files?.length === 2, f);
    }, { inPage: true }],
    ['sheet nxt', 'sh.changeList', 'looks, macros and a deleted sheet are noted; rejecting brings the look and the sheet back', async () => {
      const e = await fresh();
      await e.apply('s', [{ op: 'addSheet', name: 'Data', at: 1 }, { op: 'setMany', sheet: 1, r: 0, c: 0, rows: [['5']] }, { op: 'set', sheet: 0, r: 5, c: 0, input: '=Data!A1*2' }]);
      e.showSheet(0);
      await exec('sh.trackChanges');
      pick('A1:B2');
      await e.styleSelection('style', { bold: true, fill: '#ffff00' });
      await e.apply('d', [{ op: 'deleteSheet', sheet: 1 }]);
      await (await h.mod('/src/sheet/changes.js')).noteMacros(e, [{ name: 'Module1', what: 'changed' }]);
      const l = () => e.book.sheets[0].bookMisc.changes.list;
      expect(l().map((x) => x.kind).join() === 'format,deleteSheet,macro' && l()[0].n === 4 && l()[0].new === 'fill,font', () => JSON.stringify(l()).slice(0, 400));
      await bothLanguages(async (lang) => {
        await withDialog('sh.changeList', async (box) => {
          await aligned(box, `${lang} list of changes`);
          const say = box.querySelector('.tc-list').textContent;
          expect(say.includes('Module1') && say.includes('A1:B2'), say);
          expect(box.querySelector('[data-tc="reject:3"]').disabled && !box.querySelector('[data-tc="reject:2"]').disabled, 'the buttons');
        });
      });
      await withDialog('sh.changeList', async (box) => {
        box.querySelector('[data-tc="rejectAll"]').click();
        await until(() => e.book.sheets.length === 2, 4000, 'the sheet');
      });
      expect(e.book.sheets[1].name === 'Data' && d('A6') === '10', () => `${e.book.sheets[1].name} ${d('A6')}`);
      expect(!e.style(cell('A1')).bold && !e.style(cell('A1')).fill, () => JSON.stringify(e.style(cell('A1'))));
    }],
    ['sheet nxt', 'sh.changeList', 'moved cells, notes and names that another program recorded are told in words', async () => {
      const e = await fresh();
      await exec('sh.trackChanges');
      await e.apply('a', [{ op: 'set', sheet: 0, r: 0, c: 0, input: 'x' }]);
      const kept = e.book.sheets[0].bookMisc.changes;
      const base = { ...kept.list[0], old: '', new: '' };
      const list = [{ ...base, id: 11, kind: 'moveCells', r: 4, c: 1, old: 'A1:B2', new: 'B5:C6' }, { ...base, id: 12, kind: 'note', old: 'delete', r: 1, c: 1 }, { ...base, id: 13, kind: 'name', sheet: '', name: 'Rate', new: '=A1' }, { ...base, id: 14, kind: 'format', old: 'A1:B1', new: 'font', n: 2 }];
      e.book.sheets[0].bookMisc.changes = { ...kept, list };
      try {
        await bothLanguages(async (lang) => {
          await withDialog('sh.changeList', async (box) => {
            await aligned(box, `${lang} changes of other programs`);
            const say = box.querySelector('.tc-list').textContent;
            expect(say.includes('A1:B2 → B5:C6') && say.includes('Rate') && say.includes('A1:B1') && !say.includes('sheet.tc.'), say);
            const off = (id) => box.querySelector(`[data-tc="reject:${id}"]`).disabled;
            expect(!off(11) && off(12) && !off(13) && off(14), 'the buttons');
          });
        });
      } finally { e.book.sheets[0].bookMisc.changes = kept; }
    }],
    ['sheet nxt', 'sh.refreshData', 'a query of another program: kept, told about, not run', async () => {
      const e = await fresh();
      await e.apply('q', [{ op: 'query', sheet: 0, id: 'q7', query: { id: 'q7', name: 'Sales', kind: 'mashup', source: 'Sales', options: { mashup: 'Sales' }, r: 0, c: 0, rows: 2, cols: 2 } }]);
      const before = d('B2');
      pick('A1');
      await exec('sh.refreshData');
      const { t } = await h.mod('/src/i18n.js');
      await until(() => document.body.textContent.includes(t('sheet.misc.formulaQuery')), 4000, 'the notice');
      expect(d('B2') === before, d('B2'));
      expect((await reread('xlsx')).sheets[0].queries?.[0]?.kind === 'mashup', 'the query after saving');
    }],
    ['sheet nxt', 'sh.picture', 'an SVG picture goes into .xls with a plain version and comes back as it was', async () => {
      const e = await fresh();
      const src = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#c00"/></svg>')}`;
      await e.apply('p', [{ op: 'image', sheet: 0, id: 'p7', image: { id: 'p7', x: 200, y: 40, w: 80, h: 40, src } }]);
      const plain = await e.plainPictures();
      expect(plain.length === 1 && plain[0].id === 'p7' && plain[0].src.startsWith('data:image/png;base64,'), () => JSON.stringify(plain).slice(0, 200));
      expect((await reread('xls')).sheets[0].images.some((i) => i.src === src), 'the picture after saving');
    }],
    ['sheet nxt', 'sh.object', 'a file on the sheet: drawn with its name, kept in every format, opened by a double click', async () => {
      const e = await fresh();
      await exec('sh.object', { values: { name: 'numbers.csv', data: b64('a,b\n1,2\n') } });
      await e.shapes.settled();
      const o = e.sheet.shapes[0];
      expect(o?.type === 'object' && o.file === 'numbers.csv', () => JSON.stringify(o));
      const node = e.shapes.el.querySelector(`.sp-object[data-id="${o.id}"]`);
      expect(node?.textContent.includes('numbers.csv'), 'it is not drawn');
      for (const format of ['xlsx', 'xlsb', 'xls', 'ods', 'json']) {
        const q = (await reread(format)).sheets[0].shapes?.find((x) => x.type === 'object');
        expect(q?.file === 'numbers.csv' && atob(q.src.split(',')[1]) === 'a,b\n1,2\n' && !q.media?.poster, () => `${format}: ${JSON.stringify(q)}`);
      }
      const before = app().state.docs.length;
      const box = node.getBoundingClientRect();
      e.shapes.el.querySelector(`.sp-object[data-id="${o.id}"]`).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 }));
      await until(() => app().state.docs.length > before, 5000, 'the file opened');
      expect(d('B2') === '2', () => d('B2'));
      await closeOffice('sheet');
    }],
    ['sheet nxt', 'sh.openObject', 'opens a file of the sheet in its own tab; a file of no known kind goes to the save window', async () => {
      const e = await fresh();
      await exec('sh.object', { values: { name: 'numbers.csv', data: b64('a,b\n1,2\n') } });
      await e.shapes.settled();
      const before = app().state.docs.length;
      await exec('sh.openObject');
      await until(() => app().state.docs.length > before && d('B2') === '2', 5000, 'the file opened');
      await closeOffice('sheet');
      const f = await fresh();
      expect(!app().commands['sh.openObject'].enabled(), 'it is offered without an object');
      await exec('sh.object', { values: { name: 'note.zip', data: b64('hello') } });
      await f.shapes.settled();
      const s = h.fakeSave();
      try { await exec('sh.openObject'); expect(s.saved[0]?.name === 'note.zip', () => JSON.stringify(s.saved)); } finally { s.restore(); }
    }, WEB],
    ['sheet nxt', 'sh.saveObject', 'the menu of a file on the sheet opens it and writes it out again', async () => {
      const e = await fresh();
      await exec('sh.object', { values: { name: 'note.zip', data: b64('hello') } });
      await e.shapes.settled();
      const node = e.shapes.el.querySelector('.sp-object'); const box = node.getBoundingClientRect();
      node.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 5, clientY: box.top + 5 }));
      const { t } = await h.mod('/src/i18n.js');
      const menu = await until(() => [...document.querySelectorAll('[role="menu"], .menu, .context-menu')].find((m) => m.innerHTML.includes(t('slide.openObject'))), 3000, 'the menu of the object');
      expect(menu.innerHTML.includes(t('slide.saveObject').replace(/…$/, '')), 'no way to save it');
      key('Escape'); dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const s = h.fakeSave();
      try { await exec('sh.saveObject'); expect(s.saved[0]?.name === 'note.zip' && new TextDecoder().decode(s.bytes(s.saved[0])) === 'hello', () => JSON.stringify(s.saved)); } finally { s.restore(); }
    }, WEB],
    ['sheet nxt', 'sh.encryptBook', 'an .xls workbook is saved with a password, with a word about its weaker lock', async () => {
      await fresh([['hidden']]);
      const { LOCKABLE, WEAK_LOCK, lock } = await h.mod('/src/office/lock.js');
      expect(LOCKABLE.includes('xls') && WEAK_LOCK.includes('xls'), 'the save window does not offer it');
      const plain = await core('sheet.save', { id: ed().id, format: 'xls' });
      const locked = await lock(plain, 'c3', 'xls');
      expect(locked !== plain && !atob(locked).includes('hidden'), 'the text can still be read');
      const wrong = await core('pkg.unlock', { data: locked, password: 'x' }).then(() => '', (error) => String(error?.message ?? error));
      expect(/PASSWORD_WRONG/.test(wrong), wrong);
      const book = await core('sheet.open', { name: 'x.xls', data: await core('pkg.unlock', { data: locked, password: 'c3' }) });
      await core('sheet.close', { id: book.id });
      expect(JSON.stringify(book.sheets[0]).includes('hidden'), 'the workbook is not back');
    }],
    ['sheet nxt', 'sh.encryptBook', 'the windows for headers and for the solver line up in both languages', async () => {
      await fresh();
      await bothLanguages(async (l) => {
        await withDialog('sh.headerFooter', (box) => aligned(box, `${l} header and footer`), 'cancel');
        await withDialog('sh.solver', async (box) => { box.querySelector('[data-ana-add]').click(); await aligned(box, `${l} solver`); }, 'cancel');
      });
    }],
    ['sheet nxt', 'sh.chartMove', 'to another sheet, and to a chart sheet and back', async () => {
      const e = await fresh();
      await addChart('column');
      e.selectObject({ kind: 'chart', id: 'c_column' });
      await bothLanguages(async (l) => { await withDialog('sh.chartMove', (box) => aligned(box, `${l} move chart`), 'cancel'); });
      await withDialog('sh.chartMove', () => {});
      await until(() => e.chartSheet, 4000, 'the chart sheet');
      await withDialog('sh.chartMove', (box) => { const s = box.querySelector('select'); if (s) { s.value = [...s.options].find((o) => o.textContent === e.book.sheets[0].name)?.value ?? s.value; s.dispatchEvent(new Event('change', { bubbles: true })); } const r = box.querySelector('input[type="radio"][value="existing"]'); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } });
      await until(() => e.book.sheets.length === 1 && e.book.sheets[0].charts.length === 1, 4000, 'the chart back on the sheet');
    }],
  ];
}
