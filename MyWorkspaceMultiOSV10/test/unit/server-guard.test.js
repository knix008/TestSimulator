import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { guardSave, viewFor } from '../../server/guard.mjs';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addComment, addWorklog, createIssue, saveFilter, toggleVote, toggleWatch, updateIssue, upgradeWorkspace } from '../../src/domain/store.js';
import { addSecurityLevel, setIssueSecurity } from '../../src/domain/security.js';
import { addPage, commentPage, likePage, setPageAccess, updatePage } from '../../src/domain/wiki.js';
import { createDocument, updateDocument } from '../../src/domain/documents.js';
import { addSubscription } from '../../src/domain/subscriptions.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');

/**
 * The shop example stored on the server: u1 runs the project, u2 and u3 develop, u4 tests, u5 only views.
 * SHOP-9 is behind a security level only u1 and u3 pass; u1 has a restricted page, a private document and a
 * private filter; u3 has a notice in the company inbox.
 */
function stored() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const project = ws.projects[0];
  const level = addSecurityLevel(ws, project, { name: 'Payments', users: ['u3'] }, 'u1');
  const secret = project.issues.find((issue) => issue.key === 'SHOP-9');
  setIssueSecurity(ws, project, secret.id, level.id, 'u1');
  const space = ws.spaces.find((item) => item.scope === 'company');
  const open = addPage(ws, { spaceId: space.id, title: 'Open page', body: 'for all' }, 'u1');
  const closed = addPage(ws, { spaceId: space.id, title: 'Closed page', body: 'for few' }, 'u1');
  setPageAccess(ws, closed.id, { restricted: true }, 'u1');
  const privateDoc = createDocument(ws, { templateId: 'deliverable', title: 'Mine', lang: 'en' }, 'u1');
  const privateFilter = saveFilter(ws, project.id, { name: 'Only mine', conditions: { type: ['bug'] }, shared: false }, 'u1');
  const sharedFilter = saveFilter(ws, project.id, { name: 'For all', conditions: { type: ['task'] }, shared: true }, 'u1');
  ws.inbox = [{ id: 'n-u3', userId: 'u3', read: false, kind: 'mention', at: new Date(NOW).toISOString() }];
  ws.apiTokens = [{ id: 'tok1', name: 'CI', token: 'mwf-secret', created: new Date(NOW).toISOString() }];
  ws.sso = { issuer: 'https://id.example', clientId: 'app', clientSecret: 'sso-secret' };
  return { ws, project, secret, open, closed, privateDoc, privateFilter, sharedFilter };
}

const projectOf = (ws) => ws.projects[0];

describe('What the data service sends each person', () => {
  test('hidden issues, restricted pages, private documents and filters, other people\'s notices and the keys stay back', () => {
    const { ws, secret, closed, privateDoc, privateFilter } = stored();
    const view = viewFor(ws, 'u2');
    assert.ok(!projectOf(view).issues.some((issue) => issue.id === secret.id), 'the issue behind the level');
    assert.ok(!projectOf(view).issues.some((issue) => issue.parentId === secret.id), 'its sub-tasks too');
    assert.ok(!view.articles.some((page) => page.id === closed.id));
    assert.ok(!view.documents.some((doc) => doc.id === privateDoc.id));
    assert.ok(!projectOf(view).filters.some((filter) => filter.id === privateFilter.id));
    assert.equal(view.inbox.length, 0);
    assert.deepEqual(view.apiTokens, []);
    assert.equal(view.sso.clientSecret, '');
    assert.equal(view.sso.clientId, 'app');
    const u3 = viewFor(ws, 'u3');
    assert.ok(projectOf(u3).issues.some((issue) => issue.id === secret.id), 'the level lets u3 in');
    assert.equal(u3.inbox.length, 1);
    const admin = viewFor(ws, 'u-admin');
    assert.ok(admin.articles.some((page) => page.id === closed.id));
    assert.equal(admin.apiTokens.length, 1);
    assert.ok(projectOf(ws).issues.some((issue) => issue.id === secret.id), 'the stored workspace is left as it was');
  });
});

describe('What a save may change', () => {
  test('the everyday work of a developer saves, and what they could not see comes back as stored', () => {
    const { ws, secret, closed, open, sharedFilter } = stored();
    const view = viewFor(ws, 'u2');
    const project = projectOf(view);
    const issue = project.issues.find((item) => item.typeId === 'task' && item.id !== secret.id);
    const made = createIssue(view, project.id, { summary: 'New work', typeId: 'task' }, 'u2');
    addComment(view, project.id, issue.id, 'On it', 'u2');
    updateIssue(view, project.id, issue.id, { statusId: 'progress', assigneeId: 'u2', summary: `${issue.summary}!` }, 'u2');
    addWorklog(view, project.id, issue.id, { minutes: 30 }, 'u2');
    toggleVote(view, project.id, issue.id, 'u2');
    toggleWatch(view, project.id, issue.id, 'u2');
    saveFilter(view, project.id, { name: 'My open', conditions: { assignee: ['me'] } }, 'u2');
    addSubscription(view, project.id, sharedFilter.id, { every: 'daily', hour: 9 }, 'u2');
    commentPage(view, open.id, 'Nice', 'u2');
    likePage(view, open.id, 'u2');
    updatePage(view, open.id, { body: 'for all, edited' }, 'u2');
    createDocument(view, { templateId: 'deliverable', title: 'Notes', lang: 'en' }, 'u2');
    const saved = guardSave(ws, view, 'u2');
    const after = projectOf(saved);
    assert.ok(after.issues.some((item) => item.id === made.id));
    assert.ok(after.issues.some((item) => item.id === secret.id), 'the hidden issue is back');
    assert.ok(saved.articles.some((page) => page.id === closed.id), 'the restricted page is back');
    assert.equal(saved.apiTokens.length, 1, 'the keys are as stored');
    assert.equal(saved.sso.clientSecret, 'sso-secret');
    assert.ok(saved.inbox.some((item) => item.id === 'n-u3'), "u3's notice is still there");
  });

  test('a hidden item cannot be changed or removed by guessing its ID', () => {
    const { ws, secret, closed } = stored();
    const view = viewFor(ws, 'u2');
    projectOf(view).issues.push({ ...structuredClone(secret), summary: 'Taken over' });
    view.articles.push({ ...structuredClone(closed), body: 'overwritten' });
    const saved = guardSave(ws, view, 'u2');
    const issues = projectOf(saved).issues.filter((issue) => issue.id === secret.id);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].summary, secret.summary);
    assert.equal(saved.articles.find((page) => page.id === closed.id).body, 'for few');
  });

  test('a viewer may watch and vote, but not edit, move or delete issues', () => {
    const { ws } = stored();
    const view = () => viewFor(ws, 'u5');
    const issue = (w) => projectOf(w).issues.find((item) => item.typeId === 'task');
    let w = view();
    toggleWatch(w, projectOf(w).id, issue(w).id, 'u5');
    assert.doesNotThrow(() => guardSave(ws, w, 'u5'));
    w = view();
    issue(w).summary = 'Changed by a viewer';
    assert.throws(() => guardSave(ws, w, 'u5'), (error) => error.message === 'permission' && /summary/.test(error.detail));
    w = view();
    issue(w).statusId = issue(w).statusId === 'done' ? 'todo' : 'done';
    assert.throws(() => guardSave(ws, w, 'u5'), /permission/);
    w = view();
    projectOf(w).issues.push({ ...structuredClone(issue(w)), id: 'forged', key: 'SHOP-999' });
    assert.throws(() => guardSave(ws, w, 'u5'), /permission/);
  });

  test('a developer may not delete issues or change the project settings', () => {
    const { ws } = stored();
    let w = viewFor(ws, 'u2');
    projectOf(w).issues.shift();
    assert.throws(() => guardSave(ws, w, 'u2'), (error) => /delete/.test(error.detail));
    w = viewFor(ws, 'u2');
    projectOf(w).statuses.push({ id: 'x', ko: 'x', en: 'x', category: 'todo' });
    assert.throws(() => guardSave(ws, w, 'u2'), (error) => /statuses/.test(error.detail));
    w = viewFor(ws, 'u2');
    projectOf(w).securityLevels = [];
    assert.throws(() => guardSave(ws, w, 'u2'), /permission/);
    // u2 leads the project's team, so u2 may change its members (teams.js); u3 may not.
    w = viewFor(ws, 'u3');
    projectOf(w).members.push({ userId: 'u5', role: 'administrator' });
    assert.throws(() => guardSave(ws, w, 'u3'), (error) => /members/.test(error.detail));
  });

  test("other people's pages, documents, filters and records stay theirs", () => {
    const { ws, open, privateDoc, sharedFilter } = stored();
    setPageAccess(ws, open.id, { editors: ['u1'] }, 'u1');
    let w = viewFor(ws, 'u2');
    w.articles.find((page) => page.id === open.id).body = 'not mine to edit';
    assert.throws(() => guardSave(ws, w, 'u2'), (error) => /page/.test(error.detail));
    w = viewFor(ws, 'u2');
    commentPage(w, open.id, 'Reading is enough to comment', 'u2');
    assert.doesNotThrow(() => guardSave(ws, w, 'u2'));
    const doc = ws.documents.find((item) => item.visibility === 'company' && item.authorId === 'u1');
    w = viewFor(ws, 'u2');
    w.documents.find((item) => item.id === doc.id).title = 'Renamed';
    assert.throws(() => guardSave(ws, w, 'u2'), (error) => /document/.test(error.detail));
    w = viewFor(ws, 'u2');
    projectOf(w).filters.find((filter) => filter.id === sharedFilter.id).conditions = { type: ['bug'] };
    assert.throws(() => guardSave(ws, w, 'u2'), (error) => /filter/.test(error.detail));
    w = viewFor(ws, 'u2');
    w.users.find((user) => user.id === 'u3').name = 'Renamed by someone else';
    w.users.find((user) => user.id === 'u2').name = 'My own name';
    const saved = guardSave(ws, w, 'u2');
    assert.equal(saved.users.find((user) => user.id === 'u3').name, ws.users.find((user) => user.id === 'u3').name);
    assert.equal(saved.users.find((user) => user.id === 'u2').name, 'My own name');
    assert.ok(updateDocument && privateDoc);
  });

  test('the administrator saves anything; the project administrator changes the project', () => {
    const { ws } = stored();
    const w = viewFor(ws, 'u1');
    projectOf(w).statuses.push({ id: 'x', ko: 'x', en: 'x', category: 'todo' });
    projectOf(w).issues.shift();
    assert.doesNotThrow(() => guardSave(ws, w, 'u1'));
    const all = viewFor(ws, 'u-admin');
    all.apiTokens = [];
    assert.equal(guardSave(ws, all, 'u-admin').apiTokens.length, 0);
  });
});

// ── Through the data service ────────────────────────────────────────────────────────────────────────────

let child;
let base = '';
let data = '';
const freePort = () => new Promise((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});
async function call(pathname, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const signIn = (account, password) => call('/api/session', { method: 'POST', body: { account, password } });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('The data service checks who may see and change what', () => {
  before(async () => {
    const port = await freePort();
    data = mkdtempSync(path.join(os.tmpdir(), 'mwf-guard-'));
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs'), '--data', data], {
      cwd: root,
      env: { ...process.env, MYWORKSPACE_DATA_PORT: String(port), MYWORKSPACE_DATA_HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the data service did not start')), 20000);
      let text = '';
      child.stdout.on('data', (chunk) => { text += chunk; if (text.includes('MYWORKSPACE_READY')) { clearTimeout(timer); resolve(); } });
    });
  });

  after(() => {
    child?.kill();
    setTimeout(() => { try { rmSync(data, { recursive: true, force: true }); } catch { /* still held a moment */ } }, 300);
  });

  test('a developer gets no hidden issue, cannot save a settings change, and keeps saving their work', async () => {
    let admin = (await signIn('admin', 'admin')).body.token;
    await call('/api/account/password', { method: 'POST', token: admin, body: { current: 'admin', next: 'Secret-123' } });
    admin = (await signIn('admin', 'Secret-123')).body.token;
    const current = (await call('/api/workspace', { token: admin })).body.workspace;
    const { ws, secret } = stored();
    const me = current.users.find((user) => user.login === 'admin');
    ws.users = [...ws.users.filter((user) => user.id !== 'u-admin'), { ...me }];
    for (const project of ws.projects) for (const member of project.members || []) if (member.userId === 'u-admin') member.userId = me.id;
    const kim = ws.users.find((user) => user.id === 'u2');
    kim.login = 'kim';
    const put = await call('/api/workspace', { method: 'PUT', token: admin, body: { workspace: ws, revision: current.revision } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal((await call('/api/users/password', { method: 'POST', token: admin, body: { userId: 'u2', password: 'kims-pass-1', mustChange: false } })).status, 200);
    const token = (await signIn('kim', 'kims-pass-1')).body.token;
    const seen = (await call('/api/workspace', { token })).body.workspace;
    assert.ok(!projectOf(seen).issues.some((issue) => issue.id === secret.id));
    assert.deepEqual(seen.apiTokens, []);
    projectOf(seen).statuses.push({ id: 'x', ko: 'x', en: 'x', category: 'todo' });
    const refused = await call('/api/workspace', { method: 'PUT', token, body: { workspace: seen, revision: seen.revision } });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error, 'permission');
    projectOf(seen).statuses.pop();
    const task = projectOf(seen).issues.find((issue) => issue.typeId === 'task');
    addComment(seen, projectOf(seen).id, task.id, 'From the service test', 'u2');
    const ok = await call('/api/workspace', { method: 'PUT', token, body: { workspace: seen, revision: seen.revision } });
    assert.equal(ok.status, 200);
    const stored2 = (await call('/api/workspace', { token: admin })).body.workspace;
    assert.ok(projectOf(stored2).issues.some((issue) => issue.id === secret.id), 'the hidden issue survived the save');
    assert.equal(stored2.apiTokens.length, 1);
    assert.ok(projectOf(stored2).issues.find((issue) => issue.id === task.id).comments.some((comment) => comment.body === 'From the service test'));
    const audit = (await call('/api/audit?action=save-denied', { token: admin })).body;
    assert.ok(JSON.stringify(audit).includes('save-denied'));
  });
});
