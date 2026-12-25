// The screens' checks: names() and run(i), used by `cargo xtask test` in a headless browser (the web
// version) and inside the desktop app. Each name is "feature › what must hold". What needs a dialog in
// the page itself runs in the web version only (the desktop has windows; desktop.rs looks into those).
// The runner sets __sampleApp (the folder test/sample-app) and __fakeAi (a stand-in for an AI service);
// nothing here goes out to the internet: looking up public vulnerabilities is turned off.
const app = globalThis.__mysecuritychecker;
const { api, ctx, run: command } = app;
const { desktop } = app.native;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const $ = (selector, from = document) => from.querySelector(selector);
const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
function same(value, expected, what = 'value') { if (JSON.stringify(value) !== JSON.stringify(expected)) throw new Error(`${what}: ${JSON.stringify(value)} instead of ${JSON.stringify(expected)}`); }
function yes(value, what) { if (!value) throw new Error(what); return value; }
async function until(test, what, ms = 6000) {
  const end = performance.now() + ms;
  for (;;) { const v = await test(); if (v) return v; if (performance.now() > end) throw new Error(`waited in vain: ${what}${$(".dialog") ? ` (open: ${$(".dialog").textContent.trim().replace(/\s+/g, " ").slice(0, 160)})` : ""}`); await sleep(40); }
}
const MODULES = ['dashboard', 'results', 'compliance', 'assets', 'rules', 'data', 'trend'];
const module = (name) => $(`.module[data-module="${name}"]`);
const change = (el, value) => { if (el.type === 'checkbox') el.checked = value; else el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const menuAt = (el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 8 })); };

/** Runs a check of a target to its end and opens the result. */
async function checked(target) {
  const { id } = await api('saveTarget', { target: { authorized: true, options: {}, ...target } });
  const { scanId } = await api('start', { id });
  await until(async () => (await api('scan', { id: scanId })).scan.state !== 'running', 'the check ends', 20000);
  await ctx.reload();
  await ctx.openScan(scanId);
  same(ctx.data.scan.state, 'done', `state (${ctx.data.scan.error})`);
  return id;
}
let target = 0;
/** The sample project, checked; its result on the screens. */
async function sample(name = 'results') {
  if (!target) {
    app.updateSettings({ transition: 'none' });
    await api('saveSettings', { settings: { lookup: 'off' } });
    target = await checked({ name: 'Sample shop', kind: 'source', address: globalThis.__sampleApp });
  } else if (ctx.data?.scan.targetId !== target) await ctx.openScan(ctx.state.scans.find((s) => s.targetId === target).id);
  app.updateSettings({ shown: 'open', grouping: 'none' });
  await app.showModule(name);
  app.setSearchText('');
}
const tv = (selector) => $(selector, module('trend'));
/** A tab of the trend screen with the made-up history of nine months (seccore's example `history`). */
async function course(tab = 'course', patch = {}) {
  await sample('dashboard');
  const file = `${globalThis.__stored}/history-${ctx.settings().language}.db`;
  if ((await api('resultsDb')).file !== file) { await until(async () => (await api('resultsDb')).waiting === 0, 'nothing waits'); await api('resultsDbSave', { config: { on: true, kind: 'sqlite', file } }); }
  await app.showModule('trend');
  app.views.trend.go({ tab, project: '', target: '', period: 'all', unit: 'auto', filter: 'left', group: 'new', numbers: true, pair: null, old: 0, now: 0, from: '', to: '', ...patch });
  await until(() => tv({ course: '[data-list="followed"] tbody tr', dates: '[data-chart="two"] svg', defects: '[data-list="defects"] tbody tr', stored: '[data-list="stored"] tbody tr' }[tab]) && !tv('.tv-place .spin'), `the tab ${tab}`);
}
const ownDb = () => api('resultsDbSave', { config: { on: true, kind: 'sqlite', file: '' } });
const tile = (n) => $$('.tv-tile', module('trend'))[n].querySelector(':scope > b').textContent;
const rows = () => $$('.finding-row', module('results'));
const click = (el, more = {}) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, ...more }));
/** A dialog drawn in the page; closed afterwards whatever happens. */
async function dialog(kind, params, work) {
  const answer = app.openDialogKind(kind, params);
  try {
    const box = await until(() => $('.dialog'), `the ${kind} dialog`);
    await sleep(150);
    return await work(box, answer);
  } finally { for (const b of $$('.dialog .dialog-close').reverse()) b.click(); await sleep(60); }
}

const checks = [];
const check = (name, work, { web = false } = {}) => { if (!web || !desktop) checks.push([name, work]); };

// ───────── start
check('start › the start page shows its cards', async () => { await app.showStartPage(); await until(() => $$('#start-page [data-card]').length >= 5 && !app.transitionRunning(), 'five cards'); });
check('start › the shortcuts fill their rows', async () => { const tops = $$('.start-card-actions .start-tile').map((t) => Math.round(t.getBoundingClientRect().top)); const first = tops.filter((t) => t === tops[0]).length; same(tops.length % first, 0, 'tiles left over in the last row'); });
check('start › the sample project is checked', async () => { await sample(); yes(ctx.data.findings.length >= 15, `${ctx.data.findings.length} findings`); });
check('start › the start page lists the target with its result', async () => { await sample(); await app.showStartPage(); await until(() => $('#start-page [data-card="targets"]')?.textContent.includes('Sample shop'), 'the target'); yes($$('#start-page [data-card="state"] .sev-tile b').slice(0, 2).some((b) => Number(b.textContent) > 0), 'critical or high ones counted'); });
check('start › Home goes to the main view and back', async () => {
  app.updateSettings({ transition: 'none' });
  await app.showMain(); same($('#main-view').hidden, false, 'main view hidden'); await until(() => $('#start-page').hidden, 'the start page goes');
  await app.showStartPage(); same($('#start-page').hidden, false, 'start page hidden'); await app.showMain();
});
// ───────── shell
check('shell › every menu command has a name, a picture and a deed', async () => {
  for (const [id, [, , items]] of Object.entries(app.menus())) for (const item of items.filter(Boolean)) { const c = app.commands[item]; yes(c?.label() && c.icon && c.run, `${id}: ${item}`); }
});
check('shell › no key is given to two commands', async () => { const keys = Object.values(app.commands).map((c) => c.key).filter(Boolean); same(keys.filter((k, i) => keys.indexOf(k) !== i), [], 'keys used twice'); });
check('shell › the seven screens open from the rail', async () => { await sample(); for (const id of MODULES) { $(`#rail [data-command="${id}"]`).click(); await until(() => module(id).offsetWidth > 300 && $(`#rail [data-command="${id}"].active`), id); } });
check('shell › toolbars fit the smallest window', async () => {
  await until(() => app.state.minWidth > 0, 'the smallest width');
  for (const id of MODULES) { await app.showModule(id); const bar = $('#toolbar'); yes(bar.scrollWidth <= bar.clientWidth + 1, `${id}: the toolbar is cut`); const v = $('.view-bar', module(id)); if (v) yes(v.scrollWidth <= v.clientWidth + 1, `${id}: the bar above the list is cut`); }
  yes(app.state.minWidth <= 1100, `too wide: ${app.state.minWidth}`);
});
check('shell › the page does not scroll', async () => { yes(document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1, `${document.documentElement.scrollWidth}×${document.documentElement.scrollHeight}`); });
check('shell › the panel buttons open and fold each panel', async () => {
  await sample();
  same(new Set($$('.panel-toggles .icon').map((x) => getComputedStyle(x).color)).size, 1, 'colours of the panel buttons');
  for (const id of ['leftPanel', 'bottomPanel', 'rightPanel']) { const b = () => $(`.panel-toggles [data-command="${id}"]`); const was = b().getAttribute('aria-pressed'); b().click(); await until(() => b().getAttribute('aria-pressed') !== was, `${id} switches`); b().click(); await until(() => b().getAttribute('aria-pressed') === was, `${id} switches back`); }
});
check('shell › title rows of the three columns are level', async () => { await sample(); const h = ['#left-pane .pane-title', '.module[data-module="results"] .view-bar', '#side-pane .panel-head'].map((q) => { const r = $(q).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }); same(h[0], h[1], 'left and centre'); same(h[2], h[1], 'right and centre'); });
check('shell › contents and buttons of the three panels stand on common lines', async () => {
  await sample(); app.updateSettings({ leftOpen: true, bottomOpen: true });
  const was = ctx.settings().language; const off = [];
  const seen = (q) => $$(q).filter((x) => x.getClientRects().length);
  const words = (el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim()) { const r = document.createRange(); r.selectNodeContents(n); return r.getClientRects()[0]; } return el.getBoundingClientRect(); };
  const left = (q) => seen(q).map((x) => x.getBoundingClientRect().left);
  const right = (q) => seen(q).map((x) => x.getBoundingClientRect().right);
  const text = (q) => seen(q).map((x) => words(x).left);
  const middle = (q) => seen(q).map((x) => { const r = x.getBoundingClientRect(); return r.left + r.width / 2; });
  const line = (what, ...all) => { yes(all.every((l) => l.length), `${what}: something is missing`); const l = all.flat(); if (Math.max(...l) - Math.min(...l) > 1.5) off.push(`${what}: ${l.map((v) => v.toFixed(1)).join(' ')}`); };
  /** In a row everything has the same middle. */
  const level = (q) => { for (const row of seen(q)) { const c = [...row.children].filter((x) => x.getBoundingClientRect().height > 0).map((x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; }); if (Math.max(...c) - Math.min(...c) > 1.5) off.push(`${q} is not level: ${c.map((v) => v.toFixed(1)).join(' ')}`); } };
  try {
    for (const language of ['en', 'ko']) {
      app.updateSettings({ language }); await until(() => $('[data-menu="file"]').textContent.includes(language === 'ko' ? '파일' : 'File'), language); await sleep(150);
      const [l, r, b] = ['left', 'right', 'bottom'].map((x) => `${language} ${x}`);
      line(`${l}: the names`, text('#left-pane .target-row b'), text('#left-pane .scan-row > .grow'));
      line(`${l}: the pictures`, middle('#left-pane .target-row > .icon'), middle('#left-pane .scan-row > .icon'));
      line(`${l}: the first pictures`, middle('#left-pane .project-line > .icon'), middle('#left-pane .twist .icon'));
      line(`${l}: the last buttons`, middle('#left-pane .pane-title [data-act="collapse"]'), middle('#left-pane .target-row > .tool-button:last-child'));
      line(`${l}: the scores`, middle('#left-pane .pane-title [data-act="add"]'), middle('#left-pane .target-row > .score'));
      for (const s of ['critical', 'high', 'medium', 'low']) if (left(`#left-pane .sev-${s}`).length) line(`${l}: ${s}`, left(`#left-pane .sev-${s}`));
      for (const q of ['#left-pane .pane-title', '#left-pane .project-line', '#left-pane .target-row']) level(q);
      line(`${l}: the results below their dates`, text('#left-pane .scan-row > .grow'), left('#left-pane .scan-row .sev-critical'));
      click(rows()[0]); app.updateSettings({ rightTab: 'details' }); await until(() => $('#side-pane .codes'), 'the details'); await sleep(200);
      line(`${r}: the pictures`, left('#side-pane .panel-head > .icon'), left('#side-pane .d-place > .icon'), left('#side-pane .d-part > h4 > .icon'), left('#side-pane .d-status'), left('#side-pane .details > .small-button'), left('#side-pane .codes > b'));
      line(`${r}: the words`, text('#side-pane .panel-head > b'), text('#side-pane .details .sev > span'), text('#side-pane .d-place > code'), text('#side-pane .d-part > h4 > span'));
      line(`${r}: the words of the states`, text("#side-pane .d-status span"));
      line(`${r}: the right edge`, right('#side-pane .d-place > .tool-button:last-child'), right('#side-pane .d-part > h4 > .tool-button'), right('#side-pane .d-status'), right('#side-pane pre'));
      line(`${r}: the numbers of the standards`, left('#side-pane .codes > span'));
      for (const q of ['#side-pane .panel-head', '#side-pane .details > header', '#side-pane .d-place', '#side-pane .d-part > h4']) level(q);
      line(`${r}: the buttons at the edge`, middle('#side-pane .side-rail > button')); line(`${l}: the buttons at the edge`, middle('#rail > button'));
      for (const t of ['history', 'log']) {
        $(`#bottom-pane [data-tab="${t}"]`).click(); await until(() => $(t === 'log' ? '#bottom-pane .log-line' : '#bottom-pane .history-table tbody tr'), t); await sleep(80);
        level('#bottom-pane .panel-head');
        const body = $('#bottom-pane .panel-body'); yes(body.scrollWidth <= body.clientWidth + 1, `${b}: ${t} is cut`);
        const first = [left('#bottom-pane .pane-tab:first-child > .icon'), text('#bottom-pane .pane-tab:first-child > span')];
        if (t === 'log') { line(`${b}: the log's pictures`, first[0], left('#bottom-pane .log-line > .icon')); line(`${b}: the times`, first[1], left('#bottom-pane .log-line > time')); line(`${b}: the log's words`, left('#bottom-pane .log-line > span')); continue; }
        line(`${b}: the pictures`, first[0], left('#bottom-pane .history-table td:first-child > .icon'));
        line(`${b}: the names`, first[1], text('#bottom-pane .history-table td:first-child > b'));
        line(`${b}: the last buttons`, middle('#bottom-pane [data-act="fold-bottom"]'), middle('#bottom-pane .acts > .tool-button:last-child'));
        // The cells of a column begin below each other, inside their column.
        const starts = $$('#bottom-pane .history-table th').map((x) => (x.textContent && x.getClientRects().length ? x.getBoundingClientRect() : null)); const first1 = [];
        for (const row of $$('#bottom-pane .history-table tbody tr')) [...row.children].forEach((c, i) => { if (!starts[i] || !c.textContent || !c.getClientRects().length) return; const at = c.firstElementChild ? c.firstElementChild.getBoundingClientRect().left : words(c).left; first1[i] ??= at; if (Math.abs(at - first1[i]) > 1.5 || at < starts[i].left || at > starts[i].right) off.push(`${b}: column ${i + 1} begins at ${at.toFixed(1)}, another at ${first1[i].toFixed(1)}`); });
      }
    }
    yes(!off.length, off.join('; '));
  } finally { app.updateSettings({ language: was }); }
});
check('shell › both side panels are dragged to the same smallest width, and nothing is cut there', async () => {
  await sample(); app.updateSettings({ leftOpen: true, rightOpen: true, rightTab: 'details' }); const was = ctx.settings().language;
  const drag = (el, by) => { const r = el.getBoundingClientRect(); const x = r.left + 2; const at = (type, to, on) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: to, clientY: r.top + 90 })); at('pointerdown', x, el); at('pointermove', x + by, window); at('pointerup', x + by, window); };
  const wide = () => [$('#left-pane'), $('#side-pane .side-main')].map((x) => Math.round(x.getBoundingClientRect().width));
  drag($('.left-split'), 60); drag($('#side-pane .split'), -60); await until(() => { const [l, r] = wide(); return l === r && l > 200; }, 'wider');
  drag($('.left-split'), -900); drag($('#side-pane .split'), 900); await until(() => wide().every((w) => w === 200), 'the smallest width');
  try {
    for (const language of ['en', 'ko']) {
      app.updateSettings({ language }); await sleep(250); click(rows()[0]); await until(() => $('#side-pane .d-status'), 'the details'); await sleep(150);
      const cut = $$('#left-pane .counts > *, #left-pane .scan-row > .grow, #side-pane .d-status span, #side-pane .d-part > h4 > *, #side-pane .panel-head > *').filter((x) => { const r = x.getBoundingClientRect(); const box = x.closest('.scan-row, .d-status, .d-part, .panel-head').getBoundingClientRect(); return r.width && (r.right > box.right + 1 || (x instanceof HTMLElement && x.scrollWidth > x.clientWidth + 1)); });
      same(cut.map((x) => x.textContent || x.outerHTML.slice(0, 60)), [], `${language}: cut`);
    }
  } finally { app.updateSettings({ language: was }); }
});
check('shell › the bottom panel shows its three tabs', async () => { await sample(); for (const tab of ['history', 'log', 'progress']) { $(`#bottom-pane [data-tab="${tab}"]`).click(); await until(() => $('#bottom-pane .pane-tab.on')?.dataset.tab === tab, tab); } });
check('shell › themes and the two languages', async () => {
  await sample();
  app.updateSettings({ theme: 'dark' }); same(document.documentElement.dataset.mode, 'dark', 'mode');
  app.updateSettings({ theme: 'light', language: 'en' }); await until(() => $('[data-menu="file"]').textContent.includes('File'), 'English menu');
  await until(() => ctx.data.findings.some((f) => /[a-z]/.test(f.title)) && !ctx.data.findings.some((f) => /[가-힣]/.test(f.title)), 'findings in English');
  $('#toolbar [data-command="language"]').click(); await until(() => $('[data-menu="file"]').textContent.includes('파일') && ctx.data.findings.some((f) => /[가-힣]/.test(f.title)), 'Korean menu and findings');
});
check('shell › a screen opened right after a change of language is drawn', async () => {
  await sample();
  for (const [language, word] of [['en', 'File'], ['ko', '파일']]) { app.updateSettings({ language }); await app.showModule('assets'); await until(() => $('[data-menu="file"]').textContent.includes(word) && !module('assets').hidden && module('assets').textContent.includes('lodash'), `the assets in ${language}`); await app.showModule('results'); }
});
check('shell › both languages have the same texts', async () => {
  const from = document.querySelector('script[type="module"]').src;
  const [ko, en] = await Promise.all(['ko', 'en'].map(async (l) => { const m = await import(new URL(`i18n/${l}.js`, from).href); return Object.keys(m.default ?? m[l] ?? Object.values(m)[0]); }));
  same(ko.filter((k) => !en.includes(k)).concat(en.filter((k) => !ko.includes(k))), [], 'keys in one language only');
});
// ───────── findings
check('findings › the worst come first, and a head sorts', async () => {
  await sample(); const scores = () => rows().map((r) => Number(r.dataset.finding)).map((id) => ['critical', 'high', 'medium', 'low', 'info'].indexOf(ctx.data.findings.find((f) => f.id === id).severity));
  app.updateSettings({ sort: 'severity', ascending: false }); await until(() => { const s = scores(); return s.length > 10 && s.every((x, i) => !i || x >= s[i - 1]); }, 'worst first');
  $('[data-sort="severity"]').click(); await until(() => { const s = scores(); return s.every((x, i) => !i || x <= s[i - 1]); }, 'the other way'); $('[data-sort="severity"]').click();
});
check('findings › choosing one shows what it means, the remedy and its standards', async () => {
  await sample(); app.setSearchText('orders.py'); await until(() => rows().length > 0 && rows().length < 15, 'only those in orders.py'); click(rows()[0]);
  const d = await until(() => $('#side-pane .details[data-finding-id]'), 'the details'); same(d.dataset.findingId, rows()[0].dataset.finding, 'finding'); yes($$('.d-part', d).length >= 4, `${$$('.d-part', d).length} parts`); yes($('.codes', d)?.textContent.length > 10, 'standards');
});
check('findings › a severity is hidden and shown', async () => { await sample(); const n = rows().length; $('[data-severity="high"]').click(); await until(() => rows().length < n && !$('.finding-row .sev-high'), 'hidden'); $('[data-severity="high"]').click(); await until(() => rows().length === n, 'shown'); });
check('findings › grouping by kind and by place', async () => { await sample(); for (const g of ['rule', 'place', 'severity']) { app.updateSettings({ grouping: g }); await until(() => $$('.finding-group').length > 1, g); } app.updateSettings({ grouping: 'none' }); });
check('findings › a judgement counts, and is undone and done again', async () => {
  await sample(); const id = Number(rows()[0].dataset.finding); const of = () => ctx.data.findings.find((f) => f.id === id).status; const score = ctx.data.scan.score; click(rows()[0]);
  await command('markFalse'); await until(() => of() === 'false' && !rows().some((r) => Number(r.dataset.finding) === id), 'judged and gone from the open ones'); yes(ctx.data.scan.score >= score, 'score');
  await command('undo'); await until(() => of() === 'open', 'undone'); await command('redo'); await until(() => of() === 'false', 'done again'); await command('undo'); await until(() => of() === 'open', 'undone again');
});
check('findings › several at once', async () => { await sample(); click(rows()[0]); click(rows()[3], { shiftKey: true }); await until(() => $$('.finding-row.on').length === 4, 'four chosen'); await command('markAccepted'); await until(() => ctx.data.findings.filter((f) => f.status === 'accepted').length === 4, 'four accepted'); await command('undo'); await until(() => !ctx.data.findings.some((f) => f.status === 'accepted'), 'undone'); });
check('findings › a judgement carries over to the next check, and the two are compared', async () => {
  await sample(); const f = ctx.data.findings.find((x) => x.rule.startsWith('code.')); await api('judge', { ids: [f.id], status: 'accepted', note: 'known' });
  const before = ctx.data.scan.id; const { scanId } = await api('start', { id: target }); await until(async () => (await api('scan', { id: scanId })).scan.state === 'done', 'the second check', 20000); await ctx.reload(); await ctx.openScan(scanId);
  const now = ctx.data.findings.find((x) => x.fingerprint === f.fingerprint); same([now.status, now.note], ['accepted', 'known'], 'status and note');
  const c = await api('compare', { old: before, new: scanId }); same([c.new.length, c.gone.length], [0, 0], 'differences'); await api('judge', { ids: [now.id], status: 'open', note: '' }); await ctx.reload();
});
check('findings › the menu under the right button', async () => { await sample(); menuAt(rows()[1]); await until(() => $$('.finding-row.on').length === 1 && (desktop || $('.menu, .context-menu, [role="menu"]')), 'the menu'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(80); }, { web: true });
check('findings › a secret in the evidence is masked', async () => { await sample(); const s = ctx.data.findings.filter((f) => f.rule.startsWith('secret.')); yes(s.length, 'no secrets found'); yes(s.every((f) => f.evidence.includes('*') || f.evidence.includes('…') || f.evidence.includes('•')), s.map((f) => f.evidence).join(' | ').slice(0, 120)); });
// ───────── the trend
check('trend › the charts, the tiles and the numbers say the same', async () => {
  await course(); same($$('.c-svg', module('trend')).length, 3, 'charts');
  const p = await api('resultsDbTrend', { project: (await api('resultsDbProjects')).projects[0].id, unit: 'check' }); const n = p.points.length; yes(n > 15, `${n} points`);
  same($$('[data-list="points"] tbody tr', module('trend')).length, n, 'rows of the numbers'); same($$('[data-chart="score"] .c-dot', module('trend')).length, n, 'dots of the score');
  const parts = p.points.reduce((a, x) => a + ['critical', 'high', 'medium', 'low'].filter((k) => x.counts[k]).length, 0); same($$('[data-chart="left"] .c-marks path', module('trend')).length, parts, 'parts of the columns');
  same([tile(0), tile(1)], [String(p.now.open), String(p.now.score)], 'tiles'); same($('[data-chart="left"] .c-value', module('trend')).textContent, String(p.points.at(-1).open), 'the last column'); same(p.now.open, p.points.at(-1).open, 'now and the last point');
  yes(tv('.c-goal') && tv('.c-legend .c-dash'), 'the goal'); const ink = (k) => getComputedStyle(document.documentElement).getPropertyValue(`--chart-${k}`).trim(); const seen = []; for (const theme of ['light', 'dark']) { app.updateSettings({ theme }); seen.push(['critical', 'high', 'medium', 'low', 'new', 'solved', 'old'].map(ink)); } app.updateSettings({ theme: 'light' }); yes(seen.flat().every((x) => /^#/.test(x)) && seen[0].every((x, i) => x !== seen[1][i]), JSON.stringify(seen));
});
check('trend › the numbers of a point under the mouse and with the arrow keys; a press compares it with the one before', async () => {
  await course(); const plot = tv('[data-chart="left"] .c-plot'); const tip = tv('[data-chart="left"] .c-tip'); const r = plot.getBoundingClientRect();
  plot.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 60 })); yes(!tip.hidden && tip.textContent.length > 20, 'nothing under the mouse'); const t = tip.getBoundingClientRect(); yes(t.right <= r.right + 1 && t.left >= r.left - 1, 'the words leave the chart');
  plot.dispatchEvent(new PointerEvent('pointerleave')); yes(tip.hidden, 'it stays'); plot.focus(); for (const k of ['End', 'ArrowLeft']) plot.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); yes(!tip.hidden, 'the keys');
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await until(() => tv('[data-chart="two"] svg'), 'the dates'); same(tv('[data-at="now"]').selectedIndex, 1, 'the later date'); same(tv('[data-at="old"]').selectedIndex, 2, 'the earlier date');
});
check('trend › the parts of the calendar, a target, a period', async () => {
  await course('course', { unit: 'month' }); const months = $$('[data-list="points"] tbody tr', module('trend')); same(months.length, 9, 'months'); yes(/^\d{4}-\d\d$/.test(months[0].children[0].textContent), months[0].children[0].textContent);
  const all = Number(tile(0)); change(tv('[data-at="target"]'), tv('[data-at="target"]').options[1].value); await until(() => Number(tile(0)) < all, 'one target only'); await course('course', { period: '30' }); same($$('[data-list="points"] tbody tr', module('trend')).length, 3, 'points of 30 days');
  change(tv('[data-at="period"]'), 'own'); const from = await until(() => tv('[data-at="from"]'), 'the dates to choose'); change(from, '2020-01-01'); await until(() => tv('[data-at="to"]'), 'the end'); change(tv('[data-at="to"]'), '2020-02-01'); await until(() => tv('.empty-state'), 'nothing in that time');
});
check('trend › two dates: what is new, solved and still there adds up', async () => {
  await course('dates'); const old = tv('[data-at="old"]'); change(old, old.options[8].value); await sleep(150); await until(() => !tv('.tv-place .spin'), 'the comparison');
  const [a, b] = $$('.tv-side-open', module('trend')).map((x) => Number(x.textContent)); const told = ['old', 'now'].map((k) => Number(/(\d+)(개| left)/.exec(tv(`[data-at="${k}"]`).selectedOptions[0].textContent)[1])); same([a, b], told, 'the sides and the dates');
  const n = Object.fromEntries($$('[data-group]', module('trend')).map((x) => [x.dataset.group, Number($('b', x).textContent)])); same(b, n.new + n.same, 'after'); same(a, n.same + n.fixed + n.settled + n.unchecked, 'before'); yes(n.fixed > 0, 'nothing solved');
  $('[data-group="fixed"]', module('trend')).click(); same($$('[data-list="defects"] tbody tr', module('trend')).length, n.fixed, 'the list'); tv('[data-act="swap"]').click(); await until(() => Number($$('.tv-side-open', module('trend'))[0].textContent) === b && b !== a, 'swapped');
});
check('trend › the defects by state, and looked through', async () => {
  await course('defects'); const n = Object.fromEntries($$('[data-filter]', module('trend')).map((x) => [x.dataset.filter, Number($('b', x).textContent)])); same(n.all, n.left + n.gone + n.settled + n.unchecked, 'all'); yes(n.late >= 1 && n.gone > 3 && n.settled === 1, JSON.stringify(n));
  for (const [id, want] of Object.entries(n)) { $(`[data-filter="${id}"]`, module('trend')).click(); same($$('[data-list="defects"] tbody tr', module('trend')).length, want, id); }
  $('[data-filter="all"]', module('trend')).click();
  const word = $('[data-list="defects"] tbody tr', module('trend')).children[1].textContent.trim(); app.setSearchText(word); await until(() => { const l = $$('[data-list="defects"] tbody tr', module('trend')); return l.length && l.length < n.all && l.every((x) => x.textContent.includes(word)); }, `only “${word}”`); app.setSearchText('');
});
check('trend › a judgement, an owner and a due date are kept, and undone', async () => {
  await course('defects'); const row = () => $('[data-list="defects"] tbody tr', module('trend')); const project = (await api('resultsDbProjects')).projects[0].id; const key = row().dataset.key; const find = async () => (await api('resultsDbDefects', { project })).rows.find((d) => `${d.target}|${d.mark}` === key); const before = await find();
  click(row()); yes(!tv('[data-act="plan"]').disabled && !tv('[data-act="judge"]').disabled, 'the buttons'); tv('[data-act="plan"]').click(); const box = await until(() => $('.dialog'), 'the form'); change($('[data-field="owner"]', box), 'Tester'); change($('[data-field="due"]', box), '2030-05-06'); $('[data-dialog-button="ok"]', box).click();
  await until(() => row().textContent.includes('Tester') && row().textContent.includes('2030-05-06'), 'in the list'); await command('undo'); same([(await find()).owner, (await find()).due], [before.owner, before.due], 'undone');
  click(row()); tv('[data-act="judge"]').click(); const j = await until(() => $('.dialog [data-f="status"]')?.closest('.dialog'), 'the question'); change($('[data-f="status"]', j), 'accepted'); $('[data-dialog-button="ok"]', j).click(); await until(async () => (await find()).state === 'accepted' && row().dataset.key !== key, 'accepted'); await command('undo'); await until(async () => (await find()).state === before.state, 'open again');
}, { web: true });
check('trend › a goal is set, drawn and undone', async () => {
  await course(); const was = tv('.c-legend .c-dash').parentElement.textContent; tv('[data-act="goal"]').click(); const box = await until(() => $('.dialog'), 'the form'); change($('[data-field="most"]', box), 3); change($('[data-field="level"]', box), 'high'); $('[data-dialog-button="ok"]', box).click();
  await until(() => tv('.c-legend .c-dash')?.parentElement.textContent !== was, 'the new goal'); same($$('[data-chart="left"] .c-legend span', module('trend')).length, 3, 'only the severities it counts'); await command('undo'); await until(() => tv('.c-legend .c-dash')?.parentElement.textContent === was, 'the goal before');
}, { web: true });
check('trend › a target is left out of the trend and followed again', async () => {
  await course(); const all = Number(tile(0)); const t = tv('[data-list="followed"] tbody tr').dataset.key; const project = (await api('resultsDbProjects')).projects[0].id; await api('resultsDbPlan', { project, target: t, hidden: true }); app.views.trend.draw(); await until(() => tv('.tv-hidden') && Number(tile(0)) < all, 'left out'); await api('resultsDbPlan', { project, target: t, hidden: false }); app.views.trend.draw(); await until(() => !tv('.tv-hidden') && Number(tile(0)) === all, 'followed again');
});
check('trend › the stored results are sorted and looked through by the database, and two are compared', async () => {
  await course('stored'); const list = () => $$('[data-list="stored"] tbody tr', module('trend')); const first = () => list()[0].children[0].textContent; same(list().length, 21, 'results'); const newest = first(); tv('[data-sort="started"]').click(); await until(() => first() < newest, 'the oldest first'); app.updateSettings({ lists: {} }); app.setSearchText('2026-12'); app.setSearchText(newest.slice(0, 7)); await until(() => list().length < 21 && list().every((x) => x.textContent.includes(newest.slice(0, 7))), 'one month'); app.setSearchText(''); await until(() => list().length === 21, 'all of them');
  click(list()[0]); click(list()[5], { ctrlKey: true }); same(list().filter((x) => x.classList.contains('on')).length, 2, 'chosen'); yes(!tv('[data-act="pair"]').disabled, 'the button'); tv('[data-act="pair"]').click(); await until(() => $$('.tv-pair', module('trend')).length === 2, 'the two'); tv('[data-act="unpair"]').click(); await until(() => tv('[data-at="old"]'), 'dates again');
});
check('trend › a table goes into a file for a spreadsheet, and to the print window with its charts', async () => {
  await course('defects'); let text = null; const make = URL.createObjectURL; URL.createObjectURL = (b) => { text = b.text(); return make.call(URL, b); }; try { tv('[data-act="csv"]').click(); await until(() => text, 'the file'); } finally { URL.createObjectURL = make; }
  const lines = (await text).trim().split('\r\n'); same(lines.length, $$('[data-list="defects"] tbody tr', module('trend')).length + 1, 'lines'); same(lines[0].split(',').length, 10, 'columns');
  await course(); const open = globalThis.open; globalThis.open = () => null; const done = command('print'); try { const box = await until(() => $('.print-dialog'), 'the print window'); await until(() => $$('.pw-sheet', box).length > 0, 'the preview', 12000); } finally { globalThis.open = open; for (const b of $$('.dialog .dialog-close').reverse()) b.click(); await done; }
}, { web: true });
check('trend › a finished check is stored by itself, and so is what is judged; it opens from the database', async () => {
  await ownDb(); await sample(); const { scanId } = await api('start', { id: target }); await until(async () => (await api('scan', { id: scanId })).scan.state === 'done', 'the check', 20000); await ctx.reload(); await ctx.openScan(scanId); await until(async () => (await api('resultsDb')).waiting === 0, 'nothing waits'); const mine = async () => (await api('resultsDbProjects')).projects.find((p) => p.current); const { id } = await until(mine, 'the open project'); const l = await api('resultsDbList', { project: id }); const x = l.rows.find((r) => r.started === ctx.data.scan.started); yes(x, 'the result'); same([x.counts, x.score], [ctx.data.scan.counts, ctx.data.scan.score], 'its numbers');
  const f = ctx.data.findings.find((y) => y.severity !== 'info'); await api('judge', { ids: [f.id], status: 'confirmed', note: 'seen' }); await until(async () => (await api('resultsDbDefects', { project: id })).rows.some((d) => d.mark === f.fingerprint && d.state === 'confirmed' && d.note === 'seen'), 'the judgement'); await api('judge', { ids: [f.id], status: 'open', note: '' }); await ctx.reload(); same((await api('resultsDbLoad', { uid: x.uid })).scanId, ctx.data.scan.id, 'it is here already');
});
check('settings › the intervals: of the updates and of the checks, usual ones or a number of one’s own', async () => { await sample(); try {
 await dialog('settings', { tab: 'checks' }, async (box) => {
  const f = (id) => $(`[data-f="${id}"]`, box); const kept = async () => (await api('state')).settings; const own = (id) => $(`[data-own-of="${id}"]`, box);
    same([(await kept()).updateHours, (await kept()).scanHours, (await kept()).afterUpdate], [24, 0, 'ask'], 'what it is at first'); same([f('updateHours').value, f('scanHours').value, own('updateHours').hidden], ['24', '0', true], 'what is shown');
    change(f('updateHours'), '6'); await until(async () => (await kept()).updateHours === 6, 'every six hours'); change(f('scanHours'), 'own'); yes(!own('scanHours').hidden, 'the number'); change(f('scanHoursN'), 5); change(f('scanHoursUnit'), '24'); await until(async () => (await kept()).scanHours === 120, 'every five days'); fits(box, 'the number of one’s own');
    change($('[data-core="afterUpdate"]', box), 'affected'); await until(async () => (await kept()).afterUpdate === 'affected', 'what follows'); await until(() => $('[data-update-now]', box).disabled, 'nothing is looked up in the tests, so there is nothing to update'); yes($('[data-update-state]', box).textContent.length > 10, 'the state');
 });
    await ctx.reload(); const row = $(`#left-pane .target-row small`); yes(row, 'a target');
    await dialog('target', { target: { id: 0, kind: 'source', name: 'Often', address: globalThis.__sampleApp, options: {}, everyHours: -1 } }, async (d) => { yes(/5/.test($('[data-f="everyHours"]', d).selectedOptions[0].textContent), 'the usual interval is named'); change($('[data-f="everyHours"]', d), 'own'); change($('[data-f="everyHoursN"]', d), 36); fits(d, 'the target'); $('[data-dialog-button="save"]', d).click(); await until(async () => (await api('state')).targets.some((t) => t.name === 'Often' && t.everyHours === 36 && !('everyHoursN' in t.options)), 'its own interval'); });
    await ctx.reload(); const t = ctx.state.targets.find((x) => x.name === 'Often'); await until(() => /36/.test($(`#left-pane [data-target="${t.id}"] small`)?.textContent ?? ''), 'the interval on the left'); await api('deleteTarget', { id: t.id, scans: true });
  } finally { await api('saveSettings', { settings: { updateHours: 24, scanHours: 0, afterUpdate: 'ask' } }); await ctx.reload(); }
}, { web: true });
check('data › the updates: how they stand, whom the news is about, checked again or put aside', async () => {
  await sample('data'); const m = module('data'); same((await api('updateNow', {}).catch((error) => error.code ?? String(error.message ?? error))).toString().includes('update-off'), true, 'no lookup, no updates'); yes(!$('[data-news]', m), 'no news yet');
  const t = ctx.state.targets.find((x) => x.id === target); const now = Date.now(); const item = (id, kind) => ({ id, kind, name: 'lodash', version: '4.17.11', severity: 'high', title: 'x'.repeat(150) });
  // The answers of the engine, with news of ours in them.
  const real = globalThis.fetch; let ours = null; globalThis.fetch = async (url, init) => { const r = await real(url, init); if (!ours || !/"method":"state"/.test(init?.body ?? '')) return r; const v = await r.json(); (v.result ?? v.ok ?? v).updates = ours; return new Response(JSON.stringify(v), { status: r.status, headers: { 'Content-Type': 'application/json' } }); };
  try {
  const give = async () => { ours = { busy: false, tried: now, done: now, error: '', next: now + 3600000, open: [{ target: t.id, name: t.name, at: now, items: [item('CVE-2020-1', 'kev'), item('CVE-2020-2', 'new')] }], log: [{ at: now, byHand: true, sets: [['npm', 12]], kev: 1, targets: [{ id: t.id, name: t.name, count: 2 }], error: '' }, { at: now - 1000, byHand: false, sets: [], kev: 0, targets: [], error: 'timeout: nowhere' }] }; await ctx.reload(); };
  await give(); $('[data-news] summary', m).click(); await until(() => $('[data-news]', m).open, 'opened'); same($$('.news-table tbody tr', m).length, 2, 'what is new'); same($$('.news-log tbody tr', m).length, 2, 'the record'); yes($('.news-log', m).textContent.includes('npm 12') && $('.news-log .danger-text', m), 'its words'); await sleep(50); app.views.data.draw(); yes($('[data-news]', m).open, 'it stays open');
  yes($(`#left-pane [data-act="news:${t.id}"]`), 'the mark on the left'); same($('#rail [data-command="data"] .rail-badge, #rail [data-command="data"] b')?.textContent, '1', 'the number on the rail'); const box = $('.data-page', m); yes(box.scrollWidth <= box.clientWidth + 1, 'too wide');
  ours = null; const before = ctx.state.scans.length; $(`[data-act="news-scan:${t.id}"]`, m).click(); await until(async () => { const s = await api('state'); return s.scans.length > before && !s.scans.some((x) => x.state === 'running'); }, 'checked again', 20000); await ctx.reload(); await app.showModule('data'); await until(() => !$('[data-news]', m), 'the news is answered');
  await give(); ours = null; $(`[data-act="news-hide:${t.id}"]`, m).click(); await until(() => !$('[data-news]', m), 'put aside');
  const { tellUpdate } = await import(new URL('/src/sec/updates.js', location.origin).href); tellUpdate({ targets: [{ id: t.id, name: t.name, count: 2 }], started: 0, sets: [], kev: 0, error: '' }); await until(() => $('.snackbar')?.textContent.includes(t.name) && $('.snackbar [data-notice="action"]'), 'the notice');
  } finally { globalThis.fetch = real; }
}, { web: true });
check('settings › Results DB: the file is chosen, a wrong one is refused, a server asks for more, and it is turned off', () => dialog('settings', { tab: 'resultsdb' }, async (box) => {
  const f = (id) => $(`[data-f="${id}"]`, box); await until(() => f('file'), 'the form'); const press = (a) => $(`[data-act="${a}"]`, box).click(); const said = (cls) => until(() => $(`.rdb-said .test-line.${cls}`, box), `the answer (${cls})`, 12000);
  try {
    yes($('[data-act="apply"]', box).disabled, 'nothing to apply'); change(f('file'), 'C:/no/such/folder/a.db'); press('test'); await said('bad'); change(f('file'), `${globalThis.__stored}/own.db`); press('apply'); await said('good'); same((await api('resultsDb')).file, `${globalThis.__stored}/own.db`, 'the file'); await until(async () => (await api('resultsDb')).waiting === 0, 'nothing waits');
    change(f('kind'), 'postgres'); await until(() => f('host'), 'the server'); same(f('port').placeholder, '5432', 'the port'); const p = $('.settings-pane', box); yes(p.scrollHeight <= p.clientHeight + 1, 'the pane scrolls'); const left = $$('.rdb-form .row-control > :first-child', box).map((x) => Math.round(x.getBoundingClientRect().left)); same([...new Set(left)].length, 1, `the fields do not stand below each other: ${left}`); change(f('host'), '127.0.0.1'); change(f('port'), '1'); press('test'); await said('bad'); same((await api('resultsDb')).kind, 'sqlite', 'still the file');
    const on = $('[data-on]', box); change(on, false); await until(async () => !(await api('resultsDb')).on, 'off'); await app.showModule('trend'); await until(() => $('.empty-state [data-act="setup"]', module('trend')), 'what to do'); change($('[data-on]', box), true); await until(async () => (await api('resultsDb')).on, 'on');
  } finally { await ownDb(); }
}), { web: true });
// ───────── lists
/** Every list with heads: its screen, where it is drawn, its rows and what each head sorts by. */
const LISTS = {
  findings: ['results', '.list-scroll', '.finding-row'], assets: ['assets', '.list-scroll', 'tbody tr'], rules: ['rules', '.list-scroll', '.rule-row'], standards: ['compliance', '.list-scroll', '.standard-line'],
  targets: ['dashboard', '', '.dash-targets tbody tr'], data: ['data', '', 'tr[data-set]'], history: ['results', '#bottom-pane .panel-body', '.history-table tbody tr'],
  defects: ['trend', '[data-list="defects"]', 'tbody tr'], points: ['trend', '[data-list="points"]', 'tbody tr'], followed: ['trend', '[data-list="followed"]', 'tbody tr'],
};
async function list(name) {
  const [screen, box, row] = LISTS[name];
  await sample(screen); if (screen === 'trend') await course(name === 'defects' ? 'defects' : 'course'); app.updateSettings({ lists: {}, sort: 'severity', ascending: false, bottomOpen: true, bottomTab: 'history' });
  const at = () => (box.startsWith('#') ? $(box) : box ? $(box, module(screen)) : module(screen));
  await until(() => $('[data-col]', at()) && $(row, at()), `the ${name} list`); await sleep(120);
  return { box: at, rows: () => $$(row, at()), head: (id) => $(`[data-col="${id}"]`, at()), heads: () => $$('[data-col]', at()) };
}
for (const name of Object.keys(LISTS)) {
  check(`lists › ${name}: every head sorts, up and down`, async () => {
    const l = await list(name); const ids = $$('[data-sort]', l.box()).map((b) => b.dataset.sort); yes(ids.length >= 4, `${ids.length} heads`);
    for (const id of ids) {
      const i = l.heads().findIndex((h) => h.dataset.col === id); const texts = () => l.rows().map((r) => r.children[i].textContent.trim());
      const seen = [];
      for (let n = 0; n < 2; n += 1) { $(`[data-sort="${id}"]`, l.box()).click(); const h = await until(() => $(`[data-sort="${id}"].on`, l.box()), `${id} is marked`); seen.push([h.parentElement.getAttribute('aria-sort'), texts()]); }
      same([...new Set(seen.map((x) => x[0]))].sort(), ['ascending', 'descending'], `${id}: directions`);
      same($$('[data-sort].on', l.box()).length, 1, 'marked heads'); same([...seen[0][1]].sort(), [...seen[1][1]].sort(), `${id}: the same rows`);
      if (new Set(seen[0][1]).size > 1 && name !== 'data') yes(JSON.stringify(seen[0][1]) !== JSON.stringify(seen[1][1]), `${id}: the order did not change`);
      if (['name', 'title', 'location', 'target', 'id'].includes(id) && name !== 'data') { const up = seen.find((x) => x[0] === 'ascending')[1]; const w = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); const bad = up.findIndex((t, k) => k && (name === 'findings' ? up[k - 1].localeCompare(t) : w.compare(up[k - 1], t)) > 0); yes(bad < 0, `${id}: "${up[bad - 1]}" stands before "${up[bad]}"`); }
    }
    app.updateSettings({ lists: {}, sort: 'severity', ascending: false });
  });
}
check('lists › a column is dragged wider, fitted to what is in it and put back, and the width is kept', async () => {
  for (const name of Object.keys(LISTS)) {
    const l = await list(name); const id = l.heads()[1].dataset.col; const wide = () => l.head(id).getBoundingClientRect().width;
    const before = wide(); const grip = $('.col-grip', l.head(id)); const r = grip.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const send = (el, type, at) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: at, clientY: y }));
    send(grip, 'pointerdown', x); send(document, 'pointermove', x + 40); send(document, 'pointermove', x + 90); send(document, 'pointerup', x + 90);
    yes(Math.abs(wide() - before - 90) < 2, `${name}: ${before} became ${wide()}`); same(ctx.settings().lists[name].widths[id], Math.round(before) + 90, `${name}: kept`);
    const i = l.heads().findIndex((h) => h.dataset.col === id); const cell = l.rows()[0].children[i].getBoundingClientRect(); const head = l.head(id).getBoundingClientRect(); yes(cell.left - head.left < 14 && cell.left - head.left > -1.5, `${name}: the cells do not stand under the head (${cell.left} / ${head.left})`);
    // Drawn again it stays; a head sorts as before.
    $('[data-sort]', l.box()).click(); await sleep(60); yes(Math.abs(wide() - before - 90) < 2, `${name}: lost when drawn again`);
    $('.col-grip', l.head(id)).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await sleep(60);
    const cut = l.rows().slice(0, 60).map((row) => row.children[i]).find((c) => [c, ...c.querySelectorAll('.ellipsis')].some((el) => el.scrollWidth > el.clientWidth + 1)); yes(!cut || wide() >= 899, `${name}: fitted to ${wide()}, yet cut off: ${cut?.textContent}`);
    app.updateSettings({ lists: {} });
  }
});
check('lists › heads stand in the middle, and left or right when asked', async () => {
  const off = [];
  for (const name of Object.keys(LISTS)) {
    const l = await list(name);
    for (const [align, at] of [['left', 0], ['right', 1], ['center', .5]]) {
      app.updateSettings({ headAlign: align }); await sleep(40);
      for (const h of l.heads()) { const s = $('button > span', h); if (!s || !h.getClientRects().length) continue; const a = s.getBoundingClientRect(); const b = h.getBoundingClientRect(); const d = (a.left + a.width * at) - (b.left + b.width * at); if (Math.abs(d) > (at === .5 ? 1.5 : 8)) off.push(`${name}.${h.dataset.col} ${align}: ${d.toFixed(1)}`); if (s.scrollWidth > s.clientWidth + 1) off.push(`${name}.${h.dataset.col}: cut off`); }
    }
  }
  same(off, [], 'heads out of place'); same(ctx.settings().headAlign, 'center', 'the first setting');
});
check('lists › every second row has another colour, in light and dark', async () => {
  for (const theme of ['light', 'dark']) {
    app.updateSettings({ theme });
    for (const name of Object.keys(LISTS)) {
      const l = await list(name); const color = (el) => getComputedStyle(el.closest('.control') ?? el).backgroundColor;
      const plain = l.rows().filter((r) => !r.classList.contains('on') && !(r.closest('.control') ?? r).matches(':hover')); if (plain.length < 4) continue;
      const colors = plain.slice(0, 12).map(color); yes(new Set(colors).size === 2, `${theme} ${name}: ${[...new Set(colors)]}`);
    }
  }
  app.updateSettings({ theme: 'light' });
});
// ───────── searching in a tab
check('search › the history and the activity are searched in their own tabs', async () => {
  await sample(); app.updateSettings({ bottomOpen: true, bottomTab: 'history' }); const pane = () => $('#bottom-pane .panel-body'); const box = $('#bottom-pane .tab-search input');
  await until(() => $('.history-table tbody tr', pane()), 'the history'); const all = $$('tbody tr', pane()).length;
  change(box, 'no such thing'); yes(!$('tbody tr', pane()) && pane().textContent.trim().length > 3, 'nothing, and it says so');
  change(box, 'Sample shop'); const some = $$('tbody tr', pane()); yes(some.length && some.length <= all && some.every((r) => r.textContent.includes('Sample shop')), 'only the sample');
  $('#bottom-pane [data-tab="log"]').click(); same(box.value, '', 'the other tab begins empty'); await until(() => $('.log-line', pane()), 'the activity'); const n = $$('.log-line', pane()).length; change(box, 'Sample shop'); yes($$('.log-line', pane()).length <= n && $$('.log-line', pane()).every((x) => x.textContent.includes('Sample shop')), 'only its lines');
  $('#bottom-pane [data-tab="history"]').click(); same(box.value, 'Sample shop', 'remembered'); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); same($$('tbody tr', pane()).length, all, 'all again');
  $('#bottom-pane [data-tab="log"]').click(); change(box, '');
});
check('search › words in the right panel are found, counted and stepped through', async () => {
  await sample(); app.updateSettings({ rightOpen: true, rightTab: 'details' }); app.views.results.choose(ctx.data.findings.find((f) => f.location.includes('server.js')).id); await until(() => $('#side-pane .details[data-finding-id]'), 'the details'); await sleep(150);
  $('#side-pane .panel-body').focus(); await command('search'); same(document.activeElement.closest('.panel-find') !== null, true, 'Ctrl+F goes to the panel’s own field'); change($('.panel-find input'), 'cwe');
  const shown = () => $('.find-count').textContent; yes(/^1\/[1-9]/.test(shown()), shown()); const of = Number(shown().split('/')[1]); if (CSS.highlights) same(CSS.highlights.get('found').size, of, 'marked places');
  if (of > 1) { $('[data-act="find-next"]').click(); same(shown(), `2/${of}`, 'the next'); $('[data-act="find-back"]').click(); same(shown(), `1/${of}`, 'and back'); }
  $('.panel-find input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); yes($('.panel-find').hidden && !CSS.highlights?.has('found'), 'closed');
});
check('search › each screen’s list follows the field in the toolbar', async () => {
  for (const [name, word, row] of [['results', 'md5', '.finding-row'], ['assets', 'django', 'tbody tr'], ['rules', 'sql', '.rule-row'], ['data', 'python', 'tr[data-set]'], ['compliance', 'a', '.control']]) {
    await sample(name); await until(() => $(row, module(name)), name); const all = $$(row, module(name)).length; app.setSearchText(word); await sleep(80); const n = $$(row, module(name)).length; yes(n > 0 && (n < all || name === 'compliance'), `${name}: ${n} of ${all}`); app.setSearchText('');
  }
});
check('search › a setting is found on whichever tab it is', async () => {
  await dialog('settings', { tab: 'general' }, async (box) => {
    const field = $('.settings-search input', box); change(field, 'NVD'); await until(() => $('[data-settings-tab="checks"].active', box), 'the tab with it'); yes($('[data-settings-tab="general"].missed', box) && $('[data-settings-tab="checks"].found', box), 'tabs marked'); await until(() => !CSS.highlights || CSS.highlights.get('found')?.size > 0, 'marked in the pane');
    change(field, ''); yes(!$('.tab.missed', box) && !$('.tab.found', box), 'nothing marked');
    const foot = $('.popup-foot', box); yes(foot.scrollWidth <= foot.clientWidth, 'the foot fits');
  });
}, { web: true });
// ───────── menus of the right button
const entries = () => $$('.popup-menu .menu-item').map((x) => $('.menu-label', x).textContent);
async function menuOn(el, what) { el.scrollIntoView({ block: 'center' }); menuAt(el); await until(() => $('.popup-menu .menu-item'), `a menu on ${what}`); const items = entries(); const bare = $$('.popup-menu .menu-item').filter((x) => !$('.menu-icon', x).innerHTML.trim()); const glyphs = $$('.popup-menu .menu-item .menu-icon').map((x) => x.innerHTML); (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(30); yes(!bare.length, `${what}: without a picture: ${bare.map((x) => x.textContent)}`); same(glyphs.length - new Set(glyphs).size, 0, `${what}: pictures used twice in ${items}`); yes(items.length >= 2, `${what}: ${items}`); return items; }
check('menus › the start page has one everywhere: the empty part, each card, each kind of row', async () => {
  await sample(); await app.showStartPage(); await until(() => $$('#start-page [data-card]').length >= 5 && !app.transitionRunning(), 'the cards');
  await menuOn($('#start-page .start-scroll'), 'the empty part');
  for (const c of $$('#start-page [data-card]')) await menuOn($('h2, h3, h1', c) ?? c, `the card ${c.dataset.card}`);
  yes((await menuOn($('[data-start="open-sample"]'), 'an example')).some((x) => /예제 열기|Open this example/.test(x)), 'the example is opened'); yes((await menuOn($('[data-target-row]'), 'a target')).some((x) => /지금 검사|Check now/.test(x)), 'the target is checked'); await menuOn($('[data-start="open-scan"]'), 'a check');
  await app.showMain(); await until(() => !app.transitionRunning(), 'back');
}, { web: true });
check('menus › every screen, panel and bar has one', async () => {
  for (const name of MODULES) { await sample(name); await sleep(150); await menuOn($('.dash-scroll, .list-scroll', module(name)) ?? $('.tv-body', module(name)), name); await menuOn($(`#rail [data-module="${name}"], #rail button`), 'the rail'); }
  await sample('dashboard'); await until(() => $('.worst-box .pick-row') && $('.standards-box .pick-row'), 'the overview'); await menuOn($('.worst-box .pick-row'), 'a finding of the overview'); await menuOn($('.standards-box .pick-row'), 'a standard'); await menuOn($('.sev-tile', module('dashboard')), 'a severity');
  await sample('assets'); yes((await menuOn($('tbody tr', module('assets')), 'an asset')).some((x) => /코드 열기|Open the code/.test(x)), 'its code'); await sample('results'); yes((await menuOn(rows()[0], 'a finding')).some((x) => /코드 열기|Open the code/.test(x)), 'its code'); await menuOn($('.finding-head [data-col="title"]'), 'a head');
  for (const t of ['progress', 'history', 'log']) { $(`#bottom-pane [data-tab="${t}"]`).click(); await sleep(60); await menuOn($('#bottom-pane .panel-body'), t); } await menuOn($('#side-pane .panel-body'), 'the right panel'); await menuOn($('#left-pane'), 'the left pane'); await menuOn($('#toolbar'), 'the toolbar'); await menuOn($('#statusbar'), 'the status bar');
}, { web: true });
check('menus › a field offers cut, copy, paste and select all, and cutting works', async () => {
  await sample(); const box = $('#search-input'); box.value = 'one two'; box.focus(); box.setSelectionRange(0, 4); const items = await menuOn(box, 'a field'); same(items.length, 4, 'entries');
  menuAt(box); await until(() => $('.popup-menu .menu-item'), 'the menu'); $$('.popup-menu .menu-item')[3].click(); await until(() => box.selectionEnd === 7 && box.selectionStart === 0, 'all chosen');
  await dialog('settings', { tab: 'general' }, async (d) => { await menuOn($('.popup-body', d), 'a dialog'); await menuOn($('.settings-search input', d), 'its field'); }); app.setSearchText('');
}, { web: true });
check('code › only findings in files of a source folder offer their code', async () => {
  await sample(); const f = ctx.data.findings.find((x) => x.location.includes('server.js:')); app.views.results.choose(f.id); await until(() => $('#side-pane [data-act="open-code"]'), 'the button in the details'); yes(app.commands.openCode.enabled(), 'the command');
  const d = await api('codeRead', { scan: ctx.data.scan.id, finding: f.id, language: 'en' }); same(`${d.file}:${d.line}`, f.location, 'the place'); yes(d.text.split('\n')[d.line - 1].includes(f.evidence.split('\n')[0].trim().slice(0, 12)), 'the line'); yes(d.marks.some((m) => m.id === f.id), 'its mark');
  for (const bad of ['../checks.js', 'C:/Windows/win.ini', '/etc/passwd']) { let error = ''; try { await api('codeRead', { scan: ctx.data.scan.id, file: bad }); } catch (x) { error = String(x.message ?? x); } yes(/^(code-none|no-file)/.test(error), `${bad}: ${error || 'was read'}`); }
});
// ───────── the other screens
check('overview › score, counts, the worst and the standards', async () => { await sample('dashboard'); await until(() => $('.standards-box .sums'), 'the standards'); yes($('.ring b') && $$('.sev-tile', module('dashboard')).length === 5 && $$('.worst-box .pick-row').length > 2, 'boxes'); yes($('.trend .trend-col'), 'two checks make a history'); });
check('standards › every standard that fits is judged, requirement by requirement', async () => {
  await sample('compliance'); await until(() => $$('.standard-row[data-standard]').length > 10, 'the standards'); const list = await api('compliance', { scan: ctx.data.scan.id, language: 'en' });
  for (const s of list) { yes(s.controls.length > 0, `${s.id} has no requirements`); same(Object.values(s.sums).reduce((a, b) => a + b, 0), s.controls.length, `${s.id} sums`); }
  const top = list.find((s) => s.id.includes('owasp') && s.sums.fail); yes(top, 'the sample fails no OWASP item');
});
check('standards › what only people can check is listed at the end, without a verdict', async () => {
  await sample('compliance'); (await until(() => $('[data-standard="isms-p"]'), 'a standard about an organisation')).click();
  const people = await until(() => $('.people'), 'the list'); yes($$('.control', people).length > 5, 'few rows'); yes(!$('.state-mark', people) && !$('button', people), 'something to press'); $('[data-standard="kisa-mgmt"]').click(); await until(() => $$('.part').length > 2 && $('.people .grade'), 'headings and importance');
});
check('standards › its findings are listed', async () => { await sample('compliance'); (await until(() => $('.standard-row .danger-text'), 'a standard with a failure')).closest('button').click(); const c = await until(() => $$('.control').find((x) => $('.state-fail', x)), 'a failed one'); const { code } = c.dataset; $('.control-row', c).click(); (await until(() => $(`[data-code="${CSS.escape(code)}"] [data-finding]`), 'its findings')).click(); await until(() => !module('results').hidden && $$('.finding-row.on').length === 1, 'the finding'); });
check('shell › nothing is squeezed or lies over another when the middle is narrow', async () => {
  await sample('compliance'); await until(() => $$('.control-row').length > 5, 'requirements');
  const over = (els) => { const r = els.map((x) => x.getBoundingClientRect()).filter((x) => x.width); return r.some((a, i) => r.some((b, j) => i < j && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)); };
  try {
    for (const language of ['ko', 'en']) {
      app.updateSettings({ language }); await until(() => $('[data-menu="file"]').textContent.includes(language === 'ko' ? '파일' : 'File'), `menus in ${language}`); await app.showModule('compliance'); await until(() => $$('.control-row').length > 5, 'requirements'); module('compliance').style.width = '600px'; await sleep(120);
      yes(!over($$('.state-chip, .view-bar .tool-button', module('compliance'))), `${language}: the bar above the requirements`);
      const thin = $$('.control-name', module('compliance')).filter((x) => x.getBoundingClientRect().width < 90); yes(!thin.length, `${language}: names squeezed: ${thin.map((x) => x.textContent).slice(0, 3)}`); yes($$('.control-name', module('compliance')).every((x) => x.scrollWidth <= x.clientWidth + 1), `${language}: a name runs out of its place`);
      await app.showModule('dashboard'); module('dashboard').style.width = '600px'; await until(() => $('.score-line dd'), 'the facts'); await sleep(80); const edge = $('.score-box').getBoundingClientRect().right;
      const facts = $$('.score-line dd').map((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect().right; }); yes(facts.every((x) => x <= edge), `${language}: a fact runs out of its box`);
    }
  } finally { for (const m of MODULES) module(m).style.width = ''; app.updateSettings({ language: 'ko' }); await until(() => $('[data-menu="file"]').textContent.includes('파일'), 'Korean again'); }
});
check('assets › languages and libraries of the project', async () => { await sample('assets'); const text = module('assets').textContent; for (const w of ['Python', 'Django', 'lodash']) yes(text.includes(w), w); });
check('rules › all rules, each with a remedy; a group filters', async () => { await sample('rules'); await until(() => $$('.control', module('rules')).length > 100, 'rules'); const r = await api('rules', { language: 'en' }); yes(r.length > 200 && r.every((x) => x.title && x.detail && x.fix), 'words'); });
check('rules › a search looks through the standards too, and an opened rule names them', async () => {
  await sample('rules'); await until(() => $$('.control', module('rules')).length > 100, 'rules'); app.setSearchText('A05:2025');
  await until(() => { const n = $$('.control', module('rules')).length; return n > 0 && n < 100; }, 'only those of A05'); $('.control-row', module('rules')).click();
  yes((await until(() => $('.control-more .codes', module('rules')), 'the standards')).textContent.includes('A05:2025'), 'the code'); $('.control-row', module('rules')).click(); app.setSearchText('');
});
check('data › online, offline or off', async () => { await sample('data'); $('[data-lookup="offline"]').click(); await until(() => $('[data-lookup="offline"].on') && ctx.state.settings.lookup === 'offline', 'offline'); $('[data-lookup="off"]').click(); await until(() => ctx.state.settings.lookup === 'off', 'off'); });
// ───────── targets
check('targets › a check of a site, and what a site lacks', async () => {
  const site = await checked({ name: 'This server', kind: 'web', address: location.origin, options: { pages: 5 } });
  yes(ctx.data.assets.some((a) => a.kind === 'site' || a.kind === 'page'), 'pages'); yes(!ctx.data.findings.some((f) => ['critical', 'high'].includes(f.severity)), `our own server fails: ${ctx.data.findings.filter((f) => ['critical', 'high'].includes(f.severity)).map((f) => f.rule)}`);
  await api('deleteTarget', { id: site, scans: true }); await ctx.reload(); await sample();
}, { web: true });
check('targets › a public address needs permission first', async () => { for (const [kind, address] of [['web', 'https://example.com'], ['network', '8.8.8.8'], ['database', 'postgres://me@8.8.8.8/x'], ['cloud', 'aws']]) { let code = 'saved'; try { await api('saveTarget', { target: { name: 'x', kind, address, authorized: false, options: {} } }); } catch (error) { code = String(error?.message ?? error); } same(code.split('|')[0], 'not-authorized', kind); } });
check('targets › every kind has its settings, without scrolling', async () => {
  for (const kind of ['host', 'network', 'web', 'source', 'database', 'cloud', 'image']) await dialog('target', { pick: true, target: { kind, name: '', address: '', options: {}, everyHours: 0 } }, async (box) => { const p = $('.popup-body', box); yes(p.scrollHeight <= p.clientHeight + 1, `${kind} scrolls`); same($$('.kind-tile', box).length, 7, 'kinds'); for (const x of $$('.kind-tile', box)) yes(x.scrollWidth <= x.clientWidth && x.scrollHeight <= x.clientHeight, `${x.textContent} is clipped`); for (const x of $$('.row-label', box)) yes([x, ...x.children].every((e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline'), `${kind}: “${x.textContent.trim()}” is clipped`); yes($$('.row', box).length >= 3, kind); same(Boolean($('[data-may]', box)), ['network', 'web', 'database', 'cloud'].includes(kind), 'permission'); same(Boolean($('[data-act="browse"]', box)), ['source', 'image'].includes(kind), 'browse'); same($('[data-f="password"]', box)?.type, kind === 'database' ? 'password' : undefined, 'password field'); if (kind === 'web') { yes($('[data-f="active"]', box).disabled, 'active tests before permission'); change($('[data-may]', box), true); await until(() => !$('[data-f="active"]', box).disabled, 'active tests after permission'); } });
}, { web: true });
check('targets › the second page of a folder’s settings fits, and what is typed there is kept', async () => {
  for (const language of ['en', 'ko']) {
    app.updateSettings({ language });
    await dialog('target', { target: { id: 0, kind: 'source', name: 'Watched', address: globalThis.__sampleApp, options: { watch: true, denyLicenses: 'GPL-3.0' }, everyHours: 0 } }, async (box) => {
      const p = $('.popup-body', box); $('[data-page="more"]', box).click(); await sleep(60);
      yes($('[data-part="basic"]', box).hidden && !$('[data-part="more"]', box).hidden, 'the page does not change');
      yes(p.scrollHeight <= p.clientHeight + 1, `${language}: it scrolls`);
      for (const x of $$('[data-part="more"] .row-label > span, .option-tabs span', box)) yes(x.scrollWidth <= x.clientWidth + 1, `“${x.textContent}” is clipped`);
      const left = $$('[data-part="more"] .row-control', box).map((x) => Math.round(x.getBoundingClientRect().left)); same(new Set(left).size, 1, 'left edges');
      same([$('[data-f="watch"]', box).checked, $('[data-f="denyLicenses"]', box).value], [true, 'GPL-3.0'], 'the values');
    });
  }
}, { web: true });
check('threats › the lookup sends nothing by itself and refuses private addresses', async () => {
  for (const language of ['en', 'ko']) {
    app.updateSettings({ language });
    await dialog('intel', { value: '192.168.0.10' }, async (box) => {
      same($$('.intel-row', box).length, 4, 'services'); same($$('.intel-facts', box).length, 0, 'answers before the question');
      const ask = async (value) => { change($('[data-what]', box), value); $('[data-act="ask"]', box).click(); await sleep(150); return (await until(() => $('.test-line.bad', box), 'an answer')).textContent; };
      const [there, off] = language === 'ko' ? ['사설 네트워크', '온라인'] : ['private network', 'Online lookup'];
      yes((await ask('192.168.0.10')).includes(there), 'a private address was not refused');
      yes((await ask('example.com')).includes(off), 'asked although lookup is off');
      const p = $('.popup-body', box); yes(p.scrollWidth <= p.clientWidth + 1, 'too wide');
      same(new Set($$('.intel-state', box).map((x) => Math.round(x.getBoundingClientRect().left))).size, 1, 'columns of the answers');
      $('[data-key="otx"]', box).click(); yes($('[data-secret]', box), 'the field for the key');
    });
  }
}, { web: true });
check('threats › a key is kept without being shown', async () => {
  await api('setKey', { name: 'otx', value: 'practice-key' }); const s = (await api('intelServices')).find((x) => x.id === 'otx');
  same(s.hasKey, true, 'kept'); yes(!JSON.stringify([s, await api('state')]).includes('practice-key'), 'the key is shown');
  await api('setKey', { name: 'otx', value: '' }); same((await api('intelServices')).find((x) => x.id === 'otx').hasKey, false, 'gone');
});
check('files › the state of the files can be accepted', async () => {
  const t = { name: 'Files', kind: 'source', address: globalThis.__sampleApp, options: { watch: true, history: false } };
  const { id } = await api('saveTarget', { target: t }); await ctx.reload();
  const { scanId } = await api('start', { id }); await until(async () => (await api('scan', { id: scanId })).scan.state !== 'running', 'the check ends', 20000);
  yes((await api('scan', { id: scanId })).scan.notes.some((n) => n.code === 'baseline-made'), 'the state is remembered'); await ctx.reload();
  const row = await until(() => $$('#left-pane *').find((x) => x.children.length === 0 && x.textContent === 'Files'), 'the target on the left');
  // The desktop's menu is a window of its own: desktop.rs looks into it.
  if (!desktop) { menuAt(row); const entry = await until(() => $$('.menu-item, [role="menuitem"]').find((x) => /지금 상태를 기준으로|present state as known/.test(x.textContent)), 'the menu entry');
  yes(entry, 'the entry'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(80); }
  same(await api('watchAccept', { id }), true, 'accepted');
});
check('targets › the practice shop shows faults, and shows them repaired', async () => {
  await dialog('target', { pick: true, target: { kind: 'web', name: '', address: '', options: {}, everyHours: 0 } }, async (box) => { $('[data-act="practice"]', box).click(); await until(() => /^http:\/\/127\.0\.0\.1:\d+\/$/.test($('[data-f="address"]', box)?.value ?? ''), 'the address is filled in'); yes($('[data-f="practiceFixed"]', box), 'the switch for the repaired shop'); for (const x of $$('.row-label > span', box)) yes(x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= x.parentElement.getBoundingClientRect().right + 1, `“${x.textContent}” is clipped`); });
  const { address } = await api('practice', {});
  const target = { name: 'Practice shop', kind: 'web', address, authorized: true, options: { active: true, practice: address } };
  const id = await checked(target); const bad = ctx.data.findings.map((f) => f.rule);
  for (const rule of ['web.xss', 'web.sqli-error', 'web.traversal', 'web.version-shown']) yes(bad.includes(rule), `${rule} was not found: ${bad}`);
  yes(!bad.includes('vuln.service'), 'the made-up server has no known vulnerabilities');
  await api('deleteTarget', { id, scans: true });
  const again = await checked({ ...target, options: { ...target.options, practiceFixed: true } }); const good = ctx.data.findings.map((f) => f.rule);
  yes(!good.some((r) => ['web.xss', 'web.sqli-error', 'web.traversal', 'web.version-shown'].includes(r)), `still there after the repair: ${good}`);
  await api('deleteTarget', { id: again, scans: true }); await ctx.reload(); await sample();
}, { web: true });
check('targets › a database’s password goes to the key store and is not given back', async () => {
  const make = (options, id = 0) => api('saveTarget', { target: { id, name: 'Shop DB', kind: 'database', address: 'postgres://me@127.0.0.1:1/shop', authorized: true, options } });
  const t = await make({ password: 'plain-words-77' }); yes(t.options.ownPassword && !JSON.stringify(t).includes('plain-words-77'), 'the target as kept'); yes(!JSON.stringify(await api('state', {})).includes('plain-words-77'), 'the state');
  yes((await make(t.options, t.id)).options.ownPassword, 'kept when nothing new is typed'); yes(!(await make({ ...t.options, password: '' }, t.id)).options.ownPassword, 'removed');
  let code = 'saved'; try { await api('saveTarget', { target: { ...t, id: 0, address: 'postgres://me:secret@127.0.0.1/shop' } }); } catch (error) { code = String(error?.message ?? error).split('|')[0]; } same(code, 'password-in-address', 'a password in the address');
  await api('deleteTarget', { id: t.id, scans: true }); await ctx.reload();
}, { web: true });
check('data › the sets are grouped, and only library data is fetched together', async () => { await sample('data'); const groups = $$('.set-group'); same(groups.length, 3, 'groups'); for (const x of ['npm', 'Debian:12', 'NVD']) yes($(`[data-set="${x}"]`), x); yes(/라이브러리|library/.test($('[data-act="get-all"]').textContent), 'what is fetched together'); });
// ───────── AI
check('ai › without a connection everything works and the panel says so', async () => { await sample(); await api('aiUse', { id: '' }); await ctx.reload(); click(rows()[0]); $('#side-pane [data-tab="ai"]').click(); await until(() => $('#side-pane .ai-off'), 'the words'); yes(!app.commands.aiExplain.enabled(), 'Explain is off'); });
check('ai › the toolbar’s drop-down chooses a connection', async () => {
  await sample(); for (const p of ctx.state.ai.list) await api('aiDelete', { id: p.id });
  for (const model of ['one', 'two']) await api('aiSave', { provider: { id: '', kind: 'ollama', name: `Test ${model}`, url: globalThis.__fakeAi, model, effort: '' } }); await ctx.reload(); yes(ctx.state.ai.list.length === 2, 'two connections');
  if (!desktop) { $('.ai-pick').click(); const item = await until(() => $$('[role="menuitem"], [role="menuitemradio"], .menu-item, .menu button').find((x) => x.textContent.includes('Test two')), 'the menu'); item.click(); } else { await api('aiUse', { id: ctx.state.ai.list[1].id }); await ctx.reload(); }
  await until(() => $('.ai-pick.on')?.textContent.includes('Test two'), 'chosen');
});
check('ai › an explanation, shown as text and never as markup', async () => { await sample(); click(rows()[0]); await command('aiExplain'); const r = await until(() => $('#side-pane .rich'), 'the answer'); yes($('b', r) && $('li', r), 'bold and a list'); yes(!$('img', r) && r.textContent.includes('<img'), 'markup from the AI came through'); });
check('ai › is it real? with a button for its verdict', async () => { await sample(); click(rows()[0]); await command('aiWeigh'); await until(() => $('#side-pane .verdict-false') && $('#side-pane [data-status="false"]'), 'the verdict'); });
check('ai › a question about the finding', async () => { const box = yes($('#side-pane .ai-ask textarea'), 'the box'); box.value = 'How urgent is it?'; box.dispatchEvent(new Event('input', { bubbles: true })); $('#side-pane .ai-ask button').click(); await until(() => $('#side-pane .talk-user')?.textContent.includes('How urgent') && $('#side-pane .talk-assistant'), 'question and answer'); });
check('ai › off again', async () => { for (const p of [...ctx.state.ai.list]) await api('aiDelete', { id: p.id }); await ctx.reload(); await until(() => !$('.ai-pick.on'), 'no AI'); $('#side-pane [data-tab="details"]').click(); });
// ───────── reports, printing, settings
check('reports › six formats, in both languages', async () => {
  await sample(); const scan = ctx.data.scan.id; const ends = { html: 'html', md: 'md', csv: 'csv', json: 'json', sarif: 'sarif', cdx: 'cdx.json' };
  for (const format of Object.keys(ends)) for (const language of ['ko', 'en']) { const { text } = await api('export', { scan, format, language, assets: true, standards: ['owasp-2025'] }); yes(text.length > 500 && (format === 'cdx' || text.includes('orders.py')), `${format} ${language}`); if (format === 'json') JSON.parse(text); if (format === 'sarif') same(JSON.parse(text).version, '2.1.0', 'SARIF'); if (format === 'cdx') yes(JSON.parse(text).components.length > 0 && JSON.parse(text).components.every((c) => c.type !== 'library' || c.purl), 'parts with their addresses'); if (format === 'html') yes(!/<script/i.test(text), 'a script in the report'); }
});
check('reports › the choices, with the standards for this kind', async () => dialog('report', { scan: ctx.data.scan.id, kind: 'source' }, async (box) => { yes($$('[data-standard]', box).length > 10, 'standards'); $('[data-all]', box).click(); yes($$('[data-standard]', box).every((c) => c.checked), 'all'); $('[data-none]', box).click(); const labels = $$('.standard-checks label > span', box).map((l) => l.getBoundingClientRect()); yes(labels.every((r, i) => labels.every((q, j) => i === j || r.right <= q.left + 1 || q.right <= r.left + 1 || r.bottom <= q.top + 1 || q.bottom <= r.top + 1)), 'names lie over each other'); }), { web: true });
check('print › a report in the print window, with a preview', async () => {
  await sample(); const open = globalThis.open; globalThis.open = () => null; const done = command('print');
  try { (await until(() => $('.report-dialog [data-dialog-button="ok"]'), 'what to print')).click(); const box = await until(() => $('.print-dialog'), 'the print window'); await until(() => $$('.pw-sheet', box).length > 0, 'the preview', 12000); yes($('[data-dialog-button="print"]', box), 'Print'); yes($$('select, .icon-select', box).length >= 4, 'page setup'); } finally { globalThis.open = open; for (const b of $$('.dialog .dialog-close').reverse()) b.click(); await done; }
}, { web: true });
check('settings › every tab fits, no picture twice', () => dialog('settings', { tab: 'general' }, async (box) => {
  const tabs = $$('[data-settings-tab]', box); same(tabs.length, 9, 'tabs');
  for (const { dataset } of tabs) { $(`[data-settings-tab="${dataset.settingsTab}"]`, box).click(); await sleep(80); const p = $('.settings-pane', box); yes(p.scrollHeight <= p.clientHeight + 1, `${dataset.settingsTab} scrolls`); const pics = $$('.row-label .icon', p).map((i) => i.dataset.icon); same(pics.filter((x, i) => pics.indexOf(x) !== i), [], `${dataset.settingsTab}: pictures used twice`); }
}), { web: true });
check('settings › AI: a connection is added, tried and fits', () => dialog('settings', { tab: 'ai' }, async (box) => {
  $('[data-settings-tab="ai"]', box).click(); await until(() => $('.ai-manager', box), 'the pane'); await sleep(200); $('[data-act="add"]', box).click(); (await until(() => $$('[role="menuitem"], .menu-item, .menu button').find((x) => x.textContent.includes('Ollama')), 'the services')).click();
  change(await until(() => $('[data-f="url"]', box), 'the form'), globalThis.__fakeAi); await until(() => ctx.state.ai.list.some((p) => p.url === globalThis.__fakeAi), 'the address is stored'); change($('[data-f="model"]', box), 'one'); await until(() => ctx.state.ai.list.some((p) => p.model === 'one'), 'the model is stored');
  $('[data-act="test"]', box).click(); await until(() => $('.test-line.good', box) && !$('.test-line .spin', box), 'the test succeeds'); const p = $('.settings-pane', box); yes(p.scrollHeight <= p.clientHeight + 1, 'scrolls'); for (const x of [...ctx.state.ai.list]) await api('aiDelete', { id: x.id }); await ctx.reload();
}), { web: true });
check('settings › About names the license, and lists the libraries', async () => {
  await dialog('about', {}, async (box) => { yes(box.textContent.includes('Apache License 2.0'), 'the license'); });
  await dialog('licenses', {}, async (box) => { yes($('pre', box).textContent.includes('TERMS AND CONDITIONS') && $$('tbody tr', box).length > 100, 'text and list'); });
}, { web: true });
// ───────── browsing a site, recording, importing, watching
/** Nothing in a dialog is cut off, and it does not scroll as a whole. */
function fits(box, what) {
  const p = $('.popup-body', box); yes(p.scrollHeight <= p.clientHeight + 1 && p.scrollWidth <= p.clientWidth + 1, `${what} scrolls`);
  const frame = box.getBoundingClientRect();
  for (const x of $$('button, select, textarea, input:not([type="checkbox"])', p)) { const r = x.getBoundingClientRect(); if (r.width) yes(r.left >= frame.left && r.right <= frame.right && r.bottom <= frame.bottom, `${what}: “${x.textContent || x.dataset.what || x.dataset.f}” sticks out`); }
  for (const x of $$('.small-button span, .row-label > span', p)) yes(x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= x.parentElement.getBoundingClientRect().right + 1, `${what}: “${x.textContent}” is clipped`);
}
async function shopTarget() { const { address } = await api('practice', {}); const { id } = await api('saveTarget', { target: { name: 'Practice shop', kind: 'web', address, authorized: true, options: { practice: address } } }); await ctx.reload(); ctx.chooseTarget(id); return id; }
check('relay › a visit is seen; a request is changed and sent again; the pages serve the next check', async () => {
  await sample(); const id = await shopTarget();
  for (const language of ['en', 'ko']) {
    app.updateSettings({ language });
    const done = command('relay'); const box = await until(() => $('.relay-dialog'), 'the window');
    const url = $('.relay-top code', box).textContent; yes(/^http:\/\/check-[a-z0-9]{16}\.localhost:\d+\/$/.test(url), url);
    fits(box, `relay (${language})`);
    // A real request of the browser through the relay.
    new Image().src = `${url}login`;
    const row = await until(() => $$('.relay-row', box).find((x) => x.textContent.includes('/login')), 'the visit in the list'); row.click();
    await until(() => $('[data-what="path"]', box).value === '/login' && /user-agent: /i.test($('[data-what="headers"]', box).value), 'the request');
    yes($('.relay-answer', box).textContent.includes('shop_session'), 'the answer');
    change($('[data-what="path"]', box), '/search?q=helmet'); $('[data-act="send"]', box).click();
    await until(() => $('.relay-answer', box).textContent.includes('helmet') && $('[data-status]', box).textContent.includes('200'), 'the answer to the changed request');
    same($$('.relay-row', box).filter((x) => $('.icon', x)).length, 1, 'requests of my own');
    change($('[data-what="path"]', box), 'nowhere'); $('[data-act="send"]', box).click(); await until(() => $('.relay-said .bad', box), 'a wrong path is told');
    for (const n of [2, 3, 4]) same(new Set($$('.relay-row', box).map((x) => Math.round(x.children[n - 1].getBoundingClientRect().left))).size, 1, `column ${n}`);
    change($('[data-what="filter"]', box), 'helmet'); await until(() => $$('.relay-row', box).length === 1, 'the filter'); $('[data-act="clear"]', box).click(); await until(() => !$('.relay-row', box), 'emptied');
    if (language === 'en') { $('.dialog-close', box).click(); await done; same((await api('relayState', { since: 0 })).on, false, 'still open after the window closed'); continue; }
    new Image().src = `${url}notice`; await until(() => $('.relay-row', box) || (change($('[data-what="filter"]', box), ''), null), 'the page'); $('[data-dialog-button="check"]', box).click(); await done;
    const t = ctx.state.targets.find((x) => x.id === id); same(t.options.seeds, '/notice', 'the page is kept'); await until(() => ctx.state.scans.some((x) => x.targetId === id && x.state === 'done'), 'the check', 20000);
    await dialog('target', { target: t }, async (b) => { fits(b, 'the settings'); change($('[data-f="dropSeeds"]', b), true); $('[data-dialog-button="save"]', b).click(); await until(() => !$('.dialog'), 'saved'); }); await ctx.reload(); same(ctx.state.targets.find((x) => x.id === id).options.seeds, undefined, 'the pages are forgotten');
  }
  await api('deleteTarget', { id }); await ctx.reload();
}, { web: true });
check('record › the choices, the running recording and its result', async () => {
  await sample(); const fetchNow = globalThis.fetch; const asked = []; let state = null;
  // No administrator's rights in a test: the engine's answers about a recording are made up here.
  globalThis.fetch = async (url, options) => { const q = url === 'api' ? JSON.parse(options.body) : {}; if (!q.method?.startsWith('record')) return fetchNow(url, options); asked.push(q); if (q.method === 'recordStart') state = { step: 'recording', until: Date.now() + 42000 }; if (q.method === 'recordEnd') state = null; return new Response(JSON.stringify({ ok: { possible: true, step: '', ...state } })); };
  try {
    for (const language of ['en', 'ko']) {
      app.updateSettings({ language }); const done = command('record'); const box = await until(() => $('.record-dialog'), 'the window'); fits(box, `record (${language})`); change($('[data-f="seconds"]', box), '30');
      press(box, 'start'); await until(() => /^0:[34]\d$/.test($('[data-big]', box)?.textContent), 'the time left'); fits(box, `recording (${language})`); same(asked.find((q) => q.method === 'recordStart').args.seconds, 30, 'seconds');
      if (language === 'en') { $('[data-act="drop"]', box).click(); await until(() => $('[data-f="seconds"]', box), 'the choices again'); same(asked.pop && asked.some((q) => q.method === 'recordEnd' && q.args.discard), true, 'thrown away'); state = { step: 'failed', error: 'record-refused|' }; press(box, 'cancel'); await done; state = null; } else { state = { step: 'done', scanId: ctx.data.scan.id }; await done; same($('.record-dialog'), null, 'the window is gone'); }
    }
  } finally { globalThis.fetch = fetchNow; }
}, { web: true });
check('import › findings of others become a result, with their words', async () => {
  await sample(); const id = await shopTarget(); const before = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() { if (this.type !== 'file') { before.call(this); return; } const d = new DataTransfer(); d.items.add(new File([Uint8Array.from([0xc3, 0xeb, 0xbe, 0xe0, 0xc1, 0xa1, 0xb8, 0xed, 0x2c, 0xc0, 0xa7, 0xc7, 0xe8, 0xb5, 0xb5]), '\nLogin without a limit,', Uint8Array.from([0xbb, 0xf3])], 'test.csv')); this.files = d.files; this.dispatchEvent(new Event('change')); };
  try { await command('importResult'); } finally { HTMLInputElement.prototype.click = before; }
  same(ctx.data.findings.map((f) => [f.rule, f.title, f.severity]), [['import.finding', 'Login without a limit', 'high']], 'findings'); same(ctx.data.scan.notes[0].code, 'imported', 'the note');
  await app.showModule('results'); yes(/가져온|imported/i.test(module('results').textContent), 'the page does not say where it comes from'); await api('deleteTarget', { id, scans: true }); await ctx.reload();
}, { web: true });
check('watch › a changed file is told at once, on the left and in a window', async () => {
  await sample(); const { id } = await api('saveTarget', { target: { name: 'Live', kind: 'source', address: globalThis.__work, options: { watch: true, live: true, history: false, libraries: false } } }); await ctx.reload();
  const { scanId } = await api('start', { id }); await until(async () => (await api('scan', { id: scanId })).scan.state !== 'running', 'the check ends', 20000); await sleep(1500);
  await api('projectSave', { file: `${globalThis.__work}/live-check.msec`, replace: true });
  const badge = await until(() => $(`[data-act="live:${id}"]`), 'the badge', 20000); yes($('.snackbar')?.textContent.includes('Live'), 'the notice');
  if (!desktop) { badge.click(); const box = await until(() => $('.changed-dialog'), 'the window'); yes(box.textContent.includes('live-check.msec'), 'the file'); fits(box, 'changed files'); press(box, 'cancel'); }
  await api('deleteTarget', { id, scans: true }); await until(async () => { await ctx.reload(); return !ctx.state.live.length; }, 'it is watched no more', 15000);
});
// ───────── projects (they put another project in the place of the sample: only its own checks come after)
const work = (name) => `${globalThis.__work}/${name}`;
const slashed = (p) => p.replaceAll('\\', '/');
const press = (box, id) => $(`[data-dialog-button="${id}"]`, box).click();
/** Opens another project without questions. */
async function fresh(name, more = {}) { target = 0; await api('projectNew', { name, file: work(`${name}.msec`), discard: true, replace: true, ...more }); await ctx.reload(); await ctx.projectSwitched(); same(ctx.state.project.name, name, 'the open project'); }
const one = (name) => api('saveTarget', { target: { name, kind: 'source', address: globalThis.__sampleApp, authorized: true, options: {} } }).then(() => ctx.reload());
check('projects › a new one is made with its name, file, rules and standards', async () => {
  await sample(); await api('projectSave', { file: work('before.msec') }); await ctx.reload();
  const done = command('newProject'); const box = await until(() => $('.project-dialog'), 'the window'); await until(() => $$('.rp-group', box).length > 8, 'the kinds of rules'); target = 0;
  change($('[data-f="name"]', box), 'First'); change($('[data-f="file"]', box), work('first.msec'));
  $('[data-tab="rules"]', box).click(); $('[data-group="web"]', box).click(); await until(() => $$('.rp-rule', box).length > 20, 'its rules'); change($('.rp-search input', box), 'web.csp'); await until(() => $$('.rp-rule', box).length < 6, 'the search');
  const [rule] = $$('.rp-rule input', box); rule.click(); const off = rule.dataset.ruleOn;
  $('[data-tab="standards"]', box).click(); $('[data-standard="isms-p"]', box).click(); press(box, 'ok'); await done; await until(() => ctx.state.project.name === 'First', 'the project');
  const p = ctx.state.project; same([p.rulesOff, p.standards, p.dirty, slashed(p.file)], [[off], ['isms-p'], false, work('first.msec')], 'project'); same([ctx.state.targets.length, ctx.state.scans.length], [0, 0], 'it is empty');
}, { web: true });
check('projects › changes are marked, and saved', async () => {
  await fresh('Second'); await app.showModule('dashboard'); await one('A'); await until(() => $('.project-line .unsaved-dot') && $('.status-project').textContent.includes('Second'), 'the mark');
  await command('saveProject'); await until(() => !$('.project-line .unsaved-dot') && !ctx.state.project.dirty, 'saved');
});
check('projects › the open one is saved before another is opened, and Undo begins anew', async () => {
  await fresh('Second'); await one('A'); await command('saveProject'); await fresh('Third'); await one('B'); app.state.undo.push({ label: 'x' });
  const done = command('openProject', work('Second.msec')); (await until(() => $('.dialog [data-dialog-button="yes"]'), 'the question')).click(); await done;
  same([ctx.state.project.name, ctx.state.targets.map((t) => t.name), app.state.undo.length], ['Second', ['A'], 0], 'the second'); await command('openProject', work('Third.msec')); same(ctx.state.targets.map((t) => t.name), ['B'], 'what was saved');
}, { web: true });
check('projects › an earlier version comes back', async () => {
  await fresh('Fourth'); await one('C'); await command('saveProject'); same(ctx.state.targets.length, 1, 'targets');
  const done = command('versions'); const box = await until(() => $('.versions-dialog'), 'the list'); yes($('[data-dialog-button="ok"]', box).disabled, 'nothing is chosen yet'); (await until(() => $('[data-at]', box), 'a version')).click(); press(box, 'ok'); await done; same([ctx.state.targets.length, ctx.state.project.dirty], [0, true], 'as it was');
  const back = command('revertProject'); (await until(() => $('.dialog [data-dialog-button="yes"]'), 'the question')).click(); await back; same([ctx.state.targets.length, ctx.state.project.dirty], [1, false], 'as it was saved');
}, { web: true });
check('projects › a file that is none is refused, and what is open stays', async () => {
  await fresh('Fifth'); let said = ''; try { await api('projectOpen', { file: work('nothing.msec') }); } catch (error) { said = String(error.message); }
  yes(said.startsWith('no-project-file'), said); await ctx.reload(); same(ctx.state.project.name, 'Fifth', 'the project');
});
check('projects › a rule turned off is not checked, says so, and Undo turns it on', async () => {
  await fresh('Sixth'); await sample(); const { rule } = ctx.data.findings.find((f) => f.rule.startsWith('code.'));
  await app.showModule('rules'); await until(() => $('.control'), 'the rules'); app.setSearchText(rule); const row = await until(() => $(`[data-rule="${rule}"]`), 'the rule');
  if (desktop) await api('projectEdit', { rulesOff: [rule] }); else { menuAt(row); (await until(() => $$('[role="menuitem"], .menu-item, .menu button').find((x) => x.textContent.includes('끄기')), 'the menu')).click(); }
  await until(() => ctx.state.project.rulesOff.includes(rule) && $(`[data-rule="${rule}"].rule-off`), 'it is off');
  const { scanId } = await api('start', { id: target }); await until(async () => (await api('scan', { id: scanId })).scan.state === 'done', 'the check', 20000); await ctx.reload(); await ctx.openScan(scanId);
  same(ctx.data.findings.filter((f) => f.rule === rule).length, 0, 'findings of the rule'); yes(ctx.data.scan.notes.some((x) => x.code === 'rules-off'), 'the note');
  if (!desktop) { await command('undo'); await until(() => !ctx.state.project.rulesOff.length, 'on again'); }
});
check('projects › the chosen standards are the ones judged', async () => { await fresh('Seventh', { standards: ['pci-dss'] }); await sample('compliance'); await until(() => $('.standard-row[data-standard="pci-dss"]'), 'the standard'); await sleep(150); same($$('.standard-row[data-standard]').map((x) => x.dataset.standard), ['pci-dss'], 'standards'); });
check('settings › rules: for this project and for every new one', async () => {
  await fresh('Eighth');
  try {
    await dialog('settings', { tab: 'rules' }, async (box) => {
      await until(() => $$('.rp-group', box).length > 8, 'the rules'); await sleep(150); const bar = $('.rp-bar', box); yes(bar.scrollWidth <= bar.clientWidth + 1, 'the bar is cut');
      const image = () => $('[data-group-all="image"]', box); image().click(); await until(async () => (await api('state')).project.rulesOff.length > 5, 'the project'); same((await api('state')).settings.rulesOff, [], 'new projects are not touched');
      change($('[data-scope]', box), 'new'); await until(() => image()?.checked, 'the other scope'); image().click(); await until(async () => (await api('state')).settings.rulesOff.length > 5, 'the default');
    });
    yes((await api('projectNew', { name: 'Ninth', discard: true })).rulesOff.length > 5, 'a new project starts with it');
  } finally { await api('saveSettings', { settings: { rulesOff: [] } }); await fresh('Eighth'); }
}, { web: true });
check('projects › its windows fit in both languages', async () => {
  for (const language of ['en', 'ko']) {
    app.updateSettings({ language }); await until(() => $('[data-menu="file"]').textContent.includes(language === 'ko' ? '파일' : 'File'), language);
    await dialog('project', { isNew: true }, async (box) => {
      await until(() => $$('.rp-group', box).length > 8, 'the rules');
      for (const tab of ['basic', 'rules', 'standards']) { $(`[data-tab="${tab}"]`, box).click(); await sleep(80); const b = $('.popup-body', box); yes(b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1, `${language} ${tab}: does not fit`); if (tab === 'rules') { const r = $('.rp-bar', box); yes(r.scrollWidth <= r.clientWidth + 1 && $$('button span', r).every((x) => x.scrollWidth <= x.clientWidth + 1), `${language}: the bar is cut`); } }
    });
  }
}, { web: true });
check('projects › the start page offers them', async () => { await app.showStartPage(); const card = await until(() => $('[data-card="project"]'), 'the card'); await until(() => $$('[data-start="recent-project"]').length >= 1, 'the recent ones'); for (const x of ['new-project', 'open-project', 'save-project']) yes($(`[data-start="${x}"]`), x); yes(card.scrollWidth <= card.clientWidth + 1, 'the card is cut'); await app.showMain(); });
// ───────── the examples (they take the place of the project the checks above work with)
check('examples › twenty of them have a card of their own, in both languages', async () => {
  for (const language of ['en', 'ko']) {
    app.updateSettings({ language }); await app.showStartPage();
    await until(() => $('#start-page [data-card="samples"]'), 'the card'); await until(() => !app.transitionRunning(), 'the page stands');
    const cards = ['actions', 'state'].map((x) => $(`#start-page [data-card="${x}"]`).getBoundingClientRect()); yes(Math.abs(cards[0].top - cards[1].top) < 2 && cards[0].right < cards[1].left, 'a gap beside the shortcuts');
    const names = ctx.state.samples.map((x) => x.name[language === 'en' ? 1 : 0]);
    // The page is drawn anew once the findings came in the new language.
    await until(() => $('#start-page [data-start="open-sample"] b')?.textContent === names[0], `the page in ${language}`);
    const card = $('#start-page [data-card="samples"]');
    const tiles = $$('[data-start="open-sample"]', card); same(tiles.length, 20, 'examples');
    const at = tiles.map((x) => x.getBoundingClientRect()); const columns = new Set(at.map((x) => Math.round(x.left))).size;
    same(20 % columns, 0, 'tiles left over in the last row'); same(new Set(at.map((x) => Math.round(x.width))).size, 1, 'widths'); same(new Set(at.map((x) => Math.round(x.height))).size, 1, 'heights');
    for (const x of $$('.start-tile b, .start-tile small', card)) yes(x.scrollWidth <= x.clientWidth + 1 && x.scrollHeight <= x.clientHeight + 2, `${language}: “${x.textContent}” is clipped`);
    same(tiles.map((x) => $('b', x).textContent), names, 'names');
  }
});
check('examples › one opens as a project and is checked at once', async () => {
  await api('projectNew', { name: 'Empty', discard: true }); await ctx.reload(); await app.showStartPage();
  for (const [id, rule] of [['indicators', 'file.known-bad'], ['traffic', 'traffic.password']]) {
    // The second one takes the first one's place without a question: nobody added anything to it.
    (await until(() => $(`#start-page [data-value="${id}"]`), 'the tile')).click();
    await until(() => ctx.data?.scan.state === 'done' && ctx.data.findings.some((f) => f.rule === rule), `${rule} in the results`, 10000);
    same([ctx.state.project.sample, ctx.state.targets.length], [id, 1], 'the project');
    await until(() => !app.transitionRunning(), 'the page stands'); await app.showStartPage(); await until(() => !app.transitionRunning(), 'the start page');
  }
  target = 0; await app.showMain();
});
// ───────── at the end
check('tutorial › every step shows what it speaks of; the project, the settings and Undo come back', async () => {
  await api('saveTarget', { target: { name: 'Not saved', kind: 'web', address: 'https://keep.test/', authorized: true, options: {}, everyHours: 0 } }); await ctx.reload();
  app.updateSettings({ rightOpen: false, module: 'assets' }); await app.showStartPage();
  const mine = () => JSON.stringify([ctx.state.project, ctx.state.targets, ctx.state.scans]);
  const [was, settings, undo] = [mine(), JSON.stringify(ctx.settings()), app.state.undo.length];
  const { tutorial } = app; const wrong = []; const bad = console.error; console.error = (...x) => { wrong.push(x.join(' ')); bad(...x); };
  const at = async (id) => { await until(() => { const s = tutorial.state(); return s.id === id && !s.busy; }, id, 120000); await sleep(60); };
  try {
    await tutorial.start(); const ids = tutorial.steps(); yes(ids.length > 25, 'the steps');
    for (const [i, id] of ids.entries()) {
      if (i) $('.tour-card [data-tour="next"]').click();
      await at(id);
      const card = $('.tour-card').getBoundingClientRect(); const frame = $('.tour-outline')?.getBoundingClientRect();
      if (!frame || frame.width < 20 || frame.height < 14) wrong.push(`${id}: nothing is framed`);
      if (card.left < 0 || card.top < 0 || card.right > innerWidth + 1 || card.bottom > innerHeight + 1) wrong.push(`${id}: the card leaves the window`);
      if (frame && frame.width * frame.height < innerWidth * innerHeight * .3) { const over = Math.max(0, Math.min(card.right, frame.right) - Math.max(card.left, frame.left)) * Math.max(0, Math.min(card.bottom, frame.bottom) - Math.max(card.top, frame.top)); if (over > frame.width * frame.height * .35) wrong.push(`${id}: the card hides what it speaks of`); }
      for (const b of $$('.tour-card button, .tour-card h3')) if (b.scrollWidth > b.clientWidth + 1) wrong.push(`${id}: “${b.textContent}” is cut`);
    }
    // The page behind takes no press, and a chapter can be chosen in any order.
    yes(document.elementFromPoint(innerWidth / 2, 10)?.closest('#tutorial-layer'), 'the page can be pressed');
    change($('.tour-card [data-tour-chapter]'), 'finding'); await at('list'); $('.tour-card [data-tour="prev"]').click(); await at('left');
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); await until(() => !$('.tour-card') && !tutorial.state().ending, 'the end', 60000);
  } finally { console.error = bad; await tutorial.stop(); }
  same(wrong, [], 'steps'); await ctx.reload();
  same(mine(), was, 'the project'); same(JSON.stringify(ctx.settings()), settings, 'the settings'); same(app.state.undo.length, undo, 'Undo'); same(ctx.state.aside, false, 'put aside'); yes(app.state.showStart, 'the start page');
  app.updateSettings({ rightOpen: true, module: 'dashboard' });
});
check('tutorial › its switch is in Settings › Start page, in the same words', () => dialog('settings', { tab: 'start' }, async (box) => {
  const row = yes($('[data-key="showTutorial"], [data-setting="showTutorial"]', box)?.closest('.row'), 'the switch'); const x = $('.row-label > span', row); yes(/다시 시작 시 보여주기|show at the next start/.test(row.textContent), row.textContent); yes(x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= x.parentElement.getBoundingClientRect().right + 1, 'its name is cut');
}), { web: true });
check('shell › every picture asked for exists', async () => { same([...app.missingIcons], [], 'missing pictures'); });
check('shell › the page is left as it was', async () => { app.updateSettings({ transition: 'flip', shown: 'open', module: 'dashboard' }); await app.showModule('results'); yes(!$('.dialog'), 'a dialog is still open'); });

export const names = () => checks.map(([name]) => name);
export async function run(i) {
  const start = performance.now();
  const late = new Promise((_, no) => { setTimeout(() => no(new Error('no end within 25 s')), 25000); });
  try { await Promise.race([checks[i][1](), late]); return { ok: true, ms: performance.now() - start }; } catch (error) { return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error) }; }
}
