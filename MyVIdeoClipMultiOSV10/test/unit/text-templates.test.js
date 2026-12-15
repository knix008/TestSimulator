import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProjectText, serializeProject, ASPECTS } from '../../src/domain/project.js';
import { BACKGROUNDS, OVERLAYS, SHAPES, STICKERS, TEXT_STYLES, textStyleById } from '../../src/domain/presets.js';
import { TEXT_CATEGORIES, TEXT_CATEGORY_IDS, TEXT_CATEGORY_SIZE, TEXT_EXTRA_KEYS } from '../../src/domain/presets-text.js';
import { buildTemplate, TEMPLATES } from '../../src/domain/templates.js';
import { hasIcon } from '../../src/icons.js';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';

const ORIGINAL = ['plain', 'bold', 'subtitle', 'outline', 'banner', 'lowerThird', 'neon', 'glow', 'typewriter', 'quote', 'tag', 'caption', 'kinetic', 'minimal', 'handwritten', 'retro', 'countdown', 'callout', 'cinema', 'social'];

test('text style ids are unique and every style has both names', () => {
  const ids = new Set();
  for (const s of TEXT_STYLES) {
    assert.ok(!ids.has(s.id), `duplicate ${s.id}`);
    ids.add(s.id);
    assert.ok(s.ko && s.en, `${s.id}: names`);
    assert.ok(s.text && s.text.size > 0 && s.text.weight > 0, `${s.id}: text fields`);
  }
  for (const language of ['ko', 'en']) {
    const names = TEXT_STYLES.map((s) => s[language]);
    assert.equal(new Set(names).size, names.length, `${language}: style names are unique`);
  }
});

test('every original style id still works and keeps its look', () => {
  for (const id of ORIGINAL) {
    const style = textStyleById(id);
    assert.equal(style.id, id);
    assert.ok(TEXT_CATEGORY_IDS.includes(style.cat), `${id}: category`);
  }
  assert.equal(TEXT_STYLES[0].id, 'plain', 'the fallback stays the plain title');
  assert.equal(textStyleById('neon').text.stroke, '#ff3ecf');
  assert.equal(textStyleById('no-such-style').id, 'plain');
});

test('each category has at least 100 styles and fills whole rows (of 3 and of 6)', () => {
  assert.equal(TEXT_CATEGORIES.length, 6);
  for (const c of TEXT_CATEGORIES) {
    const n = TEXT_STYLES.filter((s) => s.cat === c.id).length;
    assert.ok(n >= 100, `${c.id}: ${n}`);
    assert.equal(n % 6, 0, `${c.id}: ${n} is a multiple of 6`);
    assert.equal(n, TEXT_CATEGORY_SIZE);
    assert.ok(c.ko && c.en && hasIcon(c.icon), `${c.id}: names and icon`);
  }
  assert.equal(TEXT_STYLES.filter((s) => !TEXT_CATEGORY_IDS.includes(s.cat)).length, 0, 'every style has a category');
});

test('styles use only known animations and sensible values', () => {
  const anims = new Set(['none', 'fade', 'slideUp', 'slideDown', 'slideLeft', 'slideRight', 'zoomIn', 'zoomOut', 'pop', 'bounce', 'drop', 'spin', 'blur', 'wipe', 'typewriter', 'flicker']);
  const known = new Set(['content', 'font', 'size', 'weight', 'italic', 'underline', 'color', 'align', 'lineHeight', 'letterSpacing', 'stroke', 'strokeWidth', 'shadow', 'shadowColor', 'box', 'boxPadding', 'boxRadius', 'boxOpacity', 'width', 'upper', ...TEXT_EXTRA_KEYS]);
  for (const s of TEXT_STYLES) {
    for (const key of ['animIn', 'animOut']) if (s[key]) assert.ok(anims.has(s[key]), `${s.id}: ${key} ${s[key]}`);
    for (const key of Object.keys(s.text)) assert.ok(known.has(key), `${s.id}: text.${key}`);
    const tr = s.transform ?? {};
    for (const key of ['x', 'y']) if (key in tr) assert.ok(tr[key] >= 0 && tr[key] <= 1, `${s.id}: ${key}`);
  }
});

test('a text with the new style fields survives save and open', async () => {
  const { createProject, makeClip } = await import('../../src/domain/project.js');
  const p = createProject({ name: 't', aspect: '16:9', fps: 30 });
  const style = TEXT_STYLES.find((s) => s.text.gradient && s.text.stroke2);
  const deep = TEXT_STYLES.find((s) => s.text.depth);
  for (const s of [style, deep].filter(Boolean)) {
    const clip = makeClip('text', { start: 0, duration: 2, text: { ...s.text, content: 'x' } });
    clip.trackId = p.tracks.find((tr) => tr.kind === 'visual').id;
    p.clips = [clip];
    const { project: back } = parseProjectText(serializeProject(p));
    for (const key of TEXT_EXTRA_KEYS) if (key in s.text) assert.equal(back.clips[0].text[key], s.text[key], `${s.id}: ${key}`);
  }
});

test('exactly 60 templates, each with names, an icon and a known shape', () => {
  assert.equal(TEMPLATES.length, 60);
  const ids = new Set();
  for (const [id, glyph, aspect, build] of TEMPLATES) {
    assert.ok(!ids.has(id), `duplicate template ${id}`);
    ids.add(id);
    assert.ok(hasIcon(glyph), `${id}: icon ${glyph}`);
    assert.ok(ASPECTS[aspect], `${id}: aspect ${aspect}`);
    assert.equal(typeof build, 'function');
    for (const dict of [ko, en]) {
      assert.ok(dict[`template.${id}`], `${id}: name`);
      assert.ok(dict[`template.${id}.desc`], `${id}: description`);
    }
  }
});

test('every template builds in both languages, uses known presets and survives save and open', () => {
  const generators = new Set([...BACKGROUNDS, ...OVERLAYS].map((b) => JSON.stringify(b.generator)));
  const stickers = new Set(STICKERS.map((s) => s.id));
  const shapes = new Set(SHAPES.map((s) => s.id));
  for (const [id, , aspect] of TEMPLATES) {
    for (const language of ['ko', 'en']) {
      // Unknown text styles and backgrounds make the builder throw.
      const p = buildTemplate(id, { language });
      const where = `${id}/${language}`;
      assert.equal(p.width, ASPECTS[aspect].width, `${where}: width`);
      if (id !== 'blank') assert.ok(p.clips.length >= 3, `${where}: has content`);
      for (const c of p.clips) {
        if (c.generator) assert.ok(generators.has(JSON.stringify(c.generator)), `${where}: background`);
        if (c.sticker) assert.ok(stickers.has(c.sticker.kind), `${where}: sticker ${c.sticker.kind}`);
        if (c.shape) assert.ok(shapes.has(c.shape.kind), `${where}: shape ${c.shape.kind}`);
        if (c.text) assert.ok(String(c.text.content).trim(), `${where}: text`);
      }
      const { project: back } = parseProjectText(serializeProject(p));
      assert.equal(back.clips.length, p.clips.length, `${where}: clips survive`);
      assert.deepEqual(back.clips.map((c) => c.text?.content ?? null), p.clips.map((c) => c.text?.content ?? null), `${where}: texts survive`);
    }
  }
});


test('the template groups (menus) hold every template once', async () => {
  const { TEMPLATE_GROUPS } = await import('../../src/domain/templates.js');
  const all = TEMPLATE_GROUPS.flatMap(([, , ids]) => ids);
  assert.equal(all.length, TEMPLATES.length);
  assert.deepEqual([...all].sort(), TEMPLATES.map(([id]) => id).sort());
  for (const [group, glyph, ids] of TEMPLATE_GROUPS) {
    assert.ok(hasIcon(glyph), `${group}: icon`);
    assert.ok(ko[`templateGroup.${group}`] && en[`templateGroup.${group}`], `${group}: names`);
    assert.ok(ids.length <= 14, `${group}: short enough for a menu`);
  }
});
