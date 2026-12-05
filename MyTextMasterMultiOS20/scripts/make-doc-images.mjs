// Pictures for the user's guide (doc/UsersGuide*.md): the web build in a headless Edge / Chrome
// (test/harness.mjs), one screen per topic, in Korean and English, saved as WebP under
// doc/images/ko/ and doc/images/en/. The guide window bundles them (src/help.js).
//   npm run doc:images                  build the web app, then take every picture
//   node scripts/make-doc-images.mjs --no-build --only=csv-grid,start   (some pictures, existing dist/)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from '../test/harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const languages = (args.find((a) => a.startsWith('--lang='))?.slice(7) ?? 'ko,en').split(',');
const W = 1280;
const H = 800;

if (!args.includes('--no-build')) {
  const run = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { server, url } = await serve(path.join(root, 'dist'));
const page = await launch({ width: W, height: H });
const app = (expr) => page.eval(`const app = window.__mytextmaster; ${expr}`);

/** A clean app in one language: no stored documents, the light theme, panels as a new user sees them. */
async function fresh(language, settings = {}) {
  if (!(await page.eval('return location.href;')).startsWith(url)) await page.goto(url);
  // No session to restore: the documents of the last picture must not come back as tabs.
  const s = { language, theme: 'light', showStartPage: true, restoreSession: false, leftOpen: true, rightOpen: true, bottomOpen: false, animation: 'aurora', backgroundKind: 'static', ...settings };
  await page.eval(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mytextmaster.settings', ${JSON.stringify(JSON.stringify(s))}); return true;`);
  await page.goto(url);
  await wait(400);
}

const sample = async (id) => { await app(`app.showStartPage(false); await app.openSample('${id}'); return true;`); await wait(500); };
const newDoc = async (kind, text, name = null) => { await app(`await app.newDocument('${kind}', ${JSON.stringify(text)}${name ? `, ${JSON.stringify(name)}` : ''}); return true;`); await wait(400); };
const menu = async (name) => { await page.click(`[data-menu="${name}"]`); await wait(250); };
const rect = (selector) => page.eval(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height };`);
async function clickCell(r, c) {
  const at = await page.eval(`const tr = (${r} === 0 && document.querySelector('.sheet-table .header-row')) || document.querySelector('.sheet-table tr[data-row="${r}"]'); const b = tr.querySelector('td[data-c="${c}"]').getBoundingClientRect(); return [b.left + 8, b.top + b.height / 2];`);
  await page.mouse(at[0], at[1]);
  await wait(60);
}

/** A small bar chart drawn in the page, as a PNG file (for the picture topics). */
const PICTURE = `(() => { const c = document.createElement('canvas'); c.width = 520; c.height = 300; const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 520, 300); bg.addColorStop(0, '#eef4ff'); bg.addColorStop(1, '#fdf1e7'); g.fillStyle = bg; g.fillRect(0, 0, 520, 300);
  const v = [120, 190, 150, 240, 210, 270]; const colors = ['#3a6cf0', '#5b8def', '#24a148', '#f08c00', '#d6336c', '#7048e8'];
  v.forEach((h, i) => { g.fillStyle = colors[i]; g.beginPath(); g.roundRect(40 + i * 78, 280 - h, 52, h, 8); g.fill(); });
  g.fillStyle = '#1d2433'; g.font = 'bold 22px sans-serif'; g.fillText('2026', 40, 36); return c; })()`;
async function pictureFile(name = 'chart.png') {
  await page.eval(`const c = ${PICTURE}; const blob = await new Promise((r) => c.toBlob(r, 'image/png')); window.__docPicture = new File([blob], '${name}', { type: 'image/png' }); window.__docPictureUrl = c.toDataURL('image/png'); return 1;`);
}

/** Each picture: a name and how to get the screen ready (ko / en text where it differs). */
const SHOTS = [
  ['start', async () => { await app(`app.showStartPage(true); return true;`); await wait(600); }],
  ['start-cards', async () => {
    await app(`app.showStartPage(true); return true;`);
    await wait(500);
    await page.eval(`document.querySelector('.start-card-background').scrollIntoView({ block: 'end' }); return 1;`);
    await wait(400);
  }],
  ['window', async () => { await sample('feature-tour'); await app(`app.updateSettings({ bottomOpen: true, bottomTab: 'problems' }); return true;`); await wait(400); }],
  ['panels', async (lang) => { await sample(lang === 'ko' ? 'study-notes' : 'api'); await app(`app.updateSettings({ leftOpen: false, rightOpen: false, bottomOpen: true, bottomTab: 'log' }); return true;`); await wait(400); }],
  // The explorer lists folders in the desktop app only: the picture shows it with a folder of example files.
  ['explorer', async (lang) => {
    await sample('proposal');
    const ko = lang === 'ko';
    const home = 'C:\\Users\\me';
    const docs = `${home}\\Documents`;
    const root = `${docs}\\${ko ? '프로젝트 문서' : 'Project docs'}`;
    const sub = `${root}\\${ko ? '회의록' : 'Meetings'}`;
    const now = Date.now();
    const file = (dir, name, size) => ({ name, path: `${dir}\\${name}`, size, mtime: now - size * 1000 });
    const entries = [
      { dir: true, name: 'images', path: `${root}\\images` },
      { dir: true, name: ko ? '회의록' : 'Meetings', path: sub },
      file(root, 'project-proposal.md', 2140), file(root, 'README.md', 1320), file(root, ko ? '일정표.csv' : 'schedule.csv', 860),
      file(root, 'index.html', 4210), file(root, 'notes.txt', 512), file(root, 'logo.png', 18320),
    ];
    const minutes = [file(sub, '2026-11-03.md', 1630), file(sub, '2026-11-10.md', 1890), file(sub, '2026-11-17.md', 1410)];
    await page.eval(`const app = window.__mytextmaster; app.desktop = true; const ex = app.state.explorer;
      ex.places = ${JSON.stringify([{ kind: 'drive', name: 'C:', path: 'C:\\' }, { kind: 'home', name: 'me', path: home }, { kind: 'desktop', name: 'Desktop', path: `${home}\\Desktop` }, { kind: 'documents', name: 'Documents', path: docs }, { kind: 'downloads', name: 'Downloads', path: `${home}\\Downloads` }])};
      ex.root = ${JSON.stringify(root)}; ex.cache.set(${JSON.stringify(root)}, ${JSON.stringify(entries)}); ex.cache.set(${JSON.stringify(sub)}, ${JSON.stringify(minutes)}); ex.expanded.add(${JSON.stringify(sub)});
      app.activeDoc().path = ${JSON.stringify(`${root}\\project-proposal.md`)};
      app.updateSettings({ leftOpen: true, leftTab: 'explorer', rightOpen: false }); return 1;`);
    await wait(500);
  }],
  ['tabs', async () => {
    for (const id of ['meeting', 'landing', 'notes', 'feature-tour']) await sample(id);
    await app(`app.updateSettings({ leftOpen: true, leftTab: 'documents' }); return true;`);
    await wait(400);
  }],
  ['find', async (lang) => {
    await sample(lang === 'ko' ? 'novel' : 'api');
    await app(`app.run('replace'); return true;`);
    await wait(300);
    await page.eval(`const f = document.querySelector('.cm-search input[name="search"]'); f.focus(); f.select(); return 1;`);
    await page.type(lang === 'ko' ? '발자국' : 'token');
    await page.key('Enter', { code: 'Enter' });
    await wait(300);
  }],
  ['edit-menu', async (lang) => { await sample(lang === 'ko' ? 'study-notes' : 'release-notes'); await menu('edit'); }],
  ['format-menu', async () => { await sample('travel-plan'); await menu('format'); }],
  ['insert-table', async (lang) => { await sample(lang === 'ko' ? 'proposal' : 'tables'); await app(`app.run('table'); return true;`); await wait(400); }],
  ['pictures', async (lang) => {
    // The picture as a file next to the page (dist/images/), referred to the way a saved document does.
    await pictureFile();
    const dataUrl = await page.eval(`return window.__docPictureUrl;`);
    fs.mkdirSync(path.join(root, 'dist', 'images'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'images', 'chart.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
    const text = lang === 'ko'
      ? '# 그림을 글자처럼\n\n문서에 넣은 그림이 편집기 안에서 글자처럼 바로 보입니다.\n\n![매출 차트](images/chart.png)\n\n그림 아래에 글을 계속 씁니다. 그림을 끌어 놓거나 붙여 넣으면 images 폴더로 복사됩니다.\n'
      : '# Pictures like characters\n\nA picture put into the document shows right in the editor, like a character.\n\n![Sales chart](images/chart.png)\n\nWriting goes on below the picture. Dropped or pasted pictures are copied to the images folder.\n';
    await newDoc('markdown', text);
    await page.waitFor(`document.querySelector('#editor-host .cm-inline-image img')?.naturalWidth > 1`, 5000);
    await wait(500);
  }],
  ['preview', async (lang) => { await sample(lang === 'ko' ? 'landing' : 'portfolio'); await app(`app.updateSettings({ viewMode: 'split' }); return true;`); await wait(900); }],
  ['wysiwyg', async (lang) => { await sample(lang === 'ko' ? 'meeting' : 'recipe'); await app(`app.updateSettings({ viewMode: 'wysiwyg' }); return true;`); await wait(1100); }],
  ['csv-grid', async (lang) => {
    if (lang === 'ko') await sample('tsv');
    else {
      const rows = [['sku', 'Product', 'Category', 'Warehouse', 'Qty', 'Price', 'Last received'],
        ['A-1001', 'Wireless mouse', 'Accessories', 'Seoul', 142, 18.9, '2026-10-28'], ['A-1002', 'Mechanical keyboard', 'Accessories', 'Seoul', 58, 89, '2026-10-21'],
        ['A-1003', 'USB-C hub', 'Accessories', 'Busan', 213, 32, '2026-11-02'], ['B-2001', '27" monitor', 'Displays', 'Seoul', 24, 329, '2026-10-15'],
        ['B-2002', 'Monitor arm', 'Displays', 'Daejeon', 77, 25, '2026-10-30'], ['B-2003', 'Laptop stand', 'Accessories', 'Busan', 96, 39, '2026-11-01'],
        ['C-3001', 'Webcam FHD', 'Video', 'Seoul', 41, 59, '2026-10-19'], ['C-3002', 'USB microphone', 'Audio', 'Daejeon', 33, 79, '2026-10-22'],
        ['C-3003', 'Bluetooth speaker', 'Audio', 'Busan', 65, 45, '2026-10-27'], ['D-4001', 'HDMI cable 2m', 'Cables', 'Seoul', 520, 6.9, '2026-11-03'],
        ['D-4002', 'LAN cable 5m', 'Cables', 'Daejeon', 310, 4.9, '2026-11-03'], ['D-4003', 'Power strip', 'Power', 'Seoul', 88, 15.9, '2026-10-25'],
        ['E-5001', 'External SSD 1TB', 'Storage', 'Busan', 47, 129, '2026-10-18'], ['E-5002', 'SD card 128GB', 'Storage', 'Seoul', 160, 21, '2026-10-29']];
      await newDoc('text', `${rows.map((r) => r.map((v) => (String(v).includes('"') ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n')}\n`, 'inventory.csv');
    }
    await app(`app.updateSettings({ leftOpen: false }); return true;`);
    await wait(300);
    await clickCell(1, 4);
    for (let i = 0; i < 5; i += 1) await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
    await page.key('ArrowRight', { shift: true, code: 'ArrowRight' });
    await wait(200);
  }],
  ['csv-formula', async (lang) => {
    const text = lang === 'ko'
      ? '품목,수량,단가,금액\n노트북,3,1250000,=B2*C2\n모니터,5,329000,=B3*C3\n키보드,12,89000,=B4*C4\n마우스,20,18900,=B5*C5\n합계,=SUM(B2:B5),,=SUM(D2:D5)\n'
      : 'Item,Qty,Price,Amount\nLaptop,3,1250,=B2*C2\nMonitor,5,329,=B3*C3\nKeyboard,12,89,=B4*C4\nMouse,20,19,=B5*C5\nTotal,=SUM(B2:B5),,=SUM(D2:D5)\n';
    await newDoc('text', text, lang === 'ko' ? '견적.csv' : 'quote.csv');
    await app(`app.updateSettings({ leftOpen: false }); return true;`);
    await wait(300);
    await page.click('[data-sheet="filter"]');
    await wait(200);
    await clickCell(5, 3);
    await page.key('F2', { code: 'F2' });
    await wait(200);
  }],
  ['viewer', async () => {
    await pictureFile('chart.png');
    await page.eval(`await window.__mytextmaster.openFile({ file: window.__docPicture, path: 'chart.png', web: true }); return 1;`);
    await page.waitFor(`document.querySelector('.image-stage img')?.naturalWidth > 1`, 4000);
    await wait(300);
  }],
  ['hex', async () => { await sample('json'); await app(`app.run('openAsHex'); return true;`); await page.waitFor(`document.querySelector('.hex-row')`, 3000); await page.waitFor(`document.querySelector('.hex-row .hex-bytes b[data-at="18"]')`, 4000); await page.click('.hex-row .hex-bytes b[data-at="18"]'); await wait(200); }],
  ['spelling', async (lang) => {
    await app(`app.updateSettings({ spellCheck: true, spellLanguages: 'both', bottomOpen: true, bottomTab: 'problems' }); return true;`);
    await newDoc('markdown', lang === 'ko' ? '# 맞춤법 검사\n\nThis sentense has a mistake. 영어와 한국어 사전으로 검사합니다.\n' : '# Spell checking\n\nThis sentense has a mistake. English and Korean dictionaries are used.\n');
    await page.waitFor(`[...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'sentense')`, 10000);
    await page.eval(`const el = [...document.querySelectorAll('#editor-host .cm-misspelled')].find((e) => e.textContent === 'sentense'); const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + 10, clientY: b.top + 6 })); return 1;`);
    await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 4000);
    await wait(300);
  }],
  ['dictionary', async () => {
    await sample('notes');
    await app(`app.setUserDictionary(['MyTextMaster', 'Tauri', 'CodeMirror', 'nspell', '마크다운', '깃허브']); app.run('settings'); return true;`);
    await page.waitFor(`document.querySelector('[data-dialog="settings"]')`, 3000);
    await page.click('[data-settings-tab="spelling"]');
    await wait(300);
  }],
  ['tools-menu', async () => { await sample('log'); await menu('tools'); }],
  ['info-panel', async (lang) => { await sample(lang === 'ko' ? 'travel-plan' : 'api'); await app(`app.updateSettings({ rightOpen: true, rightTab: 'info' }); return true;`); await wait(500); }],
  ['problems', async () => {
    await newDoc('markdown', '# A\n\n### C\n\n![](missing.png)\n\nText.\n');
    await app(`app.updateSettings({ bottomOpen: true, bottomTab: 'problems' }); return true;`);
    await page.waitFor(`document.querySelectorAll('.problem-row').length >= 2`, 5000);
    await wait(200);
  }],
  ['print', async () => { await sample('feature-tour'); await app(`app.updateSettings({ printToc: true, printHeader: true, printHeaderText: '{title}', printHeaderAlign: 'right', printFooter: true, printFooterText: '{file}', printFooterAlign: 'left', printPageNumber: true, printPageNumberPos: 'bottom-center', printPageNumberFormat: 'ofTotal' }); app.run('print'); return true;`); await page.waitFor(`document.querySelector('[data-dialog="print"] .print-pages')?.textContent.match(/\\d/)`, 6000); await wait(800); }],
  ['view-menu', async () => { await sample('meeting'); await menu('view'); }],
  ['minimap', async (lang) => {
    // A long document in the editor alone, scrolled a little, so the grey box sits inside the minimap.
    await sample(lang === 'ko' ? 'study-notes' : 'release-notes');
    await app(`app.updateSettings({ minimap: true, viewMode: 'editor', rightOpen: false }); return true;`);
    await page.waitFor(`document.querySelector('#editor-host .cm-minimap')`, 3000);
    await page.eval(`const s = document.querySelector('#editor-host .cm-scroller'); s.scrollTop = Math.min(400, (s.scrollHeight - s.clientHeight) / 3); return 1;`);
    await wait(500);
  }],
  ['settings', async () => { await sample('feature-tour'); await app(`app.run('settings'); return true;`); await page.waitFor(`document.querySelector('[data-dialog="settings"]')`, 3000); await page.click('[data-settings-tab="appearance"]'); await wait(300); }],
  ['themes', async () => { await sample('blog-post'); await page.click('#toolbar [data-command="themeMenu"]'); await page.waitFor(`document.querySelector('.theme-dropdown')`, 3000); await wait(300); }],
  ['dark', async () => { await app(`app.updateSettings({ theme: 'dark' }); return true;`); await sample('feature-tour'); await wait(400); }],
  ['shortcuts', async () => { await sample('feature-tour'); await app(`app.run('shortcuts'); return true;`); await page.waitFor(`document.querySelector('[data-dialog="shortcuts"]')`, 3000); await wait(300); }],
  ['guide', async () => {
    await page.send('Page.navigate', { url: `${url}?view=guide` });
    await page.waitFor(`document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')`, 8000);
    await wait(800);
  }],
];

let count = 0;
for (const language of languages) {
  const dir = path.join(root, 'doc', 'images', language);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, setup] of SHOTS) {
    if (only && !only.includes(name)) continue;
    await fresh(language);
    try {
      await setup(language);
      const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 82 });
      fs.writeFileSync(path.join(dir, `${name}.webp`), Buffer.from(data, 'base64'));
      count += 1;
      console.log(`  ${language}/${name}.webp`);
    } catch (error) {
      console.error(`  FAIL ${language}/${name}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
await page.close();
server.close();
console.log(`${count} pictures in doc/images/`);
