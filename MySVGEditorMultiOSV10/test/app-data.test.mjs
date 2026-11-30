// Tests of the app's data: both languages have the same keys and every key the code uses, every
// icon the code names exists, and the sample drawings and library shapes are well-formed XML.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ko from '../src/i18n/ko.js';
import en from '../src/i18n/en.js';
import { ICON_NAMES } from '../src/icons.js';
import { SAMPLES, SAMPLE_GROUPS } from '../src/domain/samples.js';
import { LIBRARY, LIBRARY_GROUPS, libraryMarkup } from '../src/domain/library.js';
import { TEMPLATES } from '../src/domain/templates.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) { if (name !== 'i18n') walk(full); } else if (name.endsWith('.js')) files.push(full);
  }
}(src));
const sources = files.map((file) => [file, fs.readFileSync(file, 'utf8')]);

test('Korean and English have the same keys', () => {
  const a = Object.keys(ko);
  const b = new Set(Object.keys(en));
  assert.deepEqual(a.filter((k) => !b.has(k)), []);
  assert.deepEqual([...b].filter((k) => !(k in ko)), []);
});

test('every literal t(\'key\') in the code has a string', () => {
  const missing = [];
  for (const [file, text] of sources) {
    for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w.-]*)'/g)) if (!(m[1] in ko)) missing.push(`${path.basename(file)}: ${m[1]}`);
    for (const m of text.matchAll(/\blabel:\s*'((?:action|menu|panel|tool|filter|snap|image|transform)\.[\w.]+)'/g)) if (!(m[1] in ko)) missing.push(`${path.basename(file)}: ${m[1]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('every tool, tag, history step, blend mode, filter, marker, dash and pattern has a name', () => {
  const families = {
    tool: ['select', 'node', 'rect', 'ellipse', 'star', 'spiral', 'line', 'pen', 'pencil', 'brush', 'text', 'gradient', 'dropper', 'spray', 'eraser', 'measure', 'zoom', 'hand'],
    blend: ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'],
    filter: ['blur', 'shadow', 'innerShadow', 'glow', 'grayscale', 'sepia', 'invert', 'saturate', 'hueRotate', 'brightness', 'contrast', 'noise', 'emboss', 'roughen', 'pixelate', 'outline'],
    marker: ['arrow', 'arrowOpen', 'triangle', 'stealth', 'circle', 'square', 'diamond', 'bar'],
    dash: ['solid', 'dash', 'dot', 'dashdot', 'long', 'short', 'dense', 'sparse'],
    pattern: ['stripes', 'dots', 'checker', 'grid', 'crosshatch', 'waves', 'bricks', 'triangles'],
  };
  const missing = [];
  for (const [family, ids] of Object.entries(families)) for (const id of ids) if (!(`${family}.${id}` in ko)) missing.push(`${family}.${id}`);
  for (const id of families.tool) if (!(`toolTip.${id}` in ko)) missing.push(`toolTip.${id}`);
  assert.deepEqual(missing, []);
});

test('no shown string still talks about Markdown (the app this one grew from)', () => {
  const used = new Set();
  for (const [, text] of sources) for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w.-]*)'/g)) used.add(m[1]);
  const stale = [...used].filter((k) => /markdown|마크다운/i.test(`${ko[k]} ${en[k]}`));
  assert.deepEqual(stale, []);
});

test('every icon the code names exists', () => {
  const names = new Set(ICON_NAMES);
  const missing = new Set();
  for (const [file, text] of sources) {
    for (const m of text.matchAll(/\bicon\(\s*'([A-Za-z0-9]+)'/g)) if (!names.has(m[1])) missing.add(`${path.basename(file)}: ${m[1]}`);
    for (const m of text.matchAll(/\bicon:\s*'([A-Za-z0-9]+)'/g)) if (!names.has(m[1])) missing.add(`${path.basename(file)}: ${m[1]}`);
  }
  const maps = sources.map(([, t]) => t).join('\n');
  for (const block of maps.matchAll(/(?:TOOL_ICONS|MENU_ICONS|TAG_ICONS|PLACE_ICONS)\s*=\s*\{([^}]+)\}/g)) for (const m of block[1].matchAll(/:\s*'([A-Za-z0-9]+)'/g)) if (!names.has(m[1])) missing.add(m[1]);
  for (const t of TEMPLATES) if (!names.has(t.icon)) missing.add(`template ${t.id}: ${t.icon}`);
  for (const g of [...SAMPLE_GROUPS, ...LIBRARY_GROUPS]) if (!names.has(g.icon)) missing.add(`group ${g.id}: ${g.icon}`);
  assert.deepEqual([...missing], []);
});

/** A small XML well-formedness check: tags nest and close, attributes are quoted and not repeated. */
function wellFormed(xml) {
  const stack = [];
  const body = xml.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of body.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    const [, close, name, attrs, self] = m;
    const names = [...attrs.matchAll(/([\w:.-]+)\s*=/g)].map((a) => a[1]);
    if (new Set(names).size !== names.length) return `repeated attribute in <${name}>`;
    if (close) { if (stack.pop() !== name) return `</${name}> closes the wrong element`; } else if (!self) stack.push(name);
  }
  const stray = body.replace(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g, '').match(/<[^>]*>/);
  if (stray) return `unreadable tag ${stray[0].slice(0, 60)}`;
  return stack.length ? `<${stack.pop()}> is not closed` : null;
}

test('the 32 sample drawings are well-formed SVG with layers', () => {
  assert.equal(SAMPLES.length, 32);
  for (const s of SAMPLES) {
    const text = s.make();
    assert.equal(wellFormed(text), null, `${s.id}: ${wellFormed(text)}`);
    assert.match(text, /<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, s.id);
    assert.match(text, /inkscape:groupmode="layer"/, s.id);
    assert.ok(SAMPLE_GROUPS.some((g) => g.id === s.group), s.id);
  }
});

test('library shapes are well-formed in any default colours', () => {
  assert.ok(LIBRARY.length >= 80);
  for (const item of LIBRARY) {
    for (const style of [{}, { fill: 'none', stroke: 'none' }, { fill: '#000', stroke: '#fff', strokeWidth: 3 }]) {
      const markup = libraryMarkup(item, style);
      assert.equal(wellFormed(`<g>${markup}</g>`), null, `${item.id}: ${wellFormed(`<g>${markup}</g>`)}`);
      assert.ok(!/current(Fill|Stroke)/.test(markup), `${item.id} keeps a placeholder`);
    }
    assert.ok(LIBRARY_GROUPS.some((g) => g.id === item.group), item.id);
  }
});
