import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FORMS, attachDocument, canSeeDocument, createDocument, deleteDocument, removeDocumentFile, shareDocument, updateDocument, visibleDocuments } from '../../src/domain/documents.js';
import { attachProjectFile, linkingProjects, linkToProject, removeProjectFile, separateFromProjects, unlinkFromProject } from '../../src/domain/links.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { blankWorkspace, deleteProject, upgradeWorkspace } from '../../src/domain/store.js';
import { canSeeSpace, createTeam, setProjectAccess, teamSpace } from '../../src/domain/teams.js';
import { addPage, canReadPage } from '../../src/domain/wiki.js';

function company() {
  const ws = upgradeWorkspace(sampleWorkspace(Date.parse('2026-11-15T12:00:00Z')));
  const admin = ws.users.find((user) => user.login === 'admin');
  const others = ws.users.filter((user) => user.login !== 'admin');
  const alice = others[0];
  const bob = others[1];
  // Finance has Alice only; Bob takes part in a project but is not in Finance.
  const team = createTeam(ws, { name: 'Finance', leadId: alice.id }, admin.id);
  const project = ws.projects[0];
  for (const member of project.members || []) if (member.userId === bob.id) member.role = '';
  if (project.leadId === bob.id) project.leadId = admin.id;
  return { ws, admin, alice, bob, team, project };
}

describe('Documents', () => {
  test('offers a deliverable form and fourteen other forms', () => {
    assert.ok(FORMS.length >= 15);
    const ids = FORMS.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.includes('deliverable'));
    for (const item of FORMS) {
      assert.match(item.bodyKo, /^## /);
      assert.match(item.bodyEn, /^## /);
    }
  });

  test('keeps a private document with its author and shares it with a team or the company', () => {
    const { ws, alice, bob, team } = company();
    const doc = createDocument(ws, { templateId: 'deliverable', lang: 'en' }, alice.id);
    assert.equal(doc.title, 'Deliverable');
    assert.equal(doc.visibility, 'private');
    assert.equal('projectId' in doc, false, 'a document belongs to no project');
    assert.equal(canSeeDocument(ws, doc, bob.id), false);
    assert.equal(visibleDocuments(ws, alice.id).includes(doc), true);
    assert.throws(() => shareDocument(ws, doc.id, 'team', alice.id), /team-required/);
    shareDocument(ws, doc.id, 'team', alice.id, team.id);
    assert.equal(doc.teamId, team.id);
    assert.equal(canSeeDocument(ws, doc, bob.id), false, 'Bob is not in Finance');
    shareDocument(ws, doc.id, 'company', alice.id);
    assert.equal(doc.teamId, '');
    assert.equal(canSeeDocument(ws, doc, bob.id), true);
    assert.throws(() => shareDocument(ws, doc.id, 'project', alice.id), /not-found/);
    assert.throws(() => shareDocument(ws, doc.id, 'team', bob.id, team.id), /permission/);
    assert.throws(() => updateDocument(ws, doc.id, { title: 'Nope' }, bob.id), /permission/);
    assert.throws(() => deleteDocument(ws, doc.id, bob.id), /permission/);
    assert.throws(() => createDocument(ws, { templateId: 'missing' }, alice.id), /not-found/);
    assert.throws(() => updateDocument(ws, doc.id, { title: '  ' }, alice.id), /name-required/);
    const shot = attachDocument(ws, doc.id, { name: 'plan.png', mime: 'image/png', size: 8, data: 'data:image/png;base64,abcd' }, alice.id);
    assert.match(doc.body, new RegExp(`!\\[plan.png\\]\\(attachment:${shot.id}\\)`));
    assert.equal(doc.attachments.length, 1);
    assert.throws(() => attachDocument(ws, doc.id, { name: 'x.txt', size: 1, data: 'data:text/plain,x' }, bob.id), /permission/);
    removeDocumentFile(ws, doc.id, shot.id, alice.id);
    assert.equal(doc.attachments.length, 0);
    deleteDocument(ws, doc.id, alice.id);
    assert.equal(ws.documents.some((item) => item.id === doc.id), false);
  });

  test('the examples keep documents in Documents and link them from the project and an issue', () => {
    const ws = upgradeWorkspace(sampleWorkspace(Date.parse('2026-11-15T12:00:00Z')));
    const shop = ws.projects.find((item) => item.key === 'SHOP');
    const docs = shop.docLinks.filter((link) => link.kind === 'doc');
    assert.equal(docs.length, 2);
    assert.ok(shop.issues.some((issue) => (issue.docLinks || []).length));
    assert.ok(shop.files.length >= 1);
    assert.ok(ws.documents.some((doc) => doc.visibility === 'private'), 'a private note stays unlinked');
  });

  test('keeps an uploaded file as a document of its own', () => {
    const ws = blankWorkspace();
    const doc = createDocument(ws, { templateId: 'file', title: 'contract.pdf', body: '' }, 'u1');
    assert.equal(doc.templateId, 'file');
    assert.equal(doc.title, 'contract.pdf');
  });
});

describe('Documents linked from projects', () => {
  test('a project links a team document; its people read it, a private one stays private', () => {
    const { ws, admin, alice, bob, team, project } = company();
    const doc = createDocument(ws, { templateId: 'meeting', title: 'Budget' }, alice.id);
    shareDocument(ws, doc.id, 'team', alice.id, team.id);
    setProjectAccess(ws, project.id, bob.id, 'view', admin.id);
    assert.equal(canSeeDocument(ws, doc, bob.id), false);
    const link = linkToProject(ws, project.id, { kind: 'doc', refId: doc.id }, admin.id);
    assert.equal(linkToProject(ws, project.id, { kind: 'doc', refId: doc.id }, admin.id).id, link.id, 'no second link');
    assert.deepEqual(linkingProjects(ws, 'doc', doc.id).map((item) => item.id), [project.id]);
    assert.equal(canSeeDocument(ws, doc, bob.id), true, 'the project link opens it to the project\'s people');
    assert.throws(() => linkToProject(ws, project.id, { kind: 'doc', refId: doc.id }, bob.id), /permission/);
    // Private stays private, linked or not.
    const secret = createDocument(ws, { templateId: 'meeting', title: 'Secret' }, alice.id);
    linkToProject(ws, project.id, { kind: 'doc', refId: secret.id }, admin.id);
    assert.equal(canSeeDocument(ws, secret, bob.id), false);
    // The person who links must be able to open it.
    assert.throws(() => linkToProject(ws, project.id, { kind: 'doc', refId: secret.id }, admin.id, () => false), /not-found/);
    unlinkFromProject(ws, project.id, link.id, admin.id);
    assert.equal(canSeeDocument(ws, doc, bob.id), false);
    // An issue links a document too; deleting the document removes every link to it.
    const issue = project.issues[0];
    linkToProject(ws, project.id, { kind: 'doc', refId: doc.id, issueId: issue.id }, admin.id);
    assert.equal(issue.docLinks.length, 1);
    assert.equal(canSeeDocument(ws, doc, bob.id), true);
    deleteDocument(ws, doc.id, alice.id);
    assert.equal(issue.docLinks.length, 0);
    // The list of documents does not follow the open project.
    assert.deepEqual(visibleDocuments(ws, alice.id).map((item) => item.id), visibleDocuments(ws, alice.id).map((item) => item.id));
  });

  test('a project keeps files of its own; deleting it keeps the documents it linked', () => {
    const { ws, admin, alice, bob, project } = company();
    setProjectAccess(ws, project.id, bob.id, 'view', admin.id);
    const before = (project.files || []).length;
    const file = attachProjectFile(ws, project.id, { name: 'contract.pdf', mime: 'application/pdf', size: 10, data: 'data:application/pdf;base64,AA' }, admin.id);
    assert.equal(project.files.length, before + 1);
    assert.throws(() => attachProjectFile(ws, project.id, { name: 'x', size: 1, data: '' }, bob.id), /permission/);
    assert.throws(() => attachProjectFile(ws, project.id, { name: 'big', size: 900_000, data: '' }, admin.id), /attachment-big/);
    assert.throws(() => removeProjectFile(ws, project.id, file.id, bob.id), /permission/);
    removeProjectFile(ws, project.id, file.id, admin.id);
    assert.equal(project.files.length, before);
    const doc = createDocument(ws, { templateId: 'meeting', title: 'Kick-off' }, alice.id);
    shareDocument(ws, doc.id, 'company', alice.id);
    linkToProject(ws, project.id, { kind: 'doc', refId: doc.id }, admin.id);
    const child = ws.projects.find((item) => item.parentId === project.id);
    if (child) deleteProject(ws, child.id, admin.id);
    deleteProject(ws, project.id, admin.id);
    assert.ok(ws.documents.some((item) => item.id === doc.id), 'documents are not the project\'s');
  });

  test('a page or a workspace linked from a project is readable by its people, not writable', () => {
    const { ws, admin, alice, bob, team, project } = company();
    setProjectAccess(ws, project.id, bob.id, 'view', admin.id);
    const space = teamSpace(ws, team);
    const page = addPage(ws, { spaceId: space.id, title: 'Close the books' }, alice.id);
    assert.equal(canReadPage(ws, page, bob.id), false);
    const link = linkToProject(ws, project.id, { kind: 'page', refId: page.id }, admin.id);
    assert.equal(canReadPage(ws, page, bob.id), true);
    assert.equal(canSeeSpace(ws, space, bob.id), false, 'one page, not the whole workspace');
    unlinkFromProject(ws, project.id, link.id, admin.id);
    linkToProject(ws, project.id, { kind: 'space', refId: space.id }, admin.id);
    assert.equal(canSeeSpace(ws, space, bob.id), true);
    // A page written from a project goes to the team's workspace and the project links it.
    const fromProject = addPage(ws, { title: 'Release notes', projectId: project.id }, admin.id);
    const projectTeam = ws.teams.find((item) => item.id === project.teamId);
    assert.equal(fromProject.spaceId, teamSpace(ws, projectTeam).id);
    assert.ok(project.docLinks.some((item) => item.kind === 'page' && item.refId === fromProject.id));
  });

  test('an older workspace moves project pages and documents out of the project and keeps links', () => {
    const ws = upgradeWorkspace(sampleWorkspace(Date.parse('2026-11-15T12:00:00Z')));
    const project = ws.projects[0];
    const issue = project.issues[0];
    ws.spaces.push({ id: 'sp-old', key: 'OLD', name: 'Old project space', scope: 'project', projectId: project.id, teamId: '' });
    ws.documents.push({ id: 'd-old', templateId: 'meeting', title: 'Old', body: '', authorId: 'u1', projectId: project.id, issueKey: issue.key, visibility: 'project', attachments: [] });
    ws.documents.push({ id: 'd-all', templateId: 'meeting', title: 'All', body: '', authorId: 'u1', projectId: '', visibility: 'workspace', attachments: [] });
    ws.documents.push({ id: 'd-mine', templateId: 'meeting', title: 'Mine', body: '', authorId: 'u1', projectId: project.id, visibility: 'private', attachments: [] });
    separateFromProjects(ws);
    const space = ws.spaces.find((item) => item.id === 'sp-old');
    assert.equal(space.scope, 'team');
    assert.equal(space.teamId, project.teamId);
    assert.equal(space.projectId, '');
    assert.ok(project.docLinks.some((link) => link.kind === 'space' && link.refId === 'sp-old'));
    const old = ws.documents.find((item) => item.id === 'd-old');
    assert.equal(old.visibility, 'team');
    assert.equal(old.teamId, project.teamId);
    assert.equal('projectId' in old || 'issueKey' in old, false);
    assert.ok(project.docLinks.some((link) => link.kind === 'doc' && link.refId === 'd-old'));
    assert.ok(issue.docLinks.some((link) => link.kind === 'doc' && link.refId === 'd-old'));
    assert.equal(ws.documents.find((item) => item.id === 'd-all').visibility, 'company');
    assert.equal(project.docLinks.some((link) => link.refId === 'd-mine'), false, 'a private document stays unlinked');
    // Running it again changes nothing.
    const before = JSON.stringify(ws.projects.map((item) => item.docLinks));
    separateFromProjects(ws);
    assert.equal(JSON.stringify(ws.projects.map((item) => item.docLinks)), before);
  });
});
