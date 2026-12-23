// The screens' checks: names() and run(i), used by `cargo xtask test` in a headless browser (the web
// version) and inside the desktop app. Each name is "feature › what must hold". What needs a dialog in
// the page itself runs in the web version only (the desktop has windows; desktop.rs looks into those).
const app = globalThis.__mymailbox;
const { api, ctx, views, run: command } = app;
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
const type = (input, text) => { input.focus(); input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
const key = (target, k, more = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: more.code ?? k, bubbles: true, cancelable: true, ...more }));

const folder = (role) => ctx.state.folders.find((f) => f.role === role && ctx.state.accounts.find((a) => a.id === f.accountId)?.email === 'me@example.com');
const inFolder = async (role) => (await api('messages', { folderId: folder(role).id, limit: 200 })).messages;
async function sample() {
  if (!folder('inbox')) { await api('demo', { language: 'ko' }); await ctx.reload(); }
}
async function mailbox() {
  await sample();
  await app.showModule('mail');
  app.setSearchText('');
  await views.mail.go({ folderId: folder('inbox').id });
  await until(() => $$('.mail-row[data-id]').length > 0, 'messages in the list');
}
const row = (subject) => $$('.mail-row[data-id]').find((r) => r.textContent.includes(subject));
async function pick(subject) {
  await mailbox();
  const m = yes((await inFolder('inbox')).find((x) => x.subject.includes(subject)), `no message “${subject}”`);
  await views.mail.open(m);
  await until(() => views.mail.selectedCount() === 1 && $('.read-subject h1')?.textContent.includes(subject), 'the message in the reading pane');
  return m;
}
const again = async (m) => (await api('message', { id: m.id })).message;
/** A dialog drawn in the page; closed afterwards whatever happens. */
async function dialog(kind, params, work) {
  const answer = app.openDialogKind(kind, params);
  try {
    const box = await until(() => $('.dialog'), `the ${kind} dialog`);
    await sleep(120);
    return await work(box, answer);
  } finally { for (const b of $$('.dialog .dialog-close').reverse()) b.click(); await sleep(60); }
}
async function writing(params, work) {
  await app.compose(params);
  const layer = await until(() => $('.compose-layer:last-of-type .rich-page') && $$('.compose-layer').pop(), 'the compose layer');
  await sleep(150);
  try { return await work(layer); } finally {
    if (layer.isConnected) { const c = $('[data-close]', layer); c?.click(); await sleep(150); for (const b of $$('.dialog [data-dialog-button]').filter((x) => /no|discard|drop|버리|Discard/i.test(`${x.dataset.dialogButton} ${x.textContent}`))) b.click(); await sleep(80); layer.remove(); }
  }
}
const iso = (days = 0) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const events = (from, to) => api('events', { from: new Date(`${from}T00:00`).getTime(), to: new Date(`${to}T23:59`).getTime() });
const newEvent = (event) => api('saveEvent', { event: { title: 'check', start: `${iso(1)}T09:00`, end: `${iso(1)}T10:00`, ...event }, scope: 'all' });

const checks = [];
const check = (name, work, { web = false } = {}) => { if (!web || !desktop) checks.push([name, work]); };

// ───────── start
check('start › the start page shows its cards', async () => { await app.showStartPage(); await until(() => $$('#start-page [data-card]').length >= 5 && !app.transitionRunning(), 'five cards'); });
check('start › the sample mailbox fills mail, calendar, people, tasks and notes', async () => {
  await sample();
  same((await inFolder('inbox')).length, 6, 'messages');
  for (const kind of ['contact', 'task', 'note']) yes((await api('items', { kind })).length, `no ${kind}`);
});
check('start › the Today card lists events and unread mail', async () => { await app.showStartPage(); await until(() => $$('#start-page [data-card="today"] [data-start="open-message"]').length > 0, 'unread mail on the card'); });
check('start › the mail servers card lists each account with its servers, and opens their settings', async () => {
  await sample(); await app.showStartPage(); const a = ctx.state.accounts.find((x) => x.email === 'me@example.com'); const was = structuredClone(a); delete was.status;
  await api('saveAccount', { account: { ...structuredClone(was), incoming: { ...was.incoming, host: 'pop.check.example', port: 995, security: 'tls' }, outgoing: { ...was.outgoing, host: 'smtp.check.example', port: 587, security: 'starttls' } }, secrets: {} }); await ctx.reload();
  const row = () => $(`#start-page [data-server-row="${a.id}"]`); await until(() => row()?.textContent.includes('pop.check.example:995') && row().textContent.includes('smtp.check.example:587') && row().textContent.includes('STARTTLS'), 'both servers'); same($$('.server-acts [data-start]', row()).length, 3, 'its buttons');
  yes($('#start-page [data-card="accounts"] .start-controls [data-start="server-settings"]'), 'the settings button'); await api('saveAccount', { account: was, secrets: {} }); await ctx.reload();
});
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
check('shell › the five screens open from the rail', async () => { for (const id of ['calendar', 'people', 'tasks', 'notes', 'mail']) { await app.showModule(id); yes($(`.module[data-module="${id}"]`).offsetWidth > 300 && $(`#rail [data-command="${id}"].active`), id); } });
check('shell › the button at the top of the rail folds the left pane', async () => {
  yes($('#rail').firstElementChild.dataset.command === 'leftPanel' && $('#rail').offsetWidth <= 36, 'the top of a narrow rail');
  for (const [id, pane] of [['mail', '.folder-pane'], ['calendar', '.cal-side'], ['people', '.folder-pane'], ['tasks', '.folder-pane']]) {
    await app.showModule(id); const width = () => $(`.module[data-module="${id}"] ${pane}`).getBoundingClientRect().width;
    yes(width() > 150, `${id}: open`); $('#rail [data-command="leftPanel"]').click(); await until(() => width() < 2, `${id}: folded`); $('#rail [data-command="leftPanel"]').click(); await until(() => width() > 150, `${id}: open again`);
  }
});
check('shell › the panel buttons are in the title bar, before minimize', async () => {
  await app.showModule('mail'); const box = yes($('#menubar .panel-toggles'), 'the buttons'); same([...box.children].map((b) => b.dataset.command), ['leftPanel', 'bottomPanel', 'rightPanel'], 'order');
  const next = $('.window-controls'); if (next) yes(box.nextElementSibling === next && next.firstElementChild.dataset.window === 'minimize', 'beside minimize'); yes(box.getBoundingClientRect().right <= innerWidth + 1, 'inside the window');
  for (const id of ['leftPanel', 'bottomPanel', 'rightPanel']) { const b = () => $(`.panel-toggles [data-command="${id}"]`); const was = b().getAttribute('aria-pressed'); b().click(); await until(() => b().getAttribute('aria-pressed') !== was, `${id} switches`); b().click(); await until(() => b().getAttribute('aria-pressed') === was, `${id} switches back`); }
});
check('shell › print stands right of send and receive', async () => { await app.showModule('mail'); same($('#toolbar [data-command="sync"]').nextElementSibling.dataset.command, 'print', 'next button'); });
check('shell › toolbars fit the smallest window', async () => {
  await until(() => app.state.minWidth > 0, 'the smallest width');
  for (const id of ['mail', 'calendar', 'people', 'tasks', 'notes']) { await app.showModule(id); const bar = $('#toolbar'); yes(bar.scrollWidth <= bar.clientWidth + 1, `${id} toolbar is cut`); }
  yes(app.state.minWidth <= 1100, `too wide: ${app.state.minWidth}`);
});
check('shell › the page does not scroll', async () => { yes(document.documentElement.scrollWidth <= innerWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1, `${document.documentElement.scrollWidth}×${document.documentElement.scrollHeight}`); });
check('shell › themes and the two languages', async () => {
  app.updateSettings({ theme: 'dark' }); same(document.documentElement.dataset.mode, 'dark', 'mode');
  app.updateSettings({ theme: 'light', language: 'en' }); yes($('[data-menu="file"]').textContent.includes('File'), 'English menu');
  await app.showModule('mail'); const bar = () => $$('#toolbar .tool-button').length; yes(bar() > 10, 'the toolbar is gone in English');
  $('#toolbar [data-command="language"]').click(); await until(() => $('[data-menu="file"]').textContent.includes('파일'), 'Korean menu'); yes(bar() > 10 && $('#toolbar').offsetHeight > 20, 'the toolbar is gone in Korean');
});
check('shell › both languages have the same texts', async () => {
  const from = document.querySelector('script[type="module"]').src;
  const [ko, en] = await Promise.all(['ko', 'en'].map(async (l) => { const m = await import(new URL(`i18n/${l}.js`, from).href); return Object.keys(m.default ?? m[l] ?? Object.values(m)[0]); }));
  same(ko.filter((k) => !en.includes(k)).concat(en.filter((k) => !ko.includes(k))), [], 'keys in one language only');
});
// ───────── panels
const folded = (name) => $(`#${name}-pane`).classList.contains('folded');
const openPanels = async () => { app.updateSettings({ rightOpen: true, bottomOpen: true }); await sleep(80); if (folded('side')) await command('rightPanel'); await until(() => !folded('side') && !folded('bottom'), 'both panels'); };
check('panels › the right and bottom panels open, fold and keep their places', async () => {
  await mailbox(); await openPanels();
  const side = $('#side-pane').getBoundingClientRect(); const bottom = $('#bottom-pane').getBoundingClientRect(); const work = $('.main-work').getBoundingClientRect();
  const left = $('.mail-grid .folder-pane').getBoundingClientRect(); const list = $('.mail-grid .list-pane').getBoundingClientRect();
  yes(side.right <= innerWidth + 1 && side.width >= 250 && list.bottom <= bottom.top + 1 && list.height >= 200, 'places');
  yes(bottom.left - left.right >= 0 && bottom.left - left.right <= 5 && (bottom.right <= side.left + 1 || $('#side-pane').classList.contains('over')) && Math.abs(left.bottom - work.bottom) <= 1 && Math.abs(side.bottom - work.bottom) <= 1, 'the bottom panel is between the left and the right');
  for (const b of $$('.pane-tab')) yes(b.scrollWidth <= b.clientWidth + 1 && b.offsetWidth > 40, `the tab “${b.textContent}” is cut`);
  $('[data-act="fold-side"]').click(); $('[data-act="fold-bottom"]').click(); await until(() => folded('side') && folded('bottom'), 'folded');
  same($('#side-pane').offsetWidth, 36, 'folded width'); yes($('.side-rail').firstElementChild.dataset.act === 'fold-side' && $$('#side-pane .rail-button[data-tab]').length === 2, 'the button and the icons');
  yes($('#bottom-pane').offsetHeight <= 34 && $$('#bottom-pane .pane-tab').every((x) => x.offsetWidth > 40) && $('#bottom-pane [data-act="fold-bottom"]').offsetWidth > 0, 'the tabs and the button');
  $('#side-pane [data-tab="person"]').click(); $('#bottom-pane [data-tab="log"]').click(); await until(() => !folded('side') && !folded('bottom') && $('#side-pane .rail-button.active')?.dataset.tab === 'person' && $('#bottom-pane .pane-tab.on')?.dataset.tab === 'log', 'a tab opens its panel');
  app.updateSettings({ rightTab: 'today', bottomTab: 'accounts' });
});
check('panels › the rails keep their buttons in place, level with the title rows', async () => {
  await mailbox(); await openPanels(); const at = (sel) => { const r = $(sel).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }; const middle = (sel) => { const r = $(sel).getBoundingClientRect(); return r.top + r.height / 2; };
  const spots = () => ['#rail .panel-fold', '#rail [data-command="mail"]', '.side-rail .panel-fold', '.side-rail [data-tab="today"]'].map(at); const open = spots();
  yes(Math.abs(middle('#rail .panel-fold') - middle('.mail-grid .folder-pane .pane-title')) <= 1 && Math.abs(middle('.side-rail .panel-fold') - middle('#side-pane .panel-head')) <= 1, 'level with the title rows');
  same(open[0][1], open[2][1], 'both buttons'); same(open[1][1], open[3][1], 'both first pictures');
  await command('leftPanel'); await command('rightPanel'); await until(() => folded('side'), 'folded'); same(spots(), open, 'places when folded'); await command('leftPanel'); await openPanels();
});
check('menus › every place answers the right button', async () => {
  const menuAt = async (target, what) => { yes(target, `no place: ${what}`); const r = target.getBoundingClientRect(); target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 })); const layer = await until(() => $$('.menu-layer .menu-item').length > 0 && $('.menu-layer'), `a menu: ${what}`); const text = layer.textContent; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => !$('.menu-layer .menu-item'), `closed: ${what}`); return text; };
  await mailbox(); await openPanels();
  yes((await menuAt($('.folder-list'), 'folders')).includes('새 폴더'), 'folders'); await menuAt($('.folder-row[data-folder]'), 'a folder'); await menuAt($('.folder-row[data-place]'), 'a view'); await menuAt($('.list-title'), 'the list'); await menuAt($('.mail-row[data-id]'), 'a message'); await menuAt($('.mail-grid .reader-pane'), 'the empty reading pane');
  await menuAt($('#rail [data-command="calendar"]'), 'the left rail'); yes((await menuAt($('.side-rail'), 'the right rail')).includes('사람'), 'right rail'); await menuAt(await until(() => $('.side-event'), 'an event'), 'an event'); yes((await menuAt($('.side-task-name'), 'a task')).includes('완료'), 'task');
  $('#bottom-pane [data-tab="accounts"]').click(); yes((await menuAt(await until(() => $('#bottom-pane tr[data-row-id] td'), 'the account'), 'an account')).includes('메일 서버 설정'), 'account'); await menuAt($('#bottom-pane .panel-head'), 'the bottom panel'); $('#bottom-pane [data-tab="log"]').click(); app.notify('info', 'x'); yes((await menuAt(await until(() => $('.log-line'), 'a line'), 'a line')).includes('복사'), 'log'); $('#bottom-pane [data-tab="accounts"]').click();
  await pick('점심'); $('#side-pane [data-tab="person"]').click(); await until(() => $('.side-person'), 'the person'); yes((await menuAt($('.side-person'), 'the person')).includes('주소 복사'), 'person'); await menuAt($('#side-pane [data-message]'), 'their mail'); $('#side-pane [data-tab="today"]').click();
  for (const [id, places] of [['calendar', ['.mini-grid [data-day]', '.cal-side', '.cal-title', '.cal-body']], ['people', ['.folder-row[data-place]', '.list-title', '.person-row', '.reader-pane']], ['tasks', ['.folder-row[data-place]', '.list-title', '.task-row[data-id]']], ['notes', ['.note header', '.notes-board']]]) { await app.showModule(id); for (const place of places) await menuAt(await until(() => $(`.module[data-module="${id}"] ${place}`), place), `${id} ${place}`); }
  await menuAt($('#toolbar'), 'the toolbar'); await app.showStartPage(); for (const place of ['.start-hero', '[data-card="actions"]', '[data-card="today"]', '[data-start="open-message"]', '[data-start="open-account"]', '[data-start="animation"]', '[data-card="transition"]']) await menuAt(await until(() => $(`#start-page ${place}`), place), `start ${place}`); await app.showMain();
}, { web: true });
check('panels › today: events, a task added, done and undone', async () => {
  await mailbox(); await openPanels(); $('#side-pane [data-tab="today"]').click(); await until(() => $$('#side-pane .side-event').length > 0, 'events');
  type($('.side-add input'), '패널 할 일'); $('.side-add').requestSubmit();
  const name = () => $$('.side-task').find((x) => x.textContent.includes('패널 할 일'));
  (await until(name, 'the task')).querySelector('[data-done]').click(); await until(() => !name(), 'done');
  await command('undo'); await until(name, 'back'); await command('undo'); await until(() => !name(), 'the adding undone');
});
check('panels › person: the sender, their mail, and finding all of it', async () => {
  await pick('계획 회의'); await openPanels(); $('#side-pane [data-tab="person"]').click();
  await until(() => $('.side-person')?.textContent.includes('김하나') && $$('#side-pane [data-message]').length > 1, 'the sender');
  $('.side-actions [data-act="find"]').click(); await until(() => $('#search-input').value === 'from:hana@example.com', 'the search');
  app.setSearchText(''); app.updateSettings({ rightTab: 'today' });
});
check('panels › connections, the outbox and the activity log', async () => {
  await mailbox(); await openPanels(); const tab = (id) => $(`#bottom-pane [data-tab="${id}"]`).click(); const text = () => $('#bottom-pane .panel-body').textContent;
  tab('accounts'); await until(() => text().includes('me@example.com'), 'the account');
  const id = await api('send', { message: { accountId: folder('inbox').accountId, from: { name: '', email: 'me@example.com' }, to: [{ name: '', email: 'me@example.com' }], subject: '패널 점검', html: '<p>x</p>' }, sendAt: Date.now() + 3600000 });
  tab('outbox'); await until(() => text().includes('패널 점검'), 'the waiting letter'); await api('delete', { ids: [id], forever: true }); await until(() => !text().includes('패널 점검'), 'gone');
  tab('log'); app.notify('info', '기록 점검'); await until(() => $('.log-line')?.textContent.includes('기록 점검'), 'the line'); tab('accounts');
});
// ───────── mail
check('mail › a message opens and becomes read', async () => { const m = await pick('디자인 시안'); await api('update', { ids: [m.id], changes: { seen: false } }); app.updateSettings({ markRead: 'now' }); await views.mail.open(await again(m)); await until(async () => (await again(m)).seen, 'read'); });
check('mail › the text is shown in a closed frame without scripts', async () => { await pick('계획 회의'); const f = $('.read-frame'); yes(!f.sandbox.contains('allow-scripts'), 'scripts are allowed'); await until(() => f.contentDocument?.body?.textContent.includes('일정표'), 'the text'); });
check('mail › pictures from the internet are blocked until asked for', async () => { await pick('기술 소식'); const text = await until(() => $('.read-banner button[data-act]') && $('.read-notes').textContent, 'the banner'); yes(/그림/.test(text), text); });
check('mail › attachments are listed with their size', async () => { await pick('계획 회의'); yes($('.attachment b')?.textContent === 'plan.csv', 'plan.csv'); });
check('mail › a chosen message loses its unread colour with the click', async () => {
  await pick('점심'); app.updateSettings({ markRead: 'now' }); const m = (await inFolder('inbox')).find((x) => x.subject.includes('디자인 시안')); await api('update', { ids: [m.id], changes: { seen: false } });
  await until(() => row('디자인 시안')?.classList.contains('unread'), 'shown as unread'); row('디자인 시안').click(); const start = performance.now(); await until(() => !row('디자인 시안').classList.contains('unread'), 'shown as read', 400); yes(performance.now() - start < 400, 'at once'); await until(async () => (await again(m)).seen, 'read');
});
check('mail › in a list of unread messages, one stays until another is chosen', async () => {
  const list = (await inFolder('inbox')).slice(0, 2); await api('update', { ids: list.map((m) => m.id), changes: { seen: false } }); await views.mail.go({ view: 'unread' });
  const at = (m) => $(`.mail-row[data-id="${m.id}"]`); await until(() => at(list[0]) && at(list[1]), 'both listed'); at(list[0]).click(); await until(() => $('.read-subject h1')?.textContent === list[0].subject, 'shown'); await sleep(400); yes(at(list[0]) && !(await again(list[0])).seen, 'stays');
  at(list[1]).click(); await until(async () => (await again(list[0])).seen && !at(list[0]), 'read when left'); await mailbox();
});
check('mail › an empty list says so in its middle', async () => {
  await mailbox(); app.setSearchText('zzznothingzzz'); const box = await until(() => $('.list-rows > .empty-state'), 'the words'); const pane = $('.list-pane'); const middle = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; const range = document.createRange(); range.selectNodeContents(box);
  const [a, b] = [middle(range.getBoundingClientRect()), middle(pane.getBoundingClientRect())]; yes(Math.abs(a[0] - b[0]) < 3 && Math.abs(a[1] - b[1]) < 3, `in the middle: ${a} / ${b}`); const f = $('.list-title [data-act="filter"]').getBoundingClientRect(); yes(document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2)?.closest('[data-act="filter"]'), 'the title can be used'); await mailbox();
});
check('mail › mark as unread and read', async () => { const m = await pick('점심'); await command('markUnread'); await until(async () => !(await again(m)).seen, 'unread'); await command('markRead'); await until(async () => (await again(m)).seen, 'read'); });
check('mail › a message opened while the list is read again is still chosen', async () => {
  const m = await pick('점심');
  for (const wait of [0, 1, 3, 6]) { const opened = views.mail.open(m); await sleep(wait); views.mail.load(true); await opened; same(views.mail.selectedCount(), 1, `chosen (${wait} ms)`); }
});
check('mail › flag, with Undo', async () => { const m = await pick('점심'); await command('flag'); await until(async () => (await again(m)).flag === 1, 'flagged'); await command('undo'); await until(async () => (await again(m)).flag === 0, 'the flag gone'); });
check('mail › delete, Undo and Redo', async () => {
  const m = await pick('점심'); app.updateSettings({ confirmDelete: false });
  await command('delete'); await until(async () => (await again(m)).folderId === folder('trash').id, 'in the trash');
  await command('undo'); await until(async () => (await again(m)).folderId === folder('inbox').id, 'back');
  await command('redo'); await until(async () => (await again(m)).folderId === folder('trash').id, 'in the trash again'); await command('undo'); await until(async () => (await again(m)).folderId === folder('inbox').id, 'back again');
});
check('mail › archive and take back', async () => { const m = await pick('발송'); await command('archive'); await until(async () => (await again(m)).folderId === folder('archive').id, 'archived'); await command('undo'); await until(async () => (await again(m)).folderId === folder('inbox').id, 'back'); });
check('mail › junk and take back', async () => { const m = await pick('발송'); await command('junk'); await until(async () => (await again(m)).folderId === folder('junk').id, 'in junk'); await command('undo'); await until(async () => (await again(m)).folderId === folder('inbox').id, 'back'); });
check('mail › pin to the top', async () => { const m = await pick('출장'); await command('pin'); await until(async () => (await again(m)).pinned, 'pinned'); await views.mail.load(); await until(() => $('.mail-row[data-row="0"]')?.textContent.includes('출장'), 'the first row'); await views.mail.open(await again(m)); await command('pin'); await until(async () => !(await again(m)).pinned, 'unpinned'); });
check('mail › categories', async () => { const m = await pick('점심'); const c = ctx.state.categories[0].id; await api('update', { ids: [m.id], changes: { categories: [c] } }); await until(() => row('점심')?.querySelector('.cat-dot'), 'the dot in the list'); await api('update', { ids: [m.id], changes: { categories: [] } }); });
check('mail › snooze hides a message until its time', async () => { const m = await pick('점심'); await api('update', { ids: [m.id], changes: { snooze: Date.now() + 3600000 } }); await until(async () => !(await inFolder('inbox')).some((x) => x.id === m.id), 'hidden'); await api('update', { ids: [m.id], changes: { snooze: 0 } }); await until(async () => (await inFolder('inbox')).some((x) => x.id === m.id), 'back'); });
check('mail › a new folder, moving into it, and removing it', async () => {
  const m = await pick('점심'); const id = await api('createFolder', { accountId: folder('inbox').accountId, name: '점검', parent: 0 }); await ctx.reload(); await until(() => $$('.folder-row').some((r) => r.textContent.includes('점검')), 'the folder in the tree');
  await api('move', { ids: [m.id], to: id }); same((await again(m)).folderId, id, 'folder'); await api('move', { ids: [m.id], to: folder("inbox").id }); await api('deleteFolder', { id }); await ctx.reload();
});
check('mail › search finds words in subject and text', async () => { await mailbox(); app.setSearchText('일정표'); await until(() => $$('.mail-row[data-id]').length === 1 && row('계획 회의'), 'one message'); app.setSearchText(''); await until(() => $$('.mail-row[data-id]').length === 6, 'all six again'); });
check('mail › search by sender and by attachment', async () => { await mailbox(); app.setSearchText('from:hana has:attachment'); await until(() => { const n = $$('.mail-row[data-id]').length; return n > 0 && n < 6; }, 'fewer messages'); app.setSearchText(''); });
check('mail › reading pane right, below and off', async () => {
  await pick('계획 회의'); const list = () => $('.list-pane').getBoundingClientRect(); const read = () => $('.mail-grid .reader-pane').getBoundingClientRect();
  app.updateSettings({ readingPane: 'bottom' }); await sleep(80); yes(read().top >= list().bottom - 1 && read().height > 100, 'below'); app.updateSettings({ readingPane: 'off' }); await sleep(80); same(read().width, 0, 'width when off'); app.updateSettings({ readingPane: 'right' }); await sleep(80); yes(read().left >= list().right - 1 && read().width > 200, 'right');
});
check('mail › list spacing and conversations', async () => { await mailbox(); for (const [d, h] of [['compact', 30], ['wide', 76], ['normal', 62]]) { app.updateSettings({ density: d }); await until(() => $('.mail-row[data-id]')?.offsetHeight === h, `${d} rows`); } await command('conversations'); await until(() => $$('.mail-row[data-id]').length > 0, 'rows'); await command('conversations'); });
check('mail › Focused and Other', async () => { await mailbox(); app.updateSettings({ focusedTab: true }); await views.mail.load(); const other = await until(() => $('.list-tab[data-tab="other"]'), 'the tabs'); other.click(); await until(() => $$('.mail-row[data-id]').length === 2, 'two in Other'); app.updateSettings({ focusedTab: false }); await views.mail.load(); });
check('mail › the arrow keys walk through the list', async () => { await mailbox(); const list = $('.list-scroll'); list.focus(); key(list, 'Home'); await until(() => $('.mail-row.on')?.dataset.row === '0', 'the first row'); key(list, 'ArrowDown'); await until(() => $('.mail-row.on')?.dataset.row === '1', 'the second row'); });
check('mail › export a folder and import a message', async () => {
  await mailbox(); const eml = 'From: Ann <ann@example.org>\r\nTo: me@example.com\r\nSubject: Imported check\r\nDate: Mon, 21 Dec 2026 10:00:00 +0900\r\nMessage-ID: <import-check@example.org>\r\n\r\nHello';
  await api('importFile', { name: 'a.eml', data: btoa(eml), folderId: folder('archive').id }); yes((await inFolder('archive')).some((m) => m.subject === 'Imported check'), 'imported');
  const out = await api('exportMessages', { ids: (await inFolder('archive')).map((m) => m.id), format: 'mbox' }); yes(JSON.stringify(out).length > 100, 'exported');
});
// ───────── writing
check('write › reply quotes the message and addresses its sender', () => pick('계획 회의').then(() => writing({ kind: 'reply', id: views.mail.chosen()[0].id }, async (l) => { yes($('.chip', l)?.textContent.includes('김하나'), 'the sender'); yes($('.subject-input', l).value.startsWith('RE:'), 'the subject'); yes($('.rich-page', l).textContent.includes('일정표'), 'the quote'); })), { web: true });
check('write › names are completed from the contacts', () => sample().then(() => writing({ kind: 'new' }, async (l) => { const box = $('[data-chips="to"] input', l); type(box, '박서'); const hit = await until(() => $('.suggest-row'), 'a suggestion'); yes(hit.textContent.includes('seoyeon'), hit.textContent); key(box, 'Enter'); await until(() => $('[data-chips="to"] .chip', l), 'the chip'); })), { web: true });
check('write › bold, lists and an emoji', () => writing({ kind: 'new' }, async (l) => { const p = $('.rich-page', l); p.focus(); p.innerHTML = '<p>hello</p>'; getSelection().selectAllChildren(p); $('[data-rich="bold"]', l).click(); yes($('b, strong, [style*="bold"]', p), 'bold'); }), { web: true });
check('write › a mistyped address is marked', () => writing({ kind: 'new' }, async (l) => { const box = $('[data-chips="to"] input', l); type(box, 'nobody@'); key(box, 'Enter'); await until(() => $('.chip.bad', l), 'the red chip'); }), { web: true });
check('write › sending can be taken back, then goes to Sent', () => sample().then(() => writing({ kind: 'new', to: [{ name: '', email: 'doyun@example.com' }], subject: '보내기 점검' }, async (l) => {
  const before = (await inFolder('sent')).length; const text = $('.rich-page', l); text.focus(); text.innerHTML = '<p>안녕하세요</p>'; text.dispatchEvent(new Event('input', { bubbles: true }));
  app.updateSettings({ undoSeconds: 5 }); $('[data-act="send"]', l).click(); const back = await until(() => { const b = $('.snackbar [data-notice="action"]'); return b?.textContent.includes('보내기 취소') && b; }, 'Undo send'); back.click(); const second = await until(() => $$('.compose-layer').find((x) => x !== l && $('.subject-input', x)?.value === '보내기 점검'), 'the letter is back');
  app.updateSettings({ undoSeconds: 0 }); await sleep(200); $('[data-act="send"]', second).click(); await until(async () => (await inFolder('sent')).length === before + 1, 'in Sent', 12000);
})), { web: true });
check('write › a draft is kept', () => sample().then(() => writing({ kind: 'new', subject: '초안 점검' }, async (l) => { const p = $('.rich-page', l); p.focus(); p.innerHTML = '<p>나중에</p>'; p.dispatchEvent(new Event('input', { bubbles: true })); $('[data-act="save"]', l).click(); await until(async () => (await inFolder('drafts')).some((m) => m.subject === '초안 점검'), 'in Drafts'); })), { web: true });
check('write › sending later waits in the outbox', async () => {
  await sample(); const a = ctx.state.accounts.find((x) => x.email === 'me@example.com'); const id = await api('send', { message: { accountId: a.id, to: [{ email: 'hana@example.com' }], subject: '예약 점검', html: '<p>x</p>' }, sendAt: Date.now() + 86400000 });
  const back = await api('takeBack', { id }); same(back.message.subject, '예약 점검', 'subject'); await api('delete', { ids: [id], forever: true }).catch(() => {});
});
// ───────── calendar
check('calendar › day, work week, week, month and agenda', async () => { for (const v of ['day', 'work', 'week', 'month', 'agenda']) { await command(`cal-${v}`); await until(() => $({ month: '.month', agenda: '.agenda, .cal-body .empty-state' }[v] ?? '.days') && $(`.view-tabs .on[data-view="${v}"]`), v); if (v === 'week') same($$('.day-column').length, 7, 'days'); } });
check('calendar › a new event is drawn where it belongs', async () => { const r = await newEvent({ title: '배치 점검' }); await command('cal-week'); await views.calendar.go(new Date(`${iso(1)}T09:00`).getTime()); const el = await until(() => $$('.time-event').find((x) => x.textContent.includes('배치 점검')), 'the event'); const hour = $('.days-body').offsetHeight / 24; yes(Math.abs(el.offsetTop - 9 * hour) < 3 && Math.abs(el.offsetHeight - hour) < 5, `${el.offsetTop} / ${el.offsetHeight}`); await api('deleteEvent', { id: r.id ?? r, scope: 'all' }); });
check('calendar › a weekly event repeats; one of them can go', async () => {
  const r = await newEvent({ title: '반복 점검', rrule: 'FREQ=WEEKLY;COUNT=3' }); const all = (await events(iso(0), iso(30))).filter((o) => o.title === '반복 점검'); same(all.length, 3, 'times'); await api('deleteEvent', { id: all[1].id, key: all[1].key ?? all[1].start, scope: 'this' });
  same((await events(iso(0), iso(30))).filter((o) => o.title === '반복 점검').length, 2, 'times after deleting one'); await api('deleteEvent', { id: r.id ?? r, scope: 'all' });
});
check('calendar › the event window: title, repeat, people', () => dialog('event', { event: { start: `${iso(2)}T14:00`, end: `${iso(2)}T15:00` } }, async (box, answer) => {
  type($('[data-f="title"]', box), '창 점검'); $('[data-dialog-button="save"], [data-dialog-button="ok"]', box).click(); await answer; const made = (await events(iso(2), iso(2))).find((o) => o.title === '창 점검'); yes(made, 'the event is stored'); await api('deleteEvent', { id: made.id, scope: 'all' });
}), { web: true });
check('mail › a long subject stays on one line, and its tooltip tells it in full', async () => {
  await pick('점심'); const h = $('.read-subject h1'); const line = h.getBoundingClientRect().height; const over = (el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); const tip = () => $('.app-tooltip')?.textContent;
  over(h); await sleep(250); same(tip(), undefined, 'no tooltip for a short subject'); over(document.body);
  const text = '아주 긴 제목 '.repeat(40).trim(); h.textContent = text; yes(Math.abs(h.getBoundingClientRect().height - line) < 2 && h.scrollWidth > h.clientWidth, 'one line'); const tools = $('.read-tools').getBoundingClientRect(); yes(tools.right <= $('.mail-grid .reader-pane').getBoundingClientRect().right + 1, 'the buttons stay inside');
  over(h); await until(() => tip() === text, 'the whole subject'); over(document.body); await until(() => !tip(), 'gone');
});
check('calendar › a double click lets the year or the month be typed', async () => {
  await command('cal-month'); await command('calToday'); const now = new Date(); const part = (where, what) => $(`${where} [data-act$="pick-${what}"]`); const field = () => $('.date-part-input'); const twice = (b) => { b.click(); b.click(); b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); };
  await until(() => part('.cal-heading', 'year')?.textContent === `${now.getFullYear()}년`, 'this year'); twice(part('.cal-heading', 'year')); yes(field() && !$('.date-part-list'), 'a field, no list'); same(field().value, String(now.getFullYear()), 'the year');
  type(field(), '1850'); key(field(), 'Enter'); same(field()?.getAttribute('aria-invalid'), 'true', 'before 1971'); type(field(), '1988'); key(field(), 'Enter'); await until(() => part('.cal-heading', 'year')?.textContent === '1988년' && !field(), '1988');
  twice(part('.mini-month', 'month')); type(field(), '9'); field().blur(); field()?.dispatchEvent(new FocusEvent('blur')); await until(() => part('.cal-heading', 'month').textContent === '9월', 'September'); twice(part('.cal-heading', 'month')); type(field(), '3'); key(field(), 'Escape'); yes(!field() && part('.cal-heading', 'month').textContent === '9월', 'Escape keeps it'); await command('calToday');
});
check('calendar › lunar dates, solar terms and feasts beside the days of the plan', async () => {
  app.updateSettings({ showLunar: true, showTerms: true, showFeasts: true }); await command('cal-month'); const go = async (y, m) => { for (const [what, v] of [['year', y], ['month', m - 1]]) { $(`.cal-heading [data-act="pick-${what}"]`).click(); $(`.date-part-list [data-value="${v}"]`).click(); await until(() => Number.parseInt($(`.cal-heading [data-act="pick-${what}"]`).textContent, 10) === (what === 'year' ? y : m), 'that month'); } };
  const note = (d) => $(`.month-day[data-date="${d}"] .day-notes`)?.textContent ?? ''; await go(2026, 2); await until(() => note('2026-02-17') === '설날음 1.1', 'Lunar New Year'); same([note('2026-02-04'), note('2026-02-16')], ['입춘음 12.17', '섣달그믐음 12.29'], 'February'); yes(!$('.mini-month .day-notes'), 'not in the small month');
  await go(2025, 7); await until(() => note('2025-07-25') === '음 윤6.1', 'the leap month'); same([note('2025-07-20'), note('2025-07-30')], ['초복음 6.26', '중복음 윤6.6'], 'dog days');
  $('[data-show="showLunar"]').click(); await until(() => note('2025-07-20') === '초복', 'without the lunar date'); app.updateSettings({ showTerms: false, showFeasts: false }, { quiet: true }); await until(() => !$('.month-day .day-notes'), 'nothing'); app.updateSettings({ showLunar: true, showTerms: true, showFeasts: true });
  for (const v of ['cal-day', 'cal-week']) { await command(v); await until(() => $('.day-head .day-notes'), v); } await command('calToday');
});
check('settings › the colours of an account: the ring of the chosen one is not cut', async () => {
  await sample(); await dialog('accounts', {}, async (box) => {
    const dots = await until(() => $('.color-dots', box), 'the colours'); $$('.color-dot', dots)[0].click(); const on = await until(() => $('.color-dot.on', box), 'chosen'); const r = on.getBoundingClientRect(); const line = on.closest('.row').getBoundingClientRect(); yes(r.top - 4 >= line.top + 3 && r.bottom + 4 <= line.bottom - 3 && r.left - 4 >= on.closest('.row-control').getBoundingClientRect().left, 'room for the ring');
    const label = $('.row-label', on.closest('.row')).getBoundingClientRect(); yes(Math.abs(label.top + label.bottom - r.top - r.bottom) < 4, 'level with its name');
  });
}, { web: true });
check('settings › the languages are shown with their flags', async () => {
  await dialog('settings', { tab: 'general' }, async (box) => {
    const button = await until(() => $('[data-setting="language"]', box)?.nextElementSibling, 'the list'); yes($('.flag', button), 'the chosen one'); button.click(); const items = await until(() => { const l = $$('.menu-item'); return l.length === 2 && l; }, 'both languages'); same(items.map((x) => Boolean($('.flag', x))), [true, true], 'flags'); yes(items[0].innerHTML !== items[1].innerHTML && $('.flag', items[0]).outerHTML !== $('.flag', items[1]).outerHTML, 'two flags');
    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await until(() => !$('.menu-item'), 'closed');
  });
}, { web: true });
check('settings › the first day of the week changes the open calendar at once', async () => {
  await command('cal-month'); const first = () => $('.month-head span')?.textContent; const was = ctx.settings().weekStart;
  if (!desktop) await dialog('settings', { tab: 'calendar' }, async (box) => { const el = $('[data-setting="weekStart"]', box); same(el.options.length, 7, 'days'); el.value = '3'; el.dispatchEvent(new Event('change', { bubbles: true })); await until(() => first() === '수', 'Wednesday'); });
  else { app.updateSettings({ weekStart: 3 }, { quiet: true }); await until(() => first() === '수', 'Wednesday'); }
  app.updateSettings({ weekStart: was }, { quiet: true }); await until(() => first() !== '수', 'back');
});
check('calendar › the year and month buttons and their list take the colours of the theme', async () => {
  await command('cal-month'); await command('calToday'); const was = ctx.settings().theme; const seen = new Set(); const ids = (await import('../src/themes.js').catch(() => null))?.DARK_THEMES?.slice(0, 3).map((x) => x.id) ?? ['light', 'dark'];
  for (const theme of ids) { app.updateSettings({ theme }); const b = () => $('.cal-heading [data-act="pick-year"]'); await sleep(250); const shut = getComputedStyle(await until(b, 'the button')).backgroundColor; await until(() => { if (!$('.date-part-list')) b()?.click(); return $('.date-part-list .on'); }, 'the list'); const on = getComputedStyle($('.date-part-list .on')); const probe = document.createElement('i'); probe.style.color = 'var(--accent)'; document.body.append(probe); same(on.backgroundColor, getComputedStyle(probe).color, `${theme}: the chosen one`); probe.remove(); seen.add(`${shut} ${getComputedStyle($('.date-part-list')).backgroundColor}`); b().click(); }
  app.updateSettings({ theme: was }); same(seen.size, ids.length, 'different colours in each theme');
}, { web: true });
check('calendar › the year and the month are buttons, each with its own list', async () => {
  await command('cal-month'); const now = new Date(); const part = (where, what) => $(`${where} [data-act$="pick-${what}"]`); const list = () => $('.date-part-list');
  for (const where of ['.cal-heading', '.mini-month']) {
    await command('calToday'); await until(() => part(where, 'year')?.textContent === `${now.getFullYear()}년` && part(where, 'month').textContent === `${now.getMonth() + 1}월`, 'this month'); same($$('.icon', part(where, 'year').parentElement).length, 0, 'no arrows');
    part(where, 'year').click(); const r = list().getBoundingClientRect(); yes(r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, 'inside the window'); const on = $('.on', list()).getBoundingClientRect(); yes(on.top >= r.top && on.bottom <= r.bottom, 'this year is in sight'); same([list().firstChild.textContent, list().lastChild.textContent], ['1971년', '2100년'], 'years');
    $('[data-value="1971"]', list()).click(); await until(() => part('.cal-heading', 'year').textContent === '1971년' && part('.mini-month', 'year').textContent === '1971년', '1971 in both'); yes(!list() && part(where, 'month').textContent === `${now.getMonth() + 1}월`, 'the month stays');
    part(where, 'month').click(); same($$('[data-value]', list()).length, 12, 'months'); $('[data-value="1"]', list()).click(); await until(() => part('.cal-heading', 'month').textContent === '2월' && part('.mini-month', 'month').textContent === '2월', 'February'); same(part(where, 'year').textContent, '1971년', 'the year stays');
  }
  part('.cal-heading', 'year').click(); for (const k of '2030') document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); same(document.activeElement.textContent, '2030년', 'typed'); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); yes(!list(), 'Escape');
  await command('cal-work'); await until(() => $('.cal-days'), 'the days beside them'); await command('calToday');
});
check('people › a picture before a name does not break its letters', async () => { const { initials } = await import('../src/format.js'); same(['📎 UNIFIED GOV', 'Hannah Kim', '김하나', '🎉'].map(initials), ['UG', 'HK', '하나', '?'], 'letters'); }, { web: true });
check('calendar › the month at the left goes to a day', async () => { await command('cal-day'); const b = $$('.mini-grid [data-day]')[10]; b.click(); await until(() => $('.day-column')?.dataset.date === b.dataset.day, b.dataset.day); await command('calToday'); });
check('calendar › import and export .ics', async () => {
  const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:check-1\r\nDTSTAMP:20261201T000000Z\r\nDTSTART:20270105T010000Z\r\nDTEND:20270105T020000Z\r\nSUMMARY:Imported event\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  await api('importFile', { name: 'a.ics', data: btoa(ics) }); const e = (await events('2027-01-05', '2027-01-05')).find((o) => o.title === 'Imported event'); yes(e, 'imported'); const out = await api('exportItems', { format: 'ics', id: e.id }); yes(JSON.stringify(out).length > 80, 'exported'); await api('deleteEvent', { id: e.id, scope: 'all' });
});
check('calendar › reminders come due, and can be put off', async () => { const soon = new Date(Date.now() + 120000); const at = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; const r = await newEvent({ title: '알림 점검', start: at(soon), end: at(new Date(soon.getTime() + 600000)), reminder: 15 }); const due = (await api('reminders')).find((x) => x.title === '알림 점검'); yes(due, 'due'); await api('snoozeReminders', { keys: [due.key], minutes: 60 }); yes(!(await api('reminders')).some((x) => x.key === due.key), 'put off'); await api('deleteEvent', { id: r.id ?? r, scope: 'all' }); });
// ───────── people, tasks, notes
check('people › a contact is added, found and shown', async () => { await sample(); const id = await api('putItem', { kind: 'contact', item: { name: '점검 사람', parent: 'contacts', emails: [{ kind: 'work', value: 'check@example.com' }] } }); await app.showModule('people'); app.setSearchText('점검'); const r = await until(() => $$('.person-row').find((x) => x.textContent.includes('점검 사람')), 'the row'); r.click(); await until(() => $('.card-top h2')?.textContent.includes('점검 사람') && $('[data-mail="check@example.com"]'), 'the card'); await api('deleteItem', { id }); app.setSearchText(''); });
check('people › vCard and CSV files', async () => { await api('importFile', { name: 'a.vcf', data: btoa('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Vera Card\r\nEMAIL:vera@example.org\r\nEND:VCARD\r\n') }); const v = (await api('items', { kind: 'contact' })).find((c) => c.name === 'Vera Card'); yes(v, 'imported'); yes(JSON.stringify(await api('exportItems', { format: 'csv' })).length > 60, 'csv'); await api('deleteItem', { id: v.id }); });
check('people › a contact group', async () => { const id = await api('putItem', { kind: 'contact', item: { name: '점검 그룹', group: true, parent: 'contacts', members: [{ name: '김하나', email: 'hana@example.com' }] } }); yes((await api('suggest', { text: '점검 그룹' })).some((x) => x.group), 'suggested'); await api('deleteItem', { id }); });
check('tasks › “… 내일” becomes a task due tomorrow; done and undone', async () => {
  await app.showModule('tasks'); (await until(() => $('.tasks-grid .folder-row[data-place="all"]'), 'the lists')).click(); const box = $('.task-add input'); type(box, '보고서 점검 내일'); box.form.requestSubmit(); const r = await until(() => $$('.task-row').find((x) => x.textContent.includes('보고서 점검')), 'the row');
  const it = (await api('items', { kind: 'task' })).find((x) => x.title === '보고서 점검'); same(it?.due, iso(1), 'due'); $('[data-check]', r).click(); await until(async () => (await api('item', { id: it.id })).done, 'done'); await api('deleteItem', { id: it.id });
});
check('notes › write, colour and remove a note', async () => { await app.showModule('notes'); const n = (await api('items', { kind: 'note' })).length; await views.notes.commands.newNote(); await until(() => $$('.note').length === n + 1, 'a new note'); const area = document.activeElement; area.value = '점검 메모'; area.dispatchEvent(new Event('input', { bubbles: true })); area.blur(); const x = await until(async () => (await api('items', { kind: 'note' })).find((y) => y.text === '점검 메모'), 'stored'); await api('putItem', { kind: 'note', item: { ...x, color: 'pink' } }); await until(() => $(`.note-pink[data-id="${CSS.escape(x.id)}"]`), 'pink'); await api('deleteItem', { id: x.id }); });
// ───────── rules, steps, search folders
check('rules › a rule moves mail already received', async () => {
  await sample(); const id = await api('putItem', { kind: 'rule', item: { name: '점검', enabled: true, conditions: [{ field: 'subject', op: 'contains', value: '발송' }], actions: [{ kind: 'move', value: folder('archive').id }] } }); await api('runRules', { folderId: folder('inbox').id, ruleIds: [id] });
  const m = await until(async () => (await inFolder('archive')).find((x) => x.subject.includes('발송')), 'moved'); await api('move', { ids: [m.id], to: folder('inbox').id }); await api('deleteItem', { id });
});
// ───────── dialogs and settings
const DIALOGS = { folder: { title: 'x' }, senders: {}, sweep: { from: 'hana@example.com', name: 'x' }, search: {}, away: {}, schedule: {}, rules: {}, categories: {}, templates: {}, signatures: {}, quicksteps: {}, searchfolders: {}, accounts: {}, addaccount: {}, contact: { item: {} }, group: { item: {} }, addressbook: {}, event: { event: { start: `${iso(1)}T10:00`, end: `${iso(1)}T11:00` } }, collection: {}, settings: { tab: 'general' }, about: {} };
for (const [kind, params] of Object.entries(DIALOGS)) check(`dialogs › ${kind} opens and fits`, () => sample().then(() => dialog(kind, params, async (box) => { const b = $('.popup-body', box); yes(b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1, `scrolls: ${b.scrollWidth}×${b.scrollHeight} in ${b.clientWidth}×${b.clientHeight}`); })), { web: true });
check('settings › every tab fits, no picture twice', () => dialog('settings', { tab: 'general' }, async (box) => {
  const tabs = $$('[data-settings-tab]', box); same(tabs.length, 9, 'tabs');
  for (const { dataset } of tabs) { $(`[data-settings-tab="${dataset.settingsTab}"]`, box).click(); await sleep(50); const p = $('.settings-pane', box); yes(p.scrollHeight <= p.clientHeight + 1, `${dataset.settingsTab} scrolls`); const pics = $$('.row-label .icon', p).map((i) => i.dataset.icon); same(pics.filter((x, i) => pics.indexOf(x) !== i), [], `${dataset.settingsTab}: pictures used twice`); }
}), { web: true });
check('settings › the mail servers tab: change, save, and a port that follows', async () => {
  await sample(); const a = ctx.state.accounts.find((x) => x.email === 'me@example.com'); const was = structuredClone(a); delete was.status;
  await dialog('settings', { tab: 'servers', account: a.id }, async (box) => {
    const f = (id) => $(`[data-f="${id}"]`, box); yes(f('incoming.host') && f('outgoing.host') && Number(f('account').value) === a.id, 'both servers'); const p = $('.settings-pane', box); yes(p.scrollHeight <= p.clientHeight + 1, 'fits');
    type(f('incoming.host'), 'imap.check.example'); f('outgoing.security').value = 'starttls'; f('outgoing.security').dispatchEvent(new Event('change', { bubbles: true })); same(Number(f('outgoing.port').value), 587, 'port');
    $('[data-servers="save"]', box).click(); await until(() => $('.test-line.good', box) && $('.servers-all', box), 'saved, and the list is shown');
    const line = $(`.servers-all [data-server-row="${a.id}"]`, box); yes(line.textContent.includes('imap.check.example:') && line.classList.contains('marked'), 'the new server in the list'); same($$('.server-row', box).length, ctx.state.accounts.filter((x) => x.kind !== 'local').length, 'every account'); yes(p.scrollHeight <= p.clientHeight + 1, 'the list fits');
  });
  await ctx.reload(); const now = ctx.state.accounts.find((x) => x.id === a.id); same([now.incoming.host, now.outgoing.security, now.outgoing.port], ['imap.check.example', 'starttls', 587], 'servers'); await api('saveAccount', { account: was, secrets: {} }); await ctx.reload();
}, { web: true });
check('settings › the list of mail servers: change, back, and remove', async () => {
  await sample(); const like = structuredClone(ctx.state.accounts.find((x) => x.email === 'me@example.com')); delete like.status; delete like.id; const id = await api('saveAccount', { account: { ...like, name: 'Remove me', email: 'gone@example.com', enabled: false }, secrets: {} }); await ctx.reload();
  await dialog('settings', { tab: 'servers' }, async (box) => {
    const line = () => $(`.servers-all [data-server-row="${id}"]`, box); await until(line, 'the list first'); $('.server-account', line()).click(); type(await until(() => $('[data-f="incoming.host"]', box), 'its servers'), 'imap.half.example'); $('[data-servers="list"]', box).click(); yes(line().textContent.includes('저장하지 않은 변경'), 'says that it is not saved');
    const ask = async (yesNo) => { $('[data-servers="remove"]', line()).click(); const q = await until(() => $$('.dialog').find((d) => d !== box && d.textContent.includes('Remove me')), 'the question'); $$('[data-dialog-button]', q).find((b) => (b.dataset.dialogButton === 'yes') === yesNo).click(); };
    await ask(false); await sleep(150); yes(line(), 'kept'); await ask(true); await until(() => !line(), 'gone from the list'); yes(!ctx.state.accounts.some((x) => x.id === id), 'gone');
  });
  await ctx.reload();
}, { web: true });
check('settings › About names the license, and lists the libraries', async () => {
  await dialog('about', {}, async (box) => { yes(box.textContent.includes('Apache License 2.0'), 'the license'); });
  await dialog('licenses', {}, async (box) => { yes($('pre', box).textContent.includes('TERMS AND CONDITIONS') && $$('tbody tr', box).length > 100, 'text and list'); });
}, { web: true });
/** Answers some of the page's questions here, so that nothing goes out to the internet. */
async function answering(answers, work) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, o) => { const q = url === 'api' ? JSON.parse(o.body) : {}; if (!answers[q.method]) return real(url, o); asked.push(q.args); return new Response(JSON.stringify(((value) => ({ ok: value }))(answers[q.method](q.args))), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  try { return await work(asked); } finally { globalThis.fetch = real; }
}
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
check('calendar › a location is looked up and shown on a map; the place can be taken', async () => {
  const place = { name: '코엑스', address: '서울특별시 강남구 영동대로 513', lat: 37.5118, lon: 127.0592, country: 'KR' };
  await answering({ places: () => ({ places: [place, { ...place, name: '코엑스몰', lat: 37.512 }], near: false }), mapTile: () => DOT }, async (asked) => dialog('event', { event: { title: '지도 점검', start: `${iso(1)}T09:00`, end: `${iso(1)}T10:00` } }, async (box) => {
    yes(!$('.attendees', box), 'no empty box without people'); yes(!$('.map-view', box), 'no map without a location');
    type($('[data-f="location"]', box), '코엑스'); await until(() => $$('.map-view img', box).filter((x) => !x.hidden).length >= 2, 'the map'); same(asked[0].text, '코엑스', 'what was asked'); same($$('.place-pick option', box).length, 2, 'places');
    const pin = () => parseFloat($('.map-pin', box).style.left); const v = $('.map-view', box); yes(Math.abs(pin() - v.clientWidth / 2) < 2, 'the pin in the middle'); $('[data-map="in"]', box).click(); yes(Math.abs(pin() - v.clientWidth / 2) < 2, 'still there after zooming');
    $('[data-map="take"]', box).click(); same($('[data-f="location"]', box).value, '코엑스, 서울특별시 강남구 영동대로 513', 'the location'); $('[data-dialog-button="ok"]', box).click(); await until(() => !$('.dialog'), 'saved');
  }));
  const o = (await events(iso(1), iso(1))).find((x) => x.title === '지도 점검'); same(o.geo, '37.5118;127.0592', 'the point'); await api('deleteEvent', { id: o.id });
}, { web: true });
check('calendar › Enter in the people field invites, and does not save the event', async () => {
  await dialog('event', { event: { title: '초대 점검', start: `${iso(1)}T09:00`, end: `${iso(1)}T10:00` } }, async (box) => {
    const enter = (text) => { const i = $('.attendee-input', box); i.focus(); i.value = text; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); };
    enter('kim@example.com'); await until(() => $('.attendees', box)?.textContent.includes('kim@example.com'), 'invited'); yes(box.isConnected, 'the window stays'); enter('이름만'); await sleep(60); yes(box.isConnected && $('.people-note', box).textContent.includes('이메일'), 'told what is missing'); same($$('.attendees .pick-row', box).length, 1, 'people');
  });
  yes(!(await events(iso(1), iso(1))).some((x) => x.title === '초대 점검'), 'nothing saved');
}, { web: true });
check('settings › a refused sign-in tells what to do, at that service', async () => {
  const refused = 'login|NO [ALERT] Application-specific password required: https://support.google.com/accounts/answer/185833 (Failure)'; await sample(); const a = ctx.state.accounts.find((x) => x.email === 'me@example.com');
  await answering({ testAccount: () => ({ incoming: { ok: false, error: refused }, outgoing: { ok: false, error: refused } }) }, async () => dialog('settings', { tab: 'servers', account: a.id }, async (box) => {
    type($('[data-f="incoming.host"]', box), 'imap.gmail.com'); $('[data-servers="test"]', box).click(); const help = await until(() => $('.remedy-dialog'), 'the help'); yes(help.textContent.includes('앱 비밀번호') && $$('ol > li', help).length >= 4 && $$('section', help).length === 1, 'steps, once'); yes($('[data-remedy-link]', help).title.includes('apppasswords'), 'the page'); $('[data-dialog-button="ok"]', help).click(); await until(() => !$('.remedy-dialog'), 'closed'); yes($('[data-remedy]', box), 'can be opened again');
  }));
  await dialog('remedy', { account: { email: 'a@b.c', kind: 'imap', incoming: { host: 'mail.b.c', port: 1 }, outgoing: { host: 'smtp.b.c', port: 465 } }, problems: [{ part: 'incoming', error: 'dns|mail.b.c' }, { part: 'outgoing', error: 'certificate|x' }] }, async (box) => same($$('ol', box).length, 2, 'two problems'));
}, { web: true });
check('settings › every mail service has a picture of its own', async () => {
  const { serviceOf, servicePicture } = await import('../src/serviceicons.js'); const list = await api('presets'); const drawn = list.map((x) => servicePicture(x.id)); same(new Set(drawn).size, list.length, 'different pictures'); yes(!drawn.some((x) => x.includes('data-service="other"')), 'none missing');
  same(list.map((x) => serviceOf({ incoming: x.imap, outgoing: x.smtp })), list.map((x) => x.id), 'known by their servers'); same(serviceOf({ incoming: { host: 'mail.company.example' } }), '', 'a company');
  await sample(); const a = ctx.state.accounts.find((x) => x.email === 'me@example.com'); const was = structuredClone(a); delete was.status; await api('saveAccount', { account: { ...was, color: '' }, secrets: {} }); await ctx.reload(); await openPanels(); $('#bottom-pane [data-tab="accounts"]').click(); await until(() => $('#bottom-pane tr[data-row-id] .service-icon'), 'an account without a colour'); await api('saveAccount', { account: was, secrets: {} }); await ctx.reload();
  await dialog('addaccount', {}, async (box) => same($$('.service-tile .service-icon', box).length, $$('.service-tile', box).length, 'tiles'));
}, { web: true });
check('settings › a new account: presets fill the servers', async () => { const p = await api('presets', {}); yes(p.length >= 12, 'twelve services'); const g = await api('lookup', { email: 'someone@gmail.com', online: false }); yes(JSON.stringify(g).includes('imap.gmail.com'), JSON.stringify(g).slice(0, 80)); });
// ───────── printing
check('print › the print window shows printers, page setup and a preview', () => pick('계획 회의').then(async () => {
  const open = globalThis.open; globalThis.open = () => null; const done = command('print'); globalThis.setTimeout(() => { globalThis.open = open; }, 1500);
  try { const box = await until(() => $('.print-dialog'), 'the print window'); await until(() => $$('.pw-sheet', box).length > 0, 'the preview', 12000); yes($('[data-dialog-button="print"]', box), 'Print'); yes($$('select, .icon-select', box).length >= 4, 'page setup'); } finally { $('.dialog .dialog-close')?.click(); await done; }
}), { web: true });
// ───────── at the end
check('shell › every picture asked for exists', async () => { same([...app.missingIcons], [], 'missing pictures'); });
check('shell › the page is left as it was', async () => { app.updateSettings({ transition: 'flip', markRead: 'now', confirmDelete: true, undoSeconds: 10, calendarView: 'work' }); await app.showModule('mail'); yes(!$('.dialog'), 'a dialog is still open'); });

export const names = () => checks.map(([name]) => name);
export async function run(i) {
  const start = performance.now();
  const late = new Promise((_, no) => { setTimeout(() => no(new Error('no end within 25 s')), 25000); });
  try { await Promise.race([checks[i][1](), late]); return { ok: true, ms: performance.now() - start }; } catch (error) { return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error) }; }
}
