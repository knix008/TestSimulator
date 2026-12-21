// The built-in file browser without its window: kinds, filters, order, paths and the trail of folders.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { browseRows, createTrail, crumbsOf, joinPath, kindOf, parentOf, sizeText } from '../../src/core/filebrowse.js';

const E = (name, more = {}) => ({ name, dir: false, size: 0, modified: 0, hidden: false, ...more });
const entries = [
  E('scene.my3d', { size: 300, modified: 3 }), E('Robot.BLEND', { size: 9000, modified: 1 }), E('chair.obj', { size: 20, modified: 2 }),
  E('wood.png', { size: 100, modified: 5 }), E('notes.py', { size: 5, modified: 4 }), E('setup.exe', { size: 1 }), E('.cache', { dir: true, hidden: true }),
  E('textures', { dir: true }), E('Assets', { dir: true }),
];
const names = (rows) => rows.map((e) => e.name);

describe('file browser', () => {
  test('a file is known by its ending, whatever its case', () => {
    assert.deepEqual(['scene.my3d', 'Robot.BLEND', 'chair.obj', 'wood.png', 'notes.py', 'setup.exe', 'README'].map((n) => kindOf(E(n))), ['project', 'blend', 'scene', 'image', 'text', 'other', 'other']);
    assert.equal(kindOf(E('x', { dir: true })), 'folder');
  });
  test('filters show the kinds they name and every folder but hidden ones; words narrow by name', () => {
    assert.deepEqual(names(browseRows(entries)), ['Assets', 'textures', 'chair.obj', 'notes.py', 'Robot.BLEND', 'scene.my3d', 'wood.png'], 'what can be opened, folders first');
    assert.deepEqual(names(browseRows(entries, { filter: 'SCENES' })), ['Assets', 'textures', 'chair.obj', 'Robot.BLEND', 'scene.my3d']);
    assert.deepEqual(names(browseRows(entries, { filter: 'ALL', hidden: true })).slice(0, 3), ['.cache', 'Assets', 'textures']);
    assert.ok(names(browseRows(entries, { filter: 'ALL' })).includes('setup.exe'));
    assert.deepEqual(names(browseRows(entries, { search: 'ROB' })), ['Robot.BLEND']);
  });
  test('sorted by size, date or kind, either way round, folders staying on top', () => {
    assert.deepEqual(names(browseRows(entries, { filter: 'SCENES', sort: 'SIZE', reverse: true })), ['textures', 'Assets', 'Robot.BLEND', 'scene.my3d', 'chair.obj']);
    assert.deepEqual(names(browseRows(entries, { filter: 'SCENES', sort: 'DATE' })).slice(2), ['Robot.BLEND', 'chair.obj', 'scene.my3d']);
    assert.deepEqual(names(browseRows(entries, { filter: 'OPENABLE', sort: 'KIND' })).slice(2), ['Robot.BLEND', 'wood.png', 'scene.my3d', 'chair.obj', 'notes.py']);
  });
  test('paths of both kinds come apart into folders, and go back together', () => {
    assert.deepEqual(crumbsOf('C:\\Users\\me\\art'), [{ name: 'C:', path: 'C:\\' }, { name: 'Users', path: 'C:\\Users' }, { name: 'me', path: 'C:\\Users\\me' }, { name: 'art', path: 'C:\\Users\\me\\art' }]);
    assert.deepEqual(crumbsOf('/home/me').map((c) => c.path), ['/', '/home', '/home/me']);
    assert.equal(parentOf('C:\\Users\\me'), 'C:\\Users');
    assert.equal(parentOf('d:\\'), null, 'a drive has none');
    assert.equal(parentOf('/'), null);
    assert.equal(joinPath('C:\\', 'a'), 'C:\\a');
    assert.equal(joinPath('/home', 'a b'), '/home/a b');
    assert.deepEqual(crumbsOf('\\\\server\\share\\x').map((c) => c.path), ['\\\\server\\share', '\\\\server\\share\\x']);
  });
  test('sizes are read as people say them', () => {
    assert.deepEqual([0, 1023, 1024, 1536, 10 * 1024 * 1024, 3.5 * 1024 ** 3].map(sizeText), ['0 B', '1023 B', '1.0 KB', '1.5 KB', '10 MB', '3.5 GB']);
  });
  test('back and forward walk the folders seen; going somewhere new drops what was ahead', () => {
    const trail = createTrail('/a');
    trail.go('/a/b'); trail.go('/a/b/c');
    assert.equal(trail.back(), '/a/b');
    assert.equal(trail.back(), '/a');
    assert.equal(trail.canBack, false);
    assert.equal(trail.forward(), '/a/b');
    trail.go('/x');
    assert.equal(trail.canForward, false);
    assert.equal(trail.current, '/x');
  });
});
