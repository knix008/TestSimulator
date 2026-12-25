// The scenes of the user's guide and the tutorial: names() and run(i), photographed by `cargo xtask shots`
// into doc/images/<ko|en>/<name>.png. A scene returns the part to photograph, or null for the whole window.
// Everything shown is the sample project (test/sample-app): never this computer's own results, and
// not where its folders are (disguise.js).
import './disguise.js';
const app = globalThis.__mysecuritychecker;
const { api, ctx } = app;
const $ = (selector, from = document) => from.querySelector(selector);
const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(test, what, ms = 20000) {
  const end = performance.now() + ms;
  for (;;) { const v = await test(); if (v) return v; if (performance.now() > end) throw new Error(`waited in vain: ${what}`); await sleep(50); }
}
const L = (ko, en) => (ctx.settings().language === 'en' ? en : ko);
const module = (name) => $(`.module[data-module="${name}"]`);
const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

async function check(id) {
  const { scanId } = await api('start', { id });
  await until(async () => (await api('scan', { id: scanId })).scan.state !== 'running', 'the check ends', 90000);
  return scanId;
}
let made = null;
const projectName = () => L('쇼핑몰 점검', 'Shop check');
/** The sample project, checked twice (the first time without the code), so there is a history to compare. */
async function sample(name) {
  if (!made) {
    for (const r of ctx.state.recent ?? []) await api('projectForget', { file: r.file });
    const words = { name: projectName(), description: L('온라인 쇼핑몰의 소스와 웹 사이트를 분기마다 점검합니다.', 'The shop’s code and web site, checked every quarter.') };
    await api('projectNew', { ...words, name: L('사내 서버 점검', 'Office servers'), file: `${globalThis.__work}/${L('사내 서버 점검', 'Office servers')}.msec`, discard: true, replace: true });
    await api('projectNew', { ...words, file: `${globalThis.__work}/${projectName()}.msec`, discard: true, replace: true });
    await ctx.reload(); await ctx.projectSwitched();
    for (const p of ctx.state.ai.list) await api('aiDelete', { id: p.id });
    const target = { name: L('쇼핑몰 예제', 'Sample shop'), kind: 'source', address: globalThis.__sampleApp, authorized: true, options: { code: false } };
    const t = await api('saveTarget', { target });
    const id = t.id;
    const old = await check(id);
    await api('saveTarget', { target: { ...target, id, options: {} } });
    made = { id, old, now: await check(id) };
    await api('projectSave', {});
    await ctx.reload();
  }
  app.updateSettings({ shown: 'open', grouping: 'none', leftOpen: true, bottomOpen: true, bottomTab: 'history', sort: 'severity', ascending: false });
  if (ctx.data?.scan.id !== made.now) await ctx.openScan(made.now);
  await app.showModule(name);
  app.setSearchText('');
  await sleep(300);
}
let shop = null;
/** The practice shop, checked with its faults and repaired; the first result is open. */
async function practice(name, which = 'old') {
  await sample('dashboard');
  if (!shop) {
    const { address } = await api('practice', {});
    const target = { name: L('연습 쇼핑몰', 'Practice shop'), kind: 'web', address, authorized: true, options: { active: true, practice: address } };
    const { id } = await api('saveTarget', { target });
    const old = await check(id);
    await api('saveTarget', { target: { ...target, id, options: { ...target.options, practiceFixed: true } } });
    shop = { id, address, target, old, now: await check(id) };
    await ctx.reload();
  }
  await ctx.openScan(shop[which]);
  await app.showModule(name);
  await sleep(300);
}
/** The trend screen with nine months of made-up checks (crates/seccore/examples/history.rs). */
async function history(tab, patch = {}) {
  await sample('dashboard');
  await api('resultsDbSave', { config: { on: true, kind: 'sqlite', file: `${globalThis.__stored}/history-${L('ko', 'en')}.db` } });
  app.updateSettings({ bottomOpen: false, leftOpen: true });
  await app.showModule('trend');
  app.views.trend.go({ tab, project: '', target: '', period: 'all', unit: 'auto', filter: 'left', pair: null, old: 0, now: 0, ...patch });
  await until(() => $(tab === 'course' ? '.tv [data-chart="score"] svg' : '.tv table', module('trend')), 'the trend');
  await sleep(400); document.activeElement?.blur();
}
/** Back to the program's own file; the panels as before. */
const own = async () => { await api('resultsDbSave', { config: { on: true, kind: 'sqlite', file: '' } }); app.updateSettings({ bottomOpen: true }); };
async function ai() {
  if (!ctx.state.ai.list.length) {
    await api('aiSave', { provider: { id: '', kind: 'ollama', name: L('내 컴퓨터의 AI', 'AI on my computer'), url: globalThis.__fakeAi, model: 'one', effort: '' } });
    await ctx.reload();
  }
  await api('aiUse', { id: ctx.state.ai.list[0].id });
  await ctx.reload();
}
const around = (el, margin = 14) => {
  const r = el.getBoundingClientRect();
  const x = Math.max(0, Math.round(r.left - margin)); const y = Math.max(0, Math.round(r.top - margin));
  return { x, y, width: Math.min(innerWidth - x, Math.round(r.width + 2 * margin)), height: Math.min(innerHeight - y, Math.round(r.height + 2 * margin)) };
};
async function dialog(kind, params, prepare = async () => {}) {
  app.openDialogKind(kind, params);
  const box = await until(() => $('.dialog'), `the ${kind} dialog`);
  await sleep(300);
  await prepare(box);
  await sleep(300);
  document.activeElement?.blur();
  return around($$('.dialog').pop());
}
function closeAll() { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); for (const b of $$('.dialog .dialog-close').reverse()) b.click(); }
const fill = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
const tab = (id) => async (box) => { $(`[data-settings-tab="${id}"]`, box).click(); await sleep(500); };
const choose = async (word) => {
  const f = ctx.data.findings.find((x) => x.rule.includes(word)) ?? ctx.data.findings[0];
  await ctx.openFinding(f.id);
  $('#side-pane [data-tab="details"]')?.click();
  await sleep(300);
  return f;
};

const scenes = [
  ['start', async () => { await sample('dashboard'); await app.showStartPage(); await until(() => $$('#start-page [data-card]').length >= 5 && !app.transitionRunning(), 'the cards'); await sleep(600); return null; }],
  ['start-menu', async () => { const x = $('#start-page [data-start="open-sample"]'); x.scrollIntoView({ block: 'center' }); await sleep(200); const r = x.getBoundingClientRect(); x.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 30 })); await until(() => $('.popup-menu'), 'the menu'); await sleep(200); return null; }],
  ['welcome', async () => { await sample('dashboard'); app.run('welcome'); const box = await until(() => $('.welcome-dialog'), 'the window'); await sleep(500); return around(box); }],
  ['tour', async () => {
    await sample('dashboard'); app.run('tour'); await until(() => app.tutorial.state().active && !app.tutorial.state().busy, 'the first step');
    app.tutorial.go(app.tutorial.steps().indexOf('fix')); await until(() => $('.tour-outline') && !app.tutorial.state().busy && app.tutorial.state().index === app.tutorial.steps().indexOf('fix'), 'the step', 60000); await sleep(600); return null;
  }],
  ['settings-start', () => dialog('settings', { tab: 'start' }, tab('start'))],
  ['project-new', async () => { await sample('dashboard'); return dialog('project', { isNew: true }, async (box) => { fill($('[data-f="name"]', box), projectName()); fill($('[data-f="description"]', box), L('온라인 쇼핑몰의 소스와 웹 사이트를 분기마다 점검합니다.', 'The shop’s code and web site, checked every quarter.')); await sleep(500); $('[data-f="file"]', box).value = `${globalThis.__work}/${projectName()}.msec`; }); }],
  ['project-rules', () => dialog('project', { isNew: true, tab: 'rules' }, async (box) => { (await until(() => $('[data-group="web"]', box), 'the rules')).click(); await sleep(200); for (const c of $$('[data-rule-on]', box).slice(3, 5)) c.click(); })],
  ['project-versions', () => dialog('versions', {}, async (box) => { (await until(() => $('[data-at]', box), 'a version')).click(); })],
  ['settings-rules', () => dialog('settings', { tab: 'rules' }, async (box) => { $('[data-settings-tab="rules"]', box).click(); await until(() => $$('.rp-rule', box).length, 'the rules'); await sleep(400); })],
  ['target-source', () => dialog('target', { pick: true, target: { kind: 'source', name: L('쇼핑몰 예제', 'Sample shop'), address: 'C:\\Projects\\my-shop', options: {}, everyHours: 0 } })],
  ['target-database', () => dialog('target', { pick: true, target: { kind: 'database', name: L('쇼핑몰 데이터베이스', 'Shop database'), address: 'postgres://auditor@db.example.com:5432/shop', authorized: true, options: {}, everyHours: 0 } })],
  ['target-cloud', () => dialog('target', { pick: true, target: { kind: 'cloud', name: L('회사 클라우드', 'Company cloud'), address: 'aws:audit', authorized: true, options: {}, everyHours: 0 } })],
  ['target-image', () => dialog('target', { pick: true, target: { kind: 'image', name: L('쇼핑몰 이미지', 'Shop image'), address: 'C:\\images\\shop.tar', options: {}, everyHours: 0 } })],
  ['target-web', () => dialog('target', { pick: true, target: { kind: 'web', name: L('회사 홈페이지', 'Company site'), address: 'https://www.example.com', authorized: true, options: {}, everyHours: 168 } })],
  ['target-network', () => dialog('target', { pick: true, target: { kind: 'network', name: L('사무실', 'Office'), address: '192.168.0.0/24', options: {}, everyHours: 36 } })],
  ['overview', async () => { await sample('dashboard'); await until(() => $('.standards-box .sums'), 'the standards'); return null; }],
  ['web-target', async () => { await practice('dashboard'); return dialog('target', { pick: true, target: { ...shop.target, id: 0, everyHours: 0 } }); }],
  ['web-overview', async () => { await practice('dashboard'); await until(() => $('.standards-box .sums'), 'the standards'); return null; }],
  ['web-finding', async () => { await practice('results'); await choose('web.xss'); return null; }],
  ['web-standards', async () => {
    await practice('compliance'); await ctx.openStandard?.(L('kisa-web', 'owasp-2025'));
    const row = await until(() => $$('.control', module('compliance')).find((c) => $('.state-fail', c)), 'a failed requirement');
    click($('.control-row', row)); await sleep(300); return null;
  }],
  ['web-compare', async () => { await practice('dashboard', 'now'); return dialog('compare', { old: shop.old, new: shop.now }, async (box) => { $('[data-tab="gone"]', box).click(); }); }],
  ['findings', async () => { await sample('results'); await choose('sql'); return null; }],
  ['finding-details', async () => { await sample('results'); await choose('sql'); return around($('#side-pane'), 0); }],
  ['finding-window', async () => { await sample('results'); const f = await choose('sql'); return dialog('finding', { id: f.id, scan: made.now }); }],
  ['judge', async () => { await sample('results'); const f = await choose('sql'); return dialog('judge', { count: 1, title: f.title, status: 'accepted', note: L('내부망에서만 쓰는 화면입니다. 3월까지 고칩니다.', 'Used on the internal network only. To be fixed by March.') }); }],
  ['standards', async () => {
    await sample('compliance'); await ctx.openStandard?.('owasp-2025');
    const row = await until(() => $$('.control', module('compliance')).find((c) => $('.state-fail', c)), 'a failed requirement');
    click($('.control-row', row)); await sleep(300); return null;
  }],
  ['assets', async () => { await sample('assets'); return null; }],
  ['rules', async () => { await sample('rules'); await until(() => $$('.control', module('rules')).length > 100, 'the rules'); app.setSearchText('SQL'); await sleep(200); click($('.control-row', module('rules'))); await sleep(200); return null; }],
  ['data', async () => { await sample('data'); return null; }],
  ['compare', async () => { await sample('results'); return dialog('compare', { old: made.old, new: made.now }); }],
  ['report', async () => { await sample('results'); return dialog('report', { scan: made.now, kind: 'source' }); }],
  ['print', async () => {
    await sample('results');
    const open = globalThis.open; globalThis.open = () => null;
    try {
      app.run('print');
      (await until(() => $('.report-dialog [data-dialog-button="ok"]'), 'what to print')).click();
      const box = await until(() => $('.print-dialog'), 'the print window'); await until(() => $$('.pw-sheet', box).length > 0, 'the preview');
      await sleep(800); return around(box);
    } finally { globalThis.open = open; }
  }],
  ['ai', async () => {
    await sample('results'); await ai(); await choose('sql'); app.run('aiExplain'); await until(() => $('#side-pane .rich'), 'the answer'); await sleep(300); return null;
  }],
  ['settings-ai', async () => { await ai(); return dialog('settings', { tab: 'ai' }, tab('ai')); }],
  ['settings-general', async () => { for (const p of [...ctx.state.ai.list]) await api('aiDelete', { id: p.id }); await ctx.reload(); return dialog('settings', { tab: 'general' }, tab('general')); }],
  ['settings-checks', () => dialog('settings', { tab: 'checks' }, tab('checks'))],
  ['settings-themes', () => dialog('settings', { tab: 'appearance' }, tab('appearance'))],
  ['shortcuts', async () => { app.run('shortcuts'); await until(() => $('.dialog'), 'the shortcuts'); await sleep(300); return around($('.dialog')); }],
  ['target-files', () => dialog('target', { target: { id: 0, kind: 'source', name: L('회사 홈페이지 폴더', 'Company site folder'), address: 'C:\\Projects\\site', options: { watch: true, sums: 'SHA256SUMS', iocs: 'iocs.csv', denyLicenses: 'AGPL-3.0, GPL-3.0' }, everyHours: 24 } }, async (box) => { $('[data-page="more"]', box).click(); })],
  ['intel', () => dialog('intel', { value: '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f' })],
  ['relay', async () => {
    await practice('dashboard'); await api('saveTarget', { target: { ...shop.target, id: shop.id } }); await ctx.reload(); ctx.chooseTarget(shop.id); app.run('relay');
    const box = await until(() => $('.relay-dialog'), 'the window'); const url = $('.relay-top code', box).textContent;
    for (const p of ['', 'search?q=helmet', 'item?id=2', 'login', 'file?name=guide.txt']) { const n = $$('.relay-row', box).length; new Image().src = url + p; await until(() => $$('.relay-row', box).length > n, 'the visit'); }
    fill($('[data-what="path"]', box), '/item?id=2'); $('[data-act="send"]', box).click(); await until(() => $('[data-status]', box).textContent.includes('200'), 'the answer');
    // The random name and this browser's own words say nothing to a reader.
    const real = url.slice(0, -1); const nice = 'http://check-4f1c9a2e7b3d5086.localhost:52114';
    for (const x of $$('code, pre', box)) x.textContent = x.textContent.replaceAll(real, nice);
    $('[data-what="headers"]', box).value = 'Accept: text/html\nAccept-Language: ko\nCookie: shop_session=practice';
    document.activeElement?.blur(); await sleep(300); return around(box);
  }],
  ['record', () => dialog('record', {})],
  ['details-import', async () => {
    await sample('dashboard'); const { scanId } = await api('import', { id: made.id, name: L('모의해킹-결과.csv', 'penetration-test.csv'), text: L('취약점명,위험도,위치,설명,대응 방안,CWE\n관리자 화면에 추가 인증이 없음,상,https://shop.example.com/admin,"비밀번호만으로 관리자 화면에 들어갈 수 있었습니다.","일회용 번호 같은 추가 인증을 쓰세요.",CWE-308\n주문 번호를 바꾸면 다른 사람의 주문이 보임,심각,https://shop.example.com/orders/7,"주문 번호를 하나 올리자 다른 손님의 이름과 주소가 보였습니다.","주문의 주인이 맞는지 서버에서 확인하세요.",CWE-639\n', 'title,severity,location,description,remediation,cwe\nNo second factor on the admin page,high,https://shop.example.com/admin,"The password alone opens the admin page.","Ask for a one-time code as well.",CWE-308\nAnother customer’s order opens by its number,critical,https://shop.example.com/orders/7,"The next order number showed the name and address of another customer.","Check on the server that the order belongs to the user.",CWE-639\n') });
    await ctx.reload(); await ctx.openScan(scanId); await app.showModule('results'); await choose('import'); return null;
  }],
  ['samples', async () => { await api('deleteScans', { ids: ctx.state.scans.filter((x) => x.targetId === made?.id && ![made.old, made.now].includes(x.id)).map((x) => x.id) }); await ctx.openScan(made.now); await app.showStartPage(); const card = () => $('#start-page [data-card="samples"]'); await until(() => card()?.getClientRects().length && !app.transitionRunning(), 'the page stands'); await sleep(600); card().scrollIntoView({ block: 'center' }); await sleep(400); return around(card(), 8); }],
  ['dark', async () => { app.updateSettings({ theme: 'dark' }); await sample('dashboard'); await until(() => $('.standards-box .sums'), 'the standards'); return null; }],
  ['updates', async () => {
    await sample('data'); await sleep(900);
    const now = Date.now(); const day = 86400000; const target = ctx.state.targets[0];
    const item = (kind, id, name, version, severity, title) => ({ kind, id, name, version, severity, title });
    ctx.state.updates = { busy: false, tried: now - 5400000, done: now - 5400000, error: '', next: now + day - 5400000,
      open: [{ target: target.id, name: target.name, at: now - 5400000, items: [item('kev', 'CVE-2021-23337', 'lodash', '4.17.11', 'high', 'Command Injection in lodash'), item('new', 'CVE-2026-90001', 'minimist', '1.2.0', 'medium', L('예시 항목입니다', 'An example entry'))] }],
      log: [{ at: now - 5400000, byHand: false, sets: [['npm', 135], ['PyPI', 42]], kev: 3, targets: [{ id: target.id, name: target.name, count: 2 }], error: '' }, { at: now - day - 5400000, byHand: false, sets: [['npm', 118], ['PyPI', 37]], kev: 0, targets: [], error: '' }, { at: now - 2 * day, byHand: true, sets: [], kev: 0, targets: [], error: '' }] };
    app.views.data.draw(); app.redrawChrome(); $('.news-target', module('data')).open = true;
  }],
  ['trend', async () => { await history('course'); return null; }],
  ['trend-tip', async () => { await history('course'); const p = $('[data-chart="left"] .c-plot'); p.focus(); for (let i = 0; i < 4; i += 1) p.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); return around($('[data-chart="left"]').closest('.dash-box'), 6); }],
  ['trend-dates', async () => {
    await history('dates'); const old = $('[data-at="old"]'); old.value = old.options[5].value; old.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => $('.tv [data-chart="two"] svg'), 'the dates'); await sleep(900); return null;
  }],
  ['trend-defects', async () => { await history('defects'); click($$('.tv tr[data-key]')[2].children[1]); return null; }],
  ['trend-stored', async () => { await history('stored'); return null; }],
  ['trend-dark', async () => { app.updateSettings({ theme: 'dark' }); await history('course'); return null; }],
  ['settings-db', async () => {
    await own();
    return dialog('settings', { tab: 'resultsdb' }, async (box) => {
      const f = (id) => $(`[data-f="${id}"]`, box); await until(() => f('kind'), 'the form');
      f('kind').value = 'mysql'; f('kind').dispatchEvent(new Event('change', { bubbles: true })); await until(() => f('host'), 'the server');
      for (const [k, v] of [['host', 'db.example.com'], ['database', 'security_results'], ['user', 'security'], ['password', 'example-password']]) fill(f(k), v);
      await sleep(200);
    });
  }],
  ['traffic', async () => {
    const t = await api('sampleOpen', { id: 'traffic', language: ctx.settings().language, discard: true });
    const { scanId } = await api('start', { id: t.id });
    await until(async () => (await api('scan', { id: scanId, language: ctx.settings().language })).scan.state !== 'running', 'the check ends');
    await ctx.reload(); await ctx.projectSwitched?.(); await ctx.openScan(scanId); await app.showModule('results'); await choose('traffic.password'); return null;
  }],
  // The last one: the code window is a page of its own, opened in place of this one (shots.rs `page`).
  ['code', async () => {
    const t = await api('saveTarget', { target: { name: 'Sample', kind: 'source', address: globalThis.__sampleApp, authorized: true, options: { history: false } } });
    const scan = await check(t.id);
    const { findings } = await api('scan', { id: scan, language: ctx.settings().language });
    return {
      page: `?view=code&scan=${scan}&finding=${findings.find((x) => /server\.js:/.test(x.location)).id}`,
      ready: "globalThis.__code?.editor && document.querySelector('.code-line.pointed')",
      then: "document.querySelector('.code-path').textContent = 'C:\\\\Projects\\\\my-shop\\\\src\\\\server.js'; await new Promise((r) => setTimeout(r, 300)); if (document.querySelector('.dialog')) throw new Error(document.querySelector('.dialog').textContent); return true;",
    };
  }],
];

export const names = () => scenes.map(([name]) => [name]);
export async function run(i) {
  await app.tutorial.stop();
  closeAll();
  app.updateSettings({ theme: 'light' });
  await sleep(120);
  const clip = await scenes[i][1]();
  document.querySelector('.snackbar')?.remove();
  await sleep(150);
  return clip;
}
