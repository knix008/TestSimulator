import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { addComment, upgradeWorkspace } from '../../src/domain/store.js';
import { planItems } from '../../src/domain/services.js';
import { renderBottom } from '../../src/ui/bottom.js';
import { plansView } from '../../src/ui/extra.js';
import { renderModal } from '../../src/ui/chrome.js';
import { dataUrlText, fileLook } from '../../src/ui/fileview.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
setLanguage('en');

function workspace(id = 'shop') {
  const ws = upgradeWorkspace(exampleWorkspace(id, NOW, 'en'));
  return { ws, project: ws.projects[0], user: (who) => ws.users.find((item) => item.id === who) };
}

const ctxOf = (ws, project, user, ui = {}, settings = {}) => ({ ws, project, user, ui: { screenFind: {}, ...ui }, settings: { language: 'en', ...settings }, now: NOW });
const attr = (html, name) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((match) => match[1]);

describe('Cross-project plan rows open what they name', () => {
  test('an epic row opens its issue and a version row opens its project\'s releases', () => {
    const { ws, project, user } = workspace('car');
    const html = plansView(ctxOf(ws, project, user('u1')));
    const items = planItems(ws);
    assert.ok(items.some((item) => item.kind === 'epic') && items.some((item) => item.kind === 'version'));
    for (const item of items) {
      const kind = item.kind === 'version' ? 'version' : 'issue';
      assert.ok(html.includes(`data-action="planner-open" data-project="${item.projectId}" data-kind="${kind}" data-id="${item.id}"`), `${item.kind} ${item.label}`);
    }
    assert.ok(!/<div class="link-row">/.test(html), 'no plan row is left without an action');
  });
});

describe('Bottom panel rows open what they are about', () => {
  test('a notification row opens its issue', () => {
    const { ws, project, user } = workspace();
    const issue = project.issues[0];
    const me = user('u1');
    addComment(ws, project.id, issue.id, `@${me.name} please look`, 'u2');
    const html = renderBottom(ctxOf(ws, project, me, {}, { bottomTab: 'notices' }));
    const rows = html.match(/<button type="button" class="bottom-row[^"]*" data-action="(mark-read|open-inbox)"[^>]*>/g) || [];
    assert.ok(rows.length >= 1, 'the notice is listed');
    assert.ok(rows.some((row) => row.includes(`data-issue="${issue.id}"`)), 'it carries its issue');
  });

  test('a comment row opens its issue at that comment', () => {
    const { ws, project, user } = workspace();
    const issue = project.issues.find((item) => (item.comments || []).length);
    const html = renderBottom(ctxOf(ws, project, user('u1'), { issueId: issue.id }, { bottomTab: 'comments' }));
    const ids = attr(html, 'data-comment');
    assert.deepEqual(ids.sort(), issue.comments.map((comment) => comment.id).sort());
    assert.equal((html.match(/class="bottom-comment" data-action="open-issue-comment"/g) || []).length, issue.comments.length);
  });

  test('a linked document opens and a file opens in the file viewer', () => {
    const { ws, project, user } = workspace();
    assert.ok((project.files || []).length && (project.docLinks || []).length);
    const html = renderBottom(ctxOf(ws, project, user('u1'), {}, { bottomTab: 'files' }));
    assert.equal((html.match(/data-action="open-link"/g) || []).length, project.docLinks.length);
    for (const file of project.files) assert.ok(html.includes(`data-action="view-project-file" data-project="${project.id}" data-id="${file.id}"`), file.name);
    assert.ok(!/<a class="bottom-row"/.test(html), 'no row is a bare download link');
  });
});

describe('The file viewer', () => {
  const text = (body, mime = 'text/plain') => `data:${mime};base64,${Buffer.from(`﻿${body}`, 'utf8').toString('base64')}`;

  test('kinds: picture, pdf, text and other', () => {
    assert.equal(fileLook({ name: 'a.png', mime: 'image/png', data: 'data:image/png;base64,AA==' }), 'picture');
    assert.equal(fileLook({ name: 'a.pdf', mime: 'application/pdf', data: 'data:application/pdf;base64,AA==' }), 'pdf');
    assert.equal(fileLook({ name: 'notes.md', mime: '', data: 'data:application/octet-stream;base64,AA==' }), 'text');
    assert.equal(fileLook({ name: 'a.bin', mime: 'application/octet-stream', data: 'data:application/octet-stream;base64,AA==' }), 'other');
    assert.equal(fileLook({ name: 'a.png', mime: 'image/png', data: '' }), 'other', 'nothing to show without data');
  });

  test('text comes out as UTF-8 without the byte-order mark', () => {
    assert.equal(dataUrlText(text('출시 점검표\n- Tests pass')), '출시 점검표\n- Tests pass');
    assert.equal(dataUrlText('data:text/plain,a%20b'), 'a b');
  });

  test('the dialog shows the text, the facts and a download', () => {
    const { ws, project, user } = workspace();
    const file = { id: 'f-test', name: 'notes.txt', mime: 'text/plain', size: 20, by: 'u2', created: '2026-12-08T00:00:00Z', data: text('<b>hello</b>') };
    project.files.push(file);
    const html = renderModal(ctxOf(ws, project, user('u1'), { modal: { kind: 'file-view', projectId: project.id, id: file.id } }));
    assert.ok(html.includes('class="modal file-view"'));
    assert.ok(html.includes('&lt;b&gt;hello&lt;/b&gt;'), 'text is escaped');
    assert.ok(html.includes(`download="notes.txt"`));
    assert.ok(html.includes(user('u2').name));
    assert.equal(renderModal(ctxOf(ws, project, user('u1'), { modal: { kind: 'file-view', projectId: project.id, id: 'nope' } })), '');
  });
});
