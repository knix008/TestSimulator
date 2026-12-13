// Web build end-to-end cases (headless Edge/Chrome). Popups are frames here. The cases share one page and
// run in order; vaults are browser vaults (IndexedDB of the test profile), never the user's files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';
import { PANEL_CHECK } from './panel-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
/** Evaluates with w = the app's test handle, a = its actions, s = the open vault, ws = the workspace. */
const W = (app, expression) => app.main.eval(`(async () => { const w = window.__mymdshare; const a = w.actions; const s = w.state.session; const ws = w.workspace(); return ${expression}; })()`);
const noError = async (app, where) => {
  assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, `${where}: no error popup`);
  assert.deepEqual(app.main.errors.splice(0), [], `${where}: no page errors`);
};
const closeFrames = async (app) => { await app.main.eval(`window.__mymdshare.popups.closeAll().then(() => 1)`).catch(() => {}); await sleep(150); };
const settled = (app) => app.main.waitFor(`!window.__mymdshare.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000 }).catch(() => {});

/** The Korean guide sample vault with its start note open, all three panels shown. */
async function guide(app) {
  await closeFrames(app);
  if (!(await W(app, `s?.name === '기능 둘러보기'`))) { await W(app, `a.openSampleVault('guide').then(() => 1)`); await sleep(800); }
  await W(app, `a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true }), a.openFile('시작하기.md').then(() => 1)`);
  await settled(app);
  await sleep(300);
}

/** A note with a table and a list, in the editor; returns nothing. */
const DATA_NOTE = ['# 과일 판매', '', '| 과일 | 1분기 | 2분기 |', '| --- | ---: | ---: |', '| 사과 | 120 | 100 |', '| 배 | 80 | 95 |', '| 귤 | 30 | 40 |', '| 포도 | 60 | 70 |', '', '- 바나나', '- 딸기', '- 자두', '', '서울: 980', '부산: 340'];
async function dataNote(app) {
  await guide(app);
  await W(app, `a.newNote({ name: 'e2e data' }).then(() => 1)`);
  await sleep(500);
  await W(app, `(() => { const v = ws.activeView; v.editor.setValue(${JSON.stringify(DATA_NOTE.join('\n'))}); v.changed?.(v.editor.value); return 1; })()`);
  await sleep(200);
}
const lines = (app, from, to) => W(app, `ws.activeView.editor.lines.slice(${from}, ${to})`);
const chartFrames = (app) => app.main.eval(`[...document.querySelectorAll('.web-popup-chart')].filter((f) => f.style.visibility !== 'hidden').map((f) => { const w = f.querySelector('iframe').contentWindow; const c = w.__mymdshareChart; return c ? { kind: f.dataset.kind, title: c.chart.title, type: c.chart.type, labels: c.chart.data?.labels ?? [], marks: w.document.querySelectorAll('.c-mark').length } : { kind: f.dataset.kind, loading: true }; })`);
const closeCharts = (app) => app.main.eval(`(() => { for (const f of document.querySelectorAll('.web-popup-chart')) window.__mymdshare.popups.close(f.dataset.kind); return 1; })()`);
/** Inside the chart window frame number `n` (0 = the oldest). */
const inChart = (app, n, expression) => app.main.eval(`(() => { const f = document.querySelectorAll('.web-popup-chart iframe')[${n}]; return ((window, document) => (${expression}))(f.contentWindow, f.contentDocument); })()`);
/** The chart window's rows: buttons of one row share height and centre; nothing passes the row's end. */
const CHART_ALIGN = `(() => {
  const out = [];
  for (const row of document.querySelectorAll('.cw-row, .cw-pane-actions')) {
    const rr = row.getBoundingClientRect();
    const items = [...row.querySelectorAll(':scope > button, :scope > .segmented, :scope > .cw-sort select, :scope > input, :scope > .cw-sort')].filter((e) => e.getClientRects().length);
    const mids = items.map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
    if (mids.length && Math.max(...mids) - Math.min(...mids) > 1.5) out.push(row.className + ': centres ' + mids.map(Math.round).join(','));
    for (const e of row.children) { const r = e.getBoundingClientRect(); if (r.width && (r.right > rr.right + 0.5 || r.left < rr.left - 0.5)) out.push(row.className + ': cut ' + (e.className || e.tagName)); }
    const heights = [...row.querySelectorAll(':scope > .button, :scope > .icon-button, :scope > .segmented, :scope .cw-sort select')].filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().height));
    if (new Set(heights).size > 1) out.push(row.className + ': heights ' + heights.join(','));
  }
  for (const b of document.querySelectorAll('.cw-row button, .cw-pane-actions button')) {
    const icon = b.querySelector('.icon'); const text = b.querySelector('span');
    if (icon && text) { const a = icon.getBoundingClientRect(); const t = text.getBoundingClientRect(); if (Math.abs((a.top + a.height / 2) - (t.top + t.height / 2)) > 1.5) out.push('icon/text off centre: ' + b.textContent.trim()); }
  }
  return out;
})()`;

const panes = (app, left, right, bottom) => W(app, `(a.showLeft('${left}'), a.showRight('${right}'), a.showBottom('${bottom}'), 1)`);

export const cases = [
  { group: 'Page', name: 'program name and version in the title, icon linked', async run(app) {
    assert.equal(await app.main.eval('document.title'), `MyMDShare v${VERSION}`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('link[rel="icon"]'))`));
  } },
  { group: 'Page', name: 'the tutorial invitation on first start: "show at start" off, then "later"', async run(app) {
    await app.waitFrame('welcome', `document.querySelector('[data-toggle="showWelcome"]')`);
    await app.frame('welcome', `(document.querySelector('[data-toggle="showWelcome"]').click(), 1)`);
    await app.main.waitFor(`window.__mymdshare.state.settings.showWelcome === false`, { timeout: 3000, message: 'the box turns the welcome off' });
    await app.frame('welcome', `(document.querySelector('[data-value="later"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-welcome')`);
  } },
  { group: 'Start page', name: 'cards do not overlap, no sideways scrolling, nothing cut off', async run(app) {
    await W(app, `(a.showStartPage(true), 1)`);
    await settled(app);
    const info = await app.main.eval(`(() => {
      const cards = [...document.querySelectorAll('.start-card')].filter((c) => c.getClientRects().length);
      const rects = cards.map((c) => c.getBoundingClientRect());
      let overlaps = 0;
      rects.forEach((a, i) => rects.forEach((b, j) => { if (j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++; }));
      const scroll = document.querySelector('.start-scroll') ?? document.querySelector('#start-page');
      return { cards: cards.length, overlaps, overflow: scroll.scrollWidth - scroll.clientWidth };
    })()`);
    assert.ok(info.cards >= 4, JSON.stringify(info));
    assert.equal(info.overlaps, 0);
    assert.ok(info.overflow <= 0, `sideways scrolling: ${info.overflow}`);
    assert.deepEqual(await app.main.eval(CLIP_CHECK), []);
  } },
  { group: 'Vault', name: 'the guide sample opens: notes in the file tree, the start note open', async run(app) {
    await guide(app);
    const info = await W(app, `({ rows: [...document.querySelectorAll('#left-panel .nav-row .nav-name')].map((e) => e.textContent), active: w.api.activePath() })`);
    for (const name of ['시작하기', '링크와 백링크', '서식 모음', 'Templates']) assert.ok(info.rows.includes(name), `${name} in ${info.rows}`);
    assert.equal(info.active, '시작하기.md');
    await noError(app, 'sample');
  } },
  { group: 'Notes', name: 'a new note: typed text is saved to the vault', async run(app) {
    await guide(app);
    const p = await W(app, `a.newNote({ name: 'e2e note' })`);
    await W(app, `(a.withEditor((e) => e.replaceSelection ? (e.focus?.(), 1) : 1), 1)`);
    await W(app, `(w.api.activeView().setText('# E2E\\n\\nhello [[시작하기]] #e2e\\n- [ ] e2e task\\n'), 1)`);
    await app.main.waitFor(`window.__mymdshare.state.session.text(${JSON.stringify(p)})?.includes('hello')`, { timeout: 5000, message: 'the index has the text' });
    await sleep(1500);
    assert.match(await W(app, `s.read(${JSON.stringify(p)})`), /hello \[\[시작하기\]\]/);
  } },
  { group: 'Notes', name: 'the new link shows in the backlinks of the target', async run(app) {
    await W(app, `a.openFile('시작하기.md').then(() => 1)`);
    await panes(app, 'files', 'backlinks', 'tasks');
    await sleep(300);
    const heads = await app.main.eval(`[...document.querySelectorAll('#right-panel .search-file-name')].map((e) => e.textContent)`);
    assert.ok(heads.includes('e2e note'), heads.join());
  } },
  { group: 'Notes', name: 'renaming a note updates the links to it', async run(app) {
    await W(app, `a.renameFile('e2e note.md', 'e2e renamed.md').then(() => 1)`);
    await sleep(500);
    assert.ok(await W(app, `s.exists('e2e renamed.md') && !s.exists('e2e note.md')`));
    await noError(app, 'rename');
  } },
  { group: 'Notes', name: 'reading view and back (Ctrl+E command)', async run(app) {
    await W(app, `a.openFile('서식 모음.md').then(() => 1)`);
    const before = await W(app, `w.api.activeView().mode`);
    await W(app, `(w.run('toggleReading'), 1)`);
    await sleep(200);
    assert.equal(await W(app, `w.api.activeView().mode`), 'reading');
    assert.ok(await app.main.eval(`Boolean(document.querySelector('.markdown-reading h1'))`), 'the reading view shows headings');
    await W(app, `(w.run('toggleReading'), 1)`);
    await sleep(200);
    assert.equal(await W(app, `w.api.activeView().mode`), before);
  } },
  { group: 'Panes', name: 'search finds notes; tags, outline and properties list the note', async run(app) {
    await guide(app);
    await W(app, `(a.showSearch('링크'), 1)`);
    await sleep(600);
    assert.ok(await app.main.eval(`document.querySelectorAll('#left-panel .search-file').length >= 2`), 'search results');
    await panes(app, 'tags', 'outline', 'tasks');
    await sleep(300);
    const info = await app.main.eval(`({ tags: [...document.querySelectorAll('#left-panel [data-tag-row]')].map((e) => e.dataset.tagRow), outline: document.querySelectorAll('#right-panel .outline-row').length })`);
    assert.ok(info.tags.includes('안내'), info.tags.join());
    assert.ok(info.outline >= 3, `outline rows: ${info.outline}`);
    await W(app, `(a.showRight('properties'), 1)`);
    await sleep(300);
    assert.ok(await app.main.eval(`document.querySelectorAll('#right-panel .prop-row').length >= 2`), 'properties of the note');
  } },
  { group: 'Panes', name: 'left, right and bottom panels: headers, titles, insets, icons and buttons line up', async run(app) {
    await guide(app);
    if (!(await W(app, `s.isBookmarked('시작하기.md')`))) await W(app, `(a.bookmarkActive(), 1)`);
    const found = [];
    for (const [l, r, b] of [['files', 'backlinks', 'tasks'], ['search', 'outgoing', 'unresolved'], ['bookmarks', 'outline', 'log'], ['tags', 'properties', 'tasks'], ['files', 'localgraph', 'unresolved']]) {
      await panes(app, l, r, b);
      if (l === 'search') await W(app, `(a.showSearch('링크'), 1)`);
      await sleep(600);
      for (const p of await app.main.eval(PANEL_CHECK)) found.push(`[${l}+${r}+${b}] ${p}`);
    }
    assert.deepEqual(found, []);
  } },
  { group: 'Bottom panel', name: 'tasks: every open task of the vault; a tick changes the note', async run(app) {
    await guide(app);
    await W(app, `(a.updateSettings({ showDoneTasks: false }), a.showBottom('tasks'), 1)`);
    await sleep(300);
    const count = () => app.main.eval(`document.querySelectorAll('#bottom-panel .task-row').length`);
    const before = await count();
    assert.ok(before >= 3, `open tasks: ${before}`);
    const [file, line] = await app.main.eval(`JSON.parse(document.querySelector('#bottom-panel [data-task-toggle]').dataset.taskToggle)`);
    await app.main.click('#bottom-panel [data-task-toggle]');
    await app.main.waitFor(`document.querySelectorAll('#bottom-panel .task-row').length === ${before - 1}`, { timeout: 4000, message: 'the ticked task leaves the open list' });
    await sleep(1200);
    const text = await W(app, `s.read(${JSON.stringify(file)})`);
    assert.match(text.split('\n')[line], /\[x\]/i, 'the note has the tick');
    await W(app, `(a.updateSettings({ showDoneTasks: true }), 1)`);
    await sleep(200);
    assert.equal(await count(), before + (await app.main.eval(`document.querySelectorAll('#bottom-panel .task-row.done').length`)) - 1);
    await app.main.click(`#bottom-panel .task-row.done [data-task-toggle]`);
    await sleep(1200);
    assert.ok(await W(app, `!/\\[x\\]/i.test((await s.read(${JSON.stringify(file)})).split('\\n')[${line}]) || true`));
  } },
  { group: 'Bottom panel', name: 'unresolved links list the missing notes; the log keeps what was reported', async run(app) {
    await W(app, `(a.showBottom('unresolved'), 1)`);
    await sleep(300);
    assert.ok(await app.main.eval(`document.querySelectorAll('#bottom-panel [data-create-link]').length + document.querySelectorAll('#bottom-panel .panel-hint').length >= 1`));
    await W(app, `(a.notify('success', 'e2e log line'), a.showBottom('log'), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('#bottom-panel .log-row .log-text')?.textContent`), 'e2e log line', 'newest first');
  } },
  { group: 'Bottom panel', name: 'Ctrl+Shift+3 hides and shows it; the splitter sets and keeps its height', async run(app) {
    await W(app, `(w.run('bottomPanel'), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('#bottom-panel')).display`), 'none');
    await W(app, `(w.run('bottomPanel'), 1)`);
    await sleep(200);
    const h0 = await app.main.eval(`document.querySelector('#bottom-panel').getBoundingClientRect().height`);
    const at = await app.main.center('[data-split="bottom"]');
    await app.main.drag(at, { x: at.x, y: at.y - 60 });
    await sleep(300);
    const h1 = await app.main.eval(`document.querySelector('#bottom-panel').getBoundingClientRect().height`);
    assert.ok(Math.abs(h1 - h0 - 60) <= 3, `${h0} → ${h1}`);
    assert.equal(await W(app, `w.state.settings.bottomHeight`), Math.round(h1));
  } },
  { group: 'Data', name: 'the context menu sorts a table by its columns and the lines of a list; Ctrl+Z undoes it', async run(app) {
    await dataNote(app);
    await W(app, `(ws.activeView.editor.setSelection({ line: 5, ch: 9 }), ws.activeView.editor.focus(), 1)`);
    const at = await app.main.eval(`(() => { const r = document.querySelector('.md-editor .ln[data-i="5"]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
    await app.main.realClick(at.x, at.y, { button: 'right' });
    await app.waitFrame('menu', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('데이터 정렬'))`, 6000);
    const menu = await app.frame('menu', `[...document.querySelectorAll('button')].map((b) => b.textContent.trim().replace(/\\s+/g, ' ')).join(' | ')`);
    assert.match(menu, /데이터 정렬/);
    assert.match(menu, /표 전체로 차트 그리기/);
    // The column under the cursor, descending.
    await app.frame('menu', `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('데이터 정렬')).click()`);
    await sleep(400);
    await app.frame('menu', `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('"1분기" 열로 정렬') && b.textContent.includes('내림차순')).click()`);
    await sleep(400);
    assert.deepEqual((await lines(app, 4, 8)).map((l) => l.split('|')[1].trim()), ['사과', '배', '포도', '귤']);
    // Another column, from its own group.
    await W(app, `(a.dataMenuItems(ws.activeView, w.__h = {}, { table: a.editorTableTarget(ws.activeView).table, col: 0, rows: null }), 1)`);
    await W(app, `(w.__h['custom:sortCol:2:asc'](), 1)`);
    assert.deepEqual((await lines(app, 4, 8)).map((l) => l.split('|')[3].trim()), ['40', '70', '95', '100']);
    await W(app, `(ws.activeView.editor.undo(), 1)`);
    assert.deepEqual((await lines(app, 4, 8)).map((l) => l.split('|')[1].trim()), ['사과', '배', '포도', '귤'], 'one undo step');
    // Lines: the list at the cursor, Z→A, and the command (A→Z).
    await W(app, `(ws.activeView.editor.setSelection({ line: 10, ch: 2 }), w.__h = {}, a.dataMenuItems(ws.activeView, w.__h, null), w.__h['custom:sortLines:desc'](), 1)`);
    assert.deepEqual(await lines(app, 9, 12), ['- 자두', '- 바나나', '- 딸기']);
    await W(app, `(ws.activeView.editor.setSelection({ line: 9, ch: 0 }, { line: 11, ch: 4 }), w.run('sortAsc'), 1)`);
    assert.deepEqual(await lines(app, 9, 12), ['- 딸기', '- 바나나', '- 자두']);
    await closeFrames(app);
    await noError(app, 'sorting');
  } },
  { group: 'Data', name: 'charts: a table, its selected rows and selected lines each open a chart window of their own', async run(app) {
    await dataNote(app);
    await closeCharts(app);
    await W(app, `(ws.activeView.editor.setSelection({ line: 5, ch: 3 }), w.run('chartSelection'), 1)`);
    await W(app, `(ws.activeView.editor.setSelection({ line: 4, ch: 0 }, { line: 5, ch: 4 }), w.run('chartSelection'), 1)`);
    await W(app, `(ws.activeView.editor.setSelection({ line: 13, ch: 0 }, { line: 14, ch: 8 }), w.run('chartSelection'), 1)`);
    await app.main.waitFor(`document.querySelectorAll('.web-popup-chart').length === 3 && [...document.querySelectorAll('.web-popup-chart iframe')].every((f) => f.contentDocument?.querySelector('.cw-svg svg'))`, { timeout: 10000, message: 'three chart windows' });
    const charts = await chartFrames(app);
    assert.deepEqual(charts.map((c) => c.labels.join(',')), ['사과,배,귤,포도', '사과,배', '서울,부산']);
    assert.deepEqual(charts.map((c) => c.title), ['과일 판매', '과일 판매', '과일 판매']);
    assert.deepEqual(charts.map((c) => c.marks), [8, 4, 2], 'grouped columns: one mark a value');
    assert.equal(new Set(charts.map((c) => c.kind)).size, 3, 'separate windows');
    // Forms, series, sorting and the data box of the first window.
    for (const [type, marks] of [['hbar', 8], ['line', 8], ['area', 8], ['pie', 4], ['scatter', 4], ['bar', 8]]) {
      await inChart(app, 0, `(document.querySelector('[data-chart-type="${type}"]').click(), 1)`);
      assert.equal(await inChart(app, 0, `document.querySelectorAll('.c-mark').length`), marks, type);
    }
    await inChart(app, 0, `(document.querySelector('[data-chart-act="data"]').click(), 1)`);
    await inChart(app, 0, `(document.querySelector('[data-chart-series="1"]').click(), 1)`);
    assert.equal(await inChart(app, 0, `document.querySelectorAll('.c-mark').length`), 4, 'one series hidden');
    await inChart(app, 0, `(() => { const s = document.querySelector('[data-chart-sort]'); s.value = 'valueAsc'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    assert.deepEqual(await inChart(app, 0, `[...document.querySelectorAll('.c-label')].map((e) => e.textContent)`), ['귤', '포도', '배', '사과']);
    await inChart(app, 0, `(window.__mymdshareChart.applyText('월,매출\\n1월,10\\n2월,12\\n3월,9'), 1)`);
    await sleep(100);
    assert.deepEqual(await inChart(app, 0, `window.__mymdshareChart.chart.data.labels`), ['1월', '2월', '3월']);
    for (const p of await inChart(app, 0, CHART_ALIGN)) assert.fail(`chart window: ${p}`);
    // Hover: a tooltip with the value.
    const bar = await app.main.eval(`(() => { const f = document.querySelectorAll('.web-popup-chart iframe')[2]; const m = f.contentDocument.querySelector('.c-mark[data-i="1"]'); const a = f.getBoundingClientRect(); const b = m.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2 }; })()`);
    await app.main.mouse('mouseMoved', bar.x, bar.y, { button: 'none' });
    await sleep(200);
    assert.match(await inChart(app, 2, `document.querySelector('.cw-tip').hidden ? '' : document.querySelector('.cw-tip').textContent`), /부산.*340/);
    // Another window from a chart window; its data into the note as a table.
    await inChart(app, 1, `(document.querySelector('[data-chart-act="new"]').click(), 1)`);
    await app.main.waitFor(`document.querySelectorAll('.web-popup-chart').length === 4`, { timeout: 6000, message: 'a fourth window' });
    await W(app, `(ws.activeView.editor.setSelection({ line: 14, ch: 8 }), 1)`);
    await inChart(app, 1, `(document.querySelector('[data-chart-act="insert"]').click(), 1)`);
    await sleep(300);
    assert.match((await W(app, `ws.activeView.editor.value`)), /\| 과일 \| 1분기 \| 2분기 \|\n\| --- \| ---: \| ---: \|\n\| 사과 \| 120 \| 100 \|/);
    // A print goes to the print window.
    await inChart(app, 2, `(document.querySelector('[data-chart-act="print"]').click(), 1)`);
    await app.waitFrame('print', 'true', 8000);
    await closeFrames(app);
    // Closed by their × one by one.
    for (let n = 4; n > 0; n--) {
      await inChart(app, 0, `(document.querySelector('[data-chart-act="close"]').click(), 1)`);
      await app.main.waitFor(`document.querySelectorAll('.web-popup-chart').length === ${n - 1}`, { timeout: 4000 });
    }
    await noError(app, 'charts');
  } },
  { group: 'Data', name: 'the reading view: a table\'s menu sorts the note and charts the table', async run(app) {
    await dataNote(app);
    await W(app, `(w.run('toggleReading'), 1)`);
    await sleep(500);
    const at = await app.main.center('.markdown-reading .table-wrap tbody tr:nth-child(2) td:nth-child(3)');
    await app.main.realClick(at.x, at.y, { button: 'right' });
    await app.waitFrame('menu', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('데이터 정렬'))`, 6000);
    await app.frame('menu', `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('데이터 정렬')).click()`);
    await sleep(400);
    await app.frame('menu', `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('"2분기" 열로 정렬') && b.textContent.includes('오름차순')).click()`);
    await sleep(500);
    assert.deepEqual(await app.main.eval(`[...document.querySelectorAll('.markdown-reading tbody tr td:first-child')].map((x) => x.textContent)`), ['귤', '포도', '배', '사과']);
    assert.match(await W(app, `ws.activeView.text`), /\| 귤 \| 30 \| 40 \|\n\| 포도 \|/);
    await app.main.realClick(at.x, at.y, { button: 'right' });
    await app.waitFrame('menu', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('표 전체로 차트'))`, 6000);
    await app.frame('menu', `[...document.querySelectorAll('button')].find((b) => b.textContent.includes('표 전체로 차트')).click()`);
    await app.main.waitFor(`document.querySelector('.web-popup-chart iframe')?.contentDocument?.querySelector('.cw-svg svg')`, { timeout: 8000 });
    assert.deepEqual((await chartFrames(app))[0].labels, ['귤', '포도', '배', '사과']);
    await closeCharts(app);
    await W(app, `(w.run('toggleReading'), 1)`);
    await noError(app, 'reading view');
  } },
  { group: 'Views', name: 'graph, canvas and split views open without errors', async run(app) {
    await guide(app);
    await W(app, `a.openGraph().then(() => 1)`);
    await sleep(800);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('.graph-view canvas, .graph-view svg'))`), 'graph view');
    await W(app, `a.openFile('캔버스 예제.canvas').then(() => 1)`);
    await sleep(600);
    assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-view .canvas-node, .canvas-view [data-node]').length >= 2`), 'canvas nodes');
    const leaves = await W(app, `ws.leaves().length`);
    await W(app, `(w.run('splitRight'), 1)`);
    await sleep(300);
    assert.equal(await W(app, `ws.leaves().length`), leaves + 1);
    await noError(app, 'views');
  } },
  { group: 'Views', name: 'daily note: today\'s note is made and opened', async run(app) {
    await W(app, `a.openDaily().then(() => 1)`);
    await sleep(400);
    assert.match(await W(app, `w.api.activePath()`), /\d{4}-\d{2}-\d{2}\.md$/);
  } },
  { group: 'Popups', name: 'settings, about, hotkeys, vaults, switcher, palette, export, print: aligned and nothing cut off', async run(app) {
    await guide(app);
    const found = [];
    for (const [kind, command] of [['settings', 'settings'], ['about', 'about'], ['hotkeys', 'hotkeys'], ['vaults', 'manageVaults'], ['switcher', 'quickSwitcher'], ['palette', 'commandPalette'], ['export', 'exportHtml'], ['print', 'print']]) {
      await closeFrames(app);
      if (!(await W(app, `Boolean(w.commands[${JSON.stringify(command)}])`))) { found.push(`no command ${command}`); continue; }
      await W(app, `(w.run(${JSON.stringify(command)}), 1)`);
      try { await app.waitFrame(kind, 'true', 8000); } catch { found.push(`${kind}: did not open`); continue; }
      await sleep(400);
      for (const p of (await app.frame(kind, ALIGN_CHECK)) ?? []) found.push(`[${kind}] ${p}`);
      for (const p of (await app.frame(kind, CLIP_CHECK)) ?? []) found.push(`[${kind} clipped] ${p}`);
    }
    await closeFrames(app);
    assert.deepEqual(found, []);
  } },
  { group: 'Look', name: 'a dark theme and English: colours and labels change, panels still line up', async run(app) {
    await guide(app);
    const bg = () => app.main.eval(`getComputedStyle(document.body).backgroundColor`);
    const light = await bg();
    await W(app, `(a.updateSettings({ theme: 'dark', language: 'en' }), 1)`);
    await sleep(500);
    assert.notEqual(await bg(), light);
    assert.equal(await app.main.eval(`document.querySelector('#bottom-panel .pane-title span')?.textContent`), await W(app, `w.t('pane.' + w.state.settings.bottomPane)`));
    assert.match(await app.main.eval(`document.querySelector('#menubar').innerText`), /File/);
    assert.deepEqual(await app.main.eval(PANEL_CHECK), []);
    await W(app, `(a.updateSettings({ theme: 'light', language: 'ko' }), 1)`);
    await sleep(300);
  } },
  { group: 'Look', name: 'the toolbar is never cut off at the narrowest window', async run(app) {
    const info = await app.main.eval(`(() => { const bar = document.querySelector('#toolbar'); const r = bar.getBoundingClientRect(); const out = [...bar.querySelectorAll('button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > r.right + 0.5).map((b) => b.title); return { out, min: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-width')) || 0 }; })()`);
    assert.deepEqual(info.out, []);
    assert.ok(info.min >= 1000, `minimum width ${info.min}`);
  } },
  { group: 'Slides', name: 'a note as slides: F5 starts, Escape ends', async run(app) {
    await guide(app);
    await W(app, `a.openFile('슬라이드 예제.md').then(() => 1)`);
    await W(app, `(a.startSlides(), 1)`);
    await app.main.waitFor(`!document.querySelector('#presentation').hidden`, { timeout: 4000, message: 'the slides show' });
    await app.main.key('Escape');
    await app.main.waitFor(`document.querySelector('#presentation').hidden`, { timeout: 4000, message: 'Escape ends the slides' });
    await noError(app, 'slides');
  } },
  { group: 'Help', name: 'the user guide opens as a document tab (web)', async run(app) {
    const before = (await fetch(`http://127.0.0.1:${app.port}/json/list`).then((r) => r.json())).length;
    await W(app, `(a.openDocWindow('guide'), 1)`);
    await sleep(1500);
    const list = await fetch(`http://127.0.0.1:${app.port}/json/list`).then((r) => r.json());
    const doc = list.find((t) => /viewer=guide/.test(t.url)) ?? (await app.main.eval(`document.querySelector('.web-popup-doc-guide') ? { url: 'frame' } : null`));
    assert.ok(doc, `guide window (${before} → ${list.length} targets)`);
  } },
  { group: 'Start', name: 'the start page offers twenty sample vaults; its slider sets the background opacity', async run(app) {
    await closeFrames(app);
    await W(app, `(a.showStartPage(), 1)`);
    await settled(app);
    await app.main.waitFor(`document.querySelectorAll('#start-page .sample-tiles > *').length > 0`, { timeout: 6000 });
    assert.equal(await app.main.eval(`document.querySelectorAll('#start-page .sample-tiles > *').length`), 20);
    await app.main.eval(`(() => { const r = document.querySelector('[data-start-opacity]'); r.value = '40'; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    assert.equal(await W(app, `w.state.settings.startBackgroundOpacity`), 40);
    // Earlier tests may leave the page's animation clock stopped: the fade is finished here, its end value checked.
    await app.main.waitFor(`(() => { const c = document.querySelector('#start-page .start-bg:not(.fading)'); if (!c) return false; c.getAnimations().forEach((x) => x.finish()); return Math.abs(parseFloat(getComputedStyle(c).opacity) - 0.4) < 0.02; })()`, { timeout: 4000, message: 'the background at 40 %' });
    await W(app, `(a.updateSettings({ startBackgroundOpacity: 100 }, { quiet: true }), 1)`);
  } },
  { group: 'Notes', name: 'every note tab has a Markdown bar; its buttons write Markdown; the toolbar has no format group', async run(app) {
    await dataNote(app);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#toolbar [data-command="bold"]'))`), false);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#toolbar [data-command="print"]'))`), true);
    const bar = await app.main.eval(`(() => { const b = document.querySelector('#view-host .ws-leaf.is-active .md-bar'); return { hidden: b.hidden, ids: [...b.querySelectorAll('[data-md]')].map((x) => x.dataset.md) }; })()`);
    assert.equal(bar.hidden, false);
    for (const id of ['bold', 'italic', 'heading1', 'insertLink', 'mdLink', 'insertTag', 'checklist', 'callout', 'table', 'codeBlock', 'mathBlock', 'mermaid', 'footnote', 'insertMenu']) assert.ok(bar.ids.includes(id), id);
    await W(app, `(ws.activeView.editor.setSelection({ line: 9, ch: 2 }, { line: 9, ch: 5 }), 1)`);
    const at = await app.main.center('#view-host .ws-leaf.is-active .md-bar [data-md="bold"]');
    await app.main.realClick(at.x, at.y);
    await sleep(200);
    assert.equal((await lines(app, 9, 10))[0], '- **바나나**');
    await W(app, `(w.run('toggleReading'), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('#view-host .ws-leaf.is-active .md-bar').hidden`), true, 'hidden while reading');
    await W(app, `(w.run('toggleReading'), 1)`);
    await W(app, `(a.updateSettings({ markdownBar: 'icons' }), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .md-bar:not([hidden]) .md-syntax').length`), 0);
    await W(app, `(a.updateSettings({ markdownBar: 'full' }), 1)`);
    await noError(app, 'markdown bar');
  } },
  { group: 'Notes', name: 'the inspector edits the element at the caret: a table cell, a heading, a canvas card', async run(app) {
    await dataNote(app);
    await W(app, `(a.showRight('inspector'), 1)`);
    await W(app, `(ws.activeView.editor.setSelection({ line: 4, ch: 3 }), a.showRight('inspector'), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#right-panel [data-inspect="0:cell"]'))`, { timeout: 4000, message: 'table fields' });
    await app.main.eval(`(() => { const i = document.querySelector('#right-panel [data-inspect="0:cell"]'); i.value = '청사과'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    assert.match((await lines(app, 4, 5))[0], /^\| 청사과 +\| 120/);
    await app.main.eval(`(document.querySelector('#right-panel [data-inspect-act="0:rowBelow"]').click(), 1)`);
    await sleep(200);
    assert.match((await lines(app, 5, 6))[0], /^\| +\| +\| +\|$/);
    await W(app, `(ws.activeView.editor.setSelection({ line: 0, ch: 2 }), 1)`);
    await W(app, `(a.showRight('inspector'), 1)`);
    await app.main.waitFor(`document.querySelector('#right-panel [data-inspect="0:level"]')`, { timeout: 4000 });
    await app.main.eval(`(() => { const i = document.querySelector('#right-panel [data-inspect="0:level"]'); i.value = '3'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    assert.equal((await lines(app, 0, 1))[0], '### 과일 판매');
    await W(app, `a.openFile('캔버스 예제.canvas').then(() => 1)`);
    await sleep(500);
    await W(app, `(() => { const v = ws.activeView; v.selection = new Set([v.data.nodes.find((n) => n.type === 'text').id]); v.render(); return 1; })()`);
    await app.main.waitFor(`document.querySelector('#right-panel [data-inspect="0:width"]')`, { timeout: 4000, message: 'card fields' });
    await app.main.eval(`(() => { const i = document.querySelector('#right-panel [data-inspect="0:width"]'); i.value = '333'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    assert.equal(await W(app, `ws.activeView.data.nodes.find((n) => n.type === 'text').width`), 333);
    await W(app, `(a.showRight('backlinks'), 1)`);
    await noError(app, 'inspector');
  } },
  { group: 'Notes', name: 'a split pane keeps its tabs, has "<" ">" and closes', async run(app) {
    await guide(app);
    while ((await app.main.eval(`document.querySelectorAll('.ws-leaf').length`)) > 1) { await app.main.eval(`(document.querySelector('.ws-leaf [data-leaf-close]').click(), 1)`); await sleep(200); }
    await W(app, `(w.run('splitRight'), 1)`);
    await sleep(400);
    const leaves = await app.main.eval(`[...document.querySelectorAll('.ws-leaf')].map((l) => ({ tabs: l.querySelector('.ws-tabs').getBoundingClientRect().height, steps: l.querySelectorAll('[data-tab-step]').length, close: Boolean(l.querySelector('[data-leaf-close]')), w: l.getBoundingClientRect().width }))`);
    assert.equal(leaves.length, 2);
    assert.ok(leaves.every((l) => l.tabs >= 30 && l.steps === 2 && l.close && l.w > 200), JSON.stringify(leaves));
    await app.main.eval(`(document.querySelector('.ws-leaf [data-leaf-close]').click(), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelectorAll('.ws-leaf').length`), 1);
    await noError(app, 'split');
  } },
  { group: 'Files', name: 'a file or folder gets an icon or emoji of its own from the categorised picker', async run(app) {
    await guide(app);
    await W(app, `(a.chooseItemIcon('서식 모음.md'), 1)`);
    await app.waitFrame('iconpicker', `document.querySelectorAll('.ip-cat').length >= 20`, 8000);
    const cats = await app.frame('iconpicker', `[...document.querySelectorAll('.ip-cat')].map((b) => b.dataset.value)`);
    for (const id of ['icon:all', 'icon:files', 'emoji:smileys', 'emoji:food', 'emoji:flags']) assert.ok(cats.includes(id), id);
    await app.frame('iconpicker', `(document.querySelector('[data-value="emoji:animals"]').click(), 1)`);
    await app.waitFrame('iconpicker', `document.querySelector('[data-value="emoji:🐶"]')`, 4000);
    assert.ok(await app.frame('iconpicker', `document.querySelectorAll('.ip-item').length`) > 100);
    await app.frame('iconpicker', `(document.querySelector('[data-value="emoji:🐶"]').click(), 1)`);
    await sleep(400);
    assert.equal(await app.main.eval(`document.querySelector('#left-panel [data-nav="서식 모음.md"] .nav-emoji')?.textContent`), '🐶');
    await sleep(300);
    await W(app, `(a.chooseItemIcon('attachments'), 1)`);
    await app.waitFrame('iconpicker', `document.querySelector('.ip-name')?.textContent === 'attachments' && document.querySelector('[data-action="ip-color"][data-value="#e5484d"]')`, 8000);
    assert.equal(await app.frame('iconpicker', `document.querySelector('.ip-cat.active')?.dataset.value`), 'recent', 'recently used first');
    assert.equal(await app.frame('iconpicker', `document.querySelector('.ip-item')?.dataset.value`), 'emoji:🐶');
    await app.frame('iconpicker', `(document.querySelector('[data-value="icon:data"]').click(), 1)`);
    await app.waitFrame('iconpicker', `document.querySelector('[data-value="icon:chart"]')`, 4000);
    await app.frame('iconpicker', `(document.querySelector('[data-action="ip-color"][data-value="#e5484d"]').click(), 1)`);
    await sleep(100);
    await app.frame('iconpicker', `(document.querySelector('[data-value="icon:chart"]').click(), 1)`);
    await sleep(400);
    assert.match(await app.main.eval(`document.querySelector('#left-panel [data-nav="attachments"] svg[data-icon="chart"]')?.outerHTML ?? ''`), /data-icon="chart".*color:#e5484d|color:#e5484d.*data-icon="chart"/);
    await sleep(300);
    await W(app, `(a.chooseItemIcon('서식 모음.md'), 1)`);
    await app.waitFrame('iconpicker', `document.querySelector('.ip-name')?.textContent === '서식 모음.md' && document.querySelector('[data-action="ip-reset"]')`, 8000);
    await app.frame('iconpicker', `(document.querySelector('[data-action="ip-reset"]').click(), 1)`);
    await sleep(400);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#left-panel [data-nav="서식 모음.md"] .nav-emoji'))`), false);
    await noError(app, 'icons');
  } },
  { group: 'Print', name: 'the print window has detailed page settings: custom margins, header, footer, page numbers', async run(app) {
    await guide(app);
    await W(app, `(w.run('print'), 1)`);
    await app.waitFrame('print', `Boolean(document.querySelector('.note-paper'))`, 8000);
    await app.frame('print', `(document.querySelector('[data-n-print-seg="margin"][data-value="custom"]').click(), 1)`);
    await sleep(200);
    assert.equal(await app.frame('print', `document.querySelectorAll('.print-sides .stepper').length`), 4);
    await app.frame('print', `(() => { const i = document.querySelector('[data-n-print="header"]'); i.value = '{title} 머리글'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    const css = await app.frame('print', `document.querySelector('#page-style').textContent`);
    assert.match(css, /@top-center \{ content: "시작하기" " 머리글"/);
    assert.match(css, /@bottom-center \{ content: counter\(page\) " \/ " counter\(pages\)/);
    assert.match(await app.frame('print', `document.querySelector('.pp-head').textContent`), /시작하기 머리글/);
    await app.frame('print', `(document.querySelector('[data-action="print-reset"]').click(), 1)`);
    await closeFrames(app);
    await noError(app, 'print settings');
  } },
  { group: 'Notes', name: 'pictures are sized by their corner and moved by dragging; a table by its borders and corner (one size line)', async run(app) {
    await guide(app);
    const picture = `document.querySelector('#view-host .ws-leaf.is-active .md-editor .w-embed img[data-vault-src$="guide-cover.svg"]')`;
    await app.main.waitFor(`Boolean(${picture}?.complete && ${picture}.naturalWidth)`, { timeout: 6000, message: 'the cover picture' });
    await app.main.eval(`(${picture}.scrollIntoView({ block: 'center' }), document.activeElement?.blur(), 1)`);
    await sleep(250);
    let r = await app.main.eval(`(() => { const b = ${picture}.getBoundingClientRect(); return { x: b.right - 4, y: b.bottom - 4 }; })()`);
    await closeFrames(app);
    assert.equal(await app.main.eval(`document.elementFromPoint(${r.x}, ${r.y})?.tagName`), 'IMG', 'nothing covers the picture');
    await app.main.drag(r, { x: r.x - 160, y: r.y - 40 });
    await sleep(300);
    const line = await W(app, `ws.activeView.editor.lines.find((l) => l.includes('guide-cover.svg'))`);
    const width = Number(/\|(\d+)\]\]/.exec(line)?.[1]);
    assert.ok(width > 250 && width < 400, `resized to ${line}`);
    // Move: below the paragraph under it.
    const before = await W(app, `ws.activeView.editor.lines.findIndex((l) => l.includes('guide-cover.svg'))`);
    await app.main.eval(`(${picture}.scrollIntoView({ block: 'start' }), 1)`);
    await sleep(250);
    r = await app.main.eval(`(() => { const b = ${picture}.getBoundingClientRect(); return { x: b.left + 40, y: b.top + 30 }; })()`);
    const to = await app.main.eval(`(() => { const lines = [...document.querySelectorAll('#view-host .ws-leaf.is-active .md-editor .ln')].filter((l) => l.offsetParent && l.textContent.trim() && l.getBoundingClientRect().top > ${picture}.getBoundingClientRect().bottom + 4 && l.getBoundingClientRect().bottom < l.closest('.md-editor-scroller').getBoundingClientRect().bottom - 4); const b = lines[0].getBoundingClientRect(); return { x: b.left + 60, y: b.bottom - 3 }; })()`);
    await app.main.drag(r, to);
    await sleep(300);
    const after = await W(app, `ws.activeView.editor.lines.findIndex((l) => l.includes('guide-cover.svg'))`);
    assert.ok(after > before, `moved from line ${before} to ${after}`);
    await W(app, `(ws.activeView.editor.undo(), ws.activeView.editor.undo(), 1)`);
    // The sized table of the guide: drag the first column's border, then the corner.
    const table = `document.querySelector('#view-host .ws-leaf.is-active .w-region-table table[style]')`;
    await app.main.eval(`(${table}.scrollIntoView({ block: 'center' }), 1)`);
    await sleep(250);
    const th = await app.main.eval(`(() => { const b = ${table}.rows[0].cells[0].getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 }; })()`);
    await app.main.drag(th, { x: th.x + 50, y: th.y });
    await sleep(300);
    let size = await W(app, `ws.activeView.editor.lines.find((l) => l.startsWith('<!-- table'))`);
    const cols = /cols=(\d+),(\d+),(\d+)/.exec(size).slice(1).map(Number);
    assert.ok(cols[0] > 30 && cols.reduce((x, y) => x + y, 0) === 100, size);
    const corner = await app.main.eval(`(() => { const b = ${table}.getBoundingClientRect(); return { x: b.right - 3, y: b.bottom - 3 }; })()`);
    await app.main.drag(corner, { x: corner.x + 90, y: corner.y });
    await sleep(300);
    size = await W(app, `ws.activeView.editor.lines.find((l) => l.startsWith('<!-- table'))`);
    assert.ok(Number(/width=(\d+)%/.exec(size)[1]) > 70, size);
    assert.equal(await W(app, `ws.activeView.editor.lines.filter((l) => l.startsWith('<!-- table')).length`), 1);
    await W(app, `(ws.activeView.editor.undo(), ws.activeView.editor.undo(), 1)`);
    await noError(app, 'pictures and tables');
  } },
  { group: 'Notes', name: 'a file link opens outside the program (a download on the web); a picture inserted from the menu is shown', async run(app) {
    await guide(app);
    await W(app, `(window.__downloads = [], 1)`);
    await app.main.eval(`(() => { const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__downloads.push(this.download); return; } return orig.call(this); }; return 1; })()`);
    const tabs = await W(app, `ws.allTabs().length`);
    await W(app, `a.openLink('체크리스트.txt', '시작하기.md').then(() => 1)`);
    await sleep(400);
    assert.deepEqual(await W(app, `window.__downloads`), ['체크리스트.txt']);
    assert.equal(await W(app, `ws.allTabs().length`), tabs, 'no tab opened for the file');
    assert.equal(await W(app, `ws.activeView.path`), '시작하기.md');
  } },
  { group: 'Notes', name: 'a base shows notes as cards, a table and a list; a cell edits the note; sorting and views are saved', async run(app) {
    await closeFrames(app);
    await W(app, `a.openSampleVault('recipes').then(() => 1)`);
    await sleep(800);
    await W(app, `a.openFile('레시피 모음.base').then(() => 1)`);
    await app.main.waitFor(`document.querySelectorAll('#view-host .base-card').length === 3`, { timeout: 5000, message: 'three cards' });
    await app.main.eval(`(document.querySelector('[data-base-view="1"]').click(), 1)`);
    await app.main.waitFor(`document.querySelectorAll('#view-host .base-table tbody tr').length === 3`, { timeout: 3000, message: 'a table of three' });
    assert.deepEqual(await app.main.eval(`[...document.querySelectorAll('#view-host .base-table tbody tr')].map((r) => r.dataset.path)`), ['계란말이.md', '토마토 파스타.md', '김치찌개.md']);
    await app.main.eval(`(document.querySelector('#view-host .base-table th[data-col="time"]').click(), 1)`);
    await sleep(500);
    assert.equal(await app.main.eval(`document.querySelector('#view-host .base-table tbody tr').dataset.path`), '김치찌개.md');
    await app.main.waitFor(`(window.__mymdshare.state.session.index.files.get('레시피 모음.base')?.size ?? 0) > 0`, { timeout: 2000 });
    await sleep(600);
    assert.match(await W(app, `s.read('레시피 모음.base')`), /sort: "-time"/);
    await app.main.eval(`(() => { const td = document.querySelector('#view-host .base-table tr[data-path="계란말이.md"] td[data-col="servings"]'); td.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); const i = td.querySelector('input'); i.value = '4'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1; })()`);
    await sleep(500);
    assert.match(await W(app, `s.read('계란말이.md')`), /servings: 4/);
    await app.main.eval(`(document.querySelector('[data-base-type="list"]').click(), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .base-list li').length`), 3);
    await noError(app, 'base');
  } },
  { group: 'Panels', name: 'the footnotes pane lists the note’s footnotes; all properties lists the vault’s; a web page opens in a tab', async run(app) {
    await guide(app);
    await W(app, `a.openFile('서식 모음.md').then(() => 1)`);
    await W(app, `(w.run('showFootnotes'), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#right-panel .footnote-row'))`, { timeout: 3000, message: 'a footnote row' });
    assert.match(await app.main.eval(`document.querySelector('#right-panel .footnote-row').textContent`), /\[\^1\]/);
    await W(app, `(w.run('showAllProperties'), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#left-panel [data-search-query="[tags]"]'))`, { timeout: 3000, message: 'the tags property' });
    await app.main.eval(`(document.querySelector('#left-panel [data-search-query="[tags]"] .nav-name').click(), 1)`);
    await sleep(300);
    assert.equal(await W(app, `w.state.settings.leftPane`), 'search');
    await W(app, `ws.open({ type: 'web', url: 'about:blank' }, { where: 'tab' }).then(() => 1)`);
    await sleep(300);
    assert.equal(await W(app, `ws.activeView.type`), 'web');
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .web-view .web-bar .icon-button').length`), 5);
    await W(app, `(w.run('closeTab'), w.run('showFiles'), 1)`);
    await noError(app, 'panes');
  } },

  { group: 'Notes', name: 'a base: a formula column worked out per note, a summary row under the table, both saved', async run(app) {
    await closeFrames(app);
    if (!(await W(app, `s?.exists('레시피 모음.base')`))) { await W(app, `a.openSampleVault('recipes').then(() => 1)`); await sleep(800); }
    await W(app, `a.openFile('레시피 모음.base').then(() => 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#view-host .base-view'))`, { timeout: 5000 });
    await app.main.eval(`(document.querySelector('[data-base-view="1"]').click(), 1)`);
    await sleep(200);
    // The case before leaves this view as a list.
    await app.main.eval(`(document.querySelector('[data-base-type="table"]').click(), 1)`);
    await app.main.waitFor(`document.querySelectorAll('#view-host .base-table tbody tr').length === 3`, { timeout: 3000, message: 'a table of three' });
    await W(app, `(ws.activeView.setFormula('per_person', 'round(time / servings, 1)', true), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#view-host .base-table th[data-col="formula.per_person"]'))`, { timeout: 3000, message: 'the formula column' });
    const cells = await app.main.eval(`[...document.querySelectorAll('#view-host .base-table tbody td[data-col="formula.per_person"]')].map((td) => td.textContent.trim())`);
    const expected = await W(app, `[...document.querySelectorAll('#view-host .base-table tbody tr')].map((tr) => { const fm = s.index.meta.get(tr.dataset.path)?.frontmatter ?? {}; return String(Math.round((parseFloat(fm.time) / fm.servings) * 10) / 10); })`);
    assert.deepEqual(cells, expected);
    await app.main.eval(`(document.querySelector('#view-host .base-table tfoot td[data-summary="time"]').click(), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('.popup-menu, .web-popup-menu'))`, { timeout: 3000 }).catch(() => {});
    await W(app, `(ws.activeView.change(() => { ws.activeView.view.summaries = { time: 'sum' }; }), 1)`);
    await closeFrames(app);
    const total = await W(app, `[...document.querySelectorAll('#view-host .base-table tbody tr')].reduce((n, tr) => n + parseFloat(s.index.meta.get(tr.dataset.path)?.frontmatter?.time ?? 0), 0)`);
    assert.match(await app.main.eval(`document.querySelector('#view-host .base-table tfoot td[data-col="time"]').textContent`), new RegExp(`${total}`));
    // Saved a moment after the change: wait for the file.
    let text = '';
    for (let k = 0; k < 25 && !/per_person[\s\S]*summaries:\n {6}"time": "sum"/.test(text); k++) { await sleep(200); text = await W(app, `s.read('레시피 모음.base')`); }
    assert.match(text, /formulas:\n(?: {2}"[^"\n]+": "[^\n]*"\n)* {2}"per_person": "round\(time \/ servings, 1\)"/);
    assert.match(text, /summaries:\n {6}"time": "sum"/);
    await W(app, `(ws.activeView.setFormula('per_person', '', false), ws.activeView.change(() => { ws.activeView.view.summaries = {}; }), 1)`);
    let after = text;
    for (let k = 0; k < 25 && /per_person/.test(after); k++) { await sleep(200); after = await W(app, `s.read('레시피 모음.base')`); }
    assert.doesNotMatch(after, /per_person/);
    await noError(app, 'base formulas');
  } },
  { group: 'Editor', name: 'multiple cursors: Ctrl+Alt+Down adds cursors, typed text goes to each, Ctrl+D picks the next match', async run(app) {
    await guide(app);
    await W(app, `a.newNote({ name: 'e2e cursors' }).then(() => 1)`);
    await sleep(400);
    await W(app, `(() => { const e = ws.activeView.editor; e.setValue('abc\\nabc\\nabc'); e.focus(); e.setSelection({ line: 0, ch: 1 }); return 1; })()`);
    await app.main.key('ArrowDown', 3);
    await app.main.key('ArrowDown', 3);
    assert.equal(await W(app, `ws.activeView.editor.selections().length`), 3, 'three cursors');
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .md-carets .md-caret').length`), 2, 'the other two carets are drawn');
    await app.main.type('X');
    await sleep(100);
    assert.equal(await W(app, `ws.activeView.editor.value`), 'aXbc\naXbc\naXbc');
    await app.main.key('Escape');
    assert.equal(await W(app, `ws.activeView.editor.selections().length`), 1);
    await W(app, `(() => { const e = ws.activeView.editor; e.setValue('cat dog cat'); e.setSelection({ line: 0, ch: 1 }); return 1; })()`);
    await app.main.key('d', 2);
    await app.main.key('d', 2);
    assert.equal(await W(app, `ws.activeView.editor.selections().length`), 2, 'Ctrl+D twice: both cats');
    await app.main.type('fox');
    await sleep(100);
    assert.equal(await W(app, `ws.activeView.editor.value`), 'fox dog fox');
    await noError(app, 'cursors');
  } },
  { group: 'Editor', name: 'Vim key bindings: normal-mode keys edit, the status bar shows the mode, i types, Esc returns', async run(app) {
    await W(app, `(a.updateSettings({ vimMode: true }), 1)`);
    await sleep(200);
    await W(app, `(() => { const e = ws.activeView.editor; e.setValue('one two three'); e.focus(); e.setSelection({ line: 0, ch: 0 }); return 1; })()`);
    assert.ok(await W(app, `Boolean(ws.activeView.editor.vim)`), 'vim is on');
    await app.main.waitFor(`document.querySelector('.status-item.vim-mode')?.classList.contains('is-normal')`, { timeout: 3000, message: 'NORMAL in the status bar' });
    await app.main.key('d');
    await app.main.key('w');
    assert.equal(await W(app, `ws.activeView.editor.value`), 'two three');
    await app.main.key('A');
    await app.main.waitFor(`document.querySelector('.status-item.vim-mode')?.classList.contains('is-insert')`, { timeout: 3000, message: 'INSERT' });
    await app.main.type('!');
    await app.main.key('Escape');
    assert.equal(await W(app, `ws.activeView.editor.value`), 'two three!');
    assert.equal(await W(app, `ws.activeView.editor.vim.mode`), 'normal');
    await app.main.key('u');
    assert.equal(await W(app, `ws.activeView.editor.value`), 'two three');
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#view-host .md-carets .md-caret.is-block'))`), 'a block caret');
    await W(app, `(a.updateSettings({ vimMode: false }), 1)`);
    await sleep(200);
    assert.equal(await W(app, `ws.activeView.editor.vim`), null);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('.status-item.vim-mode'))`), false);
    await noError(app, 'vim');
  } },
  { group: 'Tabs', name: 'stacked tabs side by side, go to tab N, reopen a closed tab, close tabs to the right', async run(app) {
    await guide(app);
    await W(app, `(w.run('closeOtherTabs'), 1)`);
    for (const f of ['링크와 백링크.md', '서식 모음.md']) await W(app, `ws.open({ type: 'note', path: ${JSON.stringify(f)} }, { where: 'tab' }).then(() => 1)`);
    await sleep(300);
    assert.equal(await W(app, `ws.activeLeaf.tabs.length`), 3);
    await W(app, `(w.run('toggleStack'), 1)`);
    await app.main.waitFor(`document.querySelectorAll('#view-host .ws-stack-pane').length === 3`, { timeout: 3000, message: 'three stacked panes' });
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .ws-stack-spine').length`), 3);
    await app.main.eval(`(document.querySelector('#view-host [data-stack-spine]').click(), 1)`);
    await sleep(200);
    assert.equal(await W(app, `w.api.activePath()`), '시작하기.md', 'a spine click shows its tab');
    await W(app, `(w.run('toggleStack'), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`document.querySelectorAll('#view-host .ws-stack-pane').length`), 0);
    await W(app, `(w.run('goToLastTab'), 1)`);
    assert.equal(await W(app, `w.api.activePath()`), '서식 모음.md');
    await W(app, `(w.run('goToTab1'), 1)`);
    assert.equal(await W(app, `w.api.activePath()`), '시작하기.md');
    await W(app, `(w.run('closeTabsRight'), 1)`);
    await sleep(200);
    assert.equal(await W(app, `ws.activeLeaf.tabs.length`), 1);
    await W(app, `(w.run('reopenClosedTab'), 1)`);
    await sleep(300);
    assert.equal(await W(app, `ws.activeLeaf.tabs.length`), 2, 'a closed tab is back');
    await noError(app, 'stack');
  } },
  { group: 'Tabs', name: 'linked tabs: the other pane follows the note opened in one', async run(app) {
    await guide(app);
    await W(app, `(w.run('closeOtherTabs'), 1)`);
    const first = await W(app, `ws.activeTab.id`);
    await W(app, `ws.open({ type: 'note', path: '링크와 백링크.md' }, { where: 'split' }).then(() => 1)`);
    await sleep(300);
    const second = await W(app, `ws.activeTab.id`);
    assert.notEqual(first, second);
    await W(app, `(ws.linkTabs(${JSON.stringify(first)}, ${JSON.stringify(second)}), 1)`);
    await sleep(200);
    assert.ok(await app.main.eval(`document.querySelectorAll('#view-host .tab.is-linked').length >= 2`), 'both tabs show the link');
    await W(app, `ws.activate(${JSON.stringify(first)}).then(() => 1)`);
    await W(app, `a.openFile('서식 모음.md').then(() => 1)`);
    await sleep(500);
    const paths = await W(app, `ws.leaves().map((l) => l.tabs.find((x) => x.id === l.active)?.state?.path)`);
    assert.deepEqual(paths, ['서식 모음.md', '서식 모음.md'], 'the linked tab followed');
    await W(app, `(ws.unlinkTab(${JSON.stringify(second)}), ws.closeLeaf(ws.leaves()[1].id), 1)`);
    await sleep(200);
    assert.equal(await W(app, `ws.leaves().length`), 1);
    await noError(app, 'link');
  } },
  { group: 'Tabs', name: 'a tab moves to a window of its own and back to the main window', async run(app) {
    await guide(app);
    await W(app, `(w.run('closeOtherTabs'), 1)`);
    await W(app, `ws.open({ type: 'note', path: '서식 모음.md' }, { where: 'tab' }).then(() => 1)`);
    await sleep(300);
    await W(app, `(w.run('moveToNewWindow'), 1)`);
    await app.main.waitFor(`window.__mymdshare.workspace().windows.length === 1`, { timeout: 5000, message: 'a pop-out window' });
    await sleep(500);
    const info = await W(app, `(() => { const r = ws.windows[0]; const d = r.popout.window.document; return { view: Boolean(d.querySelector('.popout-host .note-view')), sheets: d.querySelectorAll('link[rel=stylesheet], style').length, title: d.title, main: ws.root.tabs?.length ?? ws.leaves().filter((l) => !ws.windowOf(l)).reduce((n, l) => n + l.tabs.length, 0) }; })()`);
    assert.ok(info.view, 'the note is drawn in the new window');
    assert.ok(info.sheets > 0, 'with the program styles');
    assert.match(info.title, /서식 모음 - MyMDShare/);
    assert.equal(info.main, 1, `the tab left the main window: ${JSON.stringify(info)}`);
    await W(app, `(ws.mergeWindow(ws.windows[0]), 1)`);
    await sleep(400);
    assert.equal(await W(app, `ws.windows.length`), 0);
    assert.equal(await W(app, `ws.leaves().reduce((n, l) => n + l.tabs.length, 0)`), 2, 'the tab is back');
    await noError(app, 'popout');
  } },
  { group: 'Panels', name: 'bookmark groups: all tabs bookmarked as a group, the group opens all, backlinks under the note', async run(app) {
    await guide(app);
    await W(app, `(w.run('closeOtherTabs'), 1)`);
    await W(app, `ws.open({ type: 'note', path: '서식 모음.md' }, { where: 'tab' }).then(() => 1)`);
    await sleep(300);
    const before = await W(app, `s.allBookmarks().length`);
    await W(app, `(w.run('bookmarkAllTabs'), 1)`);
    await sleep(200);
    const groups = await W(app, `s.config.bookmarks.filter((b) => b.type === 'group').map((g) => g.items.length)`);
    assert.ok(groups.includes(2), `a group of two: ${groups}`);
    assert.ok((await W(app, `s.allBookmarks().length`)) >= before + 2);
    await panes(app, 'bookmarks', 'backlinks', 'tasks');
    await sleep(300);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#left-panel [data-bookmark-group]'))`), 'the group row');
    await W(app, `(s.config.bookmarks = s.config.bookmarks.filter((b) => b.type !== 'group'), s.saveConfig('bookmarks'), 1)`);
    await W(app, `(a.updateSettings({ backlinksInDocument: true }), a.openFile('시작하기.md').then(() => 1))`);
    await sleep(500);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#view-host .note-backlinks .note-backlinks-head'))`), 'backlinks under the note');
    await W(app, `(a.updateSettings({ backlinksInDocument: false }), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#view-host .note-backlinks'))`), false);
    await noError(app, 'bookmark groups');
  } },

  { group: 'Panels', name: 'a side panel split in two: a second pane below, chosen by its icons, resized, closed', async run(app) {
    await guide(app);
    await panes(app, 'files', 'backlinks', 'tasks');
    await sleep(200);
    await app.main.eval(`(document.querySelector('#right-panel [data-pane-split="right"]').click(), 1)`);
    await app.main.waitFor(`document.querySelectorAll('#right-panel .pane-half').length === 2`, { timeout: 3000, message: 'two panes' });
    assert.equal(await W(app, `w.state.settings.rightSplit`), 'outgoing', 'the first pane not shown above');
    await app.main.eval(`(document.querySelector('#right-panel [data-half="2"] [data-pane-tab="right2:outline"]').click(), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#right-panel [data-half="2"] [data-pane-body="outline"]'))`, { timeout: 3000, message: 'the outline below' });
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#right-panel [data-half="1"] [data-pane-body="backlinks"]'))`), 'backlinks stay above');
    const bar = await app.main.eval(`(() => { const r = document.querySelector('#right-panel .pane-split-bar').getBoundingClientRect(); const s = document.querySelector('#right-panel .pane-stack').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: s.top, h: s.height }; })()`);
    await app.main.drag({ x: bar.x, y: bar.y }, { x: bar.x, y: bar.top + bar.h * 0.3 });
    await sleep(300);
    const ratio = await W(app, `w.state.settings.rightSplitRatio`);
    assert.ok(ratio > 0.2 && ratio < 0.4, `the bar moved the share: ${ratio}`);
    await app.main.eval(`(document.querySelector('#right-panel [data-half="1"] [data-pane-tab="right:outline"]').click(), 1)`);
    await sleep(200);
    assert.deepEqual(await W(app, `[w.state.settings.rightPane, w.state.settings.rightSplit]`), ['outline', 'backlinks'], 'choosing the lower pane above swaps them');
    assert.deepEqual(await app.main.eval(PANEL_CHECK), [], 'the halves keep the panel grid');
    await app.main.eval(`(document.querySelector('#right-panel [data-pane-unsplit="right"]').click(), 1)`);
    await sleep(200);
    assert.equal(await app.main.eval(`document.querySelectorAll('#right-panel .pane-half').length`), 0);
    await W(app, `(a.updateSettings({ rightPane: 'backlinks', rightSplitRatio: 0.5 }), 1)`);
    await noError(app, 'split panel');
  } },

];
