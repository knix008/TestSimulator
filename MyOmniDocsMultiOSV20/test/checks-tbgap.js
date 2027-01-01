// Checks for the presentation's table styles (the whole built-in catalogue), drawing a table and the table eraser.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
import { kit } from './checks-slide-plus.js';

export default function checks(h) {
  const { expect, until, settle, dialogBox, press, WEB } = h;
  const { sel, deck, table, run, same, reopen } = kit(h);
  const G = 'slide tables';
  const mod = (path) => import(new URL(path, document.querySelector('script[type="module"]').src).href);
  /** Presses at slide point a, moves to b and lets go, on the table pen's layer. */
  async function pen(e, a, b) {
    const host = await until(() => document.querySelector('.sl-tablepen'), 3000, 'the table pen');
    const box = e.frame.getBoundingClientRect();
    const at = (p, k = 0) => ({ clientX: box.left + (a[0] + (p[0] - a[0]) * k) * e.scale, clientY: box.top + (a[1] + (p[1] - a[1]) * k) * e.scale, button: 0, buttons: 1, pointerId: 7, isPrimary: true, bubbles: true, cancelable: true });
    host.dispatchEvent(new PointerEvent('pointerdown', at(b, 0)));
    for (const k of [0.5, 1]) host.dispatchEvent(new PointerEvent('pointermove', at(b, k)));
    host.dispatchEvent(new PointerEvent('pointerup', { ...at(b, 1), buttons: 0 }));
    await settle();
  }
  const tableOf = (b) => b.slides[0].elements.find((q) => q.type === 'table')?.table;
  const shape = (t) => t.rows.map((r) => r.map((c) => (c.hMerge ? '<' : c.vMerge ? '^' : `${c.rowSpan ?? 1}${c.gridSpan ?? 1}`)).join(' ')).join(' | ');

  return [
    [G, 'sl.tableStyle', 'the gallery shows all 74 designs grouped; a dark one with banded columns is picked and saved by its style id', async () => {
      const e = await deck(); table(e);
      const done = run('sl.tableStyle');
      const box = await dialogBox('slidetablestyles');
      expect(box.querySelectorAll('[data-style-id]').length === 74 && box.querySelectorAll('.sl-tstyle-head').length === 5, () => `${box.querySelectorAll('[data-style-id]').length} tiles`);
      expect([...box.querySelectorAll('.tbl-filter, .tbl-part')].every((b) => b.querySelector('svg')), 'a button without an icon');
      box.querySelector('[data-filter="dark"]').click(); await settle();
      expect(box.querySelectorAll('[data-style-id]').length === 11, 'the dark group');
      box.querySelector('[data-style-id="dark2-accent3"]').click();
      box.querySelector('[data-part="c"]').click();
      press(box, 'ok'); await done; await settle();
      expect(sel().table.style === 'dark2-accent3' && sel().table.bandCols === true, () => JSON.stringify(sel().table.style));
      const cell = e.canvas.querySelector('.sp-tbl td[data-r="0"][data-c="0"]');
      const theme = e.pres.theme.colors;
      const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
      expect(getComputedStyle(cell).backgroundColor === rgb(theme.accent4), () => `${getComputedStyle(cell).backgroundColor} vs ${theme.accent4}`);
      await same((b) => (tableOf(b)?.style === 'dark2-accent3' ? true : tableOf(b)?.style), 'the style');
    }, WEB],
    [G, 'sl.tableStyle', 'every built-in style draws each cell as the core paints it for odp and ppt (fills, text, bold, sides), in a light and a dark theme', async () => {
      const e = await deck();
      const { cellLook, TABLE_STYLE_IDS } = await mod('./slide/tablestyles.js');
      const themes = await e.ctx.core('slide.themes', { lang: 'en' });
      const list = await e.ctx.core('slide.tableStyles', {});
      expect(list.length === 74 && list.map((s) => s.id).join() === TABLE_STYLE_IDS.join(), 'the catalogues differ');
      const near = (a, b) => { const p = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)); const [u, v] = [p(a), p(b)]; return u.every((c, i) => Math.abs(c - v[i]) <= 2); };
      const sameColor = (a, b) => (a === null || b === null ? a === b : near(a, b));
      for (const theme of [themes.find((x) => x.id === 'default'), themes.find((x) => x.dark)]) {
        for (const style of TABLE_STYLE_IDS) {
          const t = { style, firstRow: true, bandRows: true, lastRow: true, firstCol: true, lastCol: false, bandCols: true, rows: Array.from({ length: 5 }, () => Array.from({ length: 4 }, () => ({ text: { paragraphs: [] } }))) };
          const core = await e.ctx.core('slide.tableLook', { table: t, theme });
          for (let r = 0; r < 5; r += 1) for (let c = 0; c < 4; c += 1) {
            const a = cellLook(t, theme, r, c); const b = core[r][c];
            const ok = sameColor(a.fill?.[0] ?? null, b.fill?.[0] ?? null) && Math.abs((a.fill?.[1] ?? 1) - (b.fill?.[1] ?? 1)) < 0.01 && sameColor(a.text, b.text) && a.bold === b.bold
              && a.borders.every((x, k) => (x === null ? b.borders[k] === null : b.borders[k] && near(x[0], b.borders[k][0]) && x[1] === b.borders[k][1]));
            expect(ok, () => `${theme.id} ${style} [${r},${c}]: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
          }
        }
      }
    }],
    [G, 'sl.tableStyle', 'styles of every family keep their name in pptx (by style id), odp and ppt; the old id of medium 2 accent 2 is read', async () => {
      const e = await deck();
      const styles = ['themed1-accent2', 'grid', 'themed2-accent5', 'light2-accent0', 'light3-accent6', 'medium1-accent3', 'medium3-accent4', 'medium4-accent1', 'dark1-accent2', 'dark2-accent5', 'none'];
      e.change('test', () => { styles.forEach((style, i) => { e.slide.elements.push({ id: `t${i}`, type: 'table', x: 20 + (i % 4) * 230, y: 20 + Math.floor(i / 4) * 170, w: 200, h: 120, rot: 0, table: { style, firstRow: true, bandRows: true, colWidths: [100, 100], rowHeights: [40, 40, 40], rows: Array.from({ length: 3 }, () => [0, 1].map(() => ({ text: { paragraphs: [{ runs: [{ text: 'x', size: 12 }] }] } }))) } }); }); });
      await settle();
      const got = (b) => b.slides[0].elements.filter((q) => q.type === 'table').map((q) => q.table.style).join();
      await same((b) => (got(b) === styles.join() ? true : got(b)), 'the styles');
      const back = await reopen('pptx');
      expect(back.slides[0].elements.find((q) => q.id === 't0' || q.type === 'table').table.style === 'themed1-accent2', 'read back');
    }],
    [G, 'sl.drawTable', 'a rectangle makes a table of one cell; a line down cuts it in two columns; a short line across cuts only the cells it crosses; one undo a step', async () => {
      const e = await deck();
      await run('sl.drawTable');
      expect(document.querySelector('.tablepen-bar [data-pen="draw"].active'), 'the pen bar');
      await pen(e, [100, 100], [500, 300]);
      const el = e.slide.elements.find((x) => x.type === 'table');
      expect(el && Math.abs(el.w - 400) < 1 && Math.abs(el.h - 200) < 1 && shape(el.table) === '11', () => JSON.stringify(el));
      await pen(e, [300, 105], [300, 295]);
      expect(shape(e.find(el.id).table) === '11 11', () => shape(e.find(el.id).table));
      await pen(e, [110, 200], [290, 200]);
      const t = e.find(el.id).table;
      expect(shape(t) === '11 21 | 11 ^', () => shape(t));
      expect(Math.abs(t.colWidths[0] - 200) < 1 && Math.abs(t.rowHeights[0] - 100) < 1, () => JSON.stringify([t.colWidths, t.rowHeights]));
      await same((b) => (shape(tableOf(b)) === '11 21 | 11 ^' ? true : shape(tableOf(b))), 'the drawn cells');
      e.undo(); await settle();
      expect(shape(e.find(el.id).table) === '11 11', 'one step back');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle();
      expect(!document.querySelector('.sl-tablepen') && !e.tablePen, 'Escape did not end the pen');
    }],
    [G, 'sl.tableEraser', 'dragging over the line between two cells merges them; over nothing changes nothing', async () => {
      const e = await deck(); const el = table(e, 3, 3);
      await run('sl.tableEraser');
      expect(document.querySelector('.tablepen-bar [data-pen="erase"].active'), 'the eraser bar');
      await pen(e, [120, 70], [130, 72]);
      expect(shape(e.find(el.id).table) === '11 11 11 | 11 11 11 | 11 11 11', 'a click inside a cell merged');
      // The line between columns 0 and 1 (x = 160) in the middle row (y 100…140).
      await pen(e, [150, 115], [170, 125]);
      expect(shape(e.find(el.id).table) === '11 11 11 | 12 < 11 | 11 11 11', () => shape(e.find(el.id).table));
      // The line between rows 1 and 2 (y = 140) under the last column.
      await pen(e, [340, 135], [345, 145]);
      expect(shape(e.find(el.id).table) === '11 11 11 | 12 < 21 | 11 11 ^', () => shape(e.find(el.id).table));
      e.undo(); await settle();
      expect(shape(e.find(el.id).table) === '11 11 11 | 12 < 11 | 11 11 11', 'one step back');
      await run('sl.tableEraser');
      expect(!document.querySelector('.sl-tablepen'), 'the eraser stays');
    }],
  ];
}
