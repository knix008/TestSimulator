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
  for (;;) { const v = await test(); if (v) return v; if (performance.now() > end) throw new Error(`waited in vain: ${what}`); await sleep(40); }
}
const MODULES = ['dashboard', 'results', 'compliance', 'assets', 'rules', 'data'];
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
check('start › the start page lists the target with its result', async () => { await sample(); await app.showStartPage(); await until(() => $('#start-page [data-card="targets"]')?.textContent.includes('Sample shop'), 'the target'); yes(Number($('#start-page [data-card="state"] .sev-tile b').textContent) > 0, 'critical ones counted'); });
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
check('shell › the six screens open from the rail', async () => { await sample(); for (const id of MODULES) { $(`#rail [data-command="${id}"]`).click(); await until(() => module(id).offsetWidth > 300 && $(`#rail [data-command="${id}"].active`), id); } });
check('shell › toolbars fit the smallest window', async () => {
  await until(() => app.state.minWidth > 0, 'the smallest width');
  for (const id of MODULES) { await app.showModule(id); const bar = $('#toolbar'); yes(bar.scrollWidth <= bar.clientWidth + 1, `${id}: the toolbar is cut`); const v = $('.view-bar', module(id)); if (v) yes(v.scrollWidth <= v.clientWidth + 1, `${id}: the bar above the list is cut`); }
  yes(app.state.minWidth <= 1100, `too wide: ${app.state.minWidth}`);
});
check('shell › the page does not scroll', async () => { yes(document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1, `${document.documentElement.scrollWidth}×${document.documentElement.scrollHeight}`); });
check('shell › the panel buttons open and fold each panel', async () => {
  await sample();
  for (const id of ['leftPanel', 'bottomPanel', 'rightPanel']) { const b = () => $(`.panel-toggles [data-command="${id}"]`); const was = b().getAttribute('aria-pressed'); b().click(); await until(() => b().getAttribute('aria-pressed') !== was, `${id} switches`); b().click(); await until(() => b().getAttribute('aria-pressed') === was, `${id} switches back`); }
});
check('shell › title rows of the three columns are level', async () => { await sample(); const h = ['#left-pane .pane-title', '.module[data-module="results"] .view-bar', '#side-pane .panel-head'].map((q) => { const r = $(q).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }); same(h[0], h[1], 'left and centre'); same(h[2], h[1], 'right and centre'); });
check('shell › the bottom panel shows its three tabs', async () => { await sample(); for (const tab of ['history', 'log', 'progress']) { $(`#bottom-pane [data-tab="${tab}"]`).click(); await until(() => $('#bottom-pane .pane-tab.on')?.dataset.tab === tab, tab); } });
check('shell › themes and the two languages', async () => {
  await sample();
  app.updateSettings({ theme: 'dark' }); same(document.documentElement.dataset.mode, 'dark', 'mode');
  app.updateSettings({ theme: 'light', language: 'en' }); await until(() => $('[data-menu="file"]').textContent.includes('File'), 'English menu');
  await until(() => ctx.data.findings.some((f) => /[a-z]/.test(f.title)) && !ctx.data.findings.some((f) => /[가-힣]/.test(f.title)), 'findings in English');
  $('#toolbar [data-command="language"]').click(); await until(() => $('[data-menu="file"]').textContent.includes('파일') && ctx.data.findings.some((f) => /[가-힣]/.test(f.title)), 'Korean menu and findings');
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
// ───────── the other screens
check('overview › score, counts, the worst and the standards', async () => { await sample('dashboard'); await until(() => $('.standards-box .sums'), 'the standards'); yes($('.ring b') && $$('.sev-tile', module('dashboard')).length === 5 && $$('.worst-box .pick-row').length > 2, 'boxes'); yes($('.trend .trend-col'), 'two checks make a history'); });
check('standards › every standard that fits is judged, requirement by requirement', async () => {
  await sample('compliance'); await until(() => $$('.standard-row[data-standard]').length > 10, 'the standards'); const list = await api('compliance', { scan: ctx.data.scan.id, language: 'en' });
  for (const s of list) { yes(s.controls.length > 0, `${s.id} has no requirements`); same(Object.values(s.sums).reduce((a, b) => a + b, 0), s.controls.length, `${s.id} sums`); }
  const top = list.find((s) => s.id.includes('owasp') && s.sums.fail); yes(top, 'the sample fails no OWASP item');
});
check('standards › a person answers what no program can check; undo takes it back', async () => {
  await sample('compliance'); await until(() => $$('.control-row').length > 5, 'requirements'); const row = yes($$('.control').find((c) => $('.state-manual', c)), 'nothing to check by hand'); const { code } = row.dataset; const at = () => $(`[data-code="${CSS.escape(code)}"]`);
  $('.control-row', at()).click(); (await until(() => $('[data-answer="pass"]', at()), 'the answers')).click(); await until(() => $('.state-pass', at()) && $('[data-answer="pass"].on', at()), 'answered'); await command('undo'); await until(() => $('.state-manual', at()), 'taken back');
});
check('standards › its findings are listed', async () => { await sample('compliance'); const c = await until(() => $$('.control').find((x) => $('.state-fail', x)), 'a failed one'); const { code } = c.dataset; $('.control-row', c).click(); (await until(() => $(`[data-code="${CSS.escape(code)}"] [data-finding]`), 'its findings')).click(); await until(() => !module('results').hidden && $$('.finding-row.on').length === 1, 'the finding'); });
check('assets › languages and libraries of the project', async () => { await sample('assets'); const text = module('assets').textContent; for (const w of ['Python', 'Django', 'lodash']) yes(text.includes(w), w); });
check('rules › all rules, each with a remedy; a group filters', async () => { await sample('rules'); await until(() => $$('.control', module('rules')).length > 100, 'rules'); const r = await api('rules', { language: 'en' }); yes(r.length > 200 && r.every((x) => x.title && x.detail && x.fix), 'words'); });
check('data › online, offline or off', async () => { await sample('data'); $('[data-lookup="offline"]').click(); await until(() => $('[data-lookup="offline"].on') && ctx.state.settings.lookup === 'offline', 'offline'); $('[data-lookup="off"]').click(); await until(() => ctx.state.settings.lookup === 'off', 'off'); });
// ───────── targets
check('targets › a check of a site, and what a site lacks', async () => {
  const site = await checked({ name: 'This server', kind: 'web', address: location.origin, options: { pages: 5 } });
  yes(ctx.data.assets.some((a) => a.kind === 'site' || a.kind === 'page'), 'pages'); yes(!ctx.data.findings.some((f) => ['critical', 'high'].includes(f.severity)), `our own server fails: ${ctx.data.findings.filter((f) => ['critical', 'high'].includes(f.severity)).map((f) => f.rule)}`);
  await api('deleteTarget', { id: site, scans: true }); await ctx.reload(); await sample();
}, { web: true });
check('targets › a public address needs permission first', async () => { const { id } = await api('saveTarget', { target: { name: 'x', kind: 'web', address: 'https://example.com', authorized: false, options: {} } }); let code = ''; try { await api('start', { id }); } catch (error) { code = String(error?.message ?? error); } await api('deleteTarget', { id }); await ctx.reload(); yes(code.includes('author'), `“${code}”`); });
check('targets › the four kinds each have their settings, without scrolling', async () => {
  for (const kind of ['host', 'network', 'web', 'source']) await dialog('target', { pick: true, target: { kind, name: '', address: '', options: {}, everyHours: 0 } }, async (box) => { const p = $('.popup-body', box); yes(p.scrollHeight <= p.clientHeight + 1, `${kind} scrolls`); same($$('.kind-tile', box).length, 4, 'kinds'); yes($$('.row', box).length >= 3, kind); same(Boolean($('[data-may]', box)), ['network', 'web'].includes(kind), 'permission'); if (kind === 'web') { yes($('[data-f="active"]', box).disabled, 'active tests before permission'); change($('[data-may]', box), true); await until(() => !$('[data-f="active"]', box).disabled, 'active tests after permission'); } });
}, { web: true });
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
check('reports › five formats, in both languages', async () => {
  await sample(); const scan = ctx.data.scan.id; const ends = { html: 'html', md: 'md', csv: 'csv', json: 'json', sarif: 'sarif' };
  for (const format of Object.keys(ends)) for (const language of ['ko', 'en']) { const { text } = await api('export', { scan, format, language, assets: true, standards: ['owasp-2025'] }); yes(text.length > 500 && text.includes('orders.py'), `${format} ${language}`); if (format === 'json') JSON.parse(text); if (format === 'sarif') same(JSON.parse(text).version, '2.1.0', 'SARIF'); if (format === 'html') yes(!/<script/i.test(text), 'a script in the report'); }
});
check('reports › the choices, with the standards for this kind', async () => dialog('report', { scan: ctx.data.scan.id, kind: 'source' }, async (box) => { yes($$('[data-standard]', box).length > 10, 'standards'); $('[data-all]', box).click(); yes($$('[data-standard]', box).every((c) => c.checked), 'all'); $('[data-none]', box).click(); const labels = $$('.standard-checks label', box).map((l) => l.getBoundingClientRect()); yes(labels.every((r, i) => labels.every((q, j) => i === j || r.right <= q.left + 1 || q.right <= r.left + 1 || r.bottom <= q.top + 1 || q.bottom <= r.top + 1)), 'names lie over each other'); }), { web: true });
check('print › a report in the print window, with a preview', async () => {
  await sample(); const open = globalThis.open; globalThis.open = () => null; const done = command('print');
  try { (await until(() => $('.report-dialog [data-dialog-button="ok"]'), 'what to print')).click(); const box = await until(() => $('.print-dialog'), 'the print window'); await until(() => $$('.pw-sheet', box).length > 0, 'the preview', 12000); yes($('[data-dialog-button="print"]', box), 'Print'); yes($$('select, .icon-select', box).length >= 4, 'page setup'); } finally { globalThis.open = open; for (const b of $$('.dialog .dialog-close').reverse()) b.click(); await done; }
}, { web: true });
check('settings › every tab fits, no picture twice', () => dialog('settings', { tab: 'general' }, async (box) => {
  const tabs = $$('[data-settings-tab]', box); same(tabs.length, 7, 'tabs');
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
// ───────── at the end
check('shell › every picture asked for exists', async () => { same([...app.missingIcons], [], 'missing pictures'); });
check('shell › the page is left as it was', async () => { app.updateSettings({ transition: 'flip', shown: 'open', module: 'dashboard' }); await app.showModule('results'); yes(!$('.dialog'), 'a dialog is still open'); });

export const names = () => checks.map(([name]) => name);
export async function run(i) {
  const start = performance.now();
  const late = new Promise((_, no) => { setTimeout(() => no(new Error('no end within 25 s')), 25000); });
  try { await Promise.race([checks[i][1](), late]); return { ok: true, ms: performance.now() - start }; } catch (error) { return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error) }; }
}
