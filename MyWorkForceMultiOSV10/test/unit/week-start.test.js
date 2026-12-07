import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { DEFAULTS } from '../../src/domain/settings.js';
import { weekOrder, weekStartKey, weekStartOf } from '../../src/domain/week.js';
import { monthSvg } from '../../src/domain/export/views.js';
import { renderView } from '../../src/ui/pages.js';

const NOW = Date.parse('2026-11-15T12:00:00Z');
const DAY = 86_400_000;

function context(view, weekStart) {
  setLanguage('en');
  const ws = sampleWorkspace(NOW);
  const project = ws.projects.find((item) => item.key === 'SHOP');
  ws.activeProjectId = project.id;
  ws.users[0].admin = true;
  return {
    ws, project, user: ws.users[0], desktop: false, version: '1.0.0', now: NOW,
    ui: { view, settingsTab: 'calendar', planner: { mode: 'month', date: '2026-11-15' }, screenFind: {} },
    settings: { language: 'en', fontSize: 13, recent: [], customTheme: null, theme: 'light', ...(weekStart ? { weekStart } : {}) },
  };
}

/** The day names of the work calendar grid, in screen order. */
const calendarDays = (html) => [...html.matchAll(/<div class="cal-day[^"]*"><b>(\w+)<\/b>/g)].map((match) => match[1]);

describe('First day of the week', () => {
  test('Monday by default; Sunday and Saturday reorder the week; nonsense falls back to Monday', () => {
    assert.equal(DEFAULTS.weekStart, 'mon');
    assert.deepEqual(weekOrder('mon'), ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
    assert.deepEqual(weekOrder('sun'), ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
    assert.deepEqual(weekOrder('sat'), ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri']);
    assert.equal(weekStartKey('someday'), 'mon');
    const sunday = Date.UTC(2026, 10, 15);
    assert.equal(weekStartOf(sunday, 'mon'), sunday - 6 * DAY);
    assert.equal(weekStartOf(sunday, 'sun'), sunday);
    assert.equal(weekStartOf(sunday, 'sat'), sunday - DAY);
  });

  test('the settings window has a Calendar tab with the first-day choice and its order', () => {
    const html = renderView(context('settings', 'sun'));
    assert.match(html, /data-action="settings-tab" data-id="calendar"/);
    assert.match(html, /<select data-week-start><option value="mon" >Monday<\/option><option value="sun" selected>Sunday<\/option><option value="sat" >Saturday<\/option><\/select>/);
    const preview = [...html.matchAll(/class="week-preview-day[^"]*">(\w+)</g)].map((match) => match[1]);
    assert.deepEqual(preview, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  });

  test('the work calendar lays its days out from the chosen first day', () => {
    assert.deepEqual(calendarDays(renderView(context('calendar'))), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(calendarDays(renderView(context('calendar', 'sun'))), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    assert.deepEqual(calendarDays(renderView(context('calendar', 'sat'))), ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  });

  test('the planner month and its exported picture start on the same day', () => {
    const head = (html) => [...html.match(/<div class="pl-head">(.*?)<\/div>/)[1].matchAll(/<span>([^<]+)<\/span>/g)].map((match) => match[1]);
    assert.deepEqual(head(renderView(context('planner'))), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(head(renderView(context('planner', 'sun'))), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    const svg = monthSvg([], Date.UTC(2026, 10, 15), 'en', 'Planner', 'sun');
    const names = [...svg.matchAll(/y="56"[^>]*>(\w+)<\/text>/g)].map((match) => match[1]);
    assert.deepEqual(names, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    // November 2026 begins on a Sunday: with Sunday first, the first cell is the 1st.
    assert.match(svg, /<rect x="10" y="64"[^>]*fill="#ffffff"/);
  });
});
