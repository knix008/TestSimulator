import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EXAMPLES, exampleWorkspace } from '../../src/domain/examples.js';
import { TUTORIAL } from '../../src/domain/tutorial.js';
import { upgradeWorkspace } from '../../src/domain/store.js';

const NOW = Date.parse('2026-11-15T12:00:00');

describe('Examples', () => {
  test('offers at least twenty distinct workspaces', () => {
    assert.ok(EXAMPLES.length >= 20);
    assert.equal(new Set(EXAMPLES.map((item) => item.id)).size, EXAMPLES.length);
    assert.equal(new Set(EXAMPLES.map((item) => item.key)).size, EXAMPLES.length);
    for (const item of EXAMPLES) {
      assert.match(item.key, /^[A-Z][A-Z0-9]{1,9}$/);
      const ws = exampleWorkspace(item.id, NOW, 'en');
      assert.ok(ws.projects.length >= 1, item.id);
      const issues = ws.projects.reduce((sum, project) => sum + project.issues.length, 0);
      // A schedule-only example has tasks instead of issues.
      if (item.scheduleOnly) assert.ok(ws.projects[0].schedule.tasks.length >= 4 && issues === 0, item.id);
      else assert.ok(issues >= 4, item.id);
      assert.ok((ws.articles || []).length >= 1, item.id);
      assert.ok((ws.calendars || []).length >= 1, item.id);
      if (item.id !== 'shop' && item.type === 'software') {
        assert.ok(ws.projects[0].sprints.some((sprint) => sprint.state === 'active'), item.id);
      }
    }
  });

  test('the shop sample follows the language asked for', () => {
    const ko = exampleWorkspace('shop', NOW, 'ko');
    const en = exampleWorkspace('shop', NOW, 'en');
    const first = (ws) => ws.projects.find((project) => project.key === 'SHOP').issues.find((issue) => issue.key === 'SHOP-1').summary;
    assert.equal(first(ko), '결제 경험');
    assert.equal(first(en), 'Checkout experience');
    assert.equal(en.users.find((user) => user.id === 'u2').name, 'Minjun Park');
    assert.equal(ko.calendarId || '', '');
    assert.equal(en.projects.some((project) => project.key === 'SUP'), true);
  });

  test('every example in English has no Korean left, and in Korean keeps its Korean names', () => {
    const hangul = /[가-힣]/;
    for (const { id } of EXAMPLES) {
      const ws = upgradeWorkspace(exampleWorkspace(id, NOW, 'en'));
      const found = [];
      const walk = (value, where) => {
        if (typeof value === 'string') { if (hangul.test(value)) found.push(where + '=' + value.slice(0, 30)); return; }
        if (Array.isArray(value)) value.forEach((item, index) => walk(item, where + '[' + index + ']'));
        else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== 'ko') walk(item, where + '.' + key);
      };
      walk(ws, id);
      assert.deepEqual(found, [], id);
      assert.equal(ws.spaces.find((space) => space.scope === 'company').name, 'Company');
      const korean = upgradeWorkspace(exampleWorkspace(id, NOW, 'ko'));
      assert.equal(korean.users.find((user) => user.id === 'u1').name, '김서연');
      assert.equal(korean.spaces.find((space) => space.scope === 'company').name, '회사 공용');
    }
  });

  test('builds an English service example', () => {
    const ws = exampleWorkspace('clinic', NOW, 'en');
    assert.equal(ws.projects[0].name, 'Neighborhood clinic');
    assert.equal(ws.projects[0].issues[0].summary, 'Morning check-in is slow');
    assert.equal(ws.projects[0].type, 'service');
  });
});

describe('Tutorial', () => {
  test('walks through the main screens', () => {
    const views = TUTORIAL.map((step) => step.view);
    for (const view of ['home', 'board', 'backlog', 'issues', 'roadmap', 'knowledge', 'calendar', 'reports', 'help']) {
      assert.ok(views.includes(view), view);
    }
    for (const step of TUTORIAL) {
      assert.ok(step.ko && step.en && step.bodyKo && step.bodyEn);
    }
    assert.deepEqual(TUTORIAL.find((step) => step.view === 'issues').filter, { type: ['bug'] });
  });
});
