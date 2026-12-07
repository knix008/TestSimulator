import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { attachFiles, filesOf, mayAttach, projectFiles, removeFile } from '../../src/domain/attach.js';
import { addTask, ensureSchedule } from '../../src/domain/schedule.js';
import { addComment, addUser } from '../../src/domain/store.js';
import { renderRight, renderView } from '../../src/ui/pages.js';

const NOW = Date.parse('2026-11-15T12:00:00Z');
const FILE = { name: 'spec.txt', mime: 'text/plain', size: 5, data: 'data:text/plain;base64,aGVsbG8=' };

function setup() {
  setLanguage('en');
  const ws = sampleWorkspace(NOW);
  const project = ws.projects.find((item) => item.key === 'SHOP');
  ws.activeProjectId = project.id;
  const me = ws.users[0].id;
  return { ws, project, me };
}

function context(ws, project, view, ui = {}) {
  return {
    ws, project, user: ws.users[0], desktop: false, version: '1.0.0', now: NOW,
    ui: { view, issueId: 'i9', issueTab: 'details', screenFind: {}, boardId: 'board-scrum', report: 'burndown', ...ui },
    settings: { language: 'en', fontSize: 13, recent: [], customTheme: null, theme: 'light' },
  };
}

describe('Files on project parts', () => {
  test('an issue, a comment, a schedule task, a sprint and a release each keep their own files', () => {
    const { ws, project, me } = setup();
    const issue = project.issues.find((item) => item.id === 'i9');
    const comment = addComment(ws, project.id, issue.id, 'See the file', me);
    const task = addTask(project, { name: 'Design' });
    const refs = [
      { kind: 'issue', projectId: project.id, id: issue.id },
      { kind: 'comment', projectId: project.id, id: comment.id, issueId: issue.id },
      { kind: 'task', projectId: project.id, id: task.id },
      { kind: 'sprint', projectId: project.id, id: project.sprints[0].id },
      { kind: 'version', projectId: project.id, id: project.versions[0].id },
    ];
    for (const ref of refs) {
      const before = filesOf(ws, ref).length;
      const added = attachFiles(ws, ref, [FILE, { ...FILE, name: 'two.txt' }], me);
      assert.equal(added.length, 2, ref.kind);
      assert.equal(filesOf(ws, ref).length, before + 2, ref.kind);
      assert.equal(added[0].authorId, me);
      removeFile(ws, ref, added[0].id, me);
      assert.equal(filesOf(ws, ref).length, before + 1, ref.kind);
    }
    // Every part's files can be found by id, and a task keeps its files when the schedule is normalised.
    assert.equal(projectFiles(project).filter((file) => file.name === 'two.txt').length, 5);
    ensureSchedule(project);
    assert.equal(project.schedule.tasks.find((item) => item.id === task.id).attachments.length, 1);
  });

  test('too big a file is refused, and only the author adds files to a comment', () => {
    const { ws, project, me } = setup();
    const ref = { kind: 'issue', projectId: project.id, id: 'i9' };
    assert.throws(() => attachFiles(ws, ref, [{ ...FILE, size: 800_000 }], me), /attachment-big/);
    const other = addUser(ws, { name: 'Viewer', email: 'viewer@example.com' });
    const comment = addComment(ws, project.id, 'i9', 'mine', me);
    assert.equal(mayAttach(ws, { kind: 'comment', projectId: project.id, id: comment.id, issueId: 'i9' }, other.id), false);
    assert.throws(() => attachFiles(ws, { kind: 'comment', projectId: project.id, id: comment.id, issueId: 'i9' }, [FILE], other.id), /permission/);
    assert.throws(() => attachFiles(ws, { kind: 'sprint', projectId: project.id, id: 'missing' }, [FILE], me), /not-found/);
  });

  test('the screens offer files where they belong and accept dropped files', () => {
    const { ws, project, me } = setup();
    const issue = project.issues.find((item) => item.id === 'i9');
    addComment(ws, project.id, issue.id, 'Comment with a file', me);
    const issuePage = renderView(context(ws, project, 'issue'));
    assert.match(issuePage, new RegExp(`class="page issue" data-file-drop="issue\\|${project.id}\\|i9\\|"`));
    assert.match(issuePage, /data-action="pick-files" data-ref="comment\|/);
    assert.match(renderRight(context(ws, project, 'issue')), new RegExp(`data-action="pick-files" data-ref="issue\\|${project.id}\\|i9\\|"`));
    assert.match(renderView(context(ws, project, 'backlog')), /data-action="pick-files" data-ref="sprint\|/);
    attachFiles(ws, { kind: 'version', projectId: project.id, id: project.versions[0].id }, [FILE], me);
    assert.match(renderView(context(ws, project, 'releases')), /class="file-link"[^>]*>spec\.txt</);
    const task = addTask(project, { name: 'Design' });
    attachFiles(ws, { kind: 'task', projectId: project.id, id: task.id }, [FILE], me);
    const schedule = renderView(context(ws, project, 'schedule', { planTask: task.id }));
    assert.match(schedule, /class="plan-files"/);
    assert.match(schedule, /Task files · Design/);
    assert.match(schedule, new RegExp(`data-file-drop="task\\|${project.id}\\|${task.id}\\|"`));
  });
});
