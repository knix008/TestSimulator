// The vault: an in-memory browser vault, the index (links, backlinks, tags, graph) and the session
// operations (create, rename and move with link updates, copy, delete, daily and unique notes,
// bookmarks, attachments).
import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserVault } from '../../src/platform/vault.js';
import { isDailyName, VaultSession } from '../../src/notes/session.js';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const SETTINGS = { autoUpdateLinks: true, dailyFormat: 'YYYY-MM-DD', dailyFolder: 'Daily', newNoteLocation: 'root', deleteMode: 'vault' };

async function makeVault(files = {
  'A.md': '# A\nlink [[B]] and [[Sub/C|c]] and [[Missing]] #tag1 #p/q\nB mention here',
  'B.md': '---\naliases: [Bee]\ntags: [x]\nrating: 4\n---\n# B\nback [[A#A]] ![[pic.png]]',
  'Sub/C.md': '# C\n[[B]] [md](../A.md)',
  'Lonely.md': 'Nobody links here. It talks about B though.',
}, settings = SETTINGS) {
  const vault = new BrowserVault(`unit-${Math.random().toString(36).slice(2)}`, 'Unit', { persist: false });
  await vault.open();
  for (const [path, text] of Object.entries(files)) await vault.write(path, text);
  await vault.writeBinary('pic.png', new Uint8Array([137, 80, 78, 71]));
  const session = new VaultSession(vault, { settings: () => settings });
  await session.load();
  return session;
}

test('the index lists notes, files and folders', async () => {
  const s = await makeVault();
  assert.deepEqual(s.index.notes.sort(), ['A.md', 'B.md', 'Lonely.md', 'Sub/C.md']);
  assert.ok(s.index.allFiles.includes('pic.png'));
  assert.deepEqual(s.index.folders, ['Sub']);
  assert.ok(s.index.isFolder('Sub'));
});

test('links resolve by name, by path, by alias and relative to the note; missing ones do not', async () => {
  const { index } = await makeVault();
  assert.equal(index.resolve('B'), 'B.md');
  assert.equal(index.resolve('C'), 'Sub/C.md');
  assert.equal(index.resolve('Sub/C'), 'Sub/C.md');
  assert.equal(index.resolve('Bee'), 'B.md', 'alias');
  assert.equal(index.resolve('pic.png'), 'pic.png');
  assert.equal(index.resolve('../A.md', 'Sub/C.md'), 'A.md');
  assert.equal(index.resolve('Missing'), null);
});

test('outgoing links, backlinks and unresolved links', async () => {
  const { index } = await makeVault();
  const out = index.outgoing('A.md');
  assert.deepEqual(out.map((l) => l.resolved), ['B.md', 'Sub/C.md', null]);
  const back = index.backlinks('B.md').map((b) => b.source).sort();
  assert.deepEqual(back, ['A.md', 'Sub/C.md']);
  assert.deepEqual(index.unresolved(), [{ target: 'Missing', sources: ['A.md'] }]);
});

test('unlinked mentions: the name or an alias as a whole word, outside links and code', async () => {
  const { index } = await makeVault({
    'Project.md': '---\naliases: [Plan]\n---\n# Project',
    'Notes.md': 'The project starts soon.\nOur plan is fine. Projected? no.\n`project` [[Project]]',
    'Other.md': '```\nproject\n```',
  });
  const found = index.unlinkedMentions('Project.md');
  assert.deepEqual(found.map((m) => m.source), ['Notes.md']);
  assert.deepEqual(found[0].hits.map((h) => h.match), ['project', 'plan']);
  assert.deepEqual(index.unlinkedMentions('A.md'), [], 'one-letter names are too short to look for');
});

test('tags from the text and the front matter, nested tags count for their parents', async () => {
  const { index } = await makeVault();
  const counts = Object.fromEntries(index.tagCounts());
  assert.equal(counts.tag1, 1);
  assert.equal(counts.x, 1);
  assert.ok(counts.p >= 1 && counts['p/q'] >= 1, JSON.stringify(counts));
  assert.deepEqual(index.notesWithTag('p'), ['A.md']);
});

test('properties of the vault with their types and counts', async () => {
  const { index } = await makeVault();
  const props = index.properties();
  const names = props instanceof Map ? [...props.keys()] : Object.keys(props);
  for (const name of ['aliases', 'tags', 'rating']) assert.ok(names.includes(name), `${name} in ${names}`);
});

test('the graph: notes as nodes, resolved links as edges; options add tags and unresolved links', async () => {
  const { index } = await makeVault();
  const g = index.graph({});
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ['A.md', 'B.md', 'Lonely.md', 'Sub/C.md']);
  assert.ok(g.links.some((l) => l.source === 'A.md' && l.target === 'B.md'));
  const more = index.graph({ tags: true, unresolved: true, attachments: true });
  assert.ok(more.nodes.length > g.nodes.length);
  const noOrphans = index.graph({ orphans: false });
  assert.ok(!noOrphans.nodes.some((n) => n.id === 'Lonely.md'));
  const local = index.graph({ local: { path: 'Sub/C.md', depth: 1 } });
  assert.ok(local.nodes.length <= g.nodes.length);
  assert.deepEqual(index.orphans(), ['Lonely.md']);
});

test('renaming a note updates every link to it', async () => {
  const s = await makeVault();
  const result = await s.rename('B.md', 'Sub/Bnew.md');
  assert.equal(result.path, 'Sub/Bnew.md');
  assert.deepEqual(result.changed.sort(), ['A.md', 'Sub/C.md']);
  assert.match(await s.read('A.md'), /\[\[Bnew\]\]/);
  assert.match(await s.read('Sub/C.md'), /\[\[Bnew\]\]/);
  assert.equal(s.exists('B.md'), false);
  assert.equal(s.index.resolve('Bnew'), 'Sub/Bnew.md');
});

test('moving a note fixes the relative Markdown links that point at it', async () => {
  const s = await makeVault();
  await s.move(['A.md'], 'Sub');
  assert.ok(s.exists('Sub/A.md'));
  assert.match(await s.read('Sub/C.md'), /\[md\]\(A\.md\)/);
});

test('renaming onto an existing name is refused; automatic link updates can be turned off', async () => {
  const s = await makeVault();
  await assert.rejects(() => s.rename('A.md', 'B.md'), /exists/);
  const off = await makeVault(undefined, { ...SETTINGS, autoUpdateLinks: false });
  await off.rename('B.md', 'B2.md');
  assert.match(await off.read('A.md'), /\[\[B\]\]/);
});

test('create, copy (with a free name) and delete', async () => {
  const s = await makeVault();
  assert.equal(await s.create('New.md', 'x'), 'New.md');
  assert.equal(await s.copy('New.md'), 'New 1.md');
  assert.equal(await s.read('New 1.md'), 'x');
  await s.delete('New.md');
  assert.equal(s.exists('New.md'), false);
  assert.equal(s.exists('New 1.md'), true);
});

test('daily notes by date in their folder; unique notes by time stamp', async () => {
  const s = await makeVault();
  const path = await s.daily(new Date(2026, 11, 13));
  assert.equal(path, 'Daily/2026-12-13.md');
  assert.deepEqual(s.dailyNotes(), ['Daily/2026-12-13.md']);
  assert.equal(await s.daily(new Date(2026, 11, 13)), path, 'the same day opens the same note');
  assert.ok(isDailyName('2026-12-13', 'YYYY-MM-DD'));
  const unique = await s.uniqueNote();
  assert.match(unique, /^\d{12}\.md$/);
});

test('links written for a target: shortest unique name, embeds, aliases', async () => {
  const s = await makeVault();
  assert.equal(s.linkTo('Sub/C.md', 'A.md'), '[[C]]');
  assert.equal(s.linkTo('pic.png', 'A.md', { embed: true }), '![[pic.png]]');
  assert.equal(s.linkTo('B.md', 'A.md', { alias: 'bee' }), '[[B|bee]]');
});

test('bookmarks toggle on and off', async () => {
  const s = await makeVault();
  assert.equal(s.isBookmarked('A.md'), false);
  s.toggleBookmark({ type: 'file', path: 'A.md' });
  assert.equal(s.isBookmarked('A.md'), true);
  s.toggleBookmark({ type: 'file', path: 'A.md' });
  assert.equal(s.isBookmarked('A.md'), false);
});

test('templates folder: listed and read', async () => {
  const s = await makeVault({ 'Templates/Meeting.md': '# {{title}}\n{{date}}', 'A.md': 'a' }, { ...SETTINGS, templatesFolder: 'Templates' });
  const list = s.templates();
  assert.deepEqual(list, ['Templates/Meeting.md']);
  assert.match(await s.templateText('Templates/Meeting.md'), /\{\{title\}\}/);
});
