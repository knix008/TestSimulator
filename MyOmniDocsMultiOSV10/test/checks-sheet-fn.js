// The spreadsheet's newer worksheet functions (bonds, database, Bessel, complex, smoothing forecasts,
// GROUPBY / PIVOTBY, regular expressions, text, IMAGE): typed into cells as a person would, then read
// back from the grid and the canvas. Loaded by test/checks.js, which passes its helpers.
// Each check: [group, command id, what it shows, async fn, opts?]. Every check also runs on the desktop.
export default function checks(h) {
  const { app, expect, until, settle, closeOffice } = h;

  const ed = () => app().activeEditor('sheet');
  const rg = (ref) => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    return { r: Number(m[2]) - 1, c: c - 1 };
  };
  const cell = (ref) => { const { r, c } = rg(ref); return ed().cell(r, c); };
  const d = (ref) => cell(ref)?.d ?? '';
  const put = (at, rows) => { const { r, c } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r, c, rows }]); };
  const near = (a, b, tol = 1e-6) => Math.abs(Number(a) - b) <= tol * Math.max(1, Math.abs(b));

  async function sheetFresh(rows) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** Types `text` into `ref` through the cell editor and commits it with Enter. */
  async function type(ref, text) {
    const e = ed();
    const { r, c } = rg(ref);
    e.select(r, c);
    e.beginEdit('edit', text);
    e.input.value = text;
    await e.commitEdit(1, 0);
    await settle();
  }

  const SALES = [['Region', 'Item', 'Sales'], ['East', 'Pen', '10'], ['West', 'Pen', '20'], ['East', 'Ink', '5'], ['West', 'Ink', '15'], ['East', 'Pen', '30']];
  // A 4 × 4 red picture.
  const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';

  return [
    ['sheet-fn', 'sh.insertFunction', 'new functions compute in typed cells (bond, database, Bessel, regex, ETS)', async () => {
      await sheetFresh(SALES);
      await type('E1', '=PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,0)');
      await type('E2', '=DSUM(A1:C6,"Sales",A1:A2)');
      await type('E3', '=BESSELK(1.5,1)');
      await type('E4', '=REGEXEXTRACT("Order 123","\\d+")');
      await type('E5', '=IMLOG2("3+4i")');
      await type('E6', '=FORECAST.ETS(7,{1;2;3;4;5;6},{1;2;3;4;5;6})');
      await type('E7', '=BAHTTEXT(21)');
      expect(near(cell('E1')?.v, 94.63436162, 1e-8), () => `PRICE ${JSON.stringify(cell('E1'))}`);
      expect(cell('E2')?.v === 45, () => `DSUM ${JSON.stringify(cell('E2'))}`);
      expect(near(cell('E3')?.v, 0.277387804), () => `BESSELK ${JSON.stringify(cell('E3'))}`);
      expect(d('E4') === '123', () => `REGEXEXTRACT ${d('E4')}`);
      expect(d('E5').startsWith('2.32192809') && d('E5').endsWith('i'), () => `IMLOG2 ${d('E5')}`);
      expect(near(cell('E6')?.v, 7, 1e-6), () => `FORECAST.ETS ${JSON.stringify(cell('E6'))}`);
      expect(d('E7') === 'ยี่สิบเอ็ดบาทถ้วน', () => `BAHTTEXT ${d('E7')}`);
      // The function list knows them, the database ones under their own category.
      const fns = ed().functions;
      expect(fns.some((f) => f.name === 'DSUM' && f.category === 'database'), 'DSUM in the database category');
      expect(fns.some((f) => f.name === 'GROUPBY') && fns.some((f) => f.name === 'IMAGE'), 'GROUPBY and IMAGE listed');
    }],
    ['sheet-fn', 'sh.insertFunction', 'GROUPBY and PIVOTBY spill summary tables with SUM passed by name', async () => {
      await sheetFresh(SALES);
      await type('E1', '=GROUPBY(A1:A6,C1:C6,SUM)');
      expect(d('E1') === 'Region' && d('F1') === 'Sales', () => `headers ${d('E1')} ${d('F1')}`);
      expect(d('E2') === 'East' && d('F2') === '45' && d('E3') === 'West' && d('F3') === '35', () => `groups ${d('E2')} ${d('F2')} ${d('E3')} ${d('F3')}`);
      expect(d('E4') === 'Total' && d('F4') === '80', () => `total ${d('E4')} ${d('F4')}`);
      await type('E7', '=PIVOTBY(A2:A6,B2:B6,C2:C6,LAMBDA(x,SUM(x)),0)');
      expect(d('F7') === 'Ink' && d('G7') === 'Pen' && d('H7') === 'Total', () => `columns ${d('F7')} ${d('G7')} ${d('H7')}`);
      expect(d('E8') === 'East' && d('G8') === '40' && d('H10') === '80', () => `cells ${d('E8')} ${d('G8')} ${d('H10')}`);
      // The formula keeps the function name as it was typed.
      expect(cell('E1')?.i === '=GROUPBY(A1:A6,C1:C6,SUM)', () => `input ${cell('E1')?.i}`);
    }],
    ['sheet-fn', 'sh.insertFunction', 'IMAGE draws its picture in the cell and reads as its alternative text', async () => {
      const e = await sheetFresh(null);
      await type('B2', `=IMAGE("${RED}","Red dot",1)`);
      const c = cell('B2');
      expect(c?.img?.src === RED && c.img.sizing === 1, () => `img ${JSON.stringify(c?.img)}`);
      expect(c.k === 'img' && c.d === 'Red dot', () => `kind ${c.k} text ${c.d}`);
      // A reference to the cell shows the same picture.
      await type('C2', '=B2');
      expect(cell('C2')?.img?.src === RED, () => `=B2 ${JSON.stringify(cell('C2'))}`);
      // The canvas shows red at the middle of B2 once the picture has loaded.
      const box = e.cellRect(1, 1);
      const dpr = e.dpr || 1;
      await until(() => {
        const px = e.canvas.getContext('2d').getImageData(Math.round((box.x + box.w / 2) * dpr), Math.round((box.y + box.h / 2) * dpr), 1, 1).data;
        return px[0] > 200 && px[1] < 60 && px[2] < 60;
      }, 6000, 'the red picture drawn in B2');
      // A bad source is an error, not a picture.
      await type('B4', '=IMAGE("file:///c:/nope.png")');
      expect(d('B4') === '#VALUE!' && !cell('B4')?.img, () => `bad source ${d('B4')}`);
    }],
  ];
}
