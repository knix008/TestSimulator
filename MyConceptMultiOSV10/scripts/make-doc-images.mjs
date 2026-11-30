// npm run docs:images — the pictures of the user's guide and the tutorial (doc/images/{ko,en}/*.png).
//
// Drives the web build (dist/, made first with `vite build`) in headless Microsoft Edge / Chrome through
// test/e2e/web.harness.mjs, once per language, starting from a fresh workspace in that language, and
// takes the screenshots the documents reference. Popups are frames in the web build. Nothing is printed
// (the print window is only shown).
//
//   node scripts/make-doc-images.mjs            both languages
//   node scripts/make-doc-images.mjs ko         one language
//   node scripts/make-doc-images.mjs --no-build skip `vite build`
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';
import { sleep } from '../test/e2e/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const languages = ['ko', 'en'].filter((l) => !args.some((a) => a === 'ko' || a === 'en') || args.includes(l));

if (!args.includes('--no-build')) {
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const READY = `Boolean(window.__myconcept && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-notice'))`;

async function run(language) {
  const out = path.join(root, 'doc', 'images', language);
  fs.mkdirSync(out, { recursive: true });
  const app = new WebApp();
  await app.start();
  const page = app.main;
  const ev = (code) => page.eval(code);
  const W = 'window.__myconcept';
  const made = [];

  /** Screenshot of the viewport, or of a region: an element selector (with padding) or {x,y,width,height}. */
  async function shot(name, region = null, pad = 8) {
    let clip = null;
    if (typeof region === 'string') {
      const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(region)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
      if (!r) { console.warn(`  ! ${name}: ${region} not found — full window`); }
      else clip = r;
    } else if (region) clip = region;
    if (clip) {
      const vw = await ev('innerWidth');
      const vh = await ev('innerHeight');
      const x = Math.max(0, clip.x - pad);
      const y = Math.max(0, clip.y - pad);
      clip = { x, y, width: Math.min(vw - x, clip.width + pad * 2), height: Math.min(vh - y, clip.height + pad * 2), scale: 1 };
    }
    const response = await page.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    if (response.error) throw new Error(`${name}: ${response.error.message}`);
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(response.result.data, 'base64'));
    made.push(name);
  }

  /** Screenshot of the box around several elements (a menu and what it belongs to). */
  async function shotAround(name, selectors, pad = 12) {
    const r = await ev(`(() => { const rs = ${JSON.stringify(selectors)}.flatMap((s) => [...document.querySelectorAll(s)].slice(0, 1)).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
      if (!rs.length) return null; const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top)); return { x, y, width: Math.max(...rs.map((r) => r.right)) - x, height: Math.max(...rs.map((r) => r.bottom)) - y }; })()`);
    return shot(name, r, pad);
  }

  const closePopups = async () => { await ev(`${W}.popups.closeAll(); document.querySelectorAll('.popover-layer .popover').forEach((p) => p.remove()); 1`); await sleep(250); };
  const popup = async (kind, command, { wait = 700, params = '' } = {}) => {
    ev(command);
    await app.waitFrame(kind);
    await sleep(wait);
    return `.web-popup-${kind}`;
  };
  const currentPage = () => `${W}.app.ws.page(${W}.state.tabs.find((t) => t.id === ${W}.state.active).pageId)`;
  const openByTitle = async (ko, en) => {
    const id = await ev(`Object.values(${W}.app.ws.pages).find((p) => p.title === ${JSON.stringify(language === 'ko' ? ko : en)} && !p.deletedAt)?.id ?? null`);
    if (id) await ev(`${W}.actions.openPage(${JSON.stringify(id)}); 1`);
    await sleep(900);
    return id;
  };
  const scrollTo = async (selector, block = 'start') => { await ev(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: ${JSON.stringify(block)} }); 1`); await sleep(400); };
  const L = (ko, en) => (language === 'ko' ? ko : en);

  try {
    // A fresh workspace made in this language: settings first, then an empty IndexedDB, then the app.
    await ev(`location.href = location.origin + '/docs/UsersGuide.html'; 1`);
    await sleep(800);
    await ev(`(async () => {
      localStorage.clear();
      localStorage.setItem('myconcept.settings.v1', JSON.stringify({ language: ${JSON.stringify(language)}, showWelcome: false, animationRandom: false, animation: 'constellation' }));
      await new Promise((resolve) => { const r = indexedDB.deleteDatabase('myconcept'); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
      return 1;
    })()`);
    await ev(`location.href = location.origin + '/?nowelcome'; 1`);
    await sleep(1500);
    await page.waitFor(READY, { timeout: 30000 });
    await sleep(1200);

    // ── User's guide
    await shot('start-page');
    await shot('start-templates', '.start-card-templates');
    await openByTitle('시작하기', 'Getting started');
    await shot('window');
    await shot('sidebar', '#sidebar', 0);
    await shot('topbar', '#topbar', 0);
    await shot('toolbar', '#toolbar', 0);
    await shot('statusbar', '#statusbar', 0);
    await scrollTo('.page-blocks .blk-callout', 'center');
    await shot('blocks-examples', '.page-frame', 0);
    // Right panel (outline).
    await ev(`${W}.run('outline'); 1`);
    await sleep(500);
    await shot('right-panel', '#right-panel', 0);
    await ev(`${W}.run('rightPanel'); 1`);
    await sleep(300);

    // A practice page for the editor pictures.
    await ev(`${W}.actions.newPage({ title: ${JSON.stringify(L('블록 연습', 'Block practice'))} }); 1`);
    await sleep(600);
    await ev(`(() => {
      const ws = ${W}.app.ws; const id = ${W}.state.tabs.find((t) => t.id === ${W}.state.active).pageId;
      const B = (type, text, props = {}) => ({ id: 'b' + Math.random().toString(36).slice(2, 12), type, text, props, children: [] });
      ws.editBlocks(id, 'op.addBlock', (p) => { p.blocks.push(
        B('h2', ${JSON.stringify(L('오늘 할 일', 'Today'))}),
        B('text', ${JSON.stringify(L('회의 전에 <b>자료</b>를 <i>정리</i>하고 <code>report.md</code>를 보냅니다.', 'Tidy the <b>notes</b> before the <i>meeting</i> and send <code>report.md</code>.'))}),
        B('todo', ${JSON.stringify(L('자료 정리', 'Tidy the notes'))}, { checked: true }),
        B('todo', ${JSON.stringify(L('보고서 보내기', 'Send the report'))}, { checked: false }),
        B('text', ''),
      ); });
      return 1;
    })()`);
    await sleep(600);
    // The "/" menu.
    await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].pop(); f.focus(); return 1; })()`);
    await page.type('/');
    await sleep(500);
    await shotAround('slash-menu', ['.popover.trigger-menu', '.page-blocks .block:last-child']);
    await page.key('Escape');
    await sleep(200);
    await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].pop(); f.textContent = ''; f.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    // The "@" menu.
    await page.type('@');
    await sleep(500);
    await shotAround('mention-menu', ['.popover.trigger-menu', '.page-blocks .block:last-child']);
    await page.key('Escape');
    await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].pop(); f.textContent = ''; f.dispatchEvent(new Event('input', { bubbles: true })); f.blur(); return 1; })()`);
    await sleep(300);
    // The selection toolbar.
    await ev(`(() => { const f = document.querySelectorAll('.page-blocks [data-field="text"]')[1]; f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await sleep(500);
    await shotAround('selection-toolbar', ['.popover.selection-toolbar', '.page-blocks > .block:nth-child(2)'], 24);
    await ev(`getSelection().removeAllRanges(); document.activeElement?.blur(); 1`);
    await sleep(300);
    // The block menu (⋮⋮).
    await ev(`(() => { const b = document.querySelectorAll('.page-blocks > .block')[2]; b.classList.add('hover'); b.querySelector('[data-act="handle"]').click(); return 1; })()`);
    await sleep(500);
    await shotAround('block-menu', ['.popover.block-menu', '.page-blocks > .block:nth-child(3)']);
    await closePopups();
    await ev(`${W}.editor()?.clearSelection(); 1`);

    // Databases: templates with each view.
    await ev(`${W}.actions.useTemplate('todo'); 1`);
    await sleep(1200);
    await shot('db-board');
    await shot('db-toolbar', '.db-host .db-toolbar', 4);
    const clickView = async (index) => { await ev(`document.querySelectorAll('.db-host [data-view-tab]')[${index}]?.click(); 1`); await sleep(900); };
    await clickView(1);
    await shot('db-table');
    await clickView(2);
    await shot('db-calendar');
    await clickView(3);
    await shot('db-chart');
    await clickView(0);
    const row = await ev(`${W}.app.ws.rows(${currentPage()}.id)[0].id`);
    await ev(`${W}.app.peek(${JSON.stringify(row)}); 1`);
    await sleep(900);
    await shot('db-peek');
    await ev(`${W}.actions.closePeek(); 1`);
    await ev(`${W}.actions.useTemplate('roadmap'); 1`);
    await sleep(1200);
    await scrollTo('.db-host');
    await shot('db-timeline');
    await ev(`${W}.actions.useTemplate('reading-list'); 1`);
    await sleep(1200);
    await scrollTo('.db-host');
    await shot('db-gallery');
    await ev(`${W}.actions.useTemplate('projects'); 1`);
    await sleep(1400);
    await shot('db-relation');
    await ev(`${W}.actions.useTemplate('budget'); 1`);
    await sleep(1200);
    await scrollTo('.db-host');
    await shot('db-calc');

    // Popups.
    await shot('popup-search', await popup('search', `${W}.run('search'); 1`), 0);
    await closePopups();
    await shot('popup-templates', await popup('templates', `${W}.run('templates'); 1`, { wait: 1200 }), 0);
    await closePopups();
    await shot('popup-import', await popup('import', `${W}.run('import'); 1`), 0);
    await closePopups();
    await shot('popup-export', await popup('export', `${W}.run('export'); 1`), 0);
    await closePopups();
    await ev(`${W}.actions.deletePage(Object.values(${W}.app.ws.pages).find((p) => p.title === ${JSON.stringify(L('블록 연습', 'Block practice'))}).id); 1`);
    await sleep(400);
    await shot('popup-trash', await popup('trash', `${W}.run('trash'); 1`), 0);
    await closePopups();
    await shot('popup-settings', await popup('settings', `${W}.run('settings'); 1`), 0);
    await closePopups();
    await shot('popup-print', await popup('print', `${W}.run('print'); 1`, { wait: 2000 }), 0);
    await closePopups();
    await shot('popup-emoji', await popup('emoji', `${W}.app.pickEmoji(document.querySelector('.page-title')); 1`), 0);
    await closePopups();

    // ── Tutorial: one picture per step.
    await ev(`${W}.actions.showStartPage(true); 1`);
    await sleep(800);
    await shot('tut-01-start', '.start-card-hero');
    await ev(`${W}.actions.newPage({ title: '' }); 1`);
    await sleep(600);
    await shot('tut-02-new-page');
    const pid = await ev(`${W}.state.tabs.find((t) => t.id === ${W}.state.active).pageId`);
    await ev(`${W}.app.ws.updatePage(${JSON.stringify(pid)}, { title: ${JSON.stringify(L('웹사이트 개편 프로젝트', 'Website redesign project'))}, icon: '🚀', cover: { type: 'gradient', value: 'linear-gradient(135deg,#43e97b 0%,#38f9d7 100%)', position: 50 }, fullWidth: true }); 1`);
    await sleep(700);
    await shot('tut-03-title-icon');
    await ev(`(() => {
      const ws = ${W}.app.ws; const id = ${JSON.stringify(pid)};
      const B = (type, text, props = {}) => ({ id: 'b' + Math.random().toString(36).slice(2, 12), type, text, props, children: [] });
      ws.editBlocks(id, 'op.addBlock', (p) => { p.blocks.push(
        B('callout', ${JSON.stringify(L('목표: 12월 말까지 새 웹사이트를 공개합니다.', 'Goal: launch the new website by the end of December.'))}, { icon: '🎯', color: 'blue_bg' }),
        B('h2', ${JSON.stringify(L('이번 주 할 일', 'This week'))}),
        B('todo', ${JSON.stringify(L('경쟁사 사이트 조사', 'Research competitor sites'))}, { checked: true }),
        B('todo', ${JSON.stringify(L('사이트맵 초안', 'Draft the sitemap'))}, { checked: false }),
        B('bulleted', ${JSON.stringify(L('디자인 시안은 <b>금요일</b>까지', 'Mockups due <b>Friday</b>'))}),
        B('text', ''),
      ); });
      return 1;
    })()`);
    await sleep(700);
    await shot('tut-04-blocks');
    await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].pop(); f.focus(); return 1; })()`);
    await page.type('/');
    await sleep(300);
    await page.type(L('보드', 'board'));
    await sleep(500);
    await shot('tut-05-slash-board');
    await page.key('Enter');
    await sleep(1200);
    // The board database: a title, rows, a date and a formula property.
    await ev(`(() => {
      const ws = ${W}.app.ws;
      const page = ws.page(${JSON.stringify(pid)});
      const block = page.blocks.find((b) => b.type === 'database');
      const db = ws.page(block.props.pageId);
      const names = ${JSON.stringify(L(['홈 화면 디자인', '회원 가입 개선', '검색 기능', '배포 준비'], ['Home page design', 'Better sign-up', 'Search', 'Release prep']))};
      ws.change('op.edit', () => {
        const d = ws.touch(db.id);
        d.title = ${JSON.stringify(L('작업', 'Tasks'))};
        const date = { id: 'pdue1', name: ${JSON.stringify(L('마감일', 'Due'))}, type: 'date', dateFormat: 'full' };
        d.database.properties[date.id] = date; d.database.propertyOrder.push(date.id);
        const status = Object.values(d.database.properties).find((p) => p.type === 'status');
        const rows = ws.rows(db.id);
        const day = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
        names.forEach((name, i) => {
          const r = rows[i] ?? ws.createPage({ parent: { type: 'database', id: db.id } });
          const row = ws.touch(r.id);
          row.title = name;
          row.props[status.id] = status.options[[2, 1, 0, 0][i]].id;
          row.props[date.id] = { start: day([-3, 2, 6, 12][i]) };
        });
      });
      return 1;
    })()`);
    await sleep(1000);
    await scrollTo('.db-host', 'center');
    await shot('tut-06-board');
    // A calendar view.
    await ev(`(() => {
      const ws = ${W}.app.ws;
      const block = ws.page(${JSON.stringify(pid)}).blocks.find((b) => b.type === 'database');
      ws.change('db.op.addView', () => {
        const d = ws.touch(block.props.pageId);
        const v = JSON.parse(JSON.stringify(d.database.views[0]));
        Object.assign(v, { id: 'vcal1', type: 'calendar', name: ${JSON.stringify(L('캘린더', 'Calendar'))}, dateProp: 'pdue1', group: null });
        d.database.views.push(v);
      });
      return 1;
    })()`);
    await sleep(700);
    await ev(`document.querySelector('.db-host [data-view-tab="vcal1"]')?.click(); 1`);
    await sleep(900);
    await scrollTo('.db-host', 'start');
    await shot('tut-07-calendar');
    // A table view with a formula.
    await ev(`(() => {
      const ws = ${W}.app.ws;
      const block = ws.page(${JSON.stringify(pid)}).blocks.find((b) => b.type === 'database');
      ws.change('db.op.addProperty', () => {
        const d = ws.touch(block.props.pageId);
        const f = { id: 'pform1', name: ${JSON.stringify(L('남은 날', 'Days left'))}, type: 'formula', expression: ${JSON.stringify(L('dateBetween(prop("마감일"), today(), "days")', 'dateBetween(prop("Due"), today(), "days")'))} };
        d.database.properties[f.id] = f; d.database.propertyOrder.push(f.id);
        const v = JSON.parse(JSON.stringify(d.database.views[0]));
        Object.assign(v, { id: 'vtab1', type: 'table', name: ${JSON.stringify(L('표', 'Table'))}, group: null, hidden: Object.values(d.database.properties).filter((p) => p.type === 'text').map((p) => p.id) });
        d.database.views.push(v);
      });
      return 1;
    })()`);
    await sleep(700);
    await ev(`document.querySelector('.db-host [data-view-tab="vtab1"]')?.click(); 1`);
    await sleep(900);
    await scrollTo('.db-host', 'start');
    await shot('tut-08-formula');
    // The property settings of the formula (click its column header).
    const head = await page.center('.db-host .db-th[data-prop="pform1"]').catch(() => null);
    if (head) await page.realClick(head.x, head.y);
    await sleep(700);
    await shotAround('tut-09-formula-menu', ['.popover', '.db-host .db-th[data-prop="pform1"]'], 16);
    await closePopups();
    // Relation and rollup: the Projects & tasks template.
    await ev(`${W}.actions.useTemplate('projects'); 1`);
    await sleep(1400);
    await shot('tut-10-relation');
    const proj = await ev(`${W}.app.ws.rows(${W}.app.ws.page(${W}.state.tabs.find((t) => t.id === ${W}.state.active).pageId).blocks.find((b) => b.type === 'database').props.pageId)[0].id`);
    await ev(`${W}.app.peek(${JSON.stringify(proj)}); 1`);
    await sleep(900);
    await shot('tut-11-rollup');
    await ev(`${W}.actions.closePeek(); 1`);
    await ev(`${W}.actions.openPage(${JSON.stringify(pid)}); 1`);
    await sleep(800);
    await shot('tut-12-search', await popup('search', `${W}.run('search'); 1`), 0);
    await closePopups();
    await shot('tut-13-export', await popup('export', `${W}.run('export'); 1`), 0);
    await closePopups();
    await ev(`${W}.state.settings.theme = 'dark'; ${W}.actions.updateSettings({ theme: 'dark' }); 1`);
    await sleep(900);
    await shot('tut-14-dark');
    await ev(`${W}.actions.updateSettings({ theme: 'light' }); 1`);
    if (page.errors.length) console.warn(`  ! page errors (${language}):`, page.errors);
  } finally {
    await app.stop();
  }
  console.log(`doc/images/${language}: ${made.length} pictures`);
}

for (const language of languages) await run(language);
