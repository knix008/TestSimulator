// The spreadsheet's pivot tables: grouping, calculations, value settings, sorting and filtering, forms,
// folding, details, timelines and connected slicers (loaded by test/checks.js, which passes its helpers).
// Each check: [group, command id, what it shows, async fn, opts?]. The dialogs are in-page dialogs, so every
// check runs on the desktop as well. The plain commands (sh.pivot, sh.pivotEdit …) are in checks-sheet.js.
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice } = h;

  const ed = () => app().activeEditor('sheet');
  const DATA = [['Region', 'Product', 'Date', 'Qty', 'Sales'], ['East', 'Pens', '2025-01-10', '1', '10'], ['East', 'Pens', '2025-02-20', '12', '20'], ['East', 'Ink', '2025-05-05', '7', '30'], ['West', 'Pens', '2026-01-15', '25', '40'], ['West', 'Ink', '2026-11-30', '3', '50']];
  const at = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
  const cell = (ref) => { const { r, c } = at(ref); return ed().cell(r, c); };
  const d = (ref) => cell(ref)?.d ?? '';
  const v = (ref) => cell(ref)?.v;
  const pick = (a, b = a) => { const e = ed(); const p = at(a); const q = at(b); e.select(p.r, p.c); if (a !== b) { e.sel.ranges = [{ r1: p.r, c1: p.c, r2: q.r, c2: q.c }]; e.draw(); } return e; };
  const pv = (i = 0) => ed().sheet.pivots[i];
  const col = (c, from, to) => Array.from({ length: to - from + 1 }, (_, i) => d(`${c}${from + i}`)).join(',');

  /** A new sheet with the sales and a pivot table from G1 (`p`: its fields). */
  async function table(p) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows: DATA }, { op: 'pivot', sheet: 0, id: '', pivot: { source: 'A1:E6', r: 0, c: 6, values: [{ field: 'Sales' }], ...p } }]);
    pick('G2');
    await settle();
    return e;
  }
  async function withDialog(id, answer) {
    const done = exec(id);
    const box = await dialogBox();
    await answer(box);
    press(box, 'ok');
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = value;
    expect(el.type === 'checkbox' || el.value === String(value), () => `${sel} does not take ${value}`);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  /** A press on the sheet at a place of a cell: `x`, `y` from its left (or, negative, from its right) and middle. */
  function pressCell(ref, x) {
    const e = ed();
    const p = at(ref); const b = e.cellRect(p.r, p.c); const host = e.body.getBoundingClientRect();
    const where = { bubbles: true, cancelable: true, button: 0, clientX: host.left + b.x + (x < 0 ? b.w + x : x), clientY: host.top + b.y + b.h / 2 };
    e.scroller.dispatchEvent(new PointerEvent('pointerdown', where));
    dispatchEvent(new PointerEvent('pointerup', where));
    return where;
  }
  const marks = (what, n) => until(async () => { await ed().pivotMarks?.ready; return (ed().pivotMarks?.[what].size ?? 0) >= n; }, 3000, `${n} ${what}`);

  return [
    ['sheet', 'sh.pivotGroup', 'groups dates by months and years, numbers by steps and chosen items', async () => {
      await table({ rows: ['Date'] });
      await withDialog('sh.pivotGroup', (box) => {
        expect(box.querySelector('[data-pv-g="start"]').placeholder === '2025-01-10', () => `start ${box.querySelector('[data-pv-g="start"]').placeholder}`);
        setField(box, '[data-pv-unit="years"]', true);
      });
      expect(pv().rows.length === 2 && pv().groups.length === 2 && d('G2') === '2025' && v('I2') === 10, () => JSON.stringify([pv().rows, pv().groups, d('G2'), d('I2')]));
      await table({ rows: ['Qty'] });
      await withDialog('sh.pivotGroup', (box) => { setField(box, '[data-pv-g="start"]', '0'); setField(box, '[data-pv-g="step"]', '10'); });
      expect(col('G', 2, 4) === '0-9,10-19,20-29' && v('H2') === 90, () => `${col('G', 2, 4)} ${d('H2')}`);
      await table({ rows: ['Product', 'Region'], subtotals: false });
      pick('H2', 'H3');
      await exec('sh.pivotGroup');
      await settle();
      expect(pv().groups[0]?.by === 'items' && pv().groups[0].groups[0].items.length === 2 && pv().rows.length === 3, () => JSON.stringify([pv().groups, pv().rows]));
    }],
    ['sheet', 'sh.pivotUngroup', 'takes the groups away', async () => {
      await table({ rows: ['Qty'], groups: [{ name: 'Qty', field: 'Qty', by: 'number', start: 0, step: 10 }] });
      expect(app().commands['sh.pivotUngroup'].enabled(), 'not enabled');
      await exec('sh.pivotUngroup');
      await settle();
      expect(!(pv().groups ?? []).length && v('G2') === 1 && !app().commands['sh.pivotUngroup'].enabled(), () => `${JSON.stringify(pv().groups)} ${d('G2')}`);
    }],
    ['sheet', 'sh.pivotCalcField', 'adds a calculated field to the values', async () => {
      await table({ rows: ['Region'] });
      await withDialog('sh.pivotCalcField', (box) => { setField(box, '[data-pv-c="name"]', 'Each'); setField(box, '[data-pv-c="formula"]', '=Sales/Qty'); });
      expect(pv().calc[0].name === 'Each' && pv().values.length === 2 && v('I2') === 3 && v('I4') === 150 / 48, () => JSON.stringify([pv().calc, pv().values, d('I2'), d('I4')]));
    }],
    ['sheet', 'sh.pivotCalcItem', 'adds a calculated item to a field', async () => {
      await table({ rows: ['Region'] });
      await withDialog('sh.pivotCalcItem', (box) => { expect(box.querySelector('[data-pv-c="field"]').value === 'Region', 'another field'); setField(box, '[data-pv-c="name"]', 'Gap'); setField(box, '[data-pv-c="insert"]', 'West'); const f = box.querySelector('[data-pv-c="formula"]'); expect(f.value.endsWith('West'), () => `inserted ${f.value}`); setField(box, '[data-pv-c="formula"]', '=West-East'); });
      expect(col('G', 2, 4) === 'East,West,Gap' && v('H4') === 30, () => `${col('G', 2, 4)} ${d('H4')}`);
    }],
    ['sheet', 'sh.pivotValue', 'shows a value as a percent of the total, renamed', async () => {
      await table({ rows: ['Region'] });
      await withDialog('sh.pivotValue', (box) => { expect(box.querySelector('[data-pv-v="baseItem"]').disabled, 'the base item is open'); setField(box, '[data-pv-v="showAs"]', 'grand'); setField(box, '[data-pv-v="name"]', 'Share'); });
      expect(d('H1') === 'Share' && v('H2') === 0.4 && /%/.test(d('H2')), () => `${d('H1')} ${d('H2')}`);
      pick('H2');
      await withDialog('sh.pivotValue', (box) => { setField(box, '[data-pv-v="showAs"]', 'diff'); expect(!box.querySelector('[data-pv-v="baseItem"]').disabled, 'the base item is closed'); setField(box, '[data-pv-v="baseItem"]', 'East'); setField(box, '[data-pv-v="func"]', 'max'); setField(box, '[data-pv-v="fmt"]', '#,##0.00'); });
      expect(d('H3') === '20.00', () => `West against East ${d('H3')}`);
    }],
    ['sheet', 'sh.pivotField', 'filters the items, the labels and the largest, and changes the subtotals', async () => {
      await table({ rows: ['Product', 'Region'] });
      pick('G2');
      await withDialog('sh.pivotField', (box) => {
        setField(box, '[data-pv-s="subs"]', 'own');
        for (const f of ['max', 'count']) setField(box, `[data-pv-sub="${f}"]`, true);
        setField(box, '[data-pv-s="caption"]', 'Goods');
      });
      expect(d('G1') === 'Goods' && pv().fields[0].subtotals.join() === 'count,max' && v('I4') === 2 && v('I5') === 50, () => JSON.stringify([d('G1'), pv().fields, d('I4'), d('I5')]));
      pick('H2');
      await withDialog('sh.pivotField', (box) => { setField(box, '[data-pv-label="op"]', 'contains'); setField(box, '[data-pv-label="a"]', 'ast'); });
      expect(d('H2') === 'East' && d('H3') === '', () => `labels ${col('H', 2, 4)}`);
      await table({ rows: ['Product'] });
      await withDialog('sh.pivotField', (box) => { setField(box, '[data-pv-top="side"]', 'top'); setField(box, '[data-pv-top="n"]', '1'); });
      expect(d('G2') === 'Ink' && v('H3') === 80, () => `top ${col('G', 2, 4)} ${d('H3')}`);
      await withDialog('sh.pivotField', (box) => { setField(box, '[data-pv-top="side"]', ''); setField(box, '[data-pv-item="0"]', false); });
      expect(d('G2') === 'Pens' && v('H3') === 70, () => `items ${col('G', 2, 4)} ${d('H3')}`);
    }],
    ['sheet', 'sh.pivotClearFilters', 'shows everything again, also after a period of dates', async () => {
      await table({ rows: ['Date'] });
      await withDialog('sh.pivotField', (box) => setField(box, '[data-pv-s="period"]', 'M1'));
      expect(pv().filters[0].period === 'M1' && v('H4') === 50, () => `${JSON.stringify(pv().filters)} ${d('H4')}`);
      await exec('sh.pivotClearFilters');
      await settle();
      expect(!pv().filters.length && v('H7') === 150, () => `${JSON.stringify(pv().filters)} ${d('H7')}`);
      await table({ rows: ['Product'], filters: [{ field: 'Product', items: ['Ink'] }], fields: [{ field: 'Product', label: { op: 'contains', a: 'n' } }] });
      expect(v('H3') === 80, () => `filtered ${d('H3')}`);
      await exec('sh.pivotClearFilters');
      await settle();
      expect(v('H4') === 150 && !(pv().fields ?? []).length, () => `${d('H4')} ${JSON.stringify(pv())}`);
    }],
    ['sheet', 'sh.pivotSortDesc', 'sorts by the value under the active cell', async () => {
      await table({ rows: ['Product'] });
      pick('H2');
      await exec('sh.pivotSortDesc');
      await settle();
      expect(pv().fields[0].sortBy === 0 && v('H2') === 80 && v('H3') === 70, () => `${col('H', 2, 3)} ${JSON.stringify(pv().fields)}`);
      pick('G2');
      await exec('sh.pivotSortDesc');
      await settle();
      expect(col('G', 2, 3) === 'Pens,Ink', () => col('G', 2, 3));
      // With columns: the one under the active cell says the order (East: ink 30, pens 30; West: ink 50, pens 40).
      await table({ rows: ['Product'], cols: ['Region'], filters: [{ field: 'Date', items: null }] });
      const west = ['H', 'I'].find((c) => d(`${c}2`) === 'West');
      pick(`${west}3`);
      await exec('sh.pivotSortAsc');
      await settle();
      expect(JSON.stringify(pv().fields[0].sortAt) === '[{"field":"Region","item":"West"}]' && col('G', 3, 4) === 'Pens,Ink', () => `${west} ${col('G', 3, 4)} ${JSON.stringify(pv().fields)}`);
      await withDialog('sh.pivotField', (box) => { expect(box.querySelector('[data-pv-s="sortAt"]').selectedOptions[0].textContent === 'Region: West', () => box.querySelector('[data-pv-s="sortAt"]').selectedOptions[0].textContent); setField(box, '[data-pv-s="sortAt"]', '0'); });
      expect(pv().fields[0].sortBy === 0 && !pv().fields[0].sortAt?.length, () => JSON.stringify(pv().fields));
    }],
    ['sheet', 'sh.pivotSortAsc', 'sorts by the labels', async () => {
      await table({ rows: ['Product'], fields: [{ field: 'Product', sort: 'desc' }] });
      expect(col('G', 2, 3) === 'Pens,Ink', () => col('G', 2, 3));
      await exec('sh.pivotSortAsc');
      await settle();
      expect(col('G', 2, 3) === 'Ink,Pens', () => col('G', 2, 3));
    }],
    ['sheet', 'sh.pivotItemDown', 'moves an item down by hand', async () => {
      await table({ rows: ['Region'] });
      await exec('sh.pivotItemDown');
      await until(() => ed().sel.active.r === 2, 3000, 'the selection on the moved item');
      expect(col('G', 2, 3) === 'West,East' && pv().fields[0].sort === 'manual', () => col('G', 2, 3));
    }],
    ['sheet', 'sh.pivotItemUp', 'moves it back', async () => {
      if (d('G3') !== 'East') await table({ rows: ['Region'], fields: [{ field: 'Region', sort: 'manual', order: ['West', 'East'] }] });
      pick('G3');
      await exec('sh.pivotItemUp');
      await settle();
      expect(col('G', 2, 3) === 'East,West', () => col('G', 2, 3));
    }],
    ['sheet', 'sh.pivotLayout', 'changes the form, the subtotals and the text of empty cells', async () => {
      await table({ rows: ['Region', 'Date'], cols: ['Product'] });
      await withDialog('sh.pivotLayout', (box) => {
        setField(box, '[data-pv-o="form"]', 'outline'); setField(box, '[data-pv-o="subs"]', 'top');
        setField(box, '[data-pv-o="emptyText"]', '-'); setField(box, '[data-pv-o="rowTotals"]', false); setField(box, '[data-pv-o="blankRows"]', true);
      });
      expect(pv().form === 'outline' && pv().subtotalsTop && v('I3') === 30 && d('I4') === '-' && !d('G7') && d('G8') === 'West' && !d('K3'), () => JSON.stringify([pv().form, d('I3'), d('I4'), d('G7'), d('G8'), d('K3')]));
    }],
    ['sheet', 'sh.pivotStyle', 'colours the table', async () => {
      await table({ rows: ['Region'] });
      await withDialog('sh.pivotStyle', (box) => {
        expect(box.querySelectorAll('.tbl-swatch').length === 84, () => `${box.querySelectorAll('.tbl-swatch').length} styles`);
        box.querySelector('[data-pv-style="PivotStyleMedium9"]').click();
        setField(box, '[data-pv-mark="rowStripes"]', true);
      });
      const fill = ed().style(cell('G1')).fill;
      expect(pv().style.name === 'PivotStyleMedium9' && pv().style.rowStripes && fill, () => `${JSON.stringify(pv().style)} ${fill}`);
    }],
    ['sheet', 'sh.pivotCollapse', 'folds the outer item of the active cell; the button on the cell opens it again', async () => {
      await table({ rows: ['Region', 'Product'] });
      await exec('sh.pivotCollapse');
      await settle();
      expect(pv().fields[0].collapsed.join() === 'East' && v('I2') === 60 && d('G3') === 'West', () => JSON.stringify([pv().fields, d('I2'), d('G3')]));
      await marks('folds', 2);
      pressCell('G2', 8);
      await until(() => !(pv().fields ?? []).some((f) => f.collapsed?.length), 3000, 'East open again');
      expect(d('H3') === 'Pens', () => `H3 ${d('H3')}`);
    }],
    ['sheet', 'sh.pivotExpand', 'opens a folded item', async () => {
      await table({ rows: ['Region', 'Product'], fields: [{ field: 'Region', collapsed: ['East', 'West'] }] });
      await exec('sh.pivotExpand');
      await settle();
      expect(pv().fields[0].collapsed.join() === 'West' && d('H2') === 'Ink', () => JSON.stringify(pv().fields));
    }],
    ['sheet', 'sh.pivotCollapseAll', 'folds every item of the field', async () => {
      await table({ rows: ['Region', 'Product'] });
      await exec('sh.pivotCollapseAll');
      await settle();
      expect(pv().fields[0].collapsed.length === 2 && v('I4') === 150, () => JSON.stringify([pv().fields, d('I4')]));
    }],
    ['sheet', 'sh.pivotExpandAll', 'opens them all', async () => {
      if (!pv()?.fields?.[0]?.collapsed) await table({ rows: ['Region', 'Product'], fields: [{ field: 'Region', collapsed: ['East', 'West'] }] });
      pick('G2');
      await exec('sh.pivotExpandAll');
      await settle();
      expect(!(pv().fields ?? []).some((f) => f.collapsed?.length) && v('I8') === 150, () => JSON.stringify([pv().fields, d('I8')]));
    }],
    ['sheet', 'sh.pivotDetail', 'lists the records of a value on a new sheet, also by a double click', async () => {
      const e = await table({ rows: ['Region'] });
      pick('H3');
      await exec('sh.pivotDetail');
      await until(() => e.book.sheets.length === 2, 3000, 'the new sheet');
      expect(d('A1') === 'Region' && col('A', 2, 4) === 'West,West,' && v('E3') === 50, () => `${d('A1')} ${col('A', 2, 4)} ${d('E3')}`);
      e.showSheet(1);
      await settle();
      const where = pressCell('H2', 20);
      e.scroller.dispatchEvent(new MouseEvent('dblclick', where));
      await until(() => e.book.sheets.length === 3, 3000, 'the sheet of the double click');
      expect(col('A', 2, 5) === 'East,East,East,' && e.mode === 'ready', () => col('A', 2, 5));
    }],
    ['sheet', 'sh.timeline', 'adds a timeline that filters by the months dragged over', async () => {
      const e = await table({ rows: ['Region'] });
      await withDialog('sh.timeline', (box) => expect(box.querySelectorAll('[data-sl-field]').length === 1, () => `${box.querySelectorAll('[data-sl-field]').length} date fields`));
      const el = await until(() => e.el.querySelector('.slicer-tl'), 3000, 'the timeline');
      const bars = [...el.querySelectorAll('.slicer-tl-bar')];
      expect(bars.length === 23 && bars[0].dataset.tlFrom === '2025-01-01' && bars[1].dataset.tlTo === '2025-02-28', () => `${bars.length} ${bars[0]?.dataset.tlFrom}`);
      const on = (type, b, x) => { const r = b.getBoundingClientRect(); (type === 'pointerdown' ? b : window).dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: r.left + x, clientY: r.top + 4 })); };
      on('pointerdown', bars[0], 3); on('pointermove', bars[1], 3); on('pointerup', bars[1], 3);
      await until(() => v('H2') === 30 && v('H3') === 30, 3000, `January and February (${d('H2')})`);
      expect(e.sheet.slicers[0].span.days.join() === '2025-01-01,2025-02-28' && !e.sheet.pivots[0].filters.some((f) => f.items), () => JSON.stringify(e.sheet.slicers[0]));
      // The level from its menu.
      e.el.querySelector('.slicer-tl [data-slicer-act="level"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      const items = await until(() => { const m = document.querySelectorAll('.menu-item'); return m.length === 4 ? m : null; }, 3000, 'the levels');
      items[0].click();
      await until(() => e.el.querySelectorAll('.slicer-tl-bar').length === 2, 3000, 'two years');
      pick('G2');
      e.selectObject({ kind: 'slicer', id: e.sheet.slicers[0].id });
      await exec('sh.slicerClear');
      await until(() => v('H4') === 150, 3000, 'everything again');
    }, { web: true }],
    ['sheet', 'sh.slicerLinks', 'lets one slicer filter two pivot tables', async () => {
      const e = await table({ rows: ['Product'] });
      await e.apply('test', [{ op: 'pivot', sheet: 0, id: '', pivot: { source: 'A1:E6', r: 0, c: 10, rows: ['Date'], values: [{ field: 'Sales' }] } }, { op: 'slicer', sheet: 0, id: 's', slicer: { id: 's', name: 'Region', field: 'Region', pivot: pv().id, x: 20, y: 200, w: 160, h: 120 } }]);
      e.selectObject({ kind: 'slicer', id: 's' });
      await withDialog('sh.slicerLinks', (box) => { expect(box.querySelectorAll('[data-sl-link]').length === 2, 'two tables'); setField(box, '[data-sl-link="1"]', true); });
      e.el.querySelector('.sheet-slicer [data-slicer-item="West"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      await until(() => v('H4') === 90 && v('L4') === 90, 3000, `both filtered (${d('H4')} ${d('L4')})`);
    }],
    ['sheet', 'sh.pivotEdit', 'moves fields between the areas, on the sheet’s drop-down and in the panel', async () => {
      await table({ rows: ['Region'], values: [{ field: 'Sales' }, { field: 'Qty' }] });
      // Values below each other: Σ from the columns to the rows, dragged in the dialog.
      await withDialog('sh.pivotEdit', async (box) => {
        const chip = await until(() => box.querySelector('[data-pv-area="cols"] .pv-chip'), 3000, 'the values among the columns');
        const a = chip.getBoundingClientRect(); const b = box.querySelector('[data-pv-area="rows"] .pv-chips').getBoundingClientRect();
        const ev = (type, x, y) => (type === 'pointerdown' ? chip : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
        ev('pointerdown', a.left + 20, a.top + 10); ev('pointermove', a.left + 60, a.top + 30); ev('pointermove', b.left + 20, b.bottom - 3); ev('pointerup', b.left + 20, b.bottom - 3);
        expect(box.querySelectorAll('[data-pv-area="rows"] .pv-chip').length === 2 && !document.querySelector('.pv-ghost'), () => `rows ${box.querySelector('[data-pv-area="rows"]').textContent}`);
        setField(box, '[data-pv-role="1"]', 'cols');
      });
      expect(pv().valuesOnRows && pv().cols.join() === 'Product', () => JSON.stringify(pv()));
      // The drop-down of the field's name on the sheet.
      await table({ rows: ['Region'] });
      await marks('menus', 1);
      pressCell('G1', -8);
      const m = await until(() => { const x = document.querySelectorAll('.menu-item'); return x.length >= 4 ? x : null; }, 3000, 'the menu of the field');
      m[1].click();
      await until(() => d('G2') === 'West', 3000, 'sorted descending');
      // The panel: the function of the value.
      app().updateSettings({ rightOpen: true }, { quiet: true });
      document.querySelector('#right-panel [data-panel-tab$=":analysis"]').click();
      const sel = await until(() => document.querySelector('#right-panel [data-pv-func="0"]'), 3000, 'the panel’s field list');
      sel.value = 'count';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => v('H2') === 2, 3000, `two records (${d('H2')})`);
    }, { web: true }],
  ];
}
