// The word processor's table tools (src/tabletools.js): styles, formulas, series, sizes, splitting and
// joining, borders, cell and table options, sorting — in the editor, in files and on the PDF's pages.
// Loaded by test/checks.js (see checks-word.js for the form of a check).
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, setDoc, caretAt, reimport, WEB } = h;
  const tools = () => app().objects;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const $$ = (s) => [...body().querySelectorAll(s)];
  const native = () => mod('/src/platform/native.js');
  async function page(html) { await exec('new'); return setDoc(html); }
  const row = (cells, tag = 'td') => `<tr>${cells.map((c) => `<${tag}><p>${c || '<br>'}</p></${tag}>`).join('')}</tr>`;
  const table = (rows, { header = true, attrs = '' } = {}) => `<p>before</p><table class="grid" data-borders="grid" ${attrs}><tbody>${rows.map((r, i) => row(r, header && i === 0 ? 'th' : 'td')).join('')}</tbody></table><p>after</p>`;
  const cell = (r, c, t = $('table')) => t.rows[r].cells[c];
  const at = (r, c) => caretAt(cell(r, c).querySelector('p') ?? cell(r, c), 0);
  const textOf = (el) => el.textContent.replace(/\u200b/g, '').trim();
  const grid = (t = $('table')) => [...t.rows].map((r) => [...r.cells].map(textOf));
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  function choose(a, b) { at(...a); v().chooseCells($('table'), cell(...a), cell(...b)); }
  async function model() { return app().modelOf(app().activeDoc()); }
  async function exported(format) { const n = await native(); return n.fromBase64(await n.core('export', { doc: await model(), format })); }
  async function roundTrip(format) { return JSON.parse(await reimport(`x.${format}`, await exported(format))); }
  const tableOf = (m) => m.blocks.find((b) => b.type === 'table' || b.rows) ?? Object.values(m.blocks.find((b) => b.table) ?? {})[0];
  const undoBack = async (before) => { await exec('undo'); expect($('table')?.outerHTML.replace(/ contenteditable="[^"]*"/g, '') === before, 'undo brings the table back'); };
  const html = () => $('table').outerHTML.replace(/ contenteditable="[^"]*"/g, '');
  const SALES = [['Item', 'Count', 'Price'], ['Pen', '3', '1,200'], ['Book', '2', '8,500'], ['Total', '', '']];

  return [
    // ── styles
    ['table', 'tableStyles', 'the gallery shows every design; a chosen one colours the cells and its parts switch on and off', async () => {
      await page(table(SALES));
      at(1, 0);
      const done = exec('tableStyles');
      const box = await dialogBox('tablestyles');
      expect(box.querySelectorAll('[data-style-id]').length === 64, () => `${box.querySelectorAll('[data-style-id]').length} designs`);
      box.querySelector('[data-filter="green"]').click();
      expect(box.querySelectorAll('[data-style-id]').length === 8, 'eight forms in one colour');
      const sample = box.querySelector('[data-style-id="band-green"] tr:first-child td');
      expect(getComputedStyle(sample).backgroundColor === 'rgb(76, 140, 52)', () => `the sample shows its header: ${getComputedStyle(sample).backgroundColor}`);
      box.querySelector('[data-style-id="band-green"]').click();
      box.querySelector('[data-part="t"]').click();
      await press(box, 'ok');
      await done;
      await settle();
      const fill = (r, c) => getComputedStyle(cell(r, c)).backgroundColor;
      same([fill(0, 1), fill(1, 1), fill(2, 1), fill(3, 1)], ['rgb(76, 140, 52)', 'rgb(237, 246, 232)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'], 'header, band, plain, total');
      expect(getComputedStyle(cell(0, 0)).color === 'rgb(255, 255, 255)', 'white letters in the header');
      expect(getComputedStyle(cell(3, 0)).borderTopStyle === 'double', 'the total has a double line');
      const before = html();
      tools().toggleLook('h');
      await settle();
      same([fill(0, 1), fill(1, 1)], ['rgb(237, 246, 232)', 'rgba(0, 0, 0, 0)'], 'without a header the bands begin at the first row');
      await undoBack(before);
      // In files: a real style in .docx and .odocx, the colours in the cells elsewhere.
      for (const format of ['docx', 'odocx']) {
        const t = tableOf(await roundTrip(format));
        same([t.style, [...(t.x?.look ?? '')].sort().join('')], ['band-green', 'bht'], format);
      }
      for (const format of ['odt', 'hwpx', 'rtf']) {
        const t = tableOf(await roundTrip(format));
        expect(t.style === 'band-green' || t.rows[0].cells[0].shading === '#4c8c34', () => `${format}: ${t.style} ${t.rows[0].cells[0].shading}`);
      }
    }, WEB],

    // ── formulas
    ['table', 'tableFormula', 'the dialog offers the sum above and puts the result in; errors are told; files keep the formula', async () => {
      await page(table([['Item', 'Count', 'Price'], ['Pen', '3', '1,200'], ['Book', '2', '8,500'], ['Total', '', '']]));
      at(3, 2);
      const done = exec('tableFormula');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="formula"]').value === '=SUM(ABOVE)', 'the usual formula');
      box.querySelector('[data-field="format"]').value = '#,##0';
      await press(box, 'ok');
      await done;
      expect(textOf(cell(3, 2)) === '9,700', () => textOf(cell(3, 2)));
      at(3, 1);
      await tools().tableFormula({ formula: 'B2*C2+B3*C3', format: '₩#,##0' });
      expect(textOf(cell(3, 1)) === '₩20,600', () => textOf(cell(3, 1)));
      expect((await tools().tableFormula({ formula: '=1/0', format: '' })).error === 'div', 'a division by zero is told');
      await tools().tableFormula({ formula: '=AVERAGE(B2:B3)', format: '0.0' });
      expect(textOf(cell(3, 1)) === '2.5', () => textOf(cell(3, 1)));
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) {
        const t = tableOf(await roundTrip(format));
        const text = JSON.stringify(t.rows[3].cells);
        expect(/calc:9,700\|#,##0\|=SUM\(ABOVE\)/i.test(text) && /calc:2\.5\|0\.0\|=AVERAGE\(B2:B3\)/i.test(text), () => `${format}: ${text}`);
      }
    }, WEB],
    ['table', 'tableRecalc', 'changed numbers count after a recalculation, through cells that need one another', async () => {
      await page(table([['A', 'B'], ['1', '2'], ['3', '4']], { header: false }));
      at(2, 1);
      await tools().tableFormula({ formula: '=A1*10', format: '' }).catch(() => {});
      cell(1, 1).querySelector('p').textContent = '7';
      at(2, 0);
      await tools().tableFormula({ formula: '=SUM(B2:B3)+A2', format: '' });
      const first = textOf(cell(2, 0));
      expect(first === '8', () => `7 + 0 + 1 = ${first}`);
      cell(0, 0).querySelector('p').textContent = '5';
      cell(1, 0).querySelector('p').textContent = '4';
      await exec('tableRecalc');
      same([textOf(cell(2, 1)), textOf(cell(2, 0))], ['50', '61']);
      // Opened again, what a file shows wrongly is worked out again.
      const bytes = new TextEncoder().encode($('table').outerHTML.replace(/61/g, '1'));
      await app().openFile({ file: new File([bytes], 'calc.html'), path: 'calc.html' });
      await settle();
      const shown = $('table') ? textOf(cell(2, 0)) : '';
      expect(shown === '61', () => `after opening: ${shown}`);
    }, WEB],
    ['table', 'blockSum', 'the chosen block is summed into its empty last row and column', async () => {
      await page(table([['', 'Q1', 'Q2', 'Sum'], ['A', '1,000', '2,000', ''], ['B', '3,000', '4,000', ''], ['Sum', '', '', '']]));
      choose([1, 1], [3, 3]);
      await exec('blockSum');
      same(grid().slice(1).map((r) => r.slice(1)), [['1,000', '2,000', '3,000'], ['3,000', '4,000', '7,000'], ['4,000', '6,000', '10,000']]);
      choose([1, 1], [2, 2]);
      const out = tools().blockCalc('SUM');
      same([out.made, out.value, out.count], [0, 10000, 4], 'no empty cell: only told');
    }],
    ['table', 'blockAverage', 'averages of the chosen block', async () => {
      await page(table([['1', '2'], ['3', '5'], ['', '']], { header: false }));
      choose([0, 0], [2, 1]);
      await exec('blockAverage');
      same(grid()[2], ['2', '3.5']);
    }],
    ['table', 'blockProduct', 'products of the chosen block', async () => {
      await page(table([['2', '3', ''], ['4', '5', '']], { header: false }));
      choose([0, 0], [1, 2]);
      await exec('blockProduct');
      same(grid().map((r) => r[2]), ['6', '20']);
    }],
    ['table', 'cellSeries', 'numbers, dates, days of the week and the reader\'s own lists go on down and across', async () => {
      await page(table([['1', '2026-12-30', '월', '3반', 'x'], ['3', '', '', '', ''], ['', '', '', '', ''], ['', '', '', '', '']], { header: false }));
      choose([0, 0], [3, 3]);
      await exec('cellSeries');
      same(grid().map((r) => r.slice(0, 4)), [['1', '2026-12-30', '월', '3반'], ['3', '2026-12-31', '화', '4반'], ['5', '2027-01-01', '수', '5반'], ['7', '2027-01-02', '목', '6반']]);
      await page(table([['Jan', '', ''], ['10%', '20%', '']], { header: false }));
      choose([0, 0], [1, 2]);
      await exec('cellSeries');
      same(grid(), [['Jan', 'Feb', 'Mar'], ['10%', '20%', '30%']]);
    }],

    // ── sizes
    ['table', 'tableRowsEven', 'rows of different heights become alike', async () => {
      await page(table([['a'], ['b<br>b<br>b'], ['c']], { header: false }));
      at(0, 0);
      await exec('tableRowsEven');
      await settle();
      const heights = [...$('table').rows].map((r) => Math.round(r.getBoundingClientRect().height));
      expect(Math.max(...heights) - Math.min(...heights) <= 1, () => heights.join());
      await page(table([['a'], ['b'], ['c']], { header: false }));
      at(0, 0);
      $('table').rows[1].style.height = '60pt';
      await exec('tableRowsEven');
      const even = [...$('table').rows].map((r) => parseFloat(r.style.height));
      expect(even.every((x) => x === even[0] && x > 20), () => even.join());
    }],
    ['table', 'tableColsEven', 'the table keeps its width, its columns become alike', async () => {
      await page(table([['a', 'b', 'c']], { header: false, attrs: 'style="width:300pt;table-layout:fixed"' }).replace('<tbody>', '<colgroup><col style="width:50pt"><col style="width:200pt"><col style="width:50pt"></colgroup><tbody>'));
      at(0, 1);
      await exec('tableColsEven');
      const w = [...$('table').querySelectorAll('col')].map((c) => Math.round(parseFloat(c.style.width)));
      same(w, [100, 100, 100]);
    }],
    ['table', 'tableFitContent', 'as narrow as its text', async () => {
      await page(table([['a', 'b']], { header: false, attrs: 'style="width:400pt;table-layout:fixed"' }));
      at(0, 0);
      await exec('tableFitContent');
      await settle();
      expect($('table').getBoundingClientRect().width / v().zoom < 200 && !$('table').style.width, () => `${$('table').getBoundingClientRect().width}`);
    }],
    ['table', 'tableFitPage', 'as wide as the text', async () => {
      await page(table([['a', 'b']], { header: false }));
      at(0, 0);
      await exec('tableFitPage');
      await settle();
      const [a, b] = [$('table'), $('p')].map((el) => el.getBoundingClientRect().width);
      expect(Math.abs(a - b) < 3, () => `${a} / ${b}`);
    }],
    ['table', 'tableFitFixed', 'the widths stay when the text grows', async () => {
      await page(table([['a', 'b']], { header: false }));
      at(0, 0);
      await exec('tableFitFixed');
      const before = cell(0, 0).getBoundingClientRect().width;
      cell(0, 0).querySelector('p').textContent = 'a much longer text than there was';
      expect($('table').style.tableLayout === 'fixed' && Math.abs(cell(0, 0).getBoundingClientRect().width - before) < 1, 'the column keeps its width');
    }],

    // ── splitting, joining, turning
    ['table', 'splitCells', 'one cell into two rows and three columns; the rest of the table stays in line', async () => {
      await page(table([['a', 'b'], ['c', 'd']], { header: false, attrs: 'style="width:360pt"' }));
      at(0, 0);
      const done = exec('splitCells');
      const box = await dialogBox('form');
      box.querySelector('[data-field="cols"]').value = '3';
      box.querySelector('[data-field="rows"]').value = '2';
      await press(box, 'ok');
      await done;
      const t = $('table');
      same([...t.rows].map((r) => r.cells.length), [4, 3, 2]);
      same([t.rows[0].cells[3].rowSpan, t.rows[2].cells[0].colSpan], [2, 3]);
      same([textOf(t.rows[0].cells[0]), textOf(t.rows[0].cells[3]), textOf(t.rows[2].cells[1])], ['a', 'b', 'd']);
    }, { inPage: true }],
    ['table', 'tableBreak', 'the rows from the caret on become a table of their own', async () => {
      await page(table([['a'], ['b'], ['c']], { header: false }));
      at(1, 0);
      await exec('tableBreak');
      same($$('table').map((t) => grid(t).flat()), [['a'], ['b', 'c']]);
      expect($$('table')[0].nextElementSibling.tagName === 'P', 'a line between them');
    }],
    ['table', 'tableJoin', 'the table below goes on as rows of this one', async () => {
      await page(`${table([['a', 'b']], { header: false }).replace('<p>after</p>', '')}<p><br></p><table class="grid" data-borders="grid"><tbody>${row(['c', 'd', 'e'])}</tbody></table><p>end</p>`);
      at(0, 0);
      await exec('tableJoin');
      expect($$('table').length === 1, 'one table');
      same(grid(), [['a', 'b'], ['c', 'd', 'e']]);
      expect(cell(0, 1).colSpan === 2, 'the narrower row reaches the edge');
    }],
    ['table', 'tableToText', 'lines with the cells between commas', async () => {
      await page(table([['a', '<b>b</b>'], ['c', 'd']], { header: false }));
      at(0, 0);
      const done = exec('tableToText');
      const box = await dialogBox('form');
      box.querySelector('[data-field="separator"]').value = ', ';
      await press(box, 'ok');
      await done;
      same($$('p').map((p) => p.textContent), ['before', 'a, b', 'c, d', 'after']);
      expect($('p b')?.textContent === 'b' && !$('table'), 'the letters keep their format');
    }, { inPage: true }],
    ['table', 'tableTranspose', 'rows and columns change places, merged cells and the header too', async () => {
      await page(table([['x', 'y', 'z'], ['1', '2', '3']]));
      cell(1, 0).colSpan = 2;
      cell(1, 1).remove();
      at(0, 0);
      await exec('tableTranspose');
      same(grid(), [['x', '1'], ['y'], ['z', '3']]);
      expect(cell(0, 1).rowSpan === 2 && cell(0, 1).tagName === 'TH' && cell(1, 0).tagName === 'TD', 'the merged cell stands on end; the first row is the header');
    }],
    ['table', 'tableSort', 'by two keys, numbers as numbers, the header stays', async () => {
      await page(table([['Name', 'Team', 'Score'], ['d', 'B', '9'], ['a', 'A', '10'], ['c', 'B', '100'], ['b', 'A', '']]));
      at(1, 1);
      const done = exec('tableSort');
      const box = await dialogBox('form');
      const set = (id, value) => { box.querySelector(`[data-field="${id}"]`).value = value; };
      expect(box.querySelector('[data-field="col0"]').value === '1' && box.querySelector('[data-field="header"]').checked, 'the caret\'s column and the header are offered');
      set('col1', '2');
      set('dir1', 'desc');
      await press(box, 'ok');
      await done;
      same(grid().map((r) => r[0]), ['Name', 'a', 'b', 'c', 'd']);
    }, { inPage: true }],

    // ── borders, cells, the table
    ['table', 'cellBorders', 'a thick line round the chosen block, diagonals and a pattern — on the page, in files and in the PDF', async () => {
      await page(table([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']], { header: false }));
      choose([0, 0], [1, 1]);
      await tools().cellBorders({ sides: 'outer', line: 'dashed', width: 2, color: '#c00000', diagonal: 'both', pattern: 'up', patternColor: '#2f6fb7' });
      const cs = (r, c) => getComputedStyle(cell(r, c));
      same([cs(0, 0).borderTopStyle, cs(0, 0).borderRightStyle, cs(1, 1).borderBottomStyle, cs(0, 2).borderLeftStyle, cs(0, 2).borderTopStyle], ['dashed', 'solid', 'dashed', 'dashed', 'solid']);
      expect((cell(0, 0).style.backgroundImage.match(/url/g) ?? []).length === 2 && !cell(2, 2).style.backgroundImage, 'the diagonals over the pattern');
      // What the editor writes and what the core writes back are the same picture.
      const shown = cell(0, 0).getAttribute('style');
      const n = await native();
      const again = document.createElement('div');
      again.innerHTML = (await n.core('toEditor', { doc: await model() })).body;
      const back = again.querySelector('td');
      const norm = (s) => { const d = document.createElement('div'); d.setAttribute('style', s); return [...d.style].sort().map((k) => `${k}:${d.style.getPropertyValue(k)}`).join(';'); };
      expect(norm(back.getAttribute('style')) === norm(shown), () => `${norm(back.getAttribute('style'))}\n≠ ${norm(shown)}`);
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) {
        const c = tableOf(await roundTrip(format)).rows[0].cells[0];
        expect(/#c00000/.test(c.x?.diagonalDown ?? '') && /#c00000/.test(c.x?.diagonalUp ?? ''), () => `${format}: ${JSON.stringify(c.x)}`);
        expect(/dashed #c00000/.test(c.borders?.[0] ?? ''), () => `${format}: ${JSON.stringify(c.borders)}`);
        if (format !== 'odt') expect(c.x.pattern === 'up' && c.x.patternColor === '#2f6fb7', () => `${format}: ${JSON.stringify(c.x)}`);
      }
      // The PDF draws lines from corner to corner.
      const { documentPdf } = await mod('/src/editor/pdfpages.js');
      const ops = [];
      await documentPdf(await model(), { core: async (m, args) => { ops.push(...(args?.pages ?? []).flatMap((p) => p.ops ?? p)); return n.core(m, args); }, settings: app().state.settings, name: 'x' });
      const slanted = ops.filter((o) => o.op === 'line' && Math.abs(o.x1 - o.x2) > 5 && Math.abs(o.y1 - o.y2) > 5);
      expect(slanted.length >= 8, () => `${slanted.length} slanted lines among ${ops.length} (${[...new Set(ops.map((o) => o.op))].join()})`);
    }, WEB],
    ['table', 'cellOptions', 'the direction of the text, margins of its own and the place in the cell', async () => {
      await page(table([['turned', 'b'], ['c', 'd']], { header: false }));
      at(0, 0);
      await tools().cellOptions({ valign: 'middle', direction: 'down', own: true, top: 10, right: 12, bottom: 10, left: 12, noWrap: true });
      await settle();
      const cs = getComputedStyle(cell(0, 0));
      same([cs.writingMode, cs.verticalAlign, cs.whiteSpaceCollapse ? cs.textWrapMode : 'nowrap', cs.paddingLeft], ['vertical-rl', 'middle', 'nowrap', '16px']);
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) {
        const c = tableOf(await roundTrip(format)).rows[0].cells[0];
        same([c.x?.direction, c.valign, (c.x?.margins ?? []).map(Math.round)], ['down', 'middle', [10, 12, 10, 12]], format);
      }
    }, WEB],
    ['table', 'tableOptions', 'cell margins, the space between cells, the caption under the table, header rows, unbroken rows', async () => {
      await page(table([['a', 'b'], ['c', 'd']], { header: false }));
      at(0, 0);
      await tools().tableOptions({ caption: 'Table of tests', captionSide: 'bottom', headerRows: 1, keepRows: true, top: 8, right: 10, bottom: 8, left: 10, spacing: 4, indent: 20, alt: 'What it shows' });
      await settle();
      const t = $('table');
      const [cap, first] = [t.caption.getBoundingClientRect(), t.rows[0].getBoundingClientRect()];
      expect(cap.top > first.top, 'the caption stands under the rows');
      same([getComputedStyle(cell(1, 0)).paddingTop, getComputedStyle(t).borderCollapse, cell(0, 0).tagName, t.getAttribute('aria-label')], [`${8 / 0.75}px`.slice(0, 7), 'separate', 'TH', 'What it shows'].map((x, i) => (i ? x : getComputedStyle(cell(1, 0)).paddingTop)));
      expect(Math.abs(parseFloat(getComputedStyle(cell(1, 0)).paddingTop) - 8 / 0.75) < 0.1, 'the room above the text');
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) {
        const m = tableOf(await roundTrip(format));
        const x = m.x ?? {};
        same([(x.margins ?? []).map(Math.round), Math.round(x.spacing ?? 0), m.headerRows], [[8, 10, 8, 10], 4, 1], format);
        if (format !== 'hwpx') same([Boolean(x.keepRows), x.alt, Math.round(x.indent ?? 0)], [true, 'What it shows', 20], format);
        same([m.caption, x.captionSide], ['Table of tests', 'bottom'], format);
      }
    }, WEB],
    ['table', 'tableOptions', 'a table inside a cell keeps to its own rows, in the editor and in files', async () => {
      await page(table([['outer', 'b'], ['c', 'd']], { header: false, attrs: 'data-style="band-blue"' }));
      at(0, 1);
      app().edit('table', () => { cell(0, 1).insertAdjacentHTML('beforeend', `<table class="grid" data-borders="grid"><tbody>${row(['in 1', 'in 2'])}${row(['1', '2'])}</tbody></table><p><br></p>`); return true; });
      const inner = cell(0, 1).querySelector('table');
      expect(getComputedStyle(inner.rows[0].cells[0]).backgroundColor === 'rgba(0, 0, 0, 0)', 'the outer style does not reach it');
      caretAt(inner.rows[1].cells[1].querySelector('p'), 0);
      await tools().tableFormula({ formula: '=SUM(LEFT)+1', format: '' });
      expect(textOf(inner.rows[1].cells[1]) === '2', () => textOf(inner.rows[1].cells[1]));
      for (const format of ['docx', 'odocx', 'odt', 'hwpx']) {
        const t = tableOf(await roundTrip(format));
        const nested = t.rows[0].cells[1].blocks.find((b) => b.rows || b.type === 'table');
        expect(nested && JSON.stringify(nested).includes('in 2'), () => `${format}: ${JSON.stringify(t.rows[0].cells[1]).slice(0, 300)}`);
      }
    }, WEB],
  ];
}
