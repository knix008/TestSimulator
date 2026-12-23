// The scenes of the user's guide pictures (`cargo xtask shots`): names() and run(i). A scene that
// answers with a rectangle is cut to it; otherwise the whole window is taken.
const app = globalThis.__mymailbox;
const { api, ctx, views } = app;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const $ = (s) => document.querySelector(s);
const ko = document.documentElement.lang !== 'en' && app.ctx.settings().language === 'ko';
const L = (a, b) => (ko ? a : b);
async function until(test) { for (let i = 0; i < 150; i += 1) { const v = await test(); if (v) return v; await sleep(50); } throw new Error('the scene did not appear'); }
const around = (el, room = 0) => { const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left - room), y: Math.max(0, r.top - room), width: r.width + 2 * room, height: r.height + 2 * room }; };
const closeAll = async () => { for (const b of [...document.querySelectorAll('.dialog .dialog-close')].reverse()) b.click(); document.querySelectorAll('.compose-layer').forEach((x) => x.remove()); $('.snackbar')?.remove(); await sleep(80); };
/** The sample mailbox in the language of the pictures (the one of the other language goes). */
async function sample() {
  const inbox = (await api('messages', { view: 'inbox', limit: 50 })).messages;
  if (inbox.some((m) => m.subject.includes(L('회의 자료', 'plan')))) return;
  for (const a of ctx.state.accounts.filter((x) => x.kind !== 'local')) await api('deleteAccount', { id: a.id });
  for (const kind of ['contact', 'task', 'note', 'rule']) for (const x of await api('items', { kind })) await api('deleteItem', { id: x.id }).catch(() => {});
  for (const id of new Set((await api('events', { from: Date.now() - 40 * 86400000, to: Date.now() + 60 * 86400000 })).map((x) => x.id))) await api('deleteEvent', { id, scope: 'all' }).catch(() => {});
  await api('demo', { language: ko ? 'ko' : 'en' });
  await api('putItem', { kind: 'rule', item: { name: L('소식지는 보관함으로', 'Newsletters to the archive'), enabled: true, conditions: [{ field: 'from', op: 'contains', value: 'news.example.com' }], actions: [{ kind: 'read' }, { kind: 'move', value: 0 }], stop: true } });
  await api('putItem', { kind: 'note', item: { text: L('회의에서 물어볼 것\n- 예산\n- 일정', 'To ask at the meeting\n- budget\n- dates'), color: 'blue', changed: Date.now() } });
  await api('putItem', { kind: 'note', item: { text: L('와이파이 암호는 게시판에', 'The Wi-Fi password is on the board'), color: 'green', changed: Date.now() } });
  await ctx.reload();
}
async function mail() {
  await sample(); await closeAll(); await app.showModule('mail');
  const inbox = ctx.state.folders.find((f) => f.role === 'inbox' && ctx.state.accounts.find((a) => a.id === f.accountId)?.kind !== 'local');
  await views.mail.go({ folderId: inbox.id }); await until(() => $('.mail-row[data-id]'));
  $('.mail-row[data-row="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); await views.mail.open((await api('messages', { folderId: inbox.id, limit: 1 })).messages[0]);
  await until(() => $('.read-frame')?.contentDocument?.body?.textContent.length > 20); await sleep(300);
}
const dialog = (kind, params, more) => async () => { await mail(); app.openDialogKind(kind, params); const box = await until(() => $('.dialog')); await sleep(350); await more?.(box); await sleep(150); return around(box); };
const screen = (name, more) => async () => { await sample(); await closeAll(); await app.showModule(name); await sleep(500); await more?.(); await sleep(350); $('.snackbar')?.remove(); return null; };

const scenes = [
  ['start', async () => { await sample(); await closeAll(); await app.showStartPage(); await until(() => $('#start-page [data-start="open-message"]')); await sleep(400); return null; }],
  ['mail', async () => { await mail(); $('.snackbar')?.remove(); return null; }],
  ['compose', async () => { await mail(); await app.compose({ kind: 'reply', id: views.mail.chosen()[0].id }); await until(() => $('.compose-layer .rich-page')); await sleep(500); return around($('.compose-frame')); }],
  ['calendar', screen('calendar', async () => { await app.run('cal-week'); })],
  ['month', screen('calendar', async () => { await app.run('cal-month'); })],
  ['event', async () => { await mail(); const day = new Date(Date.now() + 86400000); const d = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`; app.openDialogKind('event', { event: { title: L('디자인 검토', 'Design review'), location: L('코엑스, 서울특별시 강남구 영동대로 513', 'COEX, 513 Yeongdong-daero, Seoul'), geo: '37.5118;127.0592', start: `${d}T14:00`, end: `${d}T15:00`, attendees: [{ name: L('이도윤', 'Daniel Lee'), email: 'doyun@example.com' }] } }); const box = await until(() => $('.dialog')); await until(() => [...document.querySelectorAll('.map-view img')].filter((x) => !x.hidden).length >= 2); await sleep(900); return around(box); }],
  ['people', screen('people', async () => { (await until(() => $('.person-row'))).click(); })],
  ['tasks', screen('tasks', async () => { (await until(() => $('.task-row .two-lines'))).click(); })],
  ['notes', screen('notes')],
  ['addaccount', dialog('addaccount', {}, async (box) => { box.querySelector('[data-preset]').click(); })],
  ['accounts', dialog('accounts', {})],
  ['rules', dialog('rules', {})],
  ['search', dialog('search', {})],
  ['settings', dialog('settings', { tab: 'mail' })],
  ['print', async () => { await mail(); const { open } = globalThis; globalThis.open = () => null; app.run('print'); const box = await until(() => $('.print-dialog .pw-sheet') && $('.print-dialog')); globalThis.open = open; await sleep(900); return around(box); }],
];
export const names = () => scenes.map(([name]) => [name]);
export const run = async (i) => (await scenes[i][1]()) ?? null;
