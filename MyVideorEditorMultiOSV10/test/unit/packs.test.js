// Asset packs: what a theme and a seed make, the months, packs of the user's own, pack files and lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hasIcon } from '../../src/icons.js';
import { everydayPacks, ideaToMade, ITEM_KINDS, makePack, monthsUntil, normalizeMade, packBlock, packById, packOfMade, packsOfMonth, PACKS_A_MONTH, readIdea } from '../../src/domain/packs.js';
import { PACK_THEMES } from '../../src/domain/pack-themes.js';
import { normalizePacks, readPackFile, readPackList, writePackFile } from '../../src/domain/pack-file.js';
import { makeClip } from '../../src/domain/project.js';
import { musicById, soundById } from '../../src/domain/presets-audio.js';
import { READY_BLOCKS, BLOCK_GROUPS } from '../../src/domain/blocks.js';
import { zipStore } from '../../src/domain/zip.js';

const made = { id: 'my-a1', base: 'spooky', name: 'Night', colors: ['#101020', '#ff5500', '#00ccaa', '#ffffff'], words: ['Boo'], seed: 7 };

test('a pack is always the same for the same theme and seed, and another one for another seed', () => {
  const a = makePack(PACK_THEMES[0], 24320);
  assert.deepEqual(a, makePack(PACK_THEMES[0], 24320));
  assert.notDeepEqual(a.items, makePack(PACK_THEMES[0], 24321).items);
  assert.deepEqual(packById(a.id), a);
  assert.equal(packById('nothing-1'), null);
});

test('every theme makes a full pack whose blocks can be drawn in both languages and every shape of video', () => {
  for (const pack of everydayPacks()) {
    assert.ok(hasIcon(pack.theme.icon), `${pack.id}: icon ${pack.theme.icon}`);
    assert.ok(pack.items.length >= 38, `${pack.id}: ${pack.items.length} items`);
    assert.equal(new Set(pack.items.map((i) => i.id)).size, pack.items.length, pack.id);
    for (const item of pack.items) {
      assert.ok(item.ko && item.en, `${pack.id}/${item.id}: names`);
      if (item.music) assert.ok(musicById(item.music)?.seconds > 5, item.music);
      if (item.sound) assert.ok(soundById(item.sound), item.sound);
      for (const [language, width, height] of [['ko', 1920, 1080], ['en', 1080, 1920]]) {
        const block = packBlock(pack, item, { language, width, height });
        if (!block) { assert.ok(['look', 'transition', 'music', 'sound'].includes(item.kind), item.kind); continue; }
        assert.ok(block.duration > 1 && block.clips.length, item.id);
        assert.ok(!JSON.stringify(block).includes('undefined'), `${pack.id}/${item.id}`);
        for (const c of block.clips.filter((x) => x.text)) assert.ok(c.text.content, `${pack.id}/${item.id}: a text without words`);
      }
    }
  }
});

test('the icons of packs and ready-made blocks exist', () => {
  for (const [kind, glyph] of ITEM_KINDS) assert.ok(hasIcon(glyph), `${kind}: ${glyph}`);
  for (const g of BLOCK_GROUPS) assert.ok(hasIcon(g.icon), g.icon);
  for (const b of READY_BLOCKS) if (b.icon) assert.ok(hasIcon(b.icon), b.icon);
});

test('every month has new packs, those of the season first', () => {
  const months = monthsUntil(new Date(2027, 11, 5));
  assert.deepEqual([months[0], months.at(-1), months.length], [[2027, 12], [2026, 1], 24]);
  const seen = new Set();
  for (const [y, m] of months) {
    const packs = packsOfMonth(y, m);
    assert.equal(packs.length, PACKS_A_MONTH, `${y}-${m}`);
    assert.equal(new Set(packs.map((p) => p.theme.id)).size, PACKS_A_MONTH);
    for (const p of packs) { assert.ok(!seen.has(p.id), `${p.id} came twice`); seen.add(p.id); }
  }
  assert.ok(packsOfMonth(2026, 12).some((p) => p.theme.id === 'yearend'));
  assert.ok(!packsOfMonth(2026, 7).some((p) => ['winter', 'yearend', 'spooky'].includes(p.theme.id)));
  // A clock set before the first month still shows packs.
  assert.equal(monthsUntil(new Date(2020, 0, 1)).length, 1);
});

test('a pack of the user’s own keeps its colours and words; bad recipes are refused', () => {
  const pack = packOfMade(made);
  assert.deepEqual(Object.values(pack.colours).sort(), [...made.colors].sort());
  const texts = pack.items.filter((i) => i.kind === 'title').flatMap((i) => packBlock(pack, i).clips.map((c) => c.text?.content));
  assert.ok(texts.includes('Boo'));
  for (const bad of [{ base: 'x' }, { name: ' ' }, { colors: ['red'] }, { id: 'a/b' }]) assert.equal(normalizeMade({ ...made, ...bad }), null, JSON.stringify(bad));
  assert.equal(normalizeMade({ ...made, name: '<b>N</b>' }).name.includes('<'), false);
});

test('an AI’s idea becomes a recipe that can be read; its mistakes come from the theme', () => {
  const idea = readIdea('Sure!\n```json\n{"name":"Sea","base":"summer","colors":["#001122","#ff0000","#00ff00","#ffffff"],"font":"serif","words":["Sea","Blue","Bye"],"emoji":["🌊","x"]}\n```');
  const recipe = ideaToMade(idea, 'sea', 3);
  assert.equal(recipe.base, 'summer');
  assert.deepEqual(recipe.colors, idea.colors);
  assert.deepEqual(recipe.emoji, ['e1f30a']);
  const dim = ideaToMade({ name: 'D', base: 'nope', colors: ['#777777', 'red', null, '#888888'] }, '', 3);
  assert.ok(dim && !dim.colors.includes('#777777'), 'two greys cannot be read');
  assert.equal(ideaToMade(readIdea('no json here')), null);
});

test('a pack file keeps its items and files; what cannot be used is left out', async () => {
  const clip = makeClip('text', { trackId: 'q', text: { content: 'Hi' } });
  const photo = makeClip('image', { trackId: 'r', mediaId: 'm1' });
  const lost = makeClip('image', { trackId: 'r', mediaId: 'm2' });
  const items = [
    { kind: 'block', ko: 'Block', block: { clips: [clip, photo, lost], media: [{ id: 'm1', kind: 'image', name: 'a.png', path: 'C:/me/a.png', file: 'files/a.png' }, { id: 'm2', kind: 'image', name: 'b.png', file: 'files/b.png' }] } },
    { kind: 'background', ko: 'Blue', background: { type: 'linear', colors: ['#112233', '#445566'], angle: 45 } },
    { kind: 'media', ko: 'a.png', mediaKind: 'image', file: 'files/a.png' }, { kind: 'media', ko: 'gone', mediaKind: 'image', file: 'files/none.png' }, { kind: 'script', ko: 'x' },
  ];
  const { pack, files } = await readPackFile(writePackFile({ name: 'Mine', author: 'A', items }, new Map([['files/a.png', new Uint8Array([1, 2, 3])], ['files/unused.bin', new Uint8Array(9)]])));
  assert.deepEqual(pack.items.map((i) => i.kind), ['block', 'background', 'media']);
  assert.deepEqual(pack.items[0].block.clips.map((c) => c.type), ['text', 'image']);
  assert.equal(pack.items[0].block.media[0].path, null, 'no path of another computer');
  assert.deepEqual([...files.keys()], ['files/a.png']);
  const recipe = await readPackFile(writePackFile({ name: 'Night', recipe: made }));
  assert.equal(recipe.pack.recipe.name, 'Night');
});

test('files that are no pack are refused', async () => {
  const text = (o) => zipStore([{ name: 'pack.json', bytes: new TextEncoder().encode(JSON.stringify(o)) }]);
  await assert.rejects(readPackFile(new Uint8Array([1, 2, 3])), { code: 'pack.notPack' });
  await assert.rejects(readPackFile(text({ format: 'other' })), { code: 'pack.notPack' });
  await assert.rejects(readPackFile(text({ format: 'myvideoeditor-pack', items: [{ kind: 'media', file: 'x' }] })), { code: 'pack.empty' });
});

test('a list of packs gives whole web addresses; the settings keep only what is valid', () => {
  const list = readPackList({ format: 'myvideoeditor-packs', name: 'Club', packs: [{ name: 'One', url: 'one.myvpack' }, { url: 'javascript:alert(1)' }] }, 'https://example.org/packs/index.json');
  assert.deepEqual(list.packs.map((p) => p.url), ['https://example.org/packs/one.myvpack']);
  assert.equal(readPackList({ packs: [] }, 'https://example.org/'), null);
  const kept = normalizePacks({ favourites: ['food-1', 'food-1', 3, '<x>'], made: [made, made, {}], sources: [{ url: 'https://example.org/a.json' }, { url: 'file:///x' }] });
  assert.deepEqual([kept.favourites, kept.made.length, kept.sources], [['food-1'], 1, [{ url: 'https://example.org/a.json', name: 'example.org' }]]);
  assert.deepEqual(normalizePacks(undefined), { favourites: [], made: [], sources: [] });
});
