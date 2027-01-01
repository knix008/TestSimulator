// Checks of the document windows (src/suite/arrange.js, src/sheet/arrange.js): arranging the open documents in
// panes, two side by side scrolling together, the positions reset, hiding and showing a window again, the list
// to switch windows and the Window submenus of the editors. Loaded by test/checks.js; each check:
// [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, sleep, expect, until, settle, closeOffice, WEB } = h;
  const arrange = () => app().suite.arrange;
  const sheetDocs = () => app().state.docs.filter((d) => d.type === 'sheet');
  const rect = (doc) => (doc.view?.el ?? doc.editor.el).getBoundingClientRect();
  const host = () => document.querySelector('#doc-host').getBoundingClientRect();
  const shown = (doc) => { const r = rect(doc); return r.width > 40 && r.height > 40; };
  const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  /** Brings a document to the front by its tab. */
  const front = async (doc) => { document.querySelector(`#tabs [data-tab="${doc.id}"]`).click(); await settle(); await frame(); };
  const run = async (id, arg) => { const c = app().commands[id]; expect(c, `no command ${id}`); expect(!c.enabled || c.enabled(), `${id} is disabled`); await c.run(arg); await settle(); await frame(); };

  /** `n` workbooks with something in them (an empty one would be replaced by the next). */
  async function sheets(n = 3, rows = 1) {
    for (const d of app().state.docs) d.windowHidden = false;
    await closeOffice('sheet');
    for (let i = 0; i < n; i += 1) {
      await app().newOffice('sheet');
      const e = await until(() => app().activeEditor('sheet'), 6000, 'the sheet');
      await e.apply('x', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows: Array.from({ length: rows }, (_, r) => [`book ${i + 1} row ${r + 1}`]) }]);
    }
    // Only these workbooks: documents left open by earlier checks would make more, smaller panes.
    for (const d of app().state.docs.filter((x) => x.type !== 'sheet')) await app().closeDocument(d, { force: true });
    await settle();
    return sheetDocs();
  }
  /** Back to one document in front. */
  async function single() {
    const a = arrange();
    for (const id of ['app.arrangeTiled', 'app.arrangeHorizontal', 'app.arrangeVertical', 'app.arrangeCascade', 'app.sideBySide']) if (app().commands[id].checked()) await run(id);
    expect(!a.mode(), `still arranged: ${a.mode()}`);
  }
  /** The panes of the arrangement: every shown document, not one over another (cascade apart). */
  function panes(mode) {
    const ids = arrange().paneIds();
    const docs = ids.map((id) => app().state.docs.find((d) => d.id === id));
    const visible = app().state.docs.filter((d) => !d.windowHidden);
    expect(docs.length === visible.length, () => `${docs.length} panes of ${visible.length} windows`);
    expect(docs.every(shown), () => `a pane is not shown: ${docs.map((d) => JSON.stringify(rect(d))).join(' ')}`);
    const box = host();
    for (const d of docs) { const r = rect(d); expect(r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1, () => `${d.name} outside: ${JSON.stringify(r)} in ${JSON.stringify(box)}`); }
    if (mode !== 'cascade') for (let i = 0; i < docs.length; i += 1) for (let j = i + 1; j < docs.length; j += 1) expect(!overlap(rect(docs[i]), rect(docs[j])), () => `${docs[i].name} and ${docs[j].name} overlap (${mode})`);
    expect(document.querySelectorAll('#doc-host > .arrange-head').length === docs.length, 'a pane has no title strip');
    return docs;
  }
  /** Each sheet in a pane draws itself at the pane's size. */
  function drawnToSize(docs) {
    for (const d of docs.filter((x) => x.type === 'sheet')) {
      const e = d.editor; const b = e.body.getBoundingClientRect();
      expect(Math.abs(e.viewW - b.width) < 2 && Math.abs(e.viewH - b.height) < 2, () => `${d.name} draws ${e.viewW}×${e.viewH} in ${b.width}×${b.height}`);
    }
  }

  const arrangeCheck = (how, test) => ['windows', `app.arrange${how[0].toUpperCase()}${how.slice(1)}`, `the open documents ${how} in panes of the window; the same again shows one`, async () => {
    const docs = await sheets(3);
    await single();
    await run(`app.arrange${how[0].toUpperCase()}${how.slice(1)}`);
    expect(arrange().mode() === how && app().commands[`app.arrange${how[0].toUpperCase()}${how.slice(1)}`].checked(), 'not arranged');
    const list = panes(how);
    for (const d of docs) expect(list.includes(d), `${d.name} is not arranged`);
    await sleep(100);
    drawnToSize(list);
    test(list.map(rect), list);
    // A press on another pane brings it to the front; the panes stay.
    const other = docs.find((d) => d !== app().activeDoc());
    document.querySelector(`#doc-host > .arrange-head[data-pane-doc="${other.id}"]`).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    await settle(); await frame();
    expect(app().activeDoc() === other && arrange().mode() === how, 'the pane did not come to the front');
    expect(document.querySelector(`#doc-host > .arrange-head.active[data-pane-doc="${other.id}"]`), 'its title strip is not marked');
    await run(`app.arrange${how[0].toUpperCase()}${how.slice(1)}`);
    expect(!arrange().mode() && docs.filter(shown).length === 1 && shown(app().activeDoc()), 'it did not go back to one');
    expect(!document.querySelector('#doc-host > .arrange-head'), 'title strips left');
    await sleep(100);
    drawnToSize([app().activeDoc()]);
  }];

  return [
    arrangeCheck('tiled', (rs) => {
      // Three: one row of one, one of two (a grid).
      const tops = new Set(rs.map((r) => Math.round(r.top)));
      expect(tops.size >= 2 || rs.length < 3, () => `not a grid: ${[...tops]}`);
    }),
    arrangeCheck('horizontal', (rs) => {
      const box = host();
      expect(rs.every((r) => Math.abs(r.width - box.width) < 4), () => `not full width: ${rs.map((r) => r.width)} of ${box.width}`);
      expect(new Set(rs.map((r) => Math.round(r.top))).size === rs.length, 'not one above the other');
    }),
    arrangeCheck('vertical', (rs) => {
      const box = host();
      expect(rs.every((r) => r.height > box.height - 40), () => `not full height: ${rs.map((r) => r.height)}`);
      expect(new Set(rs.map((r) => Math.round(r.left))).size === rs.length, 'not side by side');
    }),
    arrangeCheck('cascade', (rs, docs) => {
      const sorted = [...rs].sort((a, b) => a.top - b.top);
      for (let i = 1; i < sorted.length; i += 1) expect(sorted[i].top > sorted[i - 1].top && sorted[i].left > sorted[i - 1].left, 'no steps down and to the right');
      const front = app().activeDoc();
      const z = (d) => Number((d.view?.el ?? d.editor.el).style.zIndex);
      expect(docs.every((d) => d === front || z(d) < z(front)), 'the document in front is not on top');
    }),
    ['windows', 'app.sideBySide', 'two workbooks side by side, the line between them dragged; again: back to one', async () => {
      const [a, b] = await sheets(2);
      await single();
      await front(a);
      await run('app.sideBySide', { doc: b.id });
      expect(arrange().mode() === 'side' && app().commands['app.sideBySide'].checked(), 'not side by side');
      const ra = rect(a); const rb = rect(b);
      expect(ra.right <= rb.left + 1 && Math.abs(ra.width - rb.width) < 6, () => `${JSON.stringify(ra)} ${JSON.stringify(rb)}`);
      const bar = document.querySelector('#doc-host > .arrange-split');
      expect(bar, 'no line between them');
      const box = host();
      bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + 50 }));
      dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width * 0.3, clientY: box.top + 50 }));
      dispatchEvent(new PointerEvent('pointerup', { clientX: box.left + box.width * 0.3, clientY: box.top + 50 }));
      await frame();
      expect(rect(a).width < rect(b).width * 0.6, () => `the line did not move: ${rect(a).width} ${rect(b).width}`);
      await run('app.sideBySide');
      expect(!arrange().mode() && !shown(b), 'not back to one');
    }],
    ['windows', 'app.syncScroll', 'side by side, a workbook follows the other row by row; turned off it stays', async () => {
      const [a, b] = await sheets(2, 3);
      await single();
      await front(a);
      if (!app().commands['app.syncScroll'].checked()) await run('app.syncScroll');
      await run('app.sideBySide', { doc: b.id });
      const first = (d) => d.editor.geo.rowAt(d.editor.scroller.scrollTop);
      const scrollTo = async (d, row) => { d.editor.scroller.scrollTop = d.editor.geo.y(row); await until(() => first(d) === row, 2000, 'the scroll'); await sleep(150); };
      await scrollTo(a, 30);
      await until(() => first(b) === 30, 2000, () => `the other one is at row ${first(b)}`);
      // Back up by ten: the other goes back by ten too.
      await scrollTo(a, 20);
      await until(() => first(b) === 20, 2000, () => `then at row ${first(b)}`);
      // The other way round.
      await scrollTo(b, 25);
      await until(() => first(a) === 25, 2000, () => `the first one is at row ${first(a)}`);
      await run('app.syncScroll');
      expect(!app().commands['app.syncScroll'].checked(), 'still on');
      await scrollTo(a, 60);
      expect(first(b) === 25, () => `it followed: ${first(b)}`);
      await run('app.syncScroll');
      await run('app.sideBySide');
    }],
    ['windows', 'app.resetWindows', 'the line between two windows side by side back in the middle, the one in front first', async () => {
      const [a, b] = await sheets(2);
      await single();
      await front(b);
      await run('app.sideBySide', { doc: a.id });
      const box = host();
      const bar = document.querySelector('#doc-host > .arrange-split');
      bar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + 50 }));
      dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width * 0.75, clientY: box.top + 50 }));
      dispatchEvent(new PointerEvent('pointerup', {}));
      await frame();
      await front(a);
      expect(rect(b).width > rect(a).width * 1.5, 'the line did not move');
      await run('app.resetWindows');
      expect(Math.abs(rect(a).width - rect(b).width) < 6, () => `${rect(a).width} ${rect(b).width}`);
      expect(rect(a).left < rect(b).left, 'the one in front is not first');
      await run('app.sideBySide');
    }],
    ['windows', 'app.hideWindow', 'the window in front leaves the tabs and the panes, another comes to the front; it stays open', async () => {
      const docs = await sheets(3);
      await single();
      const gone = app().activeDoc();
      await run('app.arrangeTiled');
      await run('app.hideWindow');
      expect(gone.windowHidden && app().activeDoc() !== gone && app().state.docs.includes(gone), 'not hidden');
      expect(!document.querySelector(`#tabs [data-tab="${gone.id}"]`), 'its tab is there');
      expect(!arrange().paneIds().includes(gone.id) && !shown(gone), 'its pane is there');
      expect(arrange().paneIds().length === app().state.docs.filter((d) => !d.windowHidden).length, 'the others are not arranged');
      expect(app().commands['app.unhideWindow'].enabled(), 'unhide is off');
      await run('app.arrangeTiled');
      await run('app.unhideWindow', { doc: gone.id });
      expect(docs.every((d) => !d.windowHidden), 'still hidden');
    }],
    ['windows', 'app.unhideWindow', 'a hidden window comes back to its tab and to the front; with several hidden the window asks which', async () => {
      const [a, b, c] = await sheets(3);
      await single();
      await front(a);
      await run('app.hideWindow');
      await front(b);
      await run('app.hideWindow');
      expect(a.windowHidden && b.windowHidden && ![a, b].includes(app().activeDoc()) && !c.windowHidden, 'not both hidden');
      await run('app.unhideWindow', { doc: b.id });
      expect(!b.windowHidden && app().activeDoc() === b && document.querySelector(`#tabs [data-tab="${b.id}"]`), 'it did not come back');
      // One left: no question.
      await run('app.unhideWindow');
      expect(!a.windowHidden && app().activeDoc() === a, 'the last one did not come back');
      expect(!app().commands['app.unhideWindow'].enabled(), 'unhide is still on');
    }],
    ['windows', 'app.switchWindows', 'a list of the open windows brings one to the front; the View menus have the Window items', async () => {
      const docs = await sheets(3);
      await single();
      const items = arrange().windowItems();
      expect(docs.every((d) => items.some((i) => i.label?.endsWith(d.name))), () => `the list: ${items.map((i) => i.label)}`);
      expect(items.filter((i) => i.checked).length === 1, 'not one marked');
      await items.find((i) => i.label.endsWith(docs[0].name)).run();
      await settle();
      expect(app().activeDoc() === docs[0], 'it did not come to the front');
      if (!WEB) return;
      await run('app.switchWindows', document.querySelector('#tabs'));
      const menu = await until(() => document.querySelector('.popup-menu'), 3000, 'the list');
      const pick = [...menu.querySelectorAll('.menu-item')].find((b) => b.textContent.includes(docs[1].name));
      expect(pick, 'the list has not the window');
      pick.click(); await settle();
      expect(app().activeDoc() === docs[1], 'the pick did not come to the front');
      // The Window submenu in the View menu of each editor.
      const i18n = await h.mod('/src/i18n.js');
      const label = i18n.t('cmd.app.syncScroll');
      for (const kind of ['sheet', 'slide', 'word']) {
        if (kind === 'slide') await app().newOffice('slide');
        if (kind === 'word') await app().newDocument();
        await settle();
        document.querySelector('#menubar [data-menu="view"]').click();
        const view = await until(() => document.querySelector('.popup-menu'), 3000, 'the View menu');
        const sub = [...view.querySelectorAll('.menu-item.has-sub')].find((b) => b.querySelector('.menu-label')?.textContent.trim() === i18n.t('submenu.window'));
        expect(sub, `${kind}: no Window submenu`);
        sub.click();
        await until(() => [...document.querySelectorAll('.popup-menu .menu-label')].some((s) => s.textContent.trim() === label), 3000, `${kind}: no ${label}`);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settle();
      }
      await closeOffice('slide');
    }, WEB],
  ];
}
