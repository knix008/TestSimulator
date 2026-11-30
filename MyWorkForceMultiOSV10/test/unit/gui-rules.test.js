import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openRepository } from '../../server/repository.mjs';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { hasView, landingView } from '../../src/domain/teams.js';
import { ADMIN_VIEWS, takeShortcut } from '../../src/ui/shortcuts.js';

describe('Screens a project has', () => {
  test('a schedule-only project has no board: it opens on its schedule, and other screens stay', () => {
    const project = { type: 'business', methods: ['schedule'] };
    assert.equal(hasView(project, 'board'), false);
    assert.equal(hasView(project, 'backlog'), false);
    assert.equal(hasView(project, 'schedule'), true);
    assert.equal(hasView(project, 'issue'), true, 'an issue is not a method screen');
    assert.equal(hasView(project, 'project-docs'), true);
    assert.equal(landingView(project), 'schedule');
    assert.equal(landingView({ type: 'software', methods: ['scrum'] }), 'board');
    assert.equal(landingView({ type: 'service', methods: ['service'] }), 'queues');
  });

  test('shortcuts guard only the administrator\'s screens; settings are everyone\'s', () => {
    assert.deepEqual([...ADMIN_VIEWS].sort(), ['audit', 'extensions', 'users']);
    assert.deepEqual(takeShortcut({ key: ',', ctrlKey: true, target: {} }), { id: 'go', view: 'settings' });
    assert.deepEqual(takeShortcut({ key: '#', code: 'Digit3', ctrlKey: true, shiftKey: true, target: {} }), { id: 'panel', panel: 'bottom' });
  });
});

describe('Replacing the whole workspace', () => {
  test('someone other than the administrator may not save a workspace that drops a project', async () => {
    const repository = await openRepository({ engine: 'sqlite', file: ':memory:' });
    const ws = upgradeWorkspace(sampleWorkspace(Date.parse('2026-11-15T12:00:00Z')));
    await repository.writeWorkspace(ws, 0);
    const emptied = { ...structuredClone(ws), projects: [] };
    await assert.rejects(() => repository.writeWorkspace(emptied, 1, { trusted: false }), /permission/);
    // The administrator (a trusted save) may.
    await repository.writeWorkspace(structuredClone(emptied), 1, { trusted: true });
    assert.equal((await repository.readWorkspace()).projects.length, 0);
  });
});
