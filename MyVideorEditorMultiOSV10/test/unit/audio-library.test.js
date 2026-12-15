import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MUSIC, SOUNDS, TRANSITIONS } from '../../src/domain/presets.js';
import { ALL_MUSIC, ALL_SOUNDS, MUSIC_CATEGORIES, musicById, PER_CATEGORY, SOUND_CATEGORIES, soundById } from '../../src/domain/presets-audio.js';
import { synthesize } from '../../src/media/synth-library.js';
import { makeGenreMusic } from '../../src/media/synth-music.js';
import { SOUND_RECIPES } from '../../src/media/synth-sounds.js';

const CATEGORIES = [...MUSIC_CATEGORIES, ...SOUND_CATEGORIES];

/** Peak, RMS and whether every sample is a finite number. */
function measure(audio) {
  let peak = 0;
  let sum = 0;
  let n = 0;
  let finite = true;
  for (const ch of audio.channels) for (const v of ch) { if (!Number.isFinite(v)) finite = false; peak = Math.max(peak, Math.abs(v)); sum += v * v; n += 1; }
  return { peak, rms: Math.sqrt(sum / n), finite };
}

/** A few items of a list, spread over it (first, last and some between). */
const spread = (list, count) => [...new Set(Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]))];

test('every music and sound category holds at least 100 items, a multiple of 3 and 6 (no half-empty row)', () => {
  assert.equal(MUSIC_CATEGORIES.length, 15);
  assert.equal(SOUND_CATEGORIES.length, 8);
  for (const cat of CATEGORIES) {
    assert.ok(cat.items.length >= 100, `${cat.id}: ${cat.items.length} items`);
    assert.equal(cat.items.length % 6, 0, `${cat.id}: ${cat.items.length} is not a multiple of 6`);
    assert.equal(cat.items.length, PER_CATEGORY);
    assert.ok(cat.ko && cat.en && cat.icon, `${cat.id}: names and icon`);
  }
});

test('ids are unique, every item has both names (unique within its category) and its numbers', () => {
  for (const [label, list] of [['music', ALL_MUSIC], ['sounds', ALL_SOUNDS]]) {
    assert.equal(new Set(list.map((x) => x.id)).size, list.length, `${label}: duplicate ids`);
    for (const item of list) {
      assert.ok(item.ko && item.en, `${item.id}: a Korean and an English name`);
      assert.match(item.ko, /[가-힣]/, `${item.id}: the Korean name is Korean`);
      assert.ok(item.seconds > 0 && item.seconds <= 60, `${item.id}: length`);
    }
  }
  for (const m of ALL_MUSIC) assert.ok(m.bpm >= 50 && m.bpm <= 170 && m.key && m.mood, `${m.id}: bpm, key, mood`);
  for (const cat of CATEGORIES) {
    assert.equal(new Set(cat.items.map((x) => x.ko)).size, cat.items.length, `${cat.id}: Korean names repeat`);
    assert.equal(new Set(cat.items.map((x) => x.en)).size, cat.items.length, `${cat.id}: English names repeat`);
  }
});

test('the first presets keep their ids, names and recipes inside the categories', () => {
  for (const m of MUSIC) assert.deepEqual({ ...musicById(m.id), genre: undefined, category: undefined }, { ...m, genre: undefined, category: undefined });
  for (const s of SOUNDS) assert.equal(soundById(s.id)?.en, s.en, s.id);
  // Ids samples and templates use.
  for (const id of ['upbeat', 'chill', 'corporate', 'electro', 'happy', 'retro', 'ambient', 'piano', 'epic', 'suspense']) assert.ok(musicById(id), id);
  for (const s of ALL_SOUNDS) assert.ok(SOUNDS.some((o) => o.id === s.id) || SOUND_RECIPES.includes(s.family), `${s.id}: recipe ${s.family}`);
});

test('synthesised music: deterministic, finite, never clips, not silent (a sample of every genre, 12 s each)', () => {
  for (const cat of MUSIC_CATEGORIES) {
    for (const item of spread(cat.items.filter((m) => !m.style), 3)) {
      const m = measure(makeGenreMusic(item, { seconds: 12 }));
      assert.ok(m.finite, `${item.id}: finite`);
      assert.ok(m.peak <= 1, `${item.id}: peak ${m.peak}`);
      assert.ok(m.peak > 0.3 && m.rms > 0.05, `${item.id}: level peak ${m.peak.toFixed(3)} rms ${m.rms.toFixed(3)}`);
    }
  }
  const full = synthesize('music', 'retro-3');
  assert.ok(Math.abs(full.channels[0].length / full.rate - musicById('retro-3').seconds) < 0.01, 'the stated length');
  const one = makeGenreMusic(musicById('lofi-5'), { seconds: 8 });
  const two = makeGenreMusic(musicById('lofi-5'), { seconds: 8 });
  assert.deepEqual(one.channels[0], two.channels[0]);
  const other = makeGenreMusic(musicById('lofi-6'), { seconds: 8 });
  assert.notDeepEqual(one.channels[0], other.channels[0]);
});

test('synthesised sound effects: deterministic, finite, never clip, not silent (a sample of every category)', () => {
  for (const cat of SOUND_CATEGORIES) {
    for (const item of spread(cat.items, 12)) {
      const a = synthesize('sound', item.id);
      const m = measure(a);
      assert.ok(m.finite, `${item.id}: finite`);
      assert.ok(m.peak <= 1, `${item.id}: peak ${m.peak}`);
      assert.ok(m.peak > 0.2 && m.rms > 0.01, `${item.id}: level peak ${m.peak.toFixed(3)} rms ${m.rms.toFixed(3)}`);
      assert.ok(a.channels[0].length / a.rate >= item.seconds - 0.01, `${item.id}: length`);
    }
  }
  const id = SOUND_CATEGORIES[3].items[40].id;
  assert.deepEqual(synthesize('sound', id).channels[1], synthesize('sound', id).channels[1]);
});

test('transitions: the first 27 keep their ids, the rest belong to a family', () => {
  assert.equal(TRANSITIONS.filter((tr) => !tr.fam).length, 27);
  assert.ok(TRANSITIONS.length >= 130, `${TRANSITIONS.length} transitions`);
  assert.ok(TRANSITIONS.some((tr) => tr.id === 'checker' && tr.ko && tr.en && tr.icon === 'trChecker'));
});
