// Toolbox › Stencils and the input tools: shapes drawn in the colour scheme, emoji, icons and the
// user's pictures (stencils.js, shapes-stencil.js), the tools every diagram has, their fields in
// Properties, and that all of it survives saving, opening and StarUML's .mdj.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as M from '../../src/domain/model.js';
import * as E from '../../src/domain/edit.js';
import { DIAGRAM_TYPES, VIEW_ONLY } from '../../src/domain/meta.js';
import { toolboxFor } from '../../src/domain/toolbox.js';
import {
  accentTones, ALL_EMOJI, cleanEmoji, cleanViewField, mixHex, EMOJI_GROUPS, INPUT_DEFAULTS, INPUT_TOOLS, isStencilShape, SHAPE_GROUPS, shapeTones, STENCIL_SHAPES,
  stencilMatches, stencilSections, stencilShape, stencilTool, tint, TINTS, VIEW_FIELDS,
} from '../../src/domain/stencils.js';
import { isIconSource, LIBRARY_ICONS, MY_ICON_EXTENSIONS, pictureMime } from '../../src/domain/iconlib.js';
import { listRows, STENCIL_DRAWINGS, STENCIL_FREE, tableCells, tintColor } from '../../src/render/shapes-stencil.js';
import { renderDiagramSvg, DIAGRAM_THEMES } from '../../src/render/notation.js';
import { DIAGRAM_THEME_LIST } from '../../src/render/diagram-themes.js';
import { SHAPES } from '../../src/render/shapes.js';
import { parseProject, serialize } from '../../src/domain/format.js';
import { exportMdj, importMdj } from '../../src/domain/interop/staruml.js';
import { normalizeSettings } from '../../src/domain/settings.js';
import { hasIcon } from '../../src/icons.js';

const PATH = /^[MLCQAZHVmlcqazhv0-9 .,-]+$/;
const fresh = (type = 'FCFlowchartDiagram') => {
  const project = M.createProject({ name: 'P', language: 'en', diagram: null });
  const diagram = M.addDiagram(project, project.ownedElements[0]._id, type, { language: 'en' });
  return { project, diagram };
};
const renderClean = (project, diagram, options = {}) => {
  const errors = [];
  const { svg } = renderDiagramSvg(project, diagram, { ...options, onError: (error, view) => errors.push(`${view._type}: ${error.message}`) });
  assert.deepEqual(errors, [], 'render errors');
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'no broken numbers or text in the drawing');
  return svg;
};
const place = (project, diagram, id, language = 'en') => {
  const tool = stencilTool(id, { language });
  assert.ok(tool, id);
  return E.createNode(project, diagram, tool, { x: 20, y: 20, ...tool.size }, { language }).view;
};

test('the shape library: 80 shapes in five groups of sixteen, named in both languages, unique, with a size and a text box', () => {
  assert.equal(SHAPE_GROUPS.length, 5);
  assert.equal(STENCIL_SHAPES.length, 80);
  for (const group of SHAPE_GROUPS) assert.equal(group.shapes.length, 16, group.id);
  assert.equal(new Set(STENCIL_SHAPES.map((s) => s.id)).size, STENCIL_SHAPES.length, 'ids are unique');
  for (const shape of STENCIL_SHAPES) {
    assert.match(shape.ko, /[가-힣]/, `${shape.id}: Korean name`);
    assert.match(shape.en, /^[A-Z0-9]/, `${shape.id}: English name`);
    assert.ok(shape.size.w >= 40 && shape.size.h >= 40, `${shape.id}: size`);
    assert.ok(shape.text.every((f) => f >= 0 && f <= 1) && shape.text[0] + shape.text[2] <= 1.001 && shape.text[1] + shape.text[3] <= 1.001, `${shape.id}: text box inside`);
    assert.ok(['rect', 'ellipse', 'diamond'].includes(shape.clip), `${shape.id}: clip`);
  }
  assert.equal(stencilShape('nope').id, 'rectangle', 'an unknown shape draws as a rectangle');
  assert.ok(isStencilShape('heart') && !isStencilShape('<script>'));
});

test('every shape gives closed path data for any box, and only known tones', () => {
  for (const shape of STENCIL_SHAPES) {
    for (const box of [{ x: 0, y: 0, w: 100, h: 80 }, { x: -37.5, y: 12.25, w: 9, h: 300 }]) {
      const parts = shape.geometry(box);
      assert.ok(parts.length >= 1, shape.id);
      for (const part of parts) {
        assert.match(part.d, PATH, `${shape.id}: path data`);
        assert.ok(!/NaN|undefined|Infinity/.test(part.d), `${shape.id}: numbers`);
        assert.ok(['main', 'light', 'dark', 'none'].includes(part.tone), `${shape.id}: tone ${part.tone}`);
      }
    }
  }
});

test('shapes follow the colour scheme: its fill tinted with its accent, a lighter and a darker tone, a deeper accent line', () => {
  assert.equal(tint('#808080', 0.5), '#c0c0c0');
  assert.equal(tint('#808080', -0.5), '#404040');
  assert.equal(tint('#fff', -0.5), '#808080', 'three-digit colours');
  assert.equal(tint('red', 0.5), 'red', 'a name is kept');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('red', '#ffffff', 0.5), 'red');
  const tones = shapeTones('#336699', '#112233', false);
  assert.deepEqual(Object.keys(tones).sort(), ['dark', 'light', 'line', 'main', 'none']);
  assert.equal(tones.main, '#336699');
  assert.deepEqual(accentTones('nope', '#3b82f6', '#000000'), shapeTones('nope', '#000000'), 'no accent tint without hex colours');
  for (const theme of ['classic', 'dark', 'sky', 'blueprint', 'rose', 'teal']) {
    const palette = DIAGRAM_THEMES[theme];
    const { project, diagram } = fresh();
    place(project, diagram, 'shape:cube');
    const svg = renderClean(project, diagram, { theme });
    const fill = palette.fills?.annotation ?? palette.fill;
    const expect = accentTones(fill, palette.accent, palette.line, palette.dark);
    for (const tone of ['main', 'light', 'dark']) assert.ok(svg.includes(`fill="${expect[tone]}"`), `${theme}: ${tone} tone ${expect[tone]}`);
    assert.ok(svg.includes(`stroke="${expect.line}"`), `${theme}: the accent line`);
    assert.notEqual(expect.main, fill, `${theme}: the shape is tinted, not the plain fill`);
  }
  // The Style panel's fill and line colours win, and the tones follow the fill.
  const { project, diagram } = fresh();
  const view = place(project, diagram, 'shape:cylinder');
  view.fillColor = '#2a9d8f';
  view.lineColor = '#101010';
  const svg = renderClean(project, diagram);
  assert.ok(svg.includes('fill="#2a9d8f"') && svg.includes(`fill="${tint('#2a9d8f', 0.55)}"`), 'own fill and its lighter tone');
  assert.ok(svg.includes('stroke="#101010"'), 'own line');
});

test('every colour scheme has an accent, and shape text stays readable on the tinted shapes (4.5:1 on the face, 3:1 on the others)', () => {
  const lum = (hex) => { const v = parseInt(hex.slice(1), 16); const c = [16, 8, 0].map((sh) => { const x = ((v >> sh) & 255) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  assert.equal(DIAGRAM_THEME_LIST.length, 40);
  for (const scheme of DIAGRAM_THEME_LIST) {
    assert.match(scheme.accent ?? '', /^#[0-9a-f]{6}$/, `${scheme.id}: accent`);
    const t = accentTones(scheme.fills?.annotation ?? scheme.fill, scheme.accent, scheme.line, scheme.dark);
    assert.ok(ratio(scheme.color, t.main) >= 4.5, `${scheme.id}: text on the face ${ratio(scheme.color, t.main).toFixed(2)}`);
    for (const tone of ['light', 'dark']) assert.ok(ratio(scheme.color, t[tone]) >= 3, `${scheme.id}: text on the ${tone} tone ${ratio(scheme.color, t[tone]).toFixed(2)}`);
  }
  assert.match(DIAGRAM_THEMES.theme.accent, /^#[0-9a-f]{6}$/, 'the scheme that follows the program theme has one too');
});

test('the emoji: eight groups, well over a hundred, no repeats, nothing but characters', () => {
  assert.equal(EMOJI_GROUPS.length, 8);
  assert.equal(ALL_EMOJI.length, 320, `${ALL_EMOJI.length} emoji`);
  assert.equal(new Set(ALL_EMOJI).size, ALL_EMOJI.length, 'no emoji twice');
  for (const group of EMOJI_GROUPS) {
    assert.equal(group.emoji.length, 40, group.id);
    assert.match(group.ko, /[가-힣]/);
    assert.match(group.en, /^[A-Z]/);
  }
  for (const emoji of ALL_EMOJI) assert.equal(cleanEmoji(emoji), emoji, `${emoji} is kept as it is`);
  assert.equal(cleanEmoji('<b>😀</b>'), 'b😀/b', 'markup characters are dropped');
  assert.equal(cleanEmoji('😀'.repeat(40)), '😀'.repeat(16), 'at most 16 characters');
});

test('the panel\'s sections: shapes (with callouts), emoji and icons, every item makes a tool', () => {
  const sections = stencilSections();
  assert.deepEqual(sections.map((s) => s.id), ['shapes', 'emoji', 'icons']);
  const items = sections.flatMap((s) => s.groups.flatMap((g) => g.items));
  assert.equal(items.length, STENCIL_SHAPES.length + 8 + ALL_EMOJI.length + LIBRARY_ICONS.length);
  // The panel shows eight equal columns: every built-in group fills its rows, no column left empty.
  for (const group of sections.flatMap((s) => s.groups)) assert.equal(group.items.length % 8, 0, `${group.id}: ${group.items.length} items, a multiple of eight`);
  assert.equal(new Set(sections.flatMap((s) => s.groups.map((g) => g.id))).size, sections.flatMap((s) => s.groups).length, 'group ids are unique');
  for (const item of items) {
    const tool = stencilTool(item.id);
    assert.ok(tool && tool.kind === 'node' && VIEW_ONLY[tool.type], item.id);
    assert.ok(tool.size.w > 0 && tool.size.h > 0, `${item.id}: size`);
  }
  for (const bad of ['', 'shape', 'shape:nope', 'icon:nope', 'callout:star', 'mine:nope', 'emoji:', 'other:x']) assert.equal(stencilTool(bad), null, bad);
  const mine = stencilTool('mine:my-1', { myIcons: [{ id: 'my-1', name: 'Logo', src: 'data:image/png;base64,iVBORw0KGgo=' }] });
  assert.deepEqual([mine.type, mine.view.iconId, mine.view.src.slice(0, 14)], ['IconView', 'my-1', 'data:image/png']);
  assert.equal(stencilTool('callout:cloud', { language: 'ko' }).view.text, '말풍선');
  // Search: by either language and by group.
  const group = sections[0].groups[0];
  assert.ok(stencilMatches(group.items[0], group, 'rect'));
  assert.ok(stencilMatches(group.items[0], group, '사각'));
  assert.ok(stencilMatches(group.items[0], group, 'basic'));
  assert.ok(!stencilMatches(group.items[0], group, 'zebra'));
});

test('every stencil draws on a diagram of any kind, and keeps its size', () => {
  for (const type of ['UMLClassDiagram', 'FCFlowchartDiagram', 'MMMindmapDiagram']) {
    const { project, diagram } = fresh(type);
    for (const section of stencilSections()) for (const group of section.groups) for (const item of group.items) place(project, diagram, item.id);
    renderClean(project, diagram);
    const shape = diagram.ownedViews.find((v) => v.stencil === 'arrowRight');
    assert.deepEqual([shape.width, shape.height], [120, 60], `${type}: the shape's size`);
  }
  const { project, diagram } = fresh();
  place(project, diagram, 'emoji:🎉');
  assert.ok(renderClean(project, diagram).includes('🎉'), 'the emoji itself is drawn');
});

test('every diagram has the input tools, each a view type with a drawing, an icon and starting values', () => {
  assert.equal(INPUT_TOOLS.length, 13);
  for (const type of Object.keys(DIAGRAM_TYPES)) {
    const group = toolboxFor(type).find(([id]) => id === 'inputs');
    assert.ok(group, `${type}: input tools`);
    assert.deepEqual(group[3].map((tool) => tool.type), INPUT_TOOLS, type);
  }
  for (const type of INPUT_TOOLS) {
    const def = VIEW_ONLY[type];
    assert.ok(def && def.ko && def.en && hasIcon(def.icon), type);
    assert.ok(SHAPES[def.shape], `${type}: drawing ${def.shape}`);
    assert.ok(INPUT_DEFAULTS[type], `${type}: starting values`);
    for (const [field] of VIEW_FIELDS[type] ?? []) assert.ok(field in INPUT_DEFAULTS[type].view, `${type}: starts with ${field}`);
  }
  for (const shape of STENCIL_FREE) assert.ok(STENCIL_DRAWINGS[shape], shape);
});

test('an input tool starts with a sample text in the user\'s language and draws in Korean and English', () => {
  for (const language of ['ko', 'en']) {
    const { project, diagram } = fresh();
    const tools = toolboxFor('FCFlowchartDiagram').find(([id]) => id === 'inputs')[3];
    tools.forEach((tool, i) => E.createNode(project, diagram, tool, { x: 10 + (i % 4) * 260, y: 10 + Math.floor(i / 4) * 200, w: 0, h: 0 }, { language }));
    for (const view of diagram.ownedViews) assert.equal(view.text, INPUT_DEFAULTS[view._type][language], `${language}: ${view._type}`);
    const svg = renderClean(project, diagram);
    assert.ok(svg.includes(language === 'ko' ? '말풍선' : 'Callout'), `${language}: callout text`);
    assert.ok(svg.includes(language === 'ko' ? '첫째 항목' : 'First item'), `${language}: list text`);
  }
});

test('the fields of Properties take only what they allow', () => {
  assert.equal(cleanViewField('StickyView', 'tint', 'pink'), 'pink');
  assert.equal(cleanViewField('StickyView', 'tint', 'red" onload="x'), 'theme', 'an unknown option becomes the first');
  assert.equal(cleanViewField('ProgressView', 'progress', '137'), 100);
  assert.equal(cleanViewField('ProgressView', 'progress', '-4'), 0);
  assert.equal(cleanViewField('ProgressView', 'progress', '42'), 40, 'in steps of 5');
  assert.equal(cleanViewField('ProgressView', 'progress', 'abc'), 0);
  assert.equal(cleanViewField('RatingView', 'rating', '3.7'), 3.5);
  assert.equal(cleanViewField('TableView', 'headerRow', true), true);
  assert.equal(cleanViewField('TableView', 'headerRow', 'on'), true);
  assert.equal(cleanViewField('TableView', 'headerRow', false), false);
  assert.equal(cleanViewField('ShapeView', 'stencil', 'heart'), 'heart');
  assert.equal(cleanViewField('ShapeView', 'stencil', '../x'), 'rectangle');
  assert.equal(cleanViewField('EmojiView', 'emoji', '<img>😀'), 'img😀');
  assert.equal(cleanViewField('QuoteView', 'cite', 'A\nB'), 'A B');
  assert.equal(cleanViewField('QuoteView', 'nope', 'x'), undefined, 'not a field of the view');
  for (const name of TINTS) assert.match(tintColor(name, { fill: '#ffffff', line: '#000000' }, false), /^#[0-9a-f]{6}$/, name);
  assert.equal(tintColor('theme', { fill: '#abcdef', line: '#000000' }, false), '#abcdef');
  assert.equal(tintColor('theme', { fill: '#abcdef', line: '#123456' }, false, true), '#123456');
  // A created view keeps only allowed values from its tool.
  const { project, diagram } = fresh();
  const { view } = E.createNode(project, diagram, { type: 'BadgeView', kind: 'node', view: { tint: '"><script>', text: 'Hi' } }, { x: 0, y: 0, w: 0, h: 0 }, { language: 'en' });
  assert.equal(view.tint, 'theme');
});

test('lists and tables read their text: markers, check boxes, Markdown pipes and tabs', () => {
  assert.deepEqual(listRows({ text: 'a\nb', listStyle: 'number' }).map((r) => r.marker), ['1.', '2.']);
  assert.deepEqual(listRows({ text: 'a\nb\nc', listStyle: 'letter' }).map((r) => r.marker), ['a.', 'b.', 'c.']);
  assert.deepEqual(listRows({ text: '[x] done\n[ ] todo\nplain', listStyle: 'check' }).map((r) => [r.checked, r.text]), [[true, 'done'], [false, 'todo'], [false, 'plain']]);
  assert.deepEqual(listRows({ text: 'x' }).map((r) => r.marker), ['•']);
  assert.deepEqual(tableCells({ text: '| A | B |\n|---|---|\n| 1 | 2 |' }), [['A', 'B'], ['1', '2']]);
  assert.deepEqual(tableCells({ text: 'A\tB\tC\n1' }), [['A', 'B', 'C'], ['1', '', '']]);
  assert.deepEqual(tableCells({ text: '' }), [['']]);
});

test('stencils and input tools survive saving, opening and StarUML .mdj, fields and all', () => {
  const { project, diagram } = fresh('FCFlowchartDiagram');
  place(project, diagram, 'shape:star5');
  place(project, diagram, 'emoji:🚀');
  place(project, diagram, 'icon:rocket');
  place(project, diagram, 'callout:oval');
  for (const tool of toolboxFor('FCFlowchartDiagram').find(([id]) => id === 'inputs')[3]) E.createNode(project, diagram, tool, { x: 300, y: 300, w: 0, h: 0 }, { language: 'en' });
  diagram.ownedViews.find((v) => v._type === 'ProgressView').progress = 85;
  diagram.ownedViews.find((v) => v._type === 'CalloutView').pointer = 'right';
  const fields = (d) => d.ownedViews.map((v) => [v._type, v.text ?? '', ...(VIEW_FIELDS[v._type] ?? []).map(([field]) => v[field]), v.iconId ?? '']);
  const again = M.allDiagrams(parseProject(serialize(project)).project).find((d) => d._type === 'FCFlowchartDiagram');
  assert.deepEqual(fields(again), fields(diagram), '.myuml');
  const star = M.allDiagrams(importMdj(exportMdj(project))).find((d) => d._type === 'FCFlowchartDiagram');
  assert.deepEqual(fields(star), fields(diagram), '.mdj');
  assert.ok(diagram.ownedViews.every((v) => !M.isEdgeView(v)), 'no input view is taken for a line');
});

test('the user\'s pictures: ICO, BMP, PNG, GIF, AVIF, WEBP and SVG are accepted, nothing else', () => {
  assert.deepEqual([...MY_ICON_EXTENSIONS].sort(), ['avif', 'bmp', 'gif', 'ico', 'jpeg', 'jpg', 'png', 'svg', 'webp']);
  for (const ext of MY_ICON_EXTENSIONS) assert.ok(isIconSource(`data:image/${pictureMime(ext)};base64,AAAA`), ext);
  assert.equal(pictureMime('ICO'), 'x-icon');
  assert.equal(pictureMime('svg'), 'svg+xml');
  assert.ok(isIconSource('data:image/vnd.microsoft.icon;base64,AAAA'));
  for (const bad of ['data:text/html;base64,AAAA', 'javascript:alert(1)', 'https://example.com/a.png', 'data:image/svg']) assert.ok(!isIconSource(bad), bad);
});

test('settings: the left panel view and the open stencil groups are kept and repaired', () => {
  const base = normalizeSettings({}, 'en');
  assert.equal(base.leftPanelView, 'toolbox');
  assert.ok(base.stencilOpen.includes('shapes') && base.stencilOpen.includes('mine'));
  const good = normalizeSettings({ leftPanelView: 'stencils', stencilOpen: ['emoji', 'emoji:food', 'emoji:food'] }, 'en');
  assert.deepEqual([good.leftPanelView, good.stencilOpen], ['stencils', ['emoji', 'emoji:food']]);
  const bad = normalizeSettings({ leftPanelView: 'other', stencilOpen: ['<x>', 7, 'icons:people'] }, 'en');
  assert.deepEqual([bad.leftPanelView, bad.stencilOpen], ['toolbox', ['icons:people']]);
  assert.deepEqual(normalizeSettings({ stencilOpen: 'x' }, 'en').stencilOpen, base.stencilOpen);
});
