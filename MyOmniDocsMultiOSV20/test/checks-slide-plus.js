// The presentation's later parts: masters and layouts, tables, letters and paragraphs, effects with their
// options (loaded by test/checks.js, which passes its helpers). More in checks-slide-more.js.
// Each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { expect, until } = h;
  const { app, settle, near, textOf, ed, sel, find, deck, shape, table, run, cells, reopen, same, field, drag, escape } = kit(h);
  const G = 'slide plus';
  const master = async () => { const e = await deck(2, true); await run('sl.masterView'); await until(() => e.pres.layouts?.length > 8 && e.slide.elements.some((x) => x.placeholder === 'body'), 5000, 'the master and its layouts'); await settle(); return e; };
  const leave = async (e) => { if (e.masterMode) await run('sl.masterView'); };
  const tableOf = (b) => b.slides[0].elements.find((q) => q.type === 'table')?.table;

  return [
    // ───────────────────────── masters and layouts
    [G, 'sl.masterView', 'a format changed on the master reaches layouts and slides; what a slide changed itself stays', async () => {
      const e = await master();
      const title = e.slide.elements.find((x) => x.placeholder === 'title');
      const own = e.pres.slides[1].elements.find((x) => x.placeholder === 'title');
      own.text.paragraphs[0].runs[0].italic = true;
      e.select(title.id);
      e.updateSelected('test', (x) => { x.y += 10; for (const r of x.text.paragraphs[0].runs) { r.color = '#c00000'; r.size = 50; } });
      await settle();
      const t = e.pres.slides[1].elements.find((x) => x.placeholder === 'title');
      const now = e.slide.elements.find((x) => x.placeholder === 'title');
      expect(t.text.paragraphs[0].runs[0].color === '#c00000' && t.text.paragraphs[0].runs[0].size === 50 && t.text.paragraphs[0].runs[0].italic === true && near(t.y, now.y), () => JSON.stringify([t.y, now.y, t.text.paragraphs[0]]));
      await leave(e);
      expect(document.querySelectorAll('#left-panel .slide-thumb').length === 2, 'the slides are not back');
      await same((b) => { const x = (b.master?.elements ?? []).find((q) => q.placeholder === 'title')?.text?.paragraphs?.[0]?.runs?.[0]?.size; return near(x ?? 0, 50) ? true : b.master?.elements?.map((q) => [q.placeholder, q.text?.paragraphs?.[0]?.runs?.[0]?.size]); }, 'the master’s title', ['pptx']);
    }],
    [G, 'sl.newLayout', 'adds a layout with placeholders; a slide is made from it; it is saved', async () => {
      const e = await master();
      await run('sl.newLayout', { values: { name: 'Two pictures' } });
      await run('sl.placeholder', { values: { kind: 'picture' } });
      await run('sl.placeholder', { values: { kind: 'text' } });
      const def = e.pres.layouts.find((l) => l.name === 'Two pictures');
      expect(def?.elements.filter((x) => ['picture', 'body'].includes(x.placeholder)).length === 2, () => JSON.stringify(def));
      await leave(e);
      await e.addSlide(def.id);
      expect(e.slide.layout === def.id && e.slide.elements.filter((x) => x.placeholder).length === 3, () => JSON.stringify(e.slide.elements.map((x) => x.placeholder)));
      const back = await reopen('pptx');
      const again = back.layouts?.find((l) => l.name === 'Two pictures');
      const made = e.pres.slides.findIndex((s) => s.layout === def.id);
      expect(again && back.slides[made].layout === again.id, () => JSON.stringify([back.layouts?.map((l) => l.name), back.slides.map((s) => s.layout)]));
    }],
    [G, 'sl.placeholder', 'puts a missing footer back; one that is there is not doubled', async () => {
      const e = await master();
      const n = e.slide.elements.length;
      await run('sl.placeholder', { values: { kind: 'footer' } });
      expect(e.slide.elements.length === n, 'a second footer');
      e.select(e.slide.elements.find((x) => x.placeholder === 'footer').id); e.deleteSelected();
      await run('sl.placeholder', { values: { kind: 'footer' } });
      expect(e.slide.elements.filter((x) => x.placeholder === 'footer').length === 1, 'no footer');
      await leave(e);
    }],
    [G, 'sl.duplicateLayout', 'copies a layout', async () => {
      const e = await master(); const n = e.pres.layouts.length;
      document.querySelector('#left-panel [data-master^="layout:"]').click(); await settle();
      await run('sl.duplicateLayout');
      expect(e.pres.layouts.length === n + 1 && e.masterAt.kind === 'layout', 'not copied');
      await leave(e);
    }],
    [G, 'sl.renameLayout', 'names a layout', async () => {
      const e = await master();
      document.querySelectorAll('#left-panel [data-master^="layout:"]')[2].click(); await settle();
      await run('sl.renameLayout', { values: { name: 'Chapter' } });
      expect(e.pres.layouts[2].name === 'Chapter' && document.querySelector('#left-panel .active .thumb-name').textContent === 'Chapter', 'not renamed');
      await leave(e);
      expect(e.pres.layouts?.[2]?.name === 'Chapter', 'the change went away with the view');
    }],
    [G, 'sl.deleteLayout', 'deletes an unused layout, keeps one that slides use', async () => {
      const e = await master(); const n = e.pres.layouts.length;
      const pick = async (id) => { document.querySelector(`#left-panel [data-master="layout:${id}"]`).click(); await settle(); };
      await pick(e.pres.slides[1].layout); await run('sl.deleteLayout');
      expect(e.pres.layouts.length === n, 'a layout in use was deleted');
      await pick('blank'); await run('sl.deleteLayout');
      expect(e.pres.layouts.length === n - 1 && !e.pres.layouts.some((l) => l.id === 'blank'), 'not deleted');
      await leave(e);
    }],
    [G, 'sl.layoutUp', 'moves a layout up', async () => {
      const e = await master();
      const id = e.pres.layouts[1].id; document.querySelector(`#left-panel [data-master="layout:${id}"]`).click(); await settle();
      await run('sl.layoutUp');
      expect(e.pres.layouts[0].id === id, 'not moved');
      await leave(e);
    }],
    [G, 'sl.layoutDown', 'moves a layout down', async () => {
      const e = await master();
      const id = e.pres.layouts[0].id; document.querySelector(`#left-panel [data-master="layout:${id}"]`).click(); await settle();
      await run('sl.layoutDown');
      expect(e.pres.layouts[1].id === id, 'not moved');
      await leave(e);
    }],
    [G, 'sl.newMaster', 'adds a further master with layouts of its own; a slide uses it; it is saved', async () => {
      const e = await master();
      await run('sl.newMaster', { values: { name: 'Night' } });
      const m = e.pres.masters?.[0];
      expect(m?.name === 'Night' && e.pres.layouts.filter((l) => l.master === m.id).length === 9, () => JSON.stringify([m?.name, e.pres.layouts.map((l) => l.master)]));
      e.setSlide('background', { background: { type: 'solid', color: '#101828' } });
      await leave(e);
      await e.addSlide(e.pres.layouts.find((l) => l.master === m.id && l.base === 'titleContent').id);
      expect(/16,\s*24,\s*40|#101828/.test(e.canvas.querySelector('.sp-slide').getAttribute('style')), () => e.canvas.querySelector('.sp-slide').getAttribute('style').slice(0, 200));
      const back = await reopen('pptx');
      expect(back.masters?.length === 1 && back.masters[0].theme?.background?.color === '#101828', () => JSON.stringify(back.masters?.map((x) => [x.name, x.theme?.background])));
    }],

    // ───────────────────────── tables
    [G, 'sl.mergeCells', 'merges the cells picked, with their texts; it is saved', async () => {
      const e = await deck(); table(e); cells(0, 0, 1, 1);
      await run('sl.mergeCells');
      const t = sel().table;
      expect(t.rows[0][0].gridSpan === 2 && t.rows[0][0].rowSpan === 2 && textOf(t.rows[0][0].text) === '00\n01\n10\n11' && t.rows[1][1].hMerge && t.rows[1][1].vMerge, () => JSON.stringify(t.rows));
      await same((b) => { const x = tableOf(b); return x?.rows[0][0].gridSpan === 2 && x.rows[0][0].rowSpan === 2 ? true : x?.rows?.map((r) => r.map((c) => [c.gridSpan, c.rowSpan])); }, 'the merged cell');
    }],
    [G, 'sl.splitCell', 'splits a cell into rows and columns', async () => {
      const e = await deck(); table(e, 2, 2); cells(0, 0, 0, 0);
      await run('sl.splitCell', { values: { rows: 2, cols: 2 } });
      const t = sel().table;
      expect(t.rows.length === 3 && t.rows[0].length === 3 && e.canvas.querySelectorAll('td').length === 7 && t.rows[0][2].rowSpan === 2 && t.rows[2][0].gridSpan === 2, () => JSON.stringify(t.rows.map((r) => r.map((c) => [c.rowSpan, c.gridSpan, c.hMerge, c.vMerge]))));
    }],
    [G, 'sl.rowAbove', 'adds a row above the cell', async () => { const e = await deck(); table(e); cells(1, 0, 1, 0); await run('sl.rowAbove'); const t = sel().table; expect(t.rows.length === 4 && textOf(t.rows[1][0].text) === '' && textOf(t.rows[2][0].text) === '10', 'not above'); }],
    [G, 'sl.rowBelow', 'adds a row below the cell; a merged cell it goes through grows', async () => { const e = await deck(); table(e); cells(0, 0, 1, 0); await run('sl.mergeCells'); cells(0, 1, 0, 1); await run('sl.rowBelow'); const t = sel().table; expect(t.rows.length === 4 && t.rows[0][0].rowSpan === 3, () => JSON.stringify(t.rows[0][0])); }],
    [G, 'sl.colLeft', 'adds a column left of the cell; the table keeps its width', async () => { const e = await deck(); table(e); cells(0, 1, 0, 1); await run('sl.colLeft'); const t = sel().table; expect(t.rows[0].length === 4 && textOf(t.rows[0][1].text) === '' && near(t.colWidths.reduce((a, b) => a + b, 0), 300), () => JSON.stringify(t.colWidths)); }],
    [G, 'sl.colRight', 'adds a column right of the cell', async () => { const e = await deck(); table(e); cells(0, 1, 0, 1); await run('sl.colRight'); expect(sel().table.rows[0].length === 4 && textOf(sel().table.rows[0][2].text) === '', 'not right'); }],
    [G, 'sl.rowDelete', 'deletes the rows picked', async () => { const e = await deck(); table(e); cells(0, 0, 1, 0); await run('sl.rowDelete'); expect(sel().table.rows.length === 1 && textOf(sel().table.rows[0][0].text) === '20', 'wrong rows'); }],
    [G, 'sl.colDelete', 'deletes the columns picked', async () => { const e = await deck(); table(e); cells(0, 1, 2, 2); await run('sl.colDelete'); expect(sel().table.rows[0].length === 1 && textOf(sel().table.rows[2][0].text) === '20', 'wrong columns'); }],
    [G, 'sl.pickRow', 'picks the whole row', async () => { const e = await deck(); table(e); cells(1, 1, 1, 1); await run('sl.pickRow'); expect(e.cells.c0 === 0 && e.cells.c1 === 2 && e.cells.r0 === 1 && document.querySelector('.sl-cells'), () => JSON.stringify(e.cells)); }],
    [G, 'sl.pickCol', 'picks the whole column; Delete empties it', async () => {
      const e = await deck(); table(e); cells(1, 1, 1, 1); await run('sl.pickCol');
      e.focus(); e.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); await settle();
      expect(sel() && [0, 1, 2].every((r) => textOf(sel().table.rows[r][1].text) === '') && textOf(sel().table.rows[0][0].text) === '00', 'not emptied');
    }],
    [G, 'sl.cellFill', 'fills the cells picked; it is saved', async () => {
      const e = await deck(); table(e); cells(1, 1, 1, 2); await run('sl.cellFill', { values: { color: '#ffcc00' } });
      expect(sel().table.rows[1][2].fill?.color === '#ffcc00' && !sel().table.rows[1][0].fill, 'not filled');
      await same((b) => tableOf(b).rows[1][1].fill?.color === '#ffcc00' || 'no fill', 'the cell’s fill');
    }],
    [G, 'sl.cellBorders', 'draws the borders chosen on both sides of a line; they are saved', async () => {
      const e = await deck(); table(e); cells(1, 1, 1, 1); await run('sl.cellBorders', { values: { which: 'outside', pen: { color: '#ff0000', width: 3 } } });
      const t = sel().table;
      expect(t.rows[1][1].borders.l.width === 3 && t.rows[1][0].borders.r.color === '#ff0000' && t.rows[0][1].borders.b.width === 3 && !t.rows[0][0].borders, () => JSON.stringify(t.rows.map((r) => r.map((c) => c.borders))));
      await same((b) => { const c = tableOf(b).rows[1][1]; return c.borders?.t?.color === '#ff0000' && near(c.borders.t.width, 3, 0.2) ? true : c.borders; }, 'the border');
    }],
    [G, 'sl.cellVAlign', 'aligns the cells’ text at the bottom; it is saved', async () => {
      const e = await deck(); table(e); cells(0, 0, 0, 2); await run('sl.cellVAlign', { values: { to: 'bottom' } });
      expect(getComputedStyle(e.canvas.querySelector('td')).verticalAlign === 'bottom', 'not drawn so');
      await same((b) => tableOf(b).rows[0][0].text.vAlign === 'bottom' || tableOf(b).rows[0][0].text.vAlign, 'the alignment');
    }],
    [G, 'sl.rowsEven', 'makes the rows equally high', async () => { const e = await deck(); const t = table(e); t.table.rowHeights = [20, 60, 40]; await run('sl.rowsEven'); expect(sel().table.rowHeights.every((x) => near(x, 40)), () => JSON.stringify(sel().table.rowHeights)); }],
    [G, 'sl.colsEven', 'makes the columns equally wide; a column’s edge is dragged', async () => {
      const e = await deck(); const t = table(e); t.table.colWidths = [50, 150, 100]; await run('sl.colsEven');
      expect(sel().table.colWidths.every((x) => near(x, 100)), () => JSON.stringify(sel().table.colWidths));
      await drag(document.querySelector('[data-col-edge="0"]'), 30, 0);
      expect(near(sel().table.colWidths[0], 100 + 30 / e.scale, 1.5) && near(sel().w, 300), () => JSON.stringify(sel().table.colWidths));
    }],
    [G, 'sl.tableStyle', 'the panel sets the total row, first and last column and banded columns; they are saved', async () => {
      const e = await deck(); table(e); document.querySelector('[data-panel-tab="right:format"], [data-panel-open="right:format"]').click(); await settle();
      for (const k of ['lastRow', 'firstCol', 'lastCol', 'bandCols']) await field(k, true);
      expect(['lastRow', 'firstCol', 'lastCol', 'bandCols'].every((k) => sel().table[k]), () => JSON.stringify(sel().table));
      await same((b) => { const t = tableOf(b); return t.lastRow && t.firstCol && t.lastCol && t.bandCols ? true : [t.lastRow, t.firstCol, t.lastCol, t.bandCols]; }, 'the table’s parts');
    }],

    // ───────────────────────── letters and paragraphs
    [G, 'sl.letter', 'sets kinds of underline, spacing and capitals on the selected word only; they are saved', async () => {
      const e = await deck(); const s = shape(e); e.startEditing(s.id); e.selectSpan({ from: [0, 6], to: [0, 10] });
      await run('sl.letter', { values: { under: 'wavy', underColor: '#ff0000', spacing: 3, case: 'small', strike: 'double', size: 24 } });
      e.finishEditing(); await settle();
      const [a, b] = find(s.id).text.paragraphs[0].runs;
      expect(a.text === 'alpha ' && !a.underline && b?.text === 'beta' && b.underlineKind === 'wavy' && b.underlineColor === '#ff0000' && b.spacing === 3 && b.smallCaps && b.doubleStrike && b.size === 24, () => JSON.stringify([a, b]));
      await same((x) => { const r = x.slides[0].elements.find((q) => q.text)?.text.paragraphs[0].runs.find((q) => q.text === 'beta'); return r?.underlineKind === 'wavy' && r.smallCaps && r.doubleStrike && near(r.spacing, 3, 0.1) ? true : r; }, 'the letters’ format');
    }],
    [G, 'sl.paragraph', 'sets indents, spacing, exact lines and tab stops; they are saved', async () => {
      const e = await deck(); shape(e);
      await run('sl.paragraph', { values: { align: 'distributed', marginLeft: 20, special: 'hanging', by: 12, before: 6, after: 8, lineKind: 'exact', line: 30, tabs: '72; 200r' } });
      const p = sel().text.paragraphs[0];
      expect(p.align === 'distributed' && p.indent === -12 && p.marginLeft === 20 && p.lineExact === 30 && p.tabs?.[1].align === 'right', () => JSON.stringify(p));
      await same((x) => { const q = x.slides[0].elements.find((y) => y.text)?.text.paragraphs[0]; return q?.align === 'distributed' && near(q.indent, -12) && near(q.lineExact, 30) && q.tabs?.length === 2 && near(q.spaceAfter, 8) ? true : q; }, 'the paragraph');
    }],
    [G, 'sl.listOptions', 'own sign, size and colour; numbers that start later; they are saved', async () => {
      const e = await deck(); shape(e);
      await run('sl.listOptions', { values: { type: 'char', char: '★', size: 150, color: '#ff0000' } });
      expect(sel().text.paragraphs[0].bullet.size === 1.5 && e.canvas.querySelector('.sp-para').dataset.bullet === '★', () => JSON.stringify(sel().text.paragraphs[0].bullet));
      await same((x) => { const b = x.slides[0].elements.find((y) => y.text)?.text.paragraphs[0].bullet; return b?.char === '★' && near(b.size, 1.5, 0.05) && b.color === '#ff0000' ? true : b; }, 'the sign');
      await run('sl.listOptions', { values: { type: 'number', scheme: 'romanUcPeriod', startAt: 4 } });
      expect(e.canvas.querySelector('.sp-para').dataset.bullet === 'IV.', () => e.canvas.querySelector('.sp-para').dataset.bullet);
    }],
    [G, 'sl.alignDistribute', 'spreads the letters over the line', async () => { const e = await deck(); shape(e); await run('sl.alignDistribute'); expect(getComputedStyle(e.canvas.querySelector('.sp-para')).textAlignLast === 'justify', 'not spread'); }],
    [G, 'sl.changeCase', 'changes the letters’ case over several runs', async () => {
      const e = await deck(); shape(e, { text: { paragraphs: [{ runs: [{ text: 'hello WOR', size: 18 }, { text: 'LD. again', bold: true, size: 18 }] }] } });
      const now = () => sel().text.paragraphs[0].runs.map((r) => r.text).join('|');
      await run('sl.changeCase', { values: { how: 'title' } }); expect(now() === 'Hello Wor|ld. Again', now);
      await run('sl.changeCase', { values: { how: 'lower' } }); await run('sl.changeCase', { values: { how: 'sentence' } }); expect(now() === 'Hello wor|ld. Again', now);
      await run('sl.changeCase', { values: { how: 'upper' } }); expect(now() === 'HELLO WOR|LD. AGAIN', now);
    }],
    [G, 'sl.clearFormat', 'takes the letters’ own format away', async () => { const e = await deck(); shape(e, { text: { paragraphs: [{ runs: [{ text: 'x', size: 40, bold: true, color: '#ff0000' }] }] } }); await run('sl.clearFormat'); const r = sel().text.paragraphs[0].runs[0]; expect(r.text === 'x' && !r.bold && !r.color, () => JSON.stringify(r)); }],
    [G, 'sl.formatPainter', 'paints the look and letters of one shape on another', async () => {
      const e = await deck(); const b = shape(e, { x: 500 }); const a = shape(e, { fill: { type: 'solid', color: '#00aa00' }, text: { paragraphs: [{ align: 'right', runs: [{ text: 'a', size: 30, bold: true }] }] } });
      e.select(a.id); await run('sl.formatPainter');
      await drag(e.canvas.querySelector(`.sp-el[data-id="${b.id}"]`), 0, 0);
      const g = find(b.id);
      expect(g.fill.color === '#00aa00' && g.text.paragraphs[0].align === 'right' && g.text.paragraphs[0].runs[0].size === 30 && !e.painter, () => JSON.stringify(g));
    }],
    [G, 'sl.replaceFonts', 'replaces a font everywhere', async () => { const e = await deck(); shape(e, { text: { paragraphs: [{ runs: [{ text: 'x', font: 'Georgia' }] }] } }); await run('sl.replaceFonts', { values: { from: 'Georgia', to: 'Arial' } }); expect(sel().text.paragraphs[0].runs[0].font === 'Arial', 'not replaced'); }],

    // ───────────────────────── transitions and animations
    [G, 'sl.transition', 'every transition has a picture; one with options and sound is saved', async () => {
      const e = await deck(2); e.go(1);
      await run('sl.transition');
      await until(() => document.querySelectorAll('#right-panel .fx-tile').length > 50, 4000, 'the gallery');
      const tiles = [...document.querySelectorAll('#right-panel .fx-tile')];
      expect(tiles.every((x) => x.querySelector('img').src.length > 200), 'a tile without picture');
      expect(tiles.every((x) => !/^slide\./.test(x.textContent)), () => tiles.map((x) => x.textContent).filter((x) => /^slide\./.test(x)).join(' '));
      document.querySelector('[data-act="transition:clock"]').click(); await settle();
      await until(() => document.querySelector('.slide-preview'), 3000, 'the preview');
      await escape();
      await field('trOption', 'counter'); await escape();
      await field('trSound', 'b:bell'); await field('trAfter', 4);
      const tr = e.slide.transition;
      expect(tr.type === 'clock' && tr.option === 'counter' && tr.sound?.name === 'bell' && tr.advanceAfter === 4, () => JSON.stringify({ ...tr, sound: tr.sound?.name }));
      await same((b) => { const x = b.slides[1].transition; return x?.type === 'clock' && x.option === 'counter' && x.advanceAfter === 4 && Boolean(x.sound?.src) ? true : { ...x, sound: x?.sound?.name }; }, 'the transition');
    }],
    [G, 'sl.animation', 'an effect with its options, repeat, trigger and letters one by one; it is saved', async () => {
      const e = await deck(); const b = shape(e, { x: 500, name: 'Button' }); const a = shape(e, { name: 'Mover' });
      await run('sl.animation', { values: { kind: 'entrance', effect: 'fly' } });
      await escape();
      await field('anDir', 'l'); await field('anText', 'letter'); await field('anRepeat', '3'); await field('anStarts', b.id); await field('anAfter', 'dim'); await field('anDecel', 40);
      const x = find(a.id).anim[0];
      expect(x.dir === 'l' && x.by === 'letter' && x.repeat === 3 && x.onClick === b.id && x.after === 'dim' && x.decel === 0.4, () => JSON.stringify(x));
      await same((p) => { const y = p.slides[0].elements.find((q) => q.name === 'Mover')?.anim?.[0]; const trig = p.slides[0].elements.find((q) => q.name === 'Button')?.id; return y?.effect === 'fly' && y.dir === 'l' && y.by === 'letter' && y.repeat === 3 && y.onClick === trig && y.after === 'dim' ? true : y; }, 'the animation', ['pptx', 'odp']);
    }],
    [G, 'sl.animation', 'an effect on some paragraphs, and paragraphs that come with those below them', async () => {
      const e = await deck(); const b = shape(e, { x: 60, y: 60, w: 400, h: 260, name: 'List' });
      e.updateSelected('test', (x) => { const r = (text, level) => ({ ...JSON.parse(JSON.stringify(x.text?.paragraphs?.[0] ?? { align: 'left' })), level, runs: [{ text, font: 'Arial', size: 18, color: '#000000' }] }); x.text = { ...(x.text ?? {}), paragraphs: [r('One', 0), r('Below one', 1), r('Two', 0), r('Three', 0)] }; });
      // The paragraphs marked in the text get the effect; a paragraph put in before them moves it along.
      e.startEditing(b.id); e.selectSpan({ from: [2, 0], to: [3, 5] });
      await run('sl.animation', { values: { kind: 'entrance', effect: 'fade' } }); await escape();
      expect(JSON.stringify(sel().anim?.[0]?.paras) === '[2,3]', () => JSON.stringify(sel().anim));
      await field('anTo', '2'); expect(JSON.stringify(sel().anim[0].paras) === '[2,2]', () => JSON.stringify(sel().anim[0]));
      e.startEditing(b.id); const first = e.editing.box.querySelector('.sp-para'); const copy = first.cloneNode(true); copy.querySelector('.sp-run').textContent = 'Zero'; first.before(copy); e.finishEditing(); await settle();
      expect(JSON.stringify(sel().anim[0].paras) === '[3,3]' && sel().text.paragraphs.length === 5, () => JSON.stringify([sel().anim[0], sel().text.paragraphs.length]));
      await same((p) => { const y = p.slides[0].elements.find((q) => q.name === 'List')?.anim?.[0]; return JSON.stringify(y?.paras) === '[3,3]' || y; }, 'the paragraph', ['pptx', 'odp']);
      await field('anFrom', ''); await field('anText', 'paragraph'); await field('anLevel', '1');
      expect(sel().anim[0].byParagraph && sel().anim[0].byLevel === 1 && !sel().anim[0].paras, () => JSON.stringify(sel().anim[0]));
      const { slidePlan } = await h.mod('/src/slide/player.js');
      expect(slidePlan(e.slide).main.length === 4 && slidePlan(e.slide).main[1].items.length === 2, () => JSON.stringify(slidePlan(e.slide).main.map((s) => s.items.map((i) => i.stage))));
      await same((p) => { const y = p.slides[0].elements.find((q) => q.name === 'List')?.anim?.[0]; return (y?.byParagraph && y.byLevel === 1) || y; }, 'the levels', ['pptx', 'odp']);
    }],
    [G, 'sl.animationPane', 'the time line: a bar dragged changes the delay', async () => {
      const e = await deck(); shape(e); await run('sl.animation', { values: { kind: 'emphasis', effect: 'spin' } }); await escape();
      await run('sl.animationPane');
      expect(document.querySelector('.sl-anim-marks button')?.textContent === '1', 'no number on the slide');
      await drag(await until(() => document.querySelector('[data-anim-bar="0"]'), 3000, 'the bar'), 40, 0);
      expect(sel().anim[0].delay > 0.05, () => JSON.stringify(sel().anim[0]));
      void e;
    }],
    [G, 'sl.drawPath', 'an own path drawn on the slide; its end is dragged; it is saved', async () => {
      const e = await deck(); shape(e); await run('sl.drawPath', { values: { path: 'M0 0 L100 0 L100 50' } }); await escape();
      expect(sel().anim[0].path.startsWith('M0 0'), () => JSON.stringify(sel().anim));
      await drag(await until(() => document.querySelector('[data-path-end]'), 3000, 'the path’s end'), 40, 0);
      const last = sel().anim[0].path.match(/-?[\d.]+/g).slice(-2).map(Number);
      expect(near(last[0], 100 + 40 / e.scale, 2) && near(last[1], 50, 2), () => sel().anim[0].path);
      await same((b) => /L/.test(b.slides[0].elements.find((q) => q.anim)?.anim[0].path ?? '') || b.slides[0].elements.map((q) => q.anim), 'the path', ['pptx', 'odp']);
    }],
    [G, 'sl.previewSlide', 'plays the slide’s transition and animations on the slide itself', async () => {
      const e = await deck(); shape(e, { anim: [{ kind: 'entrance', effect: 'fade', trigger: 'click', duration: 0.2, delay: 0 }] }); e.setSlide('transition', { transition: { type: 'fade', duration: 0.2 } });
      const done = app().commands['sl.previewSlide'].run();
      await until(() => document.querySelector('.slide-preview'), 3000, 'the preview');
      await done; await until(() => !document.querySelector('.slide-preview'), 4000, 'the end of the preview');
    }],
    [G, 'sl.removeAnimations', 'takes every animation off the slide', async () => { const e = await deck(); shape(e, { anim: [{ kind: 'exit', effect: 'fade', trigger: 'click', duration: 0.5 }] }); e.select([]); await run('sl.removeAnimations'); expect(!e.slide.elements.some((x) => x.anim), 'still there'); }],
  ];
}

/** What the presentation's checks share. */
export function kit(h) {
  const { app, expect, until, settle, closeOffice } = h;
  const ed = () => app().activeEditor('slide');
  const sel = () => ed().selected[0];
  const find = (id) => ed().find(id);
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;
  const textOf = (body) => (body?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text ?? '').join('')).join('\n');
  async function deck(slides = 1, keep = false) {
    await closeOffice('slide');
    app().panelState('slide', {}).left = 'slides'; await app().newOffice('slide');
    const e = await until(() => ed(), 5000, 'the presentation');
    await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
    for (let i = 1; i < slides; i += 1) await e.addSlide('titleContent', e.pres.slides.length);
    if (!keep) e.change('test', () => { for (const s of e.pres.slides) { s.elements = []; delete s.transition; } });
    e.go(0);
    await settle();
    return e;
  }
  const shape = (e, extra = {}) => e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 100, fill: { type: 'solid', color: '#4472c4' }, text: { paragraphs: [{ runs: [{ text: 'alpha beta', size: 18 }] }], vAlign: 'middle', wrap: true }, ...extra });
  const table = (e, rows = 3, cols = 3) => e.insert({ type: 'table', x: 60, y: 60, w: cols * 100, h: rows * 40, table: { rows: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_x, c) => ({ text: { vAlign: 'middle', paragraphs: [{ runs: [{ text: `${r}${c}`, size: 14 }] }] } }))), colWidths: Array(cols).fill(100), rowHeights: Array(rows).fill(40), firstRow: true, bandRows: true } });
  async function run(id, arg) {
    const command = app().commands[id];
    expect(command, `no command ${id}`);
    expect(!command.enabled || command.enabled(), `${id} is disabled`);
    const out = await command.run(arg);
    await settle();
    return out;
  }
  const cells = (r0, c0, r1, c1) => { const e = ed(); e.cells = { id: sel().id, r0, c0, r1, c1 }; e.drawSelection(); };
  async function reopen(format) {
    const data = await ed().bytes(format);
    return ed().ctx.core('slide.import', { name: `check.${format}`, data });
  }
  /** `fn(presentation read back)` must be true for every format (else what it returns is shown). */
  const same = async (fn, what, formats = ['pptx', 'odp', 'ppt']) => { for (const f of formats) { const back = await reopen(f); let got; try { got = fn(back); } catch (x) { got = String(x); } expect(got === true, () => `${what} is lost in .${f}: ${JSON.stringify(got)}`); } };
  /** A field of the right panel set to a value. */
  async function field(key, value) {
    const box = await until(() => document.querySelector(`#right-panel [data-f="${key}"]`), 3000, `the field ${key}`);
    if (box.type === 'checkbox') box.checked = value; else box.value = String(value);
    box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  }
  /** Presses in the middle of an element, moves by (dx, dy) px and lets go. */
  async function drag(node, dx, dy) {
    const r = node.getBoundingClientRect(); const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    const at = (k) => ({ clientX: x + dx * k, clientY: y + dy * k, button: 0, buttons: 1, pointerId: 5, isPrimary: true, bubbles: true, cancelable: true });
    node.dispatchEvent(new PointerEvent('pointerdown', at(0)));
    if (dx || dy) for (const k of [0.5, 1]) window.dispatchEvent(new PointerEvent('pointermove', at(k)));
    window.dispatchEvent(new PointerEvent('pointerup', { ...at(1), buttons: 0 }));
    await settle();
  }
  const escape = async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await settle(); };
  /** Opens a command's dialog, lets `set` fill it in and presses a button. */
  async function inDialog(id, set, button = 'ok') {
    const done = run(id);
    const box = await h.dialogBox('office');
    await set(box);
    h.press(box, button);
    await done;
    await settle();
  }
  return { app, settle, near, textOf, ed, sel, find, deck, inDialog, shape, table, run, cells, reopen, same, field, drag, escape };
}
