// Application settings (defaults, repairs, storage) and the recent files and
// folders lists.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as S from '../../src/domain/settings.js';
import * as Rc from '../../src/domain/recent.js';
import { THEME_IDS } from '../../src/themes.js';

/** A localStorage stand-in. */
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}
const brokenStorage = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('full'); },
};

test('defaults per language', () => {
  const ko = S.defaultSettings('ko');
  const en = S.defaultSettings('en');
  assert.equal(ko.language, 'ko');
  assert.equal(en.language, 'en');
  assert.deepEqual([ko.displayStyle, ko.meshQuality, ko.orbitMode, ko.orbitSpeed, ko.unitSystem, ko.defaultWorkbench], ['shadedEdges', 'normal', 'turntable', 1, 'mm', 'partdesign']);
  assert.ok(ko.showAxes && ko.keepWorkbench && ko.workbenchOnSketch && ko.editDimOnCreate && !ko.perspectiveView && !ko.invertZoom);
  assert.deepEqual([ko.importOptions, ko.exportOptions, ko.lastWorkbench, ko.lastExport], [{}, {}, '', '']);
});

test('normalizeSettings fills gaps and keeps the language consistent', () => {
  const s1 = S.normalizeSettings({ language: 'en' }, 'ko');
  assert.equal(s1.language, 'en');
  assert.equal(s1.displayStyle, 'shadedEdges', 'missing keys get their defaults');
  assert.equal(S.normalizeSettings({ language: 'fr' }, 'en').language, 'en', 'an unknown language falls back');
  assert.equal(S.normalizeSettings({}, 'ko').language, 'ko');
});

test('normalizeSettings clamps every number', () => {
  const low = S.normalizeSettings({ fontSize: 1, zoom: 5, animationSpeed: -10, backgroundOpacity: -1, leftWidth: 0, rightWidth: 0, rowHeight: 1 }, 'ko');
  assert.deepEqual([low.fontSize, low.zoom, low.animationSpeed, low.backgroundOpacity, low.leftWidth, low.rightWidth, low.rowHeight], [S.FONT_SIZE.min, S.ZOOM.min, 0, 0, S.PANEL_MIN.left, S.PANEL_MIN.right, 20]);
  const high = S.normalizeSettings({ fontSize: 99, zoom: 900, animationSpeed: 1000, backgroundOpacity: 500, leftWidth: 5000, rightWidth: 5000, rowHeight: 99 }, 'ko');
  assert.deepEqual([high.fontSize, high.zoom, high.animationSpeed, high.backgroundOpacity, high.leftWidth, high.rightWidth, high.rowHeight], [S.FONT_SIZE.max, S.ZOOM.max, 300, 100, 600, 600, 44]);
  const junk = S.normalizeSettings({ fontSize: 'big', zoom: 'x', rowHeight: NaN }, 'ko');
  const base = S.defaultSettings('ko');
  assert.deepEqual([junk.fontSize, junk.zoom, junk.rowHeight], [base.fontSize, 100, 26]);
});

test('normalizeSettings repairs choices, booleans and text', () => {
  const base = S.defaultSettings('ko');
  const bad = S.normalizeSettings({
    theme: 'nope', fontWeight: 450, fontStyle: 'wavy', backgroundKind: 'video', animation: 'gantt', backgroundFit: 'zoom',
    displayStyle: 'cartoon', meshQuality: 'ultra', orbitMode: 'spin', orbitSpeed: 99, unitSystem: 'furlong', defaultWorkbench: 'cooking',
    perspectiveView: 'yes', importOptions: 'x', exportOptions: [1], fontFamily: 12, backgroundImage: 7, lastDirectory: '', showGrid: 'yes',
  }, 'ko');
  assert.deepEqual(
    [bad.theme, bad.fontWeight, bad.fontStyle, bad.backgroundKind, bad.animation, bad.backgroundFit, bad.displayStyle, bad.meshQuality, bad.orbitMode, bad.orbitSpeed, bad.unitSystem, bad.defaultWorkbench, bad.perspectiveView, bad.importOptions, bad.exportOptions, bad.fontFamily, bad.backgroundImage, bad.lastDirectory, bad.showGrid],
    [base.theme, base.fontWeight, base.fontStyle, base.backgroundKind, base.animation, base.backgroundFit, 'shadedEdges', 'normal', 'turntable', S.ORBIT_SPEED.max, 'mm', 'partdesign', false, {}, {}, '', null, null, true],
  );
  assert.equal(S.normalizeSettings({ orbitSpeed: 0 }, 'ko').orbitSpeed, S.ORBIT_SPEED.min);
  assert.equal(S.normalizeSettings({ orbitSpeed: 1.234 }, 'ko').orbitSpeed, 1.2, 'rounded to a tenth');
  const good = S.normalizeSettings({
    theme: THEME_IDS[3], fontWeight: 600, displayStyle: 'wireframe', meshQuality: 'fine', orbitMode: 'trackball', unitSystem: 'in', defaultWorkbench: 'draft',
    showGrid: false, perspectiveView: true, fontFamily: 'Arial', lastDirectory: 'C:\\Models', importOptions: { step: { heal: true } },
  }, 'ko');
  assert.deepEqual(
    [good.theme, good.fontWeight, good.displayStyle, good.meshQuality, good.orbitMode, good.unitSystem, good.defaultWorkbench, good.showGrid, good.perspectiveView, good.fontFamily, good.lastDirectory, good.importOptions],
    [THEME_IDS[3], 600, 'wireframe', 'fine', 'trackball', 'in', 'draft', false, true, 'Arial', 'C:\\Models', { step: { heal: true } }],
  );
  for (const id of S.WORKBENCH_IDS) assert.equal(S.normalizeSettings({ defaultWorkbench: id }, 'ko').defaultWorkbench, id);
});

test('loadSettings / storeSettings with a storage object', () => {
  const storage = memoryStorage();
  const loaded = S.loadSettings(storage);
  assert.ok(['ko', 'en'].includes(loaded.language), 'empty storage: defaults');
  const mine = { ...S.defaultSettings('en'), zoom: 120, theme: THEME_IDS[1] };
  assert.equal(S.storeSettings(storage, mine), true);
  assert.deepEqual(JSON.parse(storage.data.get(S.STORAGE_KEY)), mine);
  assert.deepEqual(S.loadSettings(storage), mine);
  storage.setItem(S.STORAGE_KEY, '{broken');
  const fallback = S.loadSettings(storage);
  assert.equal(fallback.zoom, 100, 'broken JSON gives the defaults');
  storage.setItem(S.STORAGE_KEY, JSON.stringify({ language: 'ko', zoom: 999 }));
  assert.equal(S.loadSettings(storage).zoom, S.ZOOM.max, 'stored values are repaired');
  assert.equal(S.loadSettings(brokenStorage).zoom, 100, 'a blocked storage gives the defaults');
  assert.equal(S.storeSettings(brokenStorage, mine), false);
  assert.equal(S.loadSettings(null).zoom, 100, 'no storage at all');
  assert.equal(S.storeSettings(undefined, mine), true, 'nothing to write to is not an error');
});

test('addRecent puts the newest first, without duplicates', () => {
  let list = [];
  list = Rc.addRecent(list, { path: 'C:\\Plans\\a.myocad', title: 'A', at: 1 });
  list = Rc.addRecent(list, { path: 'C:\\Plans\\b.myocad', at: 2 });
  assert.deepEqual(list.map((item) => item.path), ['C:\\Plans\\b.myocad', 'C:\\Plans\\a.myocad']);
  assert.deepEqual(list[1], { path: 'C:\\Plans\\a.myocad', title: 'A', web: false, at: 1 });
  assert.equal(list[0].title, '');
  list = Rc.addRecent(list, { path: 'c:/plans/A.MYOCAD', title: 'A again', web: 1, at: 3 });
  assert.deepEqual(list.map((item) => item.path), ['c:/plans/A.MYOCAD', 'C:\\Plans\\b.myocad'], 'the same file, written differently');
  assert.deepEqual([list[0].title, list[0].web], ['A again', true]);
  assert.equal(typeof Rc.addRecent([], { path: 'x' })[0].at, 'number', 'the time defaults to now');
});

test('addRecent keeps at most ten', () => {
  let list = [];
  for (let i = 0; i < 15; i++) list = Rc.addRecent(list, { path: `/p/${i}.myocad` });
  assert.equal(list.length, Rc.MAX_RECENT);
  assert.equal(list[0].path, '/p/14.myocad');
  assert.equal(list.at(-1).path, '/p/5.myocad');
  assert.equal(Rc.addRecent(list, { path: '/new' }, 3).length, 3, 'a smaller maximum');
});

test('removeRecent matches like addRecent', () => {
  const list = [{ path: 'C:\\A\\x.myocad' }, { path: '/b/y.myocad' }];
  assert.deepEqual(Rc.removeRecent(list, 'c:/a/X.myocad'), [{ path: '/b/y.myocad' }]);
  assert.deepEqual(Rc.removeRecent(list, '/nope'), list);
  assert.equal(list.length, 2, 'the list itself is not changed');
});

test('recent files and recent folders are stored separately', () => {
  const storage = memoryStorage();
  assert.deepEqual(Rc.loadRecent(storage), []);
  assert.deepEqual(Rc.loadRecentDirs(storage), []);
  const files = [{ path: '/a.myocad', title: 'A' }, { path: '/b.myocad', title: 'B' }];
  const dirs = [{ path: '/plans' }];
  Rc.storeRecent(storage, files);
  Rc.storeRecentDirs(storage, dirs);
  assert.deepEqual(Rc.loadRecent(storage), files);
  assert.deepEqual(Rc.loadRecentDirs(storage), dirs);
  assert.ok(storage.data.has(S.RECENT_KEY) && storage.data.has(S.RECENT_DIRS_KEY));
  assert.notEqual(S.RECENT_KEY, S.RECENT_DIRS_KEY);
  Rc.storeRecent(storage, Array.from({ length: 20 }, (_, i) => ({ path: `/${i}` })));
  assert.equal(JSON.parse(storage.data.get(S.RECENT_KEY)).length, Rc.MAX_RECENT, 'stored lists are capped');
});

test('loading recent lists survives bad data', () => {
  const storage = memoryStorage({
    [S.RECENT_KEY]: JSON.stringify([{ path: '/ok' }, null, { path: '' }, { path: 7 }, 'x', { title: 'no path' }]),
    [S.RECENT_DIRS_KEY]: '{not json',
  });
  assert.deepEqual(Rc.loadRecent(storage), [{ path: '/ok' }]);
  assert.deepEqual(Rc.loadRecentDirs(storage), []);
  storage.setItem(S.RECENT_KEY, JSON.stringify({ path: '/x' }));
  assert.deepEqual(Rc.loadRecent(storage), [], 'not a list');
  storage.setItem(S.RECENT_KEY, JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ path: `/${i}` }))));
  assert.equal(Rc.loadRecent(storage).length, Rc.MAX_RECENT);
  assert.deepEqual(Rc.loadRecent(brokenStorage), []);
  assert.deepEqual(Rc.loadRecent(null), []);
  assert.doesNotThrow(() => Rc.storeRecent(brokenStorage, [{ path: '/x' }]));
  assert.doesNotThrow(() => Rc.storeRecentDirs(null, []));
});

test('start page background: random at start (default on) and an automatic change interval from a fixed list', () => {
  const base = S.normalizeSettings({});
  assert.equal(base.animationRandom, true);
  assert.equal(base.animationInterval, 30);
  assert.equal(S.normalizeSettings({ animationRandom: false }).animationRandom, false);
  for (const n of S.ANIMATION_INTERVALS) assert.equal(S.normalizeSettings({ animationInterval: n }).animationInterval, n);
  assert.equal(S.normalizeSettings({ animationInterval: '60' }).animationInterval, 60, 'a stored string is read as a number');
  assert.equal(S.normalizeSettings({ animationInterval: 7 }).animationInterval, 30, 'not one of the choices: the default');
  assert.ok(S.ANIMATION_INTERVALS.includes(0), 'can be turned off');
});

/** A Storage like localStorage (length, key, removeItem), for the reset after a new installation. */
function fullStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

test('a new installation resets the preferences once and keeps the user data', () => {
  const saved = { ...S.defaultSettings(), theme: 'monokai', zoom: 150, showLeftPanel: false, showRightPanel: false, fontSize: 18,
    backgroundImage: 'bg.png', backgroundName: '산.png', lastDirectory: 'D:\Plans', tutorialOffered: true, tutorialDone: true };
  const storage = fullStorage({
    [S.STORAGE_KEY]: JSON.stringify(saved),
    [S.RECENT_KEY]: '[{"path":"D:\\a.myocad"}]',
    [S.RECENT_DIRS_KEY]: '["D:\\Plans"]',
    [S.SESSION_KEY]: '{"files":["D:\\a.myocad"]}',
    'myopencad.columns.v1': '{"task:entry":{"name":400}}',
    'myopencad.popup.settings': '{"x":10}',
    [S.PRINT_KEY]: '{"orientation":"portrait"}',
    'other.app': 'untouched',
  });
  assert.equal(S.resetForNewInstall(storage, undefined), false, 'no installer token: nothing happens');
  assert.equal(S.resetForNewInstall(storage, '777'), true);
  const now = S.loadSettings(storage);
  const base = S.defaultSettings();
  assert.deepEqual([now.theme, now.zoom, now.showLeftPanel, now.showRightPanel, now.fontSize], [base.theme, base.zoom, base.showLeftPanel, base.showRightPanel, base.fontSize], 'preferences are the defaults again');
  assert.deepEqual([now.backgroundImage, now.backgroundName, now.lastDirectory, now.tutorialOffered, now.tutorialDone],
    ['bg.png', '산.png', 'D:\Plans', true, true], 'background image, last folder and tutorial history stay');
  for (const key of [S.RECENT_KEY, S.RECENT_DIRS_KEY, S.SESSION_KEY]) assert.ok(storage.data.has(key), `${key} stays`);
  for (const key of ['myopencad.columns.v1', 'myopencad.popup.settings', S.PRINT_KEY]) assert.equal(storage.data.has(key), false, `${key} is reset`);
  assert.equal(storage.data.get('other.app'), 'untouched', 'only MyOpenCAD keys');
  S.storeSettings(storage, { ...now, theme: 'onedark' });
  assert.equal(S.resetForNewInstall(storage, '777'), false, 'the same installation: once only');
  assert.equal(S.loadSettings(storage).theme, 'onedark', 'a choice made after the reset stays');
  assert.equal(S.resetForNewInstall(storage, '888'), true, 'the next installation resets again');
  assert.equal(S.resetForNewInstall(brokenStorage, '1'), false, 'blocked storage: no crash');
});

test('the bottom (Problems) panel: shown by default, height kept within its limits', () => {
  const base = S.defaultSettings('ko');
  assert.equal(base.showBottomPanel, true);
  assert.ok(base.bottomHeight >= S.PANEL_MIN.bottom);
  assert.equal(S.PANEL_MIN.bottom, 90);
  assert.ok(S.BOTTOM_MAX_SHARE > 0 && S.BOTTOM_MAX_SHARE <= 0.6);
  assert.equal(S.normalizeSettings({ bottomHeight: 10 }, 'ko').bottomHeight, S.PANEL_MIN.bottom);
  assert.equal(S.normalizeSettings({ bottomHeight: 'tall' }, 'ko').bottomHeight, base.bottomHeight);
  assert.equal(S.normalizeSettings({ bottomHeight: 260.4 }, 'ko').bottomHeight, 260);
  assert.equal(S.normalizeSettings({ showBottomPanel: 'no' }, 'ko').showBottomPanel, true, 'not a boolean: the default');
  assert.equal(S.normalizeSettings({ showBottomPanel: false }, 'ko').showBottomPanel, false);
});

test('the first start after the installer opens in the language chosen there', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(S.applyInstallLanguage(storage, undefined), false, 'no installer: nothing happens');
  assert.equal(S.applyInstallLanguage(storage, 'fr'), false);
  assert.equal(data.size, 0);
  assert.equal(S.applyInstallLanguage(storage, 'en'), true);
  assert.equal(S.loadSettings(storage).language, 'en', 'a first start');
  assert.equal(S.applyInstallLanguage(storage, 'ko'), true);
  assert.equal(S.loadSettings(storage).language, 'ko');
  data.set(S.STORAGE_KEY, JSON.stringify({ language: 'ko', theme: 'nord', unitSystem: 'cm' }));
  S.applyInstallLanguage(storage, 'en');
  assert.deepEqual([S.loadSettings(storage).language, S.loadSettings(storage).theme, S.loadSettings(storage).unitSystem], ['en', 'nord', 'cm'], 'kept settings stay, the language changes');
  data.set(S.STORAGE_KEY, '{broken');
  S.applyInstallLanguage(storage, 'en');
  assert.equal(S.loadSettings(storage).language, 'en', 'unreadable settings do not stop it');
});
