// Working together and the workspace-wide features (src/domain/collab.js, calendar.js, ics.js, eml.js,
// site.js, notionimport.js): teamspaces, roles, sharing and permissions, inbox, reminders, verified
// pages, analytics, suggestions, calendar events and ICS, e-mail, web publishing, Notion import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock, findBlock } from '../../src/domain/blocks.js';
import { createDatabase, createProperty } from '../../src/domain/database.js';
import * as C from '../../src/domain/collab.js';
import { parseIcs, toIcs, icsToIso, isoToIcs } from '../../src/domain/ics.js';
import { parseEml, mailtoUrl, decodeWords } from '../../src/domain/eml.js';
import { collectEvents, createEvent, eventsOn, exportIcs, importIcs, rescheduleEvent } from '../../src/domain/calendar.js';
import { buildSite, publishSettings, sitePages, slugify } from '../../src/domain/site.js';
import { cleanName, importNotionExport, notionDate, resolvePath, asideToCallout } from '../../src/domain/notionimport.js';
import { zip } from '../../src/export/files.js';

const fresh = () => Workspace.load(JSON.stringify(emptyWorkspaceData({ language: 'en' })));
const enc = new TextEncoder();

test('teamspaces: create, members, archive, delete moves pages to Private', () => {
  const ws = fresh();
  assert.equal(ws.data.teamspaces.length, 1);
  const ts = C.createTeamspace(ws, { name: 'Design', icon: '🎨' });
  assert.ok(ws.data.sections[ts.id]);
  const page = ws.createPage({ parent: { type: 'workspace', section: ts.id }, title: 'Brief' });
  assert.equal(C.teamspaceOf(ws, page.id).id, ts.id);
  const bob = ws.addMember('Bob');
  C.setTeamspaceMember(ws, ts.id, bob.id, 'member');
  assert.equal(C.teamspaceRole(ws.data.teamspaces.find((t) => t.id === ts.id), bob.id), 'member');
  C.archiveTeamspace(ws, ts.id);
  assert.ok(!C.visibleTeamspaces(ws).some((t) => t.id === ts.id));
  assert.ok(C.visibleTeamspaces(ws, ws.me, { archived: true }).some((t) => t.id === ts.id));
  C.deleteTeamspace(ws, ts.id);
  assert.ok(ws.data.sections.private.includes(page.id));
  ws.undo();
  assert.ok(ws.data.teamspaces.some((t) => t.id === ts.id));
});

test('permissions: roles, teamspace access, page sharing, enforcement in change()', () => {
  const ws = fresh();
  const bob = ws.addMember('Bob');
  const guest = C.inviteGuest(ws, 'Gina');
  assert.equal(C.memberRole(ws, guest.id), 'guest');
  const team = ws.createPage({ parent: { type: 'workspace', section: 'teamspace' }, title: 'Team page' });
  const child = ws.createPage({ parent: { type: 'page', id: team.id }, title: 'Child' });
  assert.equal(C.accessOf(ws, team.id), 'full');
  assert.equal(C.accessOf(ws, team.id, guest.id), 'none');
  C.sharePage(ws, team.id, guest.id, 'comment');
  assert.equal(C.accessOf(ws, child.id, guest.id), 'comment', 'inherited by sub-pages');
  assert.ok(C.sharedWithMe(ws, guest.id).some((p) => p.id === team.id));
  assert.ok(C.inbox(ws, guest.id).some((n) => n.kind === 'share'));
  const priv = ws.createPage({ title: 'Mine' });
  assert.equal(C.accessOf(ws, priv.id, bob.id), 'none');
  // Act as the guest: edits are refused, comments allowed.
  ws.data.me = guest.id;
  ws.permission = C.permissionHook(ws);
  let denied = 0;
  ws.on((e) => { if (e.type === 'denied') denied++; });
  const result = ws.change('op.edit', () => { ws.touch(child.id).title = 'Hacked'; });
  assert.equal(result, undefined);
  assert.equal(ws.page(child.id).title, 'Child');
  assert.equal(denied, 1);
  assert.equal(C.canEdit(ws, child.id), false);
  assert.equal(C.canComment(ws, child.id), true);
  ws.addComment(child.id, { text: 'Looks good' });
  assert.equal(ws.page(child.id).comments.length, 1);
});

test('notifications: mentions and comments notify, inbox filters, read and archive', () => {
  const ws = fresh();
  const bob = ws.addMember('Bob');
  const page = ws.createPage({ title: 'Notes' });
  const before = JSON.stringify(ws.page(page.id));
  ws.change('op.edit', () => { ws.touch(page.id).blocks.push(createBlock('text', `Hi <span class="mention" data-user="${bob.id}">@Bob</span>`)); });
  const notes = C.notifyChange(ws, page.id, before);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].kind, 'mention');
  assert.equal(C.unreadCount(ws, bob.id), 1);
  C.follow(ws, page.id, bob.id);
  const before2 = JSON.stringify(ws.page(page.id));
  ws.addComment(page.id, { text: 'New comment' });
  assert.ok(C.notifyChange(ws, page.id, before2).some((n) => n.kind === 'comment' && n.to === bob.id));
  const ids = C.inbox(ws, bob.id).map((n) => n.id);
  C.markRead(ws, [ids[0]]);
  assert.equal(C.unreadCount(ws, bob.id), ids.length - 1);
  C.archiveNotifications(ws, ids);
  assert.equal(C.inbox(ws, bob.id).length, 0);
  assert.equal(C.inbox(ws, bob.id, 'archived').length, ids.length);
});

test('reminders: date mentions and date properties fire once', () => {
  const ws = fresh();
  assert.equal(new Date(C.remindAt('2026-11-30', '0')).getHours(), 9);
  assert.equal(C.remindAt('2026-11-30T10:00', '1h'), new Date('2026-11-30T10:00').getTime() - 3600e3);
  const page = ws.createPage({ title: 'Plan', blocks: [createBlock('text', 'Call <span class="mention" data-date="2026-11-30T10:00" data-remind="15m">@Nov 30</span>')] });
  const database = createDatabase({ language: 'en' });
  const date = Object.values(database.properties).find((p) => p.type === 'date') ?? createProperty('date', 'Due');
  database.properties[date.id] = date;
  if (!database.propertyOrder.includes(date.id)) database.propertyOrder.push(date.id);
  const db = ws.createPage({ title: 'Tasks', database });
  ws.createPage({ parent: { type: 'database', id: db.id }, title: 'Ship', props: { [date.id]: { start: '2026-12-01', remind: '1d' } } });
  const all = C.collectReminders(ws);
  assert.equal(all.length, 2);
  const due = C.dueReminders(ws, new Date('2026-11-30T09:50').getTime());
  assert.equal(due.length, 2);
  assert.equal(C.dueReminders(ws, new Date('2026-11-30T09:55').getTime()).length, 0, 'fired only once');
  assert.ok(C.inbox(ws).some((n) => n.kind === 'reminder' && n.pageId === page.id));
});

test('verified pages, analytics and suggested edits', () => {
  const ws = fresh();
  const page = ws.createPage({ title: 'Wiki', blocks: [createBlock('text', 'old')] });
  C.verifyPage(ws, page.id, { days: 1 });
  assert.equal(C.verificationState(ws.page(page.id)), 'verified');
  assert.equal(C.verificationState(ws.page(page.id), Date.now() + 2 * 86400e3), 'expired');
  C.unverifyPage(ws, page.id);
  assert.equal(C.verificationState(ws.page(page.id)), null);
  const now = Date.now();
  C.recordView(ws, page.id, ws.me, now);
  C.recordView(ws, page.id, ws.me, now);
  C.recordEdit(ws, page.id, now);
  C.recordEdit(ws, page.id, now + 1000);
  const stats = C.pageStats(ws, page.id, 7, now);
  assert.equal(stats.views, 2);
  assert.equal(stats.edits, 1);
  const block = ws.page(page.id).blocks[0];
  ws.change('op.edit', () => {
    const p = ws.touch(page.id);
    C.recordSuggestion(p, block.id, 'edit', JSON.stringify(block), ws.me);
    findBlock(p.blocks, block.id).block.text = 'new';
  });
  const s = C.suggestionFor(ws.page(page.id), block.id);
  C.rejectSuggestion(ws, page.id, s.id, findBlock);
  assert.equal(ws.page(page.id).blocks[0].text, 'old');
  assert.equal(ws.page(page.id).suggestions.length, 0);
});

test('ICS: parse, all-day ends, write and read back', () => {
  assert.equal(icsToIso('20261130'), '2026-11-30');
  assert.equal(icsToIso('20261130T093000'), '2026-11-30T09:30');
  assert.equal(isoToIcs('2026-11-30T09:30'), '20261130T093000');
  const text = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Trip\\, Seoul\r\nDTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261204\r\nDESCRIPTION:line1\\nline2\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Meet\r\nDTSTART:20261130T100000\r\nDTEND:20261130T110000\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const events = parseIcs(text);
  assert.equal(events.length, 2);
  assert.equal(events[0].title, 'Trip, Seoul');
  assert.equal(events[0].end, '2026-12-03');
  assert.equal(events[0].description, 'line1\nline2');
  const back = parseIcs(toIcs(events.map((e) => ({ ...e }))));
  assert.deepEqual(back.map((e) => [e.title, e.start, e.end]), events.map((e) => [e.title, e.start, e.end]));
});

test('calendar: events from properties and mentions, reschedule, create, ICS import/export', () => {
  const ws = fresh();
  const database = createDatabase({ language: 'en' });
  let date = Object.values(database.properties).find((p) => p.type === 'date');
  if (!date) { date = createProperty('date', 'Date'); database.properties[date.id] = date; database.propertyOrder.push(date.id); }
  const db = ws.createPage({ title: 'Events', database });
  const row = createEvent(ws, db.id, { title: 'Launch', start: '2026-12-02', end: '2026-12-03' });
  ws.createPage({ title: 'Diary', blocks: [createBlock('text', 'see <span class="mention" data-date="2026-12-05">@Dec 5</span>')] });
  let events = collectEvents(ws);
  assert.equal(events.length, 2);
  assert.equal(eventsOn(events, '2026-12-03').length, 1);
  rescheduleEvent(ws, events.find((e) => e.pageId === row.id), '2026-12-10');
  assert.deepEqual(ws.page(row.id).props[date.id], { start: '2026-12-10', end: '2026-12-11' });
  rescheduleEvent(ws, collectEvents(ws).find((e) => e.kind === 'mention'), '2026-12-06');
  assert.ok(collectEvents(ws).some((e) => e.kind === 'mention' && e.start === '2026-12-06'));
  const rows = importIcs(ws, db.id, 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Imported\nDTSTART:20261224\nLOCATION:Home\nEND:VEVENT\nEND:VCALENDAR', { language: 'en' });
  assert.equal(rows.length, 1);
  events = collectEvents(ws);
  assert.ok(events.some((e) => e.title === 'Imported' && e.start === '2026-12-24'));
  const ics = exportIcs(ws);
  assert.equal(parseIcs(ics).length, 3);
});

test('e-mail: .eml with encoded headers, multipart, quoted-printable, attachments; mailto', () => {
  assert.equal(decodeWords('=?UTF-8?B?7JWI64WV?='), '안녕');
  const raw = [
    'From: =?UTF-8?Q?Kim_=EA=B9=80?= <kim@example.com>', 'To: me@example.com', 'Subject: =?UTF-8?B?7ZqM7J2Y?= notes', 'Date: Mon, 30 Nov 2026 09:00:00 +0900',
    'Content-Type: multipart/mixed; boundary="XX"', '', '--XX', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '',
    'Hello =EC=95=88=EB=85=95', 'second line', '--XX', 'Content-Type: image/png; name="a.png"', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; filename="a.png"', '', 'iVBORw0KGgo=', '--XX--',
  ].join('\r\n');
  const mail = parseEml(raw);
  assert.equal(mail.subject, '회의 notes');
  assert.equal(mail.from, 'Kim 김 <kim@example.com>');
  assert.match(mail.text, /Hello 안녕/);
  assert.equal(mail.attachments.length, 1);
  assert.equal(mail.attachments[0].name, 'a.png');
  const url = mailtoUrl({ subject: 'Hi there', body: 'x'.repeat(3000) });
  assert.ok(url.startsWith('mailto:?subject=Hi%20there&body='));
  assert.ok(url.length < 2200);
});

test('publish to web: pages, navigation, search index, files, robots', () => {
  const ws = fresh();
  const pic = ws.addFile({ name: 'p.png', type: 'image/png', size: 3, data: 'data:image/png;base64,AAEC' });
  const root = ws.createPage({ title: 'Docs', icon: '📘', blocks: [createBlock('text', 'Welcome home'), createBlock('image', '', { src: pic })] });
  const child = ws.createPage({ parent: { type: 'page', id: root.id }, title: 'Guide', blocks: [createBlock('text', 'Install steps')] });
  ws.change('op.edit', () => { ws.touch(root.id).blocks.push(createBlock('text', `<a href="page:${child.id}">guide</a>`)); });
  assert.equal(sitePages(ws, root.id).length, 2);
  assert.equal(slugify('My Docs!'), 'my-docs');
  const files = buildSite(ws, root.id, { title: 'Site', robots: false, favicon: '📘', language: 'en' });
  const by = Object.fromEntries(files.map((f) => [f.name, f.data]));
  assert.ok(by['index.html'].includes('class="site-nav"'));
  assert.ok(by['index.html'].includes(`p/${child.id}.html`));
  assert.ok(by['index.html'].includes('noindex'));
  assert.ok(by[`p/${child.id}.html`].includes('../assets/site.css'));
  const index = JSON.parse(by['assets/search.json']);
  assert.ok(index.some((e) => e.text.includes('Install steps')));
  assert.equal(by['robots.txt'], 'User-agent: *\nDisallow: /\n');
  const picture = files.find((f) => f.name.startsWith('files/'));
  assert.deepEqual([...picture.data], [0, 1, 2]);
  assert.ok(by['index.html'].includes(picture.name));
  assert.equal(publishSettings(ws, root.id).favicon, '📘');
});

test('Notion import: names, dates, asides, paths', () => {
  assert.equal(cleanName('Project plan 0123456789abcdef0123456789abcdef.md'), 'Project plan');
  assert.equal(cleanName('Tasks 0123456789abcdef0123456789abcdef_all.csv'), 'Tasks');
  assert.equal(resolvePath('a/b', '../c%20d/e.md'), 'a/c d/e.md');
  assert.equal(resolvePath('a', 'https://x.y'), null);
  assert.equal(notionDate('November 30, 2026 9:05 PM'), '2026-11-30 21:05');
  assert.equal(notionDate('2026년 11월 30일 오전 9:00'), '2026-11-30 09:00');
  assert.equal(notionDate('December 1, 2026 → December 3, 2026'), '2026-12-01 → 2026-12-03');
  assert.equal(notionDate('hello'), null);
  assert.equal(asideToCallout('<aside>\n💡 Tip text\n</aside>'), '> 💡 Tip text');
});

test('Notion import: a whole export ZIP with pages, a database, relations, pictures and links', () => {
  const ws = fresh();
  const H = (n) => String(n).repeat(32).slice(0, 32);
  const inner = zip([
    { name: `Home ${H(1)}.md`, data: enc.encode(`# Home\n\nSee [Tasks](Home%20${H(1)}/Tasks%20${H(2)}.csv) and [Notes](Home%20${H(1)}/Notes%20${H(3)}.md).\n\n<aside>\n⚠️ Careful\n</aside>\n\n![pic](Home%20${H(1)}/pic.png)\n\n[report.pdf](Home%20${H(1)}/report.pdf)\n`) },
    { name: `Home ${H(1)}/Notes ${H(3)}.md`, data: enc.encode('# Notes\n\nSome notes\n') },
    { name: `Home ${H(1)}/pic.png`, data: new Uint8Array([137, 80, 78, 71]) },
    { name: `Home ${H(1)}/report.pdf`, data: enc.encode('%PDF-1.4') },
    { name: `Home ${H(1)}/People ${H(4)}_all.csv`, data: enc.encode('Name,Team\nAnn,Red\nBen,Blue\n') },
    { name: `Home ${H(1)}/People ${H(4)}/Ann ${H(5)}.md`, data: enc.encode('# Ann\n\nTeam: Red\n\nAnn bio\n') },
    { name: `Home ${H(1)}/People ${H(4)}/Ben ${H(6)}.md`, data: enc.encode('# Ben\n\nTeam: Blue\n') },
    { name: `Home ${H(1)}/Tasks ${H(2)}_all.csv`, data: enc.encode(`Name,Due,Done,Owner\nWrite,"November 30, 2026",Yes,Ann (../People%20${H(4)}/Ann%20${H(5)}.md)\nTest,"December 2, 2026",No,"Ann (../People%20${H(4)}/Ann%20${H(5)}.md), Ben (../People%20${H(4)}/Ben%20${H(6)}.md)"\n`) },
    { name: `Home ${H(1)}/Tasks ${H(2)}.csv`, data: enc.encode('Name\nWrite\n') },
  ]);
  const outer = zip([{ name: 'Export-abc.zip', data: inner }]);
  let holder;
  ws.change('op.import', () => { holder = importNotionExport(ws, [{ name: 'Export-abc.zip', data: outer }], { name: 'Notion', language: 'en' }); });
  const home = ws.childPages(holder.id)[0];
  assert.equal(home.title, 'Home');
  const kids = ws.childPages(home.id);
  const tasks = kids.find((p) => p.title === 'Tasks');
  const people = kids.find((p) => p.title === 'People');
  const notes = kids.find((p) => p.title === 'Notes');
  assert.ok(tasks?.database && people?.database && notes);
  assert.equal(ws.rows(tasks.id).length, 2, '_all.csv wins');
  const props = Object.values(tasks.database.properties);
  assert.equal(props.find((p) => p.name === 'Due').type, 'date');
  assert.equal(props.find((p) => p.name === 'Done').type, 'checkbox');
  const owner = props.find((p) => p.name === 'Owner');
  assert.equal(owner.type, 'relation');
  assert.equal(owner.databaseId, people.id);
  const test2 = ws.rows(tasks.id).find((r) => r.title === 'Test');
  assert.deepEqual(test2.props[owner.id].map((id) => ws.title(id)), ['Ann', 'Ben']);
  assert.equal(ws.rows(tasks.id).find((r) => r.title === 'Write').props[props.find((p) => p.name === 'Due').id].start, '2026-11-30');
  const ann = ws.rows(people.id).find((r) => r.title === 'Ann');
  assert.ok(ann.blocks.some((b) => b.text === 'Ann bio'), 'row page keeps its content');
  assert.ok(!ann.blocks.some((b) => /Team:/.test(b.text ?? '')), 'property lines dropped');
  const types = home.blocks.map((b) => b.type);
  assert.ok(types.includes('callout'));
  assert.ok(types.includes('image'));
  assert.ok(types.includes('file'));
  assert.ok(home.blocks.find((b) => b.type === 'image').props.src.startsWith('file:'));
  assert.ok(home.blocks[0].text.includes(`page:${tasks.id}`), 'links point at the new pages');
  assert.ok(home.blocks[0].text.includes(`page:${notes.id}`));
  assert.equal(ws.page(notes.id).blocks[0].text, 'Some notes');
});

test('AI: streamed completion through the SDK, fallbacks, refusals, missing key, workspace Q&A', async () => {
  const AI = await import('../../src/domain/ai.js');
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  // The default connection is a local Ollama server.
  assert.equal(AI.loadAiSettings().provider, 'ollama');
  assert.equal(AI.loadAiSettings().ollamaUrl, 'http://localhost:11434');
  assert.ok(AI.aiReady());
  AI.saveAiSettings({ provider: 'anthropic' });
  await assert.rejects(AI.complete('hi'), (e) => e.code === 'noKey');
  AI.saveAiSettings({ apiKey: 'sk-test', model: 'nope' });
  assert.equal(AI.loadAiSettings().model, AI.DEFAULT_MODEL);
  let seen = null;
  let reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello [1]' }] };
  AI.setAiClientFactory((key) => ({ beta: { messages: { stream: (params) => {
    seen = { key, params };
    const handlers = {};
    return { on: (ev, fn) => { handlers[ev] = fn; }, finalMessage: async () => { if (reply.stop_reason !== 'refusal') { handlers.text?.('Hel'); handlers.text?.('lo [1]'); } return reply; } };
  } } } }));
  const parts = [];
  assert.equal(await AI.complete('hi', { onText: (d) => parts.push(d) }), 'Hello [1]');
  assert.deepEqual(parts, ['Hel', 'lo [1]']);
  assert.equal(seen.key, 'sk-test');
  assert.equal(seen.params.model, 'claude-opus-5-5');
  assert.equal(seen.params.fallbacks, 'default');
  assert.deepEqual(seen.params.betas, ['server-side-fallback-2026-07-01']);
  AI.saveAiSettings({ model: 'claude-haiku-5-5' });
  await AI.complete('hi');
  assert.equal(seen.params.fallbacks, undefined, 'no server-side fallback on Haiku');
  reply = { stop_reason: 'refusal', stop_details: { category: 'cyber', explanation: 'no' }, content: [] };
  await assert.rejects(AI.complete('x'), (e) => e.code === 'refusal' && e.category === 'cyber');
  reply = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Rome is the capital [1].' }] };
  const ws = fresh();
  const page = ws.createPage({ title: 'Italy facts', blocks: [createBlock('text', 'The capital of Italy is Rome.')] });
  ws.createPage({ title: 'Cooking', blocks: [createBlock('text', 'Pasta recipes')] });
  const { answer, sources } = await AI.askWorkspace(ws, 'What is the capital of Italy?');
  assert.match(answer, /Rome/);
  assert.deepEqual(sources.map((s) => s.pageId), [page.id]);
  assert.match(seen.params.messages[0].content, /<source id="1" title="Italy facts">/);
  assert.deepEqual(seen.params.thinking, { type: 'adaptive' });
  for (const action of AI.AI_ACTIONS) assert.ok(AI.actionPrompt(action, { text: 'abc', ask: 'x' }).length > 10);
  delete globalThis.localStorage;
});

test('AI: Ollama (default) and OpenAI-compatible connections stream through the HTTP layer', async () => {
  const AI = await import('../../src/domain/ai.js');
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  // An old save with only an Anthropic key keeps Anthropic; an empty one becomes Ollama.
  store.set(AI.AI_KEY, JSON.stringify({ provider: 'anthropic', apiKey: 'sk-old', model: 'claude-haiku-5-5' }));
  assert.equal(AI.loadAiSettings().provider, 'anthropic');
  store.set(AI.AI_KEY, JSON.stringify({ provider: 'anthropic', apiKey: '' }));
  assert.equal(AI.loadAiSettings().provider, 'ollama');
  store.clear();
  const calls = [];
  let replies = {};
  AI.setAiHttp(async (url, options, onLine) => {
    calls.push({ url, ...options });
    const reply = replies[url];
    if (reply instanceof Error) throw reply;
    for (const line of reply ?? []) onLine(line);
    return 200;
  });
  replies = {
    'http://localhost:11434/api/tags': [JSON.stringify({ models: [{ name: 'nomic-embed-text' }, { name: 'llama3.2' }, { name: 'gemma3' }] })],
    'http://localhost:11434/api/chat': [JSON.stringify({ message: { content: 'Hel' } }), JSON.stringify({ message: { content: 'lo' } }), JSON.stringify({ done: true })],
  };
  assert.deepEqual(await AI.listModels(), ['gemma3', 'llama3.2', 'nomic-embed-text']);
  const parts = [];
  assert.equal(await AI.complete('hi', { onText: (d) => parts.push(d), system: 'S' }), 'Hello');
  assert.deepEqual(parts, ['Hel', 'lo']);
  const chat = calls.at(-1);
  const body = JSON.parse(chat.body);
  assert.equal(body.model, 'gemma3', 'no model chosen: the first non-embedding model');
  assert.deepEqual(body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'hi' }]);
  AI.saveAiSettings({ ollamaModel: 'llama3.2', ollamaUrl: 'http://127.0.0.1:11434/' });
  replies['http://127.0.0.1:11434/api/chat'] = [JSON.stringify({ error: 'model "llama3.2" not found, try pulling it first' })];
  await assert.rejects(AI.complete('hi'), (e) => e.code === 'model');
  replies['http://127.0.0.1:11434/api/chat'] = new Error('connection refused');
  await assert.rejects(AI.complete('hi'), (e) => e.code === 'network');
  replies['http://127.0.0.1:11434/api/tags'] = [JSON.stringify({ models: [] })];
  AI.saveAiSettings({ ollamaModel: '' });
  await assert.rejects(AI.complete('hi'), (e) => e.code === 'noModel');
  // OpenAI-compatible: SSE lines, Bearer key, model list.
  AI.saveAiSettings({ provider: 'openai', openaiUrl: 'http://localhost:1234/v1', openaiKey: 'k1', openaiModel: 'qwen' });
  replies['http://localhost:1234/v1/chat/completions'] = ['data: {"choices":[{"delta":{"content":"O"}}]}', '', 'data: {"choices":[{"delta":{"content":"K"}}]}', 'data: [DONE]'];
  replies['http://localhost:1234/v1/models'] = ['{"data":[{"id":"qwen"},{"id":"llama"}]}'];
  assert.equal(await AI.complete('hi'), 'OK');
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer k1');
  assert.equal(JSON.parse(calls.at(-1).body).model, 'qwen');
  assert.deepEqual(await AI.listModels(), ['llama', 'qwen']);
  replies['http://localhost:1234/v1/chat/completions'] = new Error('HTTP 401: bad key');
  await assert.rejects(AI.complete('hi'), (e) => e.code === 'auth');
  assert.match(AI.aiConnectionLabel(), /qwen/);
  delete globalThis.localStorage;
});

test('inbox: automation notifications without a recipient reach everyone', () => {
  const ws = fresh();
  const bob = ws.addMember('Bob');
  ws.data.notifications.unshift({ id: 'auto1', at: Date.now(), kind: 'automation', pageId: null, text: 'Status changed', read: false });
  assert.ok(C.inbox(ws).some((n) => n.id === 'auto1'));
  assert.ok(C.inbox(ws, bob.id, 'unread').some((n) => n.id === 'auto1'));
});
