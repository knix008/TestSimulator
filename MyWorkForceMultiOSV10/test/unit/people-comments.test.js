import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openRepository } from '../../server/repository.mjs';
import { workspaceChanges } from '../../server/audit.mjs';
import { createDocument } from '../../src/domain/documents.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { addComment, deleteComment, deleteUser, upgradeWorkspace } from '../../src/domain/store.js';

function company() {
  const ws = upgradeWorkspace(sampleWorkspace(Date.parse('2026-11-15T12:00:00Z')));
  const admin = ws.users.find((user) => user.login === 'admin');
  const others = ws.users.filter((user) => user.login !== 'admin');
  return { ws, admin, alice: others[0], bob: others[1], project: ws.projects.find((item) => item.key === 'SHOP') };
}

describe('Issue comments and replies', () => {
  test('a comment can be answered, and the answer answered again; deleting a comment takes its replies', () => {
    const { ws, admin, project } = company();
    const issue = project.issues[0];
    const first = addComment(ws, project.id, issue.id, 'Is this still happening?', admin.id);
    const reply = addComment(ws, project.id, issue.id, 'Yes, on Chrome.', admin.id, { replyTo: first.id });
    const again = addComment(ws, project.id, issue.id, 'Thanks, looking.', admin.id, { replyTo: reply.id });
    assert.equal(reply.parentId, first.id);
    assert.equal(again.parentId, reply.id);
    assert.equal(first.parentId, undefined);
    assert.throws(() => addComment(ws, project.id, issue.id, 'x', admin.id, { replyTo: 'missing' }), /not-found/);
    const other = addComment(ws, project.id, issue.id, 'Unrelated.', admin.id);
    deleteComment(ws, project.id, issue.id, first.id, admin.id);
    assert.deepEqual(issue.comments.filter((item) => [first.id, reply.id, again.id, other.id].includes(item.id)).map((item) => item.id), [other.id]);
  });

  test('the issue screen shows the description and, under it, the comments with their replies', async () => {
    const { ws, admin, project } = company();
    const { renderView } = await import('../../src/ui/pages.js');
    const issue = project.issues[0];
    const first = addComment(ws, project.id, issue.id, 'First comment', admin.id);
    addComment(ws, project.id, issue.id, 'A reply', admin.id, { replyTo: first.id });
    const html = renderView({
      ws, project, user: admin, desktop: false, version: '1.0.0', now: Date.now(),
      settings: { language: 'en', fontSize: 13 },
      ui: { view: 'issue', issueId: issue.id, issueTab: 'details', query: '', modal: null, issueReplyTo: first.id },
    });
    const description = html.indexOf('data-field="description"');
    const comments = html.indexOf('id="issue-comments"');
    assert.ok(description > 0 && comments > description, 'the comments come after the description');
    assert.doesNotMatch(html, /data-action="issue-tab" data-id="comments"/);
    assert.match(html, /class="comment-replies"><article class="comment reply"/);
    assert.match(html, /id="issue-reply-body"/);
    assert.match(html, /data-action="reply-issue-comment"/);
  });
});

describe('Deleting a user', () => {
  test('the account goes, what they wrote stays under their name', () => {
    const { ws, admin, alice, project } = company();
    const issue = project.issues[0];
    const said = addComment(ws, project.id, issue.id, 'Mine', alice.id);
    const doc = createDocument(ws, { templateId: 'meeting', title: 'Alice notes' }, alice.id);
    const name = alice.name;
    assert.throws(() => deleteUser(ws, alice.id, alice.id), /permission/);
    assert.throws(() => deleteUser(ws, admin.id, admin.id), /permission/);
    deleteUser(ws, alice.id, admin.id);
    const record = ws.users.find((user) => user.id === alice.id);
    assert.equal(record.deleted, true);
    assert.equal(record.active, false);
    assert.equal(record.login, '');
    assert.equal(record.email, '');
    assert.equal(record.name, name, 'the name stays for what they wrote');
    assert.equal(issue.comments.find((item) => item.id === said.id).authorId, alice.id);
    assert.equal(ws.documents.find((item) => item.id === doc.id).authorId, alice.id);
    assert.ok(!(project.members || []).some((member) => member.userId === alice.id));
    assert.ok(!(ws.teams || []).some((team) => (team.members || []).some((member) => member.userId === alice.id)));
    assert.throws(() => deleteUser(ws, alice.id, admin.id), /not-found/);
  });

  test('the server drops the deleted person\'s password, refuses others\' deletions and audits it', async () => {
    const { ws, admin, alice, bob } = company();
    const repository = await openRepository({ engine: 'sqlite', file: ':memory:' });
    alice.passwordHash = 'hash';
    await repository.writeWorkspace(ws, 0);
    const before = structuredClone(repository.cached);
    // Someone else's save cannot delete a person.
    const sneaky = structuredClone(repository.cached);
    sneaky.users.find((user) => user.id === bob.id).deleted = true;
    await repository.writeWorkspace(sneaky, 1, { trusted: false });
    assert.equal(Boolean(repository.cached.users.find((user) => user.id === bob.id).deleted), false);
    const next = structuredClone(repository.cached);
    deleteUser(next, alice.id, admin.id);
    await repository.writeWorkspace(next, 2, { trusted: true });
    const kept = repository.cached.users.find((user) => user.id === alice.id);
    assert.equal(kept.passwordHash, '');
    assert.equal(kept.active, false);
    assert.ok(workspaceChanges(before, repository.cached).admin.some((item) => item.action === 'user-delete' && item.targetId === alice.id));
  });
});
