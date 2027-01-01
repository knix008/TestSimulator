// Checks for the sheetdata gaps (calc part): the evolutionary Solver, merging scenarios and the scenario pivot
// report, custom table and pivot styles, phonetic guides and the quote and translation functions. Loaded by
// test/checks.js; each check: [group, command id, what it shows, async fn, opts?]. The dialogs are in-page
// dialogs, so the checks run on the desktop as well.
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice, mod } = h;

  const ed = () => app().activeEditor('sheet');
  const at = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
  const cell = (ref) => { const { r, c } = at(ref); return ed().cell(r, c); };
  const d = (ref) => cell(ref)?.d ?? '';
  const pick = (ref) => { const e = ed(); const p = at(ref); e.select(p.r, p.c); return e; };
  const put = (ref, rows, sheet = ed().sheetIndex) => { const { r, c } = at(ref); return ed().apply('test', [{ op: 'setMany', sheet, r, c, rows }]); };
  async function fresh(rows) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = Boolean(value); else el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  async function aligned(box, what) {
    const { alignmentProblems } = await import(h.partUrl('align.js'));
    const crooked = alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] });
    expect(!crooked.length, () => `${what}: ${crooked.slice(0, 4).join(' · ')}`);
    expect(box.isConnected, `${what} closed`);
  }
  /** Runs a command, answers its dialog and presses OK. */
  async function withDialog(id, answer, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, button);
    await done;
    await settle();
  }
  const sc = (name, cells, values) => ({ name, cells: cells.map((ref) => at(ref)), values });
  /** A table style editor: the header row gets `fill`. */
  const headerFill = async (box, fill) => {
    box.querySelector('[data-cx-part="headerRow"]').click();
    setField(box, '[data-cx="use:fill"]', true);
    setField(box, '[data-cx="fill"]', fill);
    setField(box, '[data-cx="bold"]', true);
  };

  return [
    ['sheet calc', 'sh.solver', 'the evolutionary method finds the minimum of a model that is not smooth, with its options kept', async () => {
      await fresh([['0', '0'], ['=ABS(A1-3)+ABS(B1+2)']]);
      const done = exec('sh.solver');
      const box = await dialogBox();
      setField(box, '[data-ana-s="objective"]', 'A2');
      setField(box, '[data-ana-s="goal"]', 'min');
      setField(box, '[data-ana-s="variables"]', 'A1:B1');
      setField(box, '[data-ana-s="nonNegative"]', false);
      for (const [left, op, right] of [['A1:B1', '>=', '-10'], ['A1:B1', '<=', '10']]) {
        box.querySelector('[data-ana-add]').click();
        const row = [...box.querySelectorAll('[data-ana-con]')].pop();
        setField(row, '[data-ana-c="left"]', left);
        setField(row, '[data-ana-c="op"]', op);
        setField(row, '[data-ana-c="right"]', right);
      }
      setField(box, '[data-ana-s="method"]', 'evo');
      setField(box, '[data-ana-s="population"]', '60');
      setField(box, '[data-ana-s="mutation"]', '0.1');
      setField(box, '[data-ana-s="seed"]', '7');
      setField(box, '[data-ana-s="maxIterations"]', '100000');
      await aligned(box, 'the Solver dialog');
      press(box, 'ok');
      if (h.DESKTOP) {
        const tauri = globalThis.__TAURI__;
        const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith('dlg-form-')), 20000, 'the results window');
        await tauri.event.emitTo('main', 'dialog-result', { id: win.label.slice('dlg-form-'.length), result: { keep: 'keep', answer: false, sensitivity: false, limits: false } });
        await win.destroy().catch(() => {});
      } else {
        const res = await until(() => document.querySelector('.dialog-overlay .popup [data-field="keep"]')?.closest('.popup'), 20000, 'the Solver results');
        press(res, 'ok');
      }
      await done;
      await settle();
      const m = ed().sheet.solver;
      expect(Math.abs(Number(cell('A1').v) - 3) < 0.05 && Math.abs(Number(cell('B1').v) + 2) < 0.05, () => `A1 ${d('A1')} B1 ${d('B1')}`);
      expect(m.method === 'evo' && m.population === 60 && m.mutation === 0.1, () => JSON.stringify(m));
    }],
    ['sheet calc', 'sh.scenarioMerge', 'merges the scenarios of another sheet and of another workbook', async () => {
      const e = await fresh([['2', '=A1*10']]);
      await e.apply('test', [{ op: 'addSheet', name: 'Plans' }]);
      await settle();
      e.showSheet(0);
      await e.apply('test', [{ op: 'scenario', sheet: 1, scenario: sc('Low', ['A1'], ['1']) }, { op: 'scenario', sheet: 1, scenario: sc('High', ['A1'], ['9']) }, { op: 'scenario', sheet: 0, scenario: sc('Low', ['A1'], ['3']) }]);
      await settle();
      await withDialog('sh.scenarioMerge', (box) => aligned(box, 'merge scenarios'));
      expect(e.book.sheets[0].scenarios.map((s) => s.name).join(',') === 'Low,Low (2),High', () => JSON.stringify(e.book.sheets[0].scenarios.map((s) => s.name)));
      // From a file: the sheets with scenarios are listed and the chosen one is merged.
      globalThis.__calcxFiles = [{ name: 'plans.xlsx', data: await e.bytes('xlsx') }];
      await withDialog('sh.scenarioMerge', async (box) => {
        box.querySelector('[data-cx-open]').click();
        await until(() => box.querySelector('[data-cx-name]').textContent === 'plans.xlsx', 4000, 'the file read');
        const pickPlans = [...box.querySelectorAll('.cx-pick')].find((x) => x.textContent.includes('Plans'));
        expect(pickPlans, 'the Plans sheet is not listed');
        setField(pickPlans, 'input', true);
      });
      delete globalThis.__calcxFiles;
      expect(e.book.sheets[0].scenarios.length === 5 && e.book.sheets[0].scenarios[4].comment.includes('plans.xlsx'), () => JSON.stringify(e.book.sheets[0].scenarios));
    }],
    ['sheet calc', 'sh.scenarioPivot', 'makes a sheet with a pivot table of the result cells by scenario', async () => {
      const e = await fresh([['2', '=A1*10']]);
      await e.apply('test', [{ op: 'scenario', sheet: 0, scenario: sc('Low', ['A1'], ['1']) }, { op: 'scenario', sheet: 0, scenario: sc('High', ['A1'], ['9']) }]);
      await settle();
      await withDialog('sh.scenarioPivot', async (box) => { await aligned(box, 'scenario pivot'); setField(box, '[data-cx="results"]', 'B1'); });
      await until(() => (e.sheet.pivots ?? []).length === 1, 4000, 'the pivot table');
      const rows = [];
      for (let r = 4; r <= 6; r += 1) rows.push(`${d(`A${r}`)}=${d(`B${r}`)}`);
      expect(rows.includes('High=90') && rows.includes('Low=10'), () => rows.join(' '));
    }],
    ['sheet calc', 'sh.newTableStyle', 'makes a table style from its elements, sets it as the default and paints new tables with it', async () => {
      const e = await fresh([['Name', 'Qty'], ['a', '1'], ['b', '2']]);
      await withDialog('sh.newTableStyle', async (box) => {
        await aligned(box, 'new table style');
        setField(box, '[data-cx="name"]', 'Ours');
        await headerFill(box, '#123456');
        box.querySelector('[data-cx-part="firstRowStripe"]').click();
        setField(box, '[data-cx="use:fill"]', true);
        setField(box, '[data-cx="fill"]', '#eeeeee');
        expect(box.querySelector('.cx-preview td').style.background !== '', 'the preview has no header fill');
        setField(box, '[data-cx="default"]', true);
      });
      const info = await (await mod('/src/platform/native.js')).core('sheet.customStyles', { id: e.id });
      expect(info.defaultTable === 'Ours' && info.styles[0].elements.headerRow.fill === '#123456' && info.styles[0].elements.headerRow.bold, () => JSON.stringify(info));
      await e.apply('test', [{ op: 'tableCreate', sheet: 0, range: { r1: 0, c1: 0, r2: 2, c2: 1 }, headers: true }]);
      await settle();
      const tb = e.sheet.tables[0];
      expect(tb.style === 'Ours' && tb.look.elements?.firstRowStripe?.fill === '#eeeeee', () => JSON.stringify(tb));
    }],
    ['sheet calc', 'sh.newPivotStyle', 'makes a pivot style that colours a pivot table', async () => {
      const e = await fresh([['Name', 'Qty'], ['a', '1'], ['b', '2']]);
      await withDialog('sh.newPivotStyle', async (box) => {
        await aligned(box, 'new pivot style');
        setField(box, '[data-cx="name"]', 'PvOurs');
        await headerFill(box, '#654321');
      });
      await e.apply('test', [{ op: 'pivot', sheet: 0, id: '', pivot: { source: 'A1:B3', r: 0, c: 4, rows: ['Name'], values: [{ field: 'Qty' }], style: { name: 'PvOurs' } } }]);
      await settle();
      expect(e.style(cell('E1')).fill === '#654321', () => JSON.stringify(e.style(cell('E1'))));
    }],
    ['sheet calc', 'sh.customStyles', 'lists the custom styles and duplicates, modifies and sets one as the default', async () => {
      const e = await fresh();
      await e.apply('test', [{ op: 'customStyle', do: 'save', style: { name: 'Mine', elements: { headerRow: { fill: '#112233' } } } }]);
      const done = exec('sh.customStyles');
      let box = await dialogBox();
      await aligned(box, 'custom styles');
      box.querySelector('[data-cx-act="copy:0"]').click();
      await until(() => !box.isConnected, 3000, 'the list closed');
      box = await dialogBox();
      expect(box.querySelector('[data-cx="name"]').value.includes('Mine'), 'the copy has no name');
      press(box, 'ok');
      await until(() => !box.isConnected, 3000, 'the editor closed');
      box = await dialogBox();
      expect(box.querySelectorAll('[data-cx-act^="modify:"]').length === 2, 'the copy is not listed');
      box.querySelector('[data-cx-act="default:1"]').click();
      await until(() => !box.isConnected, 3000, 'the list closed');
      box = await dialogBox();
      press(box, 'ok');
      await done;
      await settle();
      const info = await (await mod('/src/platform/native.js')).core('sheet.customStyles', { id: e.id });
      expect(info.styles.length === 2 && info.defaultTable === info.styles[1].name, () => JSON.stringify(info));
    }],
    ['sheet calc', 'sh.phoneticEdit', 'gives a cell its reading by parts, which PHONETIC returns', async () => {
      const e = await fresh([['東京都', '=PHONETIC(A1)']]);
      pick('A1');
      await withDialog('sh.phoneticEdit', async (box) => { await aligned(box, 'phonetic guide'); setField(box, '[data-cx="reading"]', '東京=とうきょう 都=と'); });
      await until(() => d('B1') === 'トウキョウト', 3000, 'PHONETIC');
      expect(e.sheet.phonetic.cells[0].runs.length === 2 && e.sheet.phonetic.cells[0].show, () => JSON.stringify(e.sheet.phonetic));
    }],
    ['sheet calc', 'sh.phoneticShow', 'shows and hides the guide over the text', async () => {
      const e = await fresh([['東京']]);
      await e.apply('test', [{ op: 'phonetic', sheet: 0, r: 0, c: 0, text: 'とうきょう', show: false }]);
      pick('A1');
      expect(!app().commands['sh.phoneticShow'].checked(), 'shown already');
      await exec('sh.phoneticShow');
      await settle();
      expect(e.sheet.phonetic.cells[0].show && app().commands['sh.phoneticShow'].checked(), () => JSON.stringify(e.sheet.phonetic));
    }],
    ['sheet calc', 'sh.phoneticSettings', 'changes the kana of the guides', async () => {
      const e = await fresh([['東京', '=PHONETIC(A1)']]);
      await e.apply('test', [{ op: 'phonetic', sheet: 0, r: 0, c: 0, text: 'トウキョウ' }]);
      await withDialog('sh.phoneticSettings', async (box) => { await aligned(box, 'phonetic settings'); setField(box, '[data-cx="kind"]', 'hiragana'); setField(box, '[data-cx="align"]', 'center'); });
      await until(() => d('B1') === 'とうきょう', 3000, 'hiragana');
      expect(e.sheet.phonetic.settings.align === 'center', () => JSON.stringify(e.sheet.phonetic.settings));
    }],
    ['sheet calc', 'sh.calculate', 'STOCKHISTORY fetches quotes and TRANSLATE asks the AI connection; without them the cells keep their values', async () => {
      const e = await fresh();
      e.webAllowed = true;
      const day = (y, m, dd) => Date.UTC(y, m - 1, dd) / 1000;
      globalThis.__calcxQuote = () => JSON.stringify({ chart: { result: [{ meta: { gmtoffset: 0 }, timestamp: [day(2026, 1, 5), day(2026, 1, 6)], indicators: { quote: [{ close: [101.5, 102.25], open: [100, 101], high: [102, 103], low: [99, 100], volume: [10, 20] }] } }] } });
      globalThis.__calcxTranslate = (text, from, to) => `[${to}] ${text}`;
      await put('A1', [['=STOCKHISTORY("TEST",DATE(2026,1,5),DATE(2026,1,6))'], [''], [''], ['=TRANSLATE("hello","en","ko")']]);
      await until(() => d('B2') === '101.5' && d('B3') === '102.25', 6000, 'the quotes');
      expect(d('A1') === 'Date' && d('B1') === 'Close', () => `${d('A1')} ${d('B1')}`);
      await until(() => d('A4') === '[ko] hello', 6000, 'the translation');
      delete globalThis.__calcxQuote;
      delete globalThis.__calcxTranslate;
    }],
  ];
}
