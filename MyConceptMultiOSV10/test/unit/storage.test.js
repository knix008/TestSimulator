// Storage (src/platform/storage.js, src/domain/settings.js): what a save sends, how other people's changes
// come in, how a database load becomes a workspace, personal fields, and the database settings.
// A small in-memory database below follows src-tauri/src/db.rs (revision per save, rows stamped with
// revision and client, tombstones, changes since a revision without one's own) so two "windows" can sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChangeTracker, PERSONAL_META, applyRemote, assemble, loadPersonal, metaOf, storePersonal } from '../../src/platform/storage.js';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { DB_DEFAULT_PORTS, dbConfig, dbDescribe, dbPortOf, dbProblems, defaultSettings, loadSettings, usesDbServer } from '../../src/domain/settings.js';

const fresh = (name = 'T') => { const ws = new Workspace(emptyWorkspaceData({ name, userName: 'Me' })); ws.data.id = 'w1'; return ws; };

/** db.rs in memory: one workspace row, page and file rows. */
class MemoryDb {
  constructor() { this.ws = null; this.pages = new Map(); this.files = new Map(); }
  save(request) {
    const { taken, ...body } = request;
    void taken;
    if (!this.ws) this.ws = { id: body.id, name: body.name, meta: '{}', revision: 0 };
    const revision = ++this.ws.revision;
    this.ws.name = body.name;
    if (body.meta != null) { this.ws.meta = body.meta; this.ws.metaRevision = revision; this.ws.metaClient = body.client; }
    if (body.full) {
      for (const row of this.pages.values()) Object.assign(row, { deleted: true, revision, client: body.client });
      for (const row of this.files.values()) Object.assign(row, { deleted: true, revision, client: body.client });
    }
    for (const page of body.pages) this.pages.set(page.id, { ...page, deleted: false, revision, client: body.client });
    for (const id of body.deleted) this.pages.set(id, { id, title: '', data: '', history: '', deleted: true, revision, client: body.client });
    for (const file of body.files) this.files.set(file.id, { ...file, deleted: false, revision, client: body.client });
    for (const id of body.deletedFiles) this.files.set(id, { id, name: '', mime: '', size: 0, data: '', deleted: true, revision, client: body.client });
    return { revision };
  }
  load() {
    return { id: this.ws.id, name: this.ws.name, meta: this.ws.meta, revision: this.ws.revision, pages: [...this.pages.values()].filter((r) => !r.deleted), files: [...this.files.values()].filter((r) => !r.deleted) };
  }
  changesSince(since, client) {
    const newer = (row) => row.revision > since && row.client !== client;
    return {
      revision: this.ws.revision,
      meta: this.ws.metaRevision > since && this.ws.metaClient !== client ? this.ws.meta : null,
      name: this.ws.name,
      pages: [...this.pages.values()].filter(newer),
      files: [...this.files.values()].filter(newer),
      gone: false,
    };
  }
}

/** A window: its workspace, tracker and last-seen revision. */
function windowOn(db, client, ws = null) {
  const workspace = ws ?? new Workspace(assemble(db.load()));
  const tracker = new ChangeTracker(workspace);
  if (ws) tracker.markAll(); else tracker.loaded();
  const win = { ws: workspace, tracker, since: ws ? 0 : db.ws.revision, client };
  win.save = () => { const request = tracker.take(client); if (!request) return null; db.save(request); tracker.committed(request); return request; };
  win.poll = () => { const changes = db.changesSince(win.since, client); const result = applyRemote(workspace, changes, tracker); win.since = Math.max(win.since, changes.revision); return result; };
  return win;
}

test('a first save sends everything; the next ones only what changed', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const b = ws.createPage({ title: 'B' });
  const tracker = new ChangeTracker(ws);
  tracker.markAll();
  const first = tracker.take('c1');
  assert.equal(first.full, true);
  assert.ok(first.meta);
  assert.deepEqual(first.pages.map((p) => p.id).sort(), [a.id, b.id].sort());
  tracker.committed(first);
  assert.equal(tracker.take('c1'), null, 'nothing changed: nothing to send');
  ws.updatePage(a.id, { title: 'A2' });
  const second = tracker.take('c1');
  assert.equal(second.full, false);
  assert.equal(second.meta, null, 'the workspace fields did not change');
  assert.deepEqual(second.pages.map((p) => p.id), [a.id]);
  assert.equal(JSON.parse(second.pages[0].data).title, 'A2');
  tracker.committed(second);
  tracker.dispose();
});

test('a deleted page and a renamed workspace go in the next save; a failed save keeps them pending', () => {
  const ws = fresh();
  const a = ws.createPage({ title: 'A' });
  const tracker = new ChangeTracker(ws);
  tracker.loaded();
  ws.destroyPage(a.id);
  ws.renameWorkspace('Renamed', '🏠');
  const request = tracker.take('c1');
  assert.deepEqual(request.deleted, [a.id]);
  assert.equal(JSON.parse(request.meta).name, 'Renamed');
  assert.equal(request.name, 'Renamed');
  tracker.failed(request);
  const again = tracker.take('c1');
  assert.deepEqual(again.deleted, [a.id], 'the failed save is retried');
  tracker.committed(again);
  assert.equal(tracker.take('c1'), null);
});

test('files: new ones are sent once, removed ones as deletions', () => {
  const ws = fresh();
  const page = ws.createPage({ title: 'P' });
  const tracker = new ChangeTracker(ws);
  tracker.loaded();
  const src = ws.addFile({ name: 'a.png', type: 'image/png', size: 3, data: 'data:image/png;base64,AAA' });
  ws.updatePage(page.id, { cover: { type: 'image', value: src } });
  const request = tracker.take('c1');
  assert.equal(request.files.length, 1);
  assert.equal(request.files[0].name, 'a.png');
  tracker.committed(request);
  ws.updatePage(page.id, { cover: null });
  ws.undoStack = []; // an undo step that could bring the cover back keeps the file
  const next = tracker.take('c1');
  assert.deepEqual(next.deletedFiles, [request.files[0].id], 'a file no page uses any more is removed');
});

test('two windows on one database see each other\'s edits, deletions and renames', () => {
  const db = new MemoryDb();
  const ws = fresh();
  const shared = ws.createPage({ title: 'Shared' });
  const one = windowOn(db, 'one', ws);
  one.save();
  const two = windowOn(db, 'two');
  assert.equal(two.ws.page(shared.id).title, 'Shared');

  one.ws.updatePage(shared.id, { title: 'Edited in one' });
  const fromOne = one.ws.createPage({ title: 'New in one' });
  one.save();
  const events = [];
  two.ws.on((event) => events.push(event));
  const result = two.poll();
  assert.deepEqual(result.pages.sort(), [shared.id, fromOne.id].sort());
  assert.equal(two.ws.page(shared.id).title, 'Edited in one');
  assert.ok(two.ws.data.sections.private.includes(fromOne.id), 'a new top-level page is listed in its section');
  assert.equal(events.at(-1).type, 'remote');
  assert.equal(two.tracker.take('two'), null, 'remote changes are not saved back');

  two.ws.destroyPage(fromOne.id);
  two.ws.renameWorkspace('Team space', null);
  two.save();
  const back = one.poll();
  assert.deepEqual(back.pages, [fromOne.id]);
  assert.equal(one.ws.page(fromOne.id), null);
  assert.equal(back.meta, true);
  assert.equal(one.ws.data.name, 'Team space');
  assert.equal(one.poll().pages.length, 0, 'nothing new the second time');
});

test('the same page changed in both windows: mine stays, theirs goes into the page history', () => {
  const db = new MemoryDb();
  const ws = fresh();
  const page = ws.createPage({ title: 'Doc' });
  const one = windowOn(db, 'one', ws);
  one.save();
  const two = windowOn(db, 'two');
  one.ws.updatePage(page.id, { title: 'One wrote' });
  one.save();
  two.ws.updatePage(page.id, { title: 'Two wrote' });
  const result = two.poll();
  assert.deepEqual(result.conflicts, [page.id]);
  assert.equal(two.ws.page(page.id).title, 'Two wrote');
  assert.equal(two.ws.data.history[page.id].at(-1).title, 'One wrote');
  assert.equal(two.ws.data.history[page.id].at(-1).remote, true);
  two.save();
  one.poll();
  assert.equal(one.ws.page(page.id).title, 'Two wrote', 'the last save wins everywhere');
});

test('undo steps that would bring back an older copy of a remotely changed page are dropped', () => {
  const db = new MemoryDb();
  const ws = fresh();
  const page = ws.createPage({ title: 'Doc' });
  const one = windowOn(db, 'one', ws);
  one.save();
  const two = windowOn(db, 'two');
  two.ws.updatePage(page.id, { title: 'Local' });
  two.save();
  assert.ok(two.ws.canUndo());
  one.ws.updatePage(page.id, { title: 'Remote' });
  one.save();
  two.poll();
  assert.equal(two.ws.canUndo(), false);
});

test('assemble: a database load becomes the workspace; personal fields come from this computer', () => {
  const ws = fresh('Loaded');
  const page = ws.createPage({ title: 'P' });
  ws.toggleFavorite(page.id);
  const db = new MemoryDb();
  const win = windowOn(db, 'one', ws);
  win.save();
  const plain = assemble(db.load());
  assert.equal(plain.name, 'Loaded');
  assert.equal(plain.pages[page.id].title, 'P');
  const mine = assemble(db.load(), { favorites: [], recent: [], me: ws.data.me });
  assert.deepEqual(mine.favorites, []);
  const damaged = db.load();
  damaged.pages = [...damaged.pages, { id: 'bad', data: '{not json', history: '' }];
  assert.equal(assemble(damaged).pages.bad, undefined, 'a damaged row is skipped');
});

test('personal fields are kept per workspace in local storage', () => {
  const store = new Map();
  const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  storePersonal({ id: 'w9', me: 'm1', favorites: ['p1'], recent: ['p2'], name: 'not personal' }, local);
  assert.deepEqual(loadPersonal('w9', local), { me: 'm1', favorites: ['p1'], recent: ['p2'] });
  assert.equal(loadPersonal('other', local), null);
  assert.deepEqual(PERSONAL_META, ['me', 'favorites', 'recent']);
  assert.ok(!('pages' in metaOf(fresh().data)), 'pages are rows of their own, not workspace fields');
});

test('database settings: defaults, cleaning, connection settings, descriptions, problems', () => {
  const base = defaultSettings('en');
  assert.equal(base.dbKind, 'sqlite', 'SQLite3 is the default');
  assert.equal(base.syncEnabled, true);
  assert.equal(base.apiEnabled, false, 'the API is off until turned on');
  const store = new Map();
  const local = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  local.setItem('myconcept.settings.v1', JSON.stringify({ dbKind: 'oracle', dbPort: 'x', dbPassword: 'secret', dbSavePassword: false, syncSeconds: 7 }));
  const cleaned = loadSettings(local);
  if (cleaned.dbKind !== 'sqlite') assert.fail('an unknown kind falls back to SQLite');
  assert.equal(cleaned.dbPort, null);
  assert.equal(cleaned.dbPassword, '', 'a password is only kept when saving it is on');

  const sqlite = { ...base, dbFile: null };
  assert.deepEqual(dbConfig(sqlite, { defaultFile: 'C:/x/workspace.db' }), { kind: 'sqlite', host: null, port: null, database: null, user: null, password: null, file: 'C:/x/workspace.db' });
  assert.equal(dbDescribe(sqlite, 'C:/x/workspace.db'), 'SQLite3 · C:/x/workspace.db');

  for (const kind of ['mysql', 'mariadb', 'postgres', 'mssql']) {
    assert.ok(usesDbServer(kind));
    const server = { ...base, dbKind: kind, dbHost: 'db.local', dbName: 'myconcept', dbUser: 'me', dbPort: null };
    assert.equal(dbPortOf(server), DB_DEFAULT_PORTS[kind]);
    const config = dbConfig(server, { password: 'run-only' });
    assert.equal(config.password, 'run-only');
    assert.equal(config.file, null);
    assert.ok(!dbDescribe(server).includes('run-only'), 'the password is never shown');
    assert.deepEqual(dbProblems(server), []);
    assert.deepEqual(dbProblems({ ...server, dbHost: ' ', dbName: '' }), ['storage.needHost', 'storage.needName']);
    assert.deepEqual(dbProblems({ ...server, dbName: 'bad name;' }), ['storage.badName']);
  }
  assert.equal(dbConfig({ ...base, dbKind: 'postgres', dbSavePassword: true, dbPassword: 'kept' }, { password: 'ignored' }).password, 'kept');
});

test('the inbox (notifications) is stored with the workspace and synced; both sides\' new ones are kept', () => {
  const db = new MemoryDb();
  const one = windowOn(db, 'one', fresh());
  one.save();
  const two = windowOn(db, 'two');
  one.ws.data.notifications = [{ id: 'n1', to: 'm', at: 1, text: 'from one' }];
  one.save();
  two.poll();
  assert.deepEqual(two.ws.data.notifications.map((n) => n.id), ['n1']);
  assert.equal(two.tracker.take('two'), null, 'a remote workspace change is not saved back (no ping-pong)');
  // both add one before seeing the other's
  one.ws.data.notifications = [{ id: 'n2', to: 'm', at: 2 }, ...one.ws.data.notifications];
  two.ws.data.notifications = [{ id: 'n3', to: 'm', at: 3 }, { ...two.ws.data.notifications[0], read: true }];
  one.save();
  two.poll();
  assert.deepEqual(two.ws.data.notifications.map((n) => n.id), ['n3', 'n2', 'n1']);
  assert.equal(two.ws.data.notifications.find((n) => n.id === 'n1').read, true, 'mine win for the same id');
  two.save();
  one.poll();
  assert.deepEqual(one.ws.data.notifications.map((n) => n.id), ['n3', 'n2', 'n1']);
});

test('a workspace rename not saved yet survives another window\'s workspace change', () => {
  const db = new MemoryDb();
  const one = windowOn(db, 'one', fresh());
  one.save();
  const two = windowOn(db, 'two');
  one.ws.renameWorkspace('From one', null);
  one.save();
  two.ws.data.icon = '🚀';
  two.poll();
  assert.equal(two.ws.data.name, 'From one');
  assert.equal(two.ws.data.icon, '🚀', 'the pending icon stays');
  const request = two.tracker.take('two');
  assert.equal(JSON.parse(request.meta).icon, '🚀');
});

test('every top-level workspace field is stored and synced (teamspaces, reminders, analytics, later ones too)', () => {
  const ws = fresh();
  const meta = metaOf(ws.data);
  for (const key of Object.keys(ws.data).filter((k) => !['id', 'pages', 'files', 'history'].includes(k))) assert.ok(key in meta, key);
  const db = new MemoryDb();
  const one = windowOn(db, 'one', ws);
  one.save();
  const two = windowOn(db, 'two');
  one.ws.data.teamspaces = [...one.ws.data.teamspaces, { id: 'ts2', name: 'Design', icon: null, description: '', members: [], archived: false, createdAt: 1 }];
  one.ws.data.sections.ts2 = [];
  one.ws.data.reminders = { r1: { at: 5 } };
  one.ws.data.analytics = { p1: { views: 3 } };
  one.ws.data.somethingNew = { kept: true };
  one.save();
  two.poll();
  assert.deepEqual(two.ws.data.teamspaces.map((t) => t.id), ['teamspace', 'ts2']);
  assert.deepEqual(two.ws.data.reminders, { r1: { at: 5 } });
  assert.deepEqual(two.ws.data.analytics, { p1: { views: 3 } });
  assert.deepEqual(two.ws.data.somethingNew, { kept: true });
  assert.equal(two.tracker.take('two'), null);
  const reopened = new Workspace(assemble(db.load()));
  assert.deepEqual(reopened.data.teamspaces.map((t) => t.id), ['teamspace', 'ts2']);
});
