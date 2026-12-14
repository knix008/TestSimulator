// MyOfficeWorks tests — the whole program: npm test (all but "apps"), or name the groups:
//
//   node test/run.mjs                    static, rust, desktop
//   node test/run.mjs static desktop     only those groups
//   node test/run.mjs apps               each function's own quick tests (long)
//   node test/run.mjs all                every group
//
//   static   the shared copies, versions, examples, guide pages, words of the start screen, no old names
//   rust     cargo test of the suite plugin, the examples crate and the executable
//   desktop  the debug program (npm run build:debug first) in a sandbox: the start screen, the four
//            functions, their examples, theme and language shared, the switcher, about and home
//   apps     the functions' own test suites (unit level)
//
// The desktop group never touches the user's settings, recent files or data: every run has a sandbox
// folder of its own (scripts/lib/desktop.mjs) and only the project's debug exe is started and ended.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { COPIES, root } from '../scripts/sync-shared.mjs';
import { connect, sleep } from '../scripts/lib/browser.mjs';
import * as d from '../scripts/lib/desktop.mjs';

const GROUPS = ['static', 'rust', 'desktop', 'apps'];
const DEFAULT = ['static', 'rust', 'desktop'];
const asked = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const groups = asked.includes('all') ? GROUPS : asked.length ? asked : DEFAULT;
for (const g of groups) if (!GROUPS.includes(g)) { console.error(`unknown group: ${g} (${GROUPS.join(', ')}, all)`); process.exit(2); }

// ───────────────────────── output

const tty = process.stdout.isTTY;
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const c = { green: paint('32'), red: paint('31'), yellow: paint('33'), cyan: paint('36'), dim: paint('2'), bold: paint('1'),
  pass: paint('30;42'), fail: paint('97;41'), skip: paint('30;43') };
const COLUMN = 46;
const results = [];
let currentGroup = '';

function header(group, note) {
  currentGroup = group;
  console.log(`\n${c.bold(c.cyan(`■ ${group}`))}  ${c.dim(note)}`);
}

/** One test: `run` throws to fail, returns a string for the detail column, or 'skip:<why>'. */
async function test(name, run) {
  const started = Date.now();
  let status = 'pass', detail = '';
  try {
    const out = await run();
    if (typeof out === 'string' && out.startsWith('skip:')) { status = 'skip'; detail = out.slice(5); } else detail = out ?? '';
  } catch (error) { status = 'fail'; detail = error?.message ?? String(error); }
  const ms = Date.now() - started;
  results.push({ group: currentGroup, name, status, ms, detail });
  const badge = status === 'pass' ? c.pass(' PASS ') : status === 'fail' ? c.fail(' FAIL ') : c.skip(' SKIP ');
  // Names are never cut: a long name takes its own line and the columns continue below it.
  const label = name.length > COLUMN - 2 ? `${name}\n  ${' '.repeat(COLUMN)}` : name.padEnd(COLUMN);
  console.log(`  ${label}${badge} ${c.dim(String(ms).padStart(6) + ' ms')}  ${status === 'fail' ? c.red(detail) : c.dim(detail)}`);
}

const assert = (ok, message) => { if (!ok) throw new Error(message); };
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const PROGRAMS = ['docs', 'speech', 'chart', 'diagram'];
const NAMES = {
  ko: { docs: '문서 만들기', speech: '발표 자료 만들기', chart: '차트 만들기', diagram: '도형 만들기' },
  en: { docs: 'Create documents', speech: 'Create presentations', chart: 'Create charts', diagram: 'Create diagrams' },
};
const OLD_NAMES = /MyDocs|MySpeechMaster|MyChartMaster|MyDiagram/;
const index = JSON.parse(read('samples/index.json'));

// ───────────────────────── static

async function staticGroup() {
  header('static', 'files and words, no program run');

  await test('shared copies are up to date', () => {
    const stale = COPIES.filter(([from, to]) => !exists(to) || !fs.readFileSync(path.join(root, from)).equals(fs.readFileSync(path.join(root, to))));
    assert(!stale.length, `stale: ${stale.map(([, to]) => to).join(', ')} (node scripts/sync-shared.mjs)`);
    return `${COPIES.length} copies`;
  });

  await test('every version is 1.0.0', () => {
    const files = ['package.json', 'src-tauri/tauri.conf.json', 'apps/speech/package.json', 'apps/chart/package.json', 'apps/diagram/package.json', 'apps/docs/src-tauri/tauri.conf.json', 'apps/speech/src-tauri/tauri.conf.json'];
    const bad = files.filter((f) => JSON.parse(read(f)).version !== '1.0.0');
    const cargo = ['src-tauri/Cargo.toml', 'crates/suite/Cargo.toml', 'crates/samples/Cargo.toml', 'apps/docs/Cargo.toml', 'apps/docs/src-tauri/Cargo.toml', 'apps/speech/src-tauri/Cargo.toml', 'apps/chart/src-tauri/Cargo.toml', 'apps/diagram/src-tauri/Cargo.toml'];
    bad.push(...cargo.filter((f) => !/^version = "1\.0\.0"/m.test(read(f))));
    assert(!bad.length, `not 1.0.0: ${bad.join(', ')}`);
    return `${files.length + cargo.length} files`;
  });

  await test('product name is MyOfficeWorks', () => {
    const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
    assert(conf.productName === 'MyOfficeWorks', `productName ${conf.productName}`);
    const types = (conf.bundle?.fileAssociations ?? []).map((a) => a.description ?? '');
    const old = types.filter((t) => OLD_NAMES.test(t));
    assert(!old.length, `file types with old names: ${old.join(', ')}`);
    return `${types.length} file types`;
  });

  await test('20 examples per function, every file there', () => {
    const missing = [];
    for (const id of PROGRAMS) {
      const items = index.programs[id].items;
      assert(items.length === 20, `${id}: ${items.length} examples`);
      for (const item of items) for (const lang of ['ko', 'en']) {
        if (!item[lang]?.name) missing.push(`${id}/${item.id} ${lang} name`);
        if (!exists(path.join('samples', item.files[lang]))) missing.push(item.files[lang]);
      }
    }
    assert(!missing.length, `missing: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` … ${missing.length}` : ''}`);
    return '80 examples × 2 languages';
  });

  await test('start screen words: Korean and English match', () => {
    const text = read('launcher/i18n.js');
    const keysOf = (block) => new Set([...block.matchAll(/^\s*'([\w.]+)':/gm)].map((m) => m[1]));
    const [ko, en] = text.split(/^\s*en:\s*\{/m);
    assert(en, 'no en block');
    const k = keysOf(ko), e = keysOf(en);
    const onlyKo = [...k].filter((x) => !e.has(x)), onlyEn = [...e].filter((x) => !k.has(x));
    assert(!onlyKo.length && !onlyEn.length, `only ko: ${onlyKo.join(', ')} | only en: ${onlyEn.join(', ')}`);
    return `${k.size} keys`;
  });

  await test('function names are the same everywhere', () => {
    const files = ['launcher/i18n.js', 'shared/suite.js', 'doc/UsersGuide.md', 'doc/UsersGuide.en.md', 'doc/Tutorial.md', 'doc/Tutorial.en.md'];
    const missing = [];
    for (const f of files) {
      const text = read(f);
      const langs = /\.en\.md$/.test(f) ? ['en'] : f.endsWith('.md') ? ['ko'] : ['ko', 'en'];
      for (const lang of langs) for (const id of PROGRAMS) {
        if (f.startsWith('doc/Tutorial') && id === 'docs') continue; // the tutorial names it in passing
        if (!text.includes(NAMES[lang][id])) missing.push(`${f}: ${NAMES[lang][id]}`);
      }
    }
    assert(!missing.length, missing.join(', '));
    return `${files.length} files`;
  });

  await test('no old program names in what users read', () => {
    const files = [
      'launcher/i18n.js', 'launcher/index.html', 'doc/UsersGuide.md', 'doc/UsersGuide.en.md', 'doc/Tutorial.md', 'doc/Tutorial.en.md',
      ...['apps/docs/src/i18n', 'apps/chart/src/i18n', 'apps/diagram/src/i18n'].flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`)),
      'apps/docs/src/i18n.js', 'apps/chart/src/i18n.js', 'apps/speech/src/js/core/i18n.js',
    ].filter(exists);
    const hits = [];
    for (const f of files) read(f).split(/\r?\n/).forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // a comment
      if (/[\\/]MySpeechMaster[\\/]library/.test(line)) return; // the presentation library's real folder
      if (OLD_NAMES.test(line)) hits.push(`${f}:${i + 1}`);
    });
    assert(!hits.length, hits.slice(0, 6).join(', '));
    return `${files.length} files`;
  });

  await test('guide pictures exist for every reference', () => {
    const missing = [];
    for (const f of ['UsersGuide.md', 'UsersGuide.en.md', 'Tutorial.md', 'Tutorial.en.md']) {
      for (const m of read(`doc/${f}`).matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!exists(path.join('doc', m[1]))) missing.push(m[1]);
    }
    assert(!missing.length, `missing: ${[...new Set(missing)].join(', ')} (npm run doc:images)`);
    return 'doc/images';
  });

  await test('guide pages build and link correctly', () => {
    const run = spawnSync(process.execPath, ['scripts/build-guide.mjs'], { cwd: root, encoding: 'utf8' });
    assert(run.status === 0, run.stderr || 'build-guide failed');
    let refs = 0;
    const bad = [];
    for (const f of fs.readdirSync(path.join(root, 'guide')).filter((x) => x.endsWith('.html'))) {
      for (const m of read(`guide/${f}`).matchAll(/(?:src|href)="([^"#:]+)(#[^"]*)?"/g)) { refs++; if (!exists(path.join('guide', decodeURI(m[1])))) bad.push(`${f} → ${m[1]}`); }
    }
    assert(!bad.length, bad.join(', '));
    return `${refs} links`;
  });

  await test("functions' settings leave the common ones to the start screen", () => {
    const files = { docs: 'apps/docs/src/ui/appdialogs.js', speech: 'apps/speech/src/js/editor/settingsDialog.js', chart: 'apps/chart/src/popup.js', diagram: 'apps/diagram/src/popup.js' };
    const bad = [];
    for (const [id, file] of Object.entries(files)) {
      const text = read(file);
      const list = /const (?:SETTINGS_)?TABS = \[([\s\S]*?)\];/.exec(text)?.[1] ?? '';
      const ids = [...list.matchAll(/\[\s*'(\w+)'/g)].map((m) => m[1]);
      const own = ids.filter((tab) => /^(appearance|custom|theme|start|background|transition)$/.test(tab));
      if (!ids.length) bad.push(`${id}: no tab list`);
      if (own.length) bad.push(`${id}: ${own.join(', ')}`);
      if (!text.includes('commonSettingsNote(')) bad.push(`${id}: no common settings note`);
    }
    assert(!bad.length, bad.join('; '));
    return 'no theme, start or screen change tabs; note in all 4';
  });

  await test('installer carries the guide and the examples', () => {
    const resources = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.resources;
    assert(resources['../guide/'] === 'guide/' && resources['../samples/'] === 'samples/', 'guide/ or samples/ missing from bundle.resources');
    return 'guide/, samples/';
  });
}

// ───────────────────────── rust

async function rustGroup() {
  header('rust', 'cargo test (suite plugin, examples, executable)');
  for (const pkg of ['tauri-plugin-officeworks', 'officeworks-samples', 'myofficeworks']) {
    await test(`cargo test -p ${pkg}`, () => {
      const run = spawnSync('cargo', ['test', '-p', pkg, '--quiet'], { cwd: root, encoding: 'utf8' });
      const out = `${run.stdout}\n${run.stderr}`;
      const sums = [...out.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)];
      const passed = sums.reduce((n, m) => n + Number(m[1]), 0), failed = sums.reduce((n, m) => n + Number(m[2]), 0);
      assert(run.status === 0 && !failed, out.split('\n').filter((l) => /error|panicked|FAILED/.test(l)).slice(0, 3).join(' | ') || `exit ${run.status}`);
      assert(!/^warning:/m.test(out), 'compiler warnings');
      return `${passed} passed`;
    });
  }
}

// ───────────────────────── desktop

/** The facts the tests compare between the functions (title row, tool bar, colours). */
const FRAME = `(() => {
  const r = (el) => { const b = el?.getBoundingClientRect(); return b ? { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } : null; };
  const brand = document.querySelector('#menubar .app-brand, #app-brand');
  const panels = [...document.querySelectorAll('.titlebar-panels .titlebar-button, #menubar .panel-toggles button, .menubar-panels .menubar-panel-btn')].filter((b) => b.getBoundingClientRect().width);
  const wins = [...document.querySelectorAll('.window-controls .window-button, .win-controls .win-button, #window-controls button')].filter((b) => b.getBoundingClientRect().width);
  const rowButtons = [...document.querySelectorAll('button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width && x.top > 30 && x.top < 50; });
  const last = rowButtons.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
  const menubar = document.querySelector('#menubar');
  const clipped = [...document.querySelectorAll('button')].filter((b) => { const x = b.getBoundingClientRect(); return x.width && x.top < 80 && (x.right > innerWidth + 1); }).length;
  return { size: [innerWidth, innerHeight], brand: brand?.textContent.replace(/\\s+/g, ' ').trim(), brandRect: r(brand), brandIcon: brand?.querySelector('img')?.naturalWidth > 0,
    panels: panels.map(r), wins: wins.map(r), lastTool: r(last), lastTitle: last?.title ?? '', status: r(document.querySelector('#statusbar, #status-bar')), statusEnd: r(document.querySelector('.ow-status')), statusWords: document.querySelector('.ow-status')?.innerText.replace(/\s+/g, ' ').replace(/\d+:\d+/, 'T') ?? '', menubarBg: menubar ? getComputedStyle(menubar).backgroundColor : null, clipped };
})()`;

async function desktopGroup() {
  header('desktop', 'debug program in a sandbox (CDP, no screen capture)');
  if (!exists(path.relative(root, d.EXE))) { await test('debug program built', () => { throw new Error(`${d.EXE} missing — npm run build:debug`); }); return; }
  if (d.runningPids().length) { await test('no debug program already running', () => { throw new Error('close the running debug program first (target/debug/myofficeworks.exe)'); }); return; }

  const box = d.sandbox('test');
  const prefs = (p) => fs.writeFileSync(path.join(box.env.MYOFFICEWORKS_CONFIG_DIR, 'suite.json'), JSON.stringify({ recent: [], welcome: false, ...p }));
  const frames = {};
  const startProgram = async (program, action = 'new') => {
    const t0 = Date.now();
    d.launch(box, [], { MYOFFICEWORKS_MODULE: program, MYOFFICEWORKS_ACTION: action });
    const page = await d.attach(box, program, { since: t0 });
    await d.waitFor(page, 'document.querySelector("[data-suite-switcher]") && globalThis.__officeworksSuite && true', { timeout: 40000 });
    await sleep(2500);
    return page;
  };
  try {
    prefs({ theme: 'light', language: 'ko' });

    await test('start screen opens with the four functions', async () => {
      const t0 = Date.now();
      d.launch(box);
      const page = await d.attach(box, 'home', { since: t0 });
      await d.waitFor(page, 'globalThis.__officeworksStart && document.querySelector("#toolbar") && true');
      await sleep(1500);
      const facts = await page.evaluate(`({ ...${FRAME}, text: document.body.innerText, examples: document.querySelectorAll('[data-start=example]').length, tools: document.querySelectorAll('#toolbar [data-start=program]').length })`);
      frames.home = facts;
      assert(facts.size[0] === 1680 && facts.size[1] === 940, `window ${facts.size.join('×')}, not 1680×940`);
      assert(/MyOfficeWorks\s*v1\.0\.0/.test(facts.brand ?? ''), `brand "${facts.brand}"`);
      for (const id of PROGRAMS) assert(facts.text.includes(NAMES.ko[id]), `no "${NAMES.ko[id]}"`);
      assert(facts.examples === 80, `${facts.examples} example tiles`);
      assert(facts.tools === 4, `${facts.tools} function buttons on the tool bar`);
      assert(!facts.clipped, `${facts.clipped} tool bar buttons cut off`);
      return `80 examples, ${facts.size.join('×')}`;
    });

    await test('start screen settings window opens', async () => {
      const page = await d.attach(box, 'home');
      await page.evaluate('document.querySelector("#toolbar [data-start=settings]").click()');
      await sleep(500);
      const langs = await page.evaluate('document.querySelectorAll("[data-start=set-language]").length');
      assert(langs === 2, `${langs} language buttons`);
      const tabs = await page.evaluate('[...document.querySelectorAll("[data-start=settings-tab]")].map((b) => b.dataset.value)');
      assert(tabs.join() === 'general,start,popup', `tabs ${tabs.join()}`);
      await page.evaluate('document.querySelector("[data-start=settings-tab][data-value=popup]").click()');
      await sleep(300);
      const welcome = await page.evaluate('Boolean(document.querySelector("[data-start-welcome]"))');
      assert(welcome, 'no welcome switch on the pop-up windows tab');
      await page.evaluate('document.querySelector("[data-start=settings-tab][data-value=start]").click()');
      await sleep(300);
      const kinds = await page.evaluate('document.querySelector(".set-page [data-transition-kind]")?.options.length ?? 0');
      assert(kinds >= 4, `${kinds} screen change kinds`);
      const scroll = await page.evaluate('(() => { const b = document.querySelector(".set-page"); return b ? b.scrollHeight - b.clientHeight : 0; })()');
      assert(scroll <= 2, `start screen tab (with the screen change) scrolls by ${scroll}px`);
      await page.evaluate('document.querySelector("[data-settings-close]")?.click()');
      return `tabs ${tabs.join(' / ')}, ${kinds} kinds`;
    });
    await d.killAll();

    await test('welcome window greets at start (switch in the settings)', async () => {
      prefs({ theme: 'light', language: 'ko', welcome: true });
      try {
        const t0 = Date.now();
        d.launch(box);
        const page = await d.attach(box, 'home', { since: t0 });
        await d.waitFor(page, 'document.querySelector(".welcome-back") && true', { timeout: 15000 });
        const programs = await page.evaluate('document.querySelectorAll(".welcome-back [data-welcome-program]").length');
        assert(programs === 4, `${programs} functions in the welcome window`);
        await page.evaluate('document.querySelector(".welcome-back [data-welcome-show]").click()');
        await sleep(400);
        const saved = JSON.parse(fs.readFileSync(path.join(box.env.MYOFFICEWORKS_CONFIG_DIR, 'suite.json'), 'utf8'));
        assert(saved.welcome === false, `welcome ${saved.welcome} after switching it off`);
        await d.killAll();
        return '4 functions, switched off in suite.json';
      } finally {
        await d.killAll();
        prefs({ theme: 'light', language: 'ko' });
      }
    });

    await test('the same function in two windows (switcher \u2192 new window)', async () => {
      try {
        const page = await startProgram('chart');
        await page.evaluate(`(() => { globalThis.__officeworksSuite.openSwitcher(); document.querySelector('[data-new="chart"]').click(); return 1; })()`);
        let mains = [];
        for (let i = 0; i < 60 && mains.length < 2; i++) {
          await sleep(500);
          mains = [];
          for (const t of await d.pagesOf(box, 'chart')) {
            const p = await connect(t.webSocketDebuggerUrl);
            const label = await p.evaluate('globalThis.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null', 3000).catch(() => null);
            if (label === 'main' && await p.evaluate('document.querySelectorAll("canvas, svg").length > 0', 3000).catch(() => false)) mains.push(p); else p.close();
          }
          if (mains.length < 2) mains.forEach((p) => p.close());
        }
        mains.forEach((p) => p.close());
        const pids = d.runningPids().length;
        assert(mains.length === 2, `${mains.length} drawn chart windows`);
        assert(pids === 2, `${pids} processes`);
        return '2 windows, 2 processes, both drawn';
      } finally { await d.killAll(); }
    });

    for (const program of PROGRAMS) {
      await test(`${NAMES.en[program]}: one frame with the others`, async () => {
        const page = await startProgram(program);
        const facts = await page.evaluate(FRAME);
        frames[program] = facts;
        assert(facts.size[0] === 1680 && facts.size[1] === 940, `window ${facts.size.join('×')}`);
        assert(/^MyOfficeWorks\s*v1\.0\.0$/.test(facts.brand ?? ''), `brand "${facts.brand}"`);
        assert(facts.brandIcon, 'brand icon not loaded');
        assert(facts.panels.length === 3, `${facts.panels.length} panel buttons in the title row`);
        assert(facts.wins.length === 3, `${facts.wins.length} window buttons`);
        assert(!facts.clipped, `${facts.clipped} buttons cut off`);
        const pids = d.runningPids().length;
        assert(pids === 1, `${pids} processes`);
        return `brand, 3 panels, ${facts.menubarBg}`;
      });

      if (program === 'docs') {
        await test('switcher lists the start screen and four functions', async () => {
          const page = await d.attach(box, program);
          await page.evaluate('globalThis.__officeworksSuite.openSwitcher()');
          await sleep(400);
          const rows = await page.evaluate('[...document.querySelectorAll("[data-ow-menu] .ow-row")].map((r) => r.innerText.replace(/\\s+/g, " "))');
          await page.evaluate('globalThis.__officeworksSuite.closeSwitcher()');
          assert(rows.length === 5, `${rows.length} rows`);
          for (const id of PROGRAMS) assert(rows.some((r) => r.includes(NAMES.ko[id])), `no ${NAMES.ko[id]}`);
          return rows.length + ' rows';
        });
      }

      await test(`${NAMES.en[program]}: about is MyOfficeWorks 1.0.0`, async () => {
        const page = await d.attach(box, program);
        await page.evaluate('globalThis.__officeworksSuite.showAbout()');
        await sleep(500);
        const text = await page.evaluate('document.querySelector(".ow-about")?.innerText ?? ""');
        await page.evaluate('document.querySelector(".ow-about-ok")?.click()');
        assert(/MyOfficeWorks/.test(text) && /1\.0\.0/.test(text), 'no name or version');
        for (const id of PROGRAMS) assert(text.includes(NAMES.ko[id]), `no ${NAMES.ko[id]}`);
        assert(!OLD_NAMES.test(text), 'old program name');
        return 'shared about window';
      });
      await d.killAll();
    }

    await test('title rows line up in every function', () => {
      const ref = frames.docs;
      const bad = [];
      for (const id of PROGRAMS) {
        const f = frames[id];
        if (!f || !ref) { bad.push(`${id}: not measured`); continue; }
        if (JSON.stringify(f.panels.map((p) => [p.x, p.y, p.w, p.h])) !== JSON.stringify(ref.panels.map((p) => [p.x, p.y, p.w, p.h]))) bad.push(`${id} panel buttons`);
        if (JSON.stringify(f.wins) !== JSON.stringify(ref.wins)) bad.push(`${id} window buttons`);
        if (f.brandRect?.w !== ref.brandRect?.w || Math.abs((f.brandRect?.x ?? 0) - (ref.brandRect?.x ?? 0)) > 1) bad.push(`${id} brand`);
        if (f.lastTool?.x !== ref.lastTool?.x || f.lastTool?.y !== ref.lastTool?.y) bad.push(`${id} tool bar end (${f.lastTool?.x},${f.lastTool?.y})`);
        if (!/^MyOfficeWorks 정보/.test(f.lastTitle)) bad.push(`${id} about button says "${f.lastTitle}"`);
        if (JSON.stringify(f.status) !== JSON.stringify(ref.status)) bad.push(`${id} status bar ${JSON.stringify(f.status)}`);
        if (!f.statusEnd || JSON.stringify(f.statusEnd) !== JSON.stringify(ref.statusEnd) || f.statusWords !== ref.statusWords) bad.push(`${id} status bar end "${f.statusWords}"`);
      }
      if (frames.home && ref && (frames.home.lastTool?.x !== ref.lastTool?.x)) bad.push('start screen tool bar end');
      assert(!bad.length, bad.join(', '));
      return 'brand, panels, window buttons, about button, status bar';
    });

    await test('one theme colours every function', () => {
      const colours = new Set(PROGRAMS.map((id) => frames[id]?.menubarBg));
      assert(colours.size === 1, [...colours].join(' / '));
      return [...colours][0];
    });

    for (const program of PROGRAMS) {
      const item = index.programs[program].items[0];
      await test(`${NAMES.en[program]}: example "${item.en.name}" opens`, async () => {
        const file = path.join(root, 'samples', item.files.ko);
        const page = await startProgram(program, `sample:${file}`);
        await sleep(1500);
        const text = await page.evaluate('document.body.innerText');
        // Named as on the start screen, in every function (not the file's name or its own title).
        assert(text.includes(item.ko.name), `"${item.ko.name}" not on screen`);
        await d.killAll();
        return item.files.ko;
      });
    }

    await test('dark theme and English reach every function', async () => {
      prefs({ theme: 'dark', language: 'en' });
      const seen = [];
      for (const program of PROGRAMS) {
        const page = await startProgram(program);
        const facts = await page.evaluate(`({ bg: ${FRAME}.menubarBg, text: document.querySelector('#menubar')?.innerText ?? '' })`);
        seen.push(facts.bg);
        assert(!/[가-힣]/.test(facts.text), `${program}: Korean in the title row "${facts.text.slice(0, 40)}"`);
        await d.killAll();
      }
      assert(new Set(seen).size === 1, `colours differ: ${seen.join(' / ')}`);
      assert(seen[0] !== frames.docs?.menubarBg, 'dark theme did not change the colours');
      prefs({ theme: 'light', language: 'ko' });
      return seen[0];
    });

    // Copy and paste between functions: they run one at a time, so it goes through the system clipboard.
    // The test writes the user's clipboard: the text that was there is put back afterwards.
    const key = async (page, k, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, modifiers: 2, key: k, code: `Key${k.toUpperCase()}`, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); };
    const held = (page) => page.evaluate('globalThis.__TAURI_INTERNALS__.invoke("plugin:officeworks|clipboard")');
    let savedText = null;
    await test('diagram shapes paste as a picture in documents and slides', async () => {
      const sample = path.join(root, 'samples', index.programs.diagram.items[0].files.ko);
      let page = await startProgram('diagram', `sample:${sample}`);
      savedText = (await held(page))?.text ?? null;
      await key(page, 'a', 65);
      await sleep(300);
      await key(page, 'c', 67);
      await sleep(2500);
      const clip = await held(page);
      assert(clip?.picture?.startsWith('data:image/png'), 'no picture on the clipboard');
      assert(/<img\b/.test(clip.html ?? ''), 'no picture in the clipboard HTML');
      await d.killAll();
      page = await startProgram('docs');
      await key(page, 'v', 86);
      await sleep(2500);
      const pictures = await page.evaluate('[...document.querySelectorAll("[contenteditable] img")].filter((i) => i.src.startsWith("data:image/png")).length');
      assert(pictures === 1, `${pictures} pictures in the document`);
      await d.killAll();
      page = await startProgram('speech');
      const before = await page.evaluate('document.querySelectorAll("#slide-canvas img, .slide-canvas img, [data-el-type=image], .el-image").length');
      await key(page, 'v', 86);
      await sleep(3000);
      const after = await page.evaluate('document.querySelectorAll("#slide-canvas img, .slide-canvas img, [data-el-type=image], .el-image").length');
      assert(after > before, 'no picture on the slide');
      await d.killAll();
      return 'diagrams → documents, presentations';
    });
    await test('a chart pastes as a picture in diagrams', async () => {
      const sample = path.join(root, 'samples', index.programs.chart.items[0].files.ko);
      let page = await startProgram('chart', `sample:${sample}`);
      await page.evaluate('document.activeElement?.blur?.()');
      await key(page, 'c', 67);
      await sleep(2500);
      assert((await held(page))?.picture, 'no picture on the clipboard');
      await d.killAll();
      page = await startProgram('diagram');
      await key(page, 'v', 86);
      await sleep(2500);
      const pictures = await page.evaluate('document.querySelectorAll("svg image").length');
      assert(pictures >= 1, 'no picture in the drawing');
      await d.killAll();
      return 'charts → diagrams';
    });
    if (savedText != null && process.platform === 'win32') spawnSync('powershell', ['-NoProfile', '-Command', '$input | Set-Clipboard'], { input: savedText });

    await test("a function's settings button opens the common settings", async () => {
      try {
        const page = await startProgram('docs');
        const t0 = Date.now();
        // Not awaited: this process ends on the way (the start screen takes its place).
        await page.evaluate('(globalThis.__officeworksSuite.openCommonSettings(), 1)');
        const home = await d.attach(box, 'home', { since: t0, timeout: 30000 });
        await d.waitFor(home, 'document.querySelector(".settings-back [data-start=settings-tab].active[data-value=general]") && true', { timeout: 15000 });
        const theme = await home.evaluate('Boolean(document.querySelector(".settings-back [data-theme-button]"))');
        assert(theme, 'no theme choice in the common settings');
        return 'documents → start screen › settings › general';
      } finally { await d.killAll(); }
    });

    // A function's own start page never shows inside MyOfficeWorks, even with no action handed over
    // (the "open" dialog is not tried: it would open on the user's screen).
    for (const program of PROGRAMS) {
      await test(`${NAMES.en[program]}: its own start page never shows`, async () => {
        try {
          const t0 = Date.now();
          d.launch(box, [], { MYOFFICEWORKS_MODULE: program });
          const page = await d.attach(box, program, { since: t0 });
          const seen = await page.evaluate(`new Promise((done) => {
            let shown = 0; const end = performance.now() + 6000;
            const look = () => { const el = document.getElementById('start-page'); if (el && !el.hidden && el.getClientRects().length && getComputedStyle(el).display !== 'none') shown++;
              if (performance.now() < end) setTimeout(look, 25); else done(shown); };
            look();
          })`, 10000);
          assert(seen === 0, `the start page was on screen ${seen} times`);
          const docs = await page.evaluate(`Boolean(document.querySelector('.ProseMirror, [contenteditable=true], canvas, svg.page, #slide-canvas, .view-host > *'))`);
          assert(docs, 'no document to work on');
          return 'a new document, no start page';
        } finally { await d.killAll(); }
      });
    }

    await test('Home goes back to the start screen', async () => {
      // A new chart starts with example data; untouched, leaving it does not ask to save it.
      try {
        const page = await startProgram('chart');
        const t0 = Date.now();
        await page.evaluate('(globalThis.__officeworksSuite.goHome(), 1)');
        const home = await d.attach(box, 'home', { since: t0, timeout: 30000 });
        await d.waitFor(home, 'globalThis.__officeworksStart && true');
        await sleep(800);
        const pids = d.runningPids().length;
        assert(pids === 1, `${pids} processes after the switch`);
        return 'new chart → start screen, nothing asked';
      } finally { await d.killAll(); }
    });
    await d.killAll();

    await test('switching keeps one window per function', async () => {
      const page = await startProgram('docs');
      const t0 = Date.now();
      await page.evaluate('document.querySelector("[data-ow-menu]") || globalThis.__officeworksSuite.openSwitcher()');
      await sleep(400);
      await page.evaluate('document.querySelector("[data-ow-menu] .ow-row[data-target=speech]").click()');
      const next = await d.attach(box, 'speech', { since: t0, timeout: 40000, interval: 20 });
      // Every picture the new window paints (a frame only when it changes): until the change plays it shows
      // the old window's picture, all of it, title row included — the page building itself is never seen.
      const frames = [];
      next.on((m) => {
        if (m.method !== 'Page.screencastFrame') return;
        frames.push({ data: m.params.data, at: m.params.metadata.timestamp * 1000 });
        next.send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
      });
      await next.send('Page.startScreencast', { format: 'png', maxWidth: 840, maxHeight: 470 });
      await d.waitFor(next, 'globalThis.__officeworksChange?.ended && true', { timeout: 15000 });
      await next.send('Page.stopScreencast').catch(() => {});
      const change = await next.evaluate('(() => ({ ...globalThis.__officeworksChange, origin: performance.timeOrigin }))()');
      const before = frames.filter((f) => f.at < change.origin + change.started - 5);
      const pictures = new Set(before.map((f) => f.data)).size;
      assert(before.length >= 1, 'no frame before the change');
      assert(pictures === 1, `the window drew ${pictures} different pictures before the change (${before.length} frames)`);
      assert(change.picture === true, 'no picture of the old window: the screen goes blank');
      assert(change.parts >= 2, `${change.parts} parts move (menu, tool bar and work area together)`);
      await sleep(1500);
      const pids = d.runningPids().length;
      assert(pids === 1, `${pids} processes`);
      return `documents → presentations, ${change.move}, ${before.length} frames before it, one picture`;
    });
  } finally {
    await d.killAll();
    await d.removeSandbox(box);
  }
}

// ───────────────────────── apps

async function appsGroup() {
  header('apps', "each function's own unit tests");
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const suites = [
    ['Documents (cargo xtask test rust)', 'cargo', ['xtask', 'test', 'rust'], 'apps/docs'],
    ['Presentations (npm run test:js)', npm, ['run', 'test:js'], 'apps/speech'],
    ['Charts (npm run test:unit)', npm, ['run', 'test:unit'], 'apps/chart'],
    ['Diagrams (npm run test:unit)', npm, ['run', 'test:unit'], 'apps/diagram'],
  ];
  for (const [name, cmd, args, cwd] of suites) {
    await test(name, () => {
      const run = spawnSync(cmd, args, { cwd: path.join(root, cwd), encoding: 'utf8', shell: process.platform === 'win32' && cmd.endsWith('.cmd'), maxBuffer: 64 * 1024 * 1024 });
      const out = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '');
      const fails = out.split('\n').filter((l) => /\bFAIL\b|✘|✗|failed|panicked/i.test(l) && !/0 failed/.test(l)).slice(0, 3);
      assert(run.status === 0, fails.join(' | ') || `exit ${run.status}`);
      return out.trim().split('\n').filter((l) => /pass|ok|test result/i.test(l)).pop()?.trim().slice(0, 80) ?? 'ok';
    });
  }
}

// ───────────────────────── run

const started = Date.now();
console.log(c.bold(`MyOfficeWorks 1.0.0 — tests: ${groups.join(', ')}`));
for (const g of groups) await ({ static: staticGroup, rust: rustGroup, desktop: desktopGroup, apps: appsGroup })[g]();

const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${c.bold('Summary')}`);
for (const g of groups) {
  const rs = results.filter((r) => r.group === g);
  const f = rs.filter((r) => r.status === 'fail').length;
  console.log(`  ${g.padEnd(10)} ${String(rs.length).padStart(3)} tests  ${f ? c.red(`${f} failed`) : c.green('all passed')}`);
}
const failed = count('fail');
console.log(`\n${failed ? c.fail(` ${failed} FAILED `) : c.pass(' ALL PASSED ')}  ${count('pass')} passed, ${failed} failed, ${count('skip')} skipped  ${c.dim(`${((Date.now() - started) / 1000).toFixed(1)} s`)}`);
process.exit(failed ? 1 : 0);
