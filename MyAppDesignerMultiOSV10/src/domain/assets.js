// The insert library of the left panel (Tools & insert): ready-made pieces sorted into groups.
// An item is either built as layers (`build()` returns a fresh layer tree each time, so every
// insert has new ids) or drawn as SVG (`svg`, imported into vector layers when inserted).
// Items carry an English and a Korean name: both are searched, the one of the language shows.
import { C, button, ellipse, frame, gradient, input, line, rect, star, statusBar, tabBar, text } from './build.js';
import { createNode, solid } from '../design/model.js';
import { parsePathD } from '../design/geometry.js';
import { FRAME_PRESETS } from '../design/prototype.js';
import { PALETTE_PREFIX } from './palettes.js';
import { ICON_NAMES, iconMarkup } from '../icons.js';
import { SVG_ARROWS, SVG_ILLUSTRATIONS, SVG_LOGOS, SVG_PATTERNS, SVG_SHAPES } from './assets-svg.js';
import { MORE_EMOJI, MORE_GRADIENTS, MORE_PALETTES, MORE_SVG_ARROWS, MORE_SVG_LOGOS, MORE_SVG_PATTERNS, MORE_SVG_SHAPES, moreLayerAssets } from './assets-more.js';

const node = (id, name, ko, build) => ({ id, name, ko, build });
const drawing = (prefix) => ([id, name, ko, svg]) => ({ id: `${prefix}:${id}`, name, ko, svg });
const sized = (n, props) => Object.assign(n, props);

// ───────── shapes

const polygon = (name, count, color) => createNode('POLYGON', { name, width: 100, height: 100, pointCount: count, fills: [solid(color)] });
const SHAPES = [
  node('shape:rect', 'Rectangle', '사각형', () => rect('Rectangle', 0, 0, 120, 80, '#D9D9D9')),
  node('shape:rounded', 'Rounded rectangle', '둥근 사각형', () => rect('Rounded rectangle', 0, 0, 120, 80, '#BFD7FF', { radius: 16 })),
  node('shape:square', 'Square', '정사각형', () => rect('Square', 0, 0, 100, 100, '#FFC53D')),
  node('shape:circle', 'Circle', '원', () => ellipse('Circle', 0, 0, 100, 100, '#2F6BFF')),
  node('shape:ellipse', 'Ellipse', '타원', () => ellipse('Ellipse', 0, 0, 140, 90, '#7B4DFF')),
  node('shape:pill', 'Pill', '알약', () => rect('Pill', 0, 0, 140, 48, '#1FAA6B', { radius: 24 })),
  node('shape:triangle', 'Triangle', '삼각형', () => polygon('Triangle', 3, '#FF7A45')),
  node('shape:pentagon', 'Pentagon', '오각형', () => polygon('Pentagon', 5, '#E2459A')),
  node('shape:hexagon', 'Hexagon', '육각형', () => polygon('Hexagon', 6, '#12A4B5')),
  node('shape:octagon', 'Octagon', '팔각형', () => polygon('Octagon', 8, '#E5484D')),
  node('shape:star', 'Star', '별', () => star('Star', 0, 0, 100, 100, '#FFC53D')),
  node('shape:star8', 'Eight-point star', '팔각 별', () => star('Eight-point star', 0, 0, 100, 100, '#FF7A45', { pointCount: 8, innerRadius: 0.6 })),
  node('shape:donut', 'Donut', '도넛', () => ellipse('Donut', 0, 0, 100, 100, '#7B4DFF', { arc: { start: 0, sweep: 360, inner: 0.55 } })),
  node('shape:pie', 'Pie slice', '부채꼴', () => ellipse('Pie slice', 0, 0, 100, 100, '#2F6BFF', { arc: { start: 0, sweep: 270, inner: 0 } })),
  node('shape:line', 'Line', '선', () => line('Line', 0, 0, 160, C.ink, { weight: 2 })),
  node('shape:dashed', 'Dashed line', '점선', () => line('Dashed line', 0, 0, 160, C.ink, { weight: 2, strokeDashes: [8, 6] })),
  ...SVG_SHAPES.map(drawing('shape')),
  ...MORE_SVG_SHAPES.map(drawing('shape')),
];

const ARROWS = [
  node('arrow:line', 'Arrow', '화살표', () => createNode('ARROW', { name: 'Arrow', width: 160, height: 0, strokes: [solid(C.ink)], strokeWeight: 2 })),
  node('arrow:twoWay', 'Two-way arrow', '양쪽 화살표', () => createNode('ARROW', { name: 'Two-way arrow', width: 160, height: 0, strokes: [solid(C.ink)], strokeWeight: 2, startCap: 'arrow', endCap: 'arrow' })),
  node('arrow:dot', 'Dot connector', '점 연결선', () => createNode('LINE', { name: 'Dot connector', width: 160, height: 0, strokes: [solid(C.blue)], strokeWeight: 2, startCap: 'circle', endCap: 'circle' })),
  node('arrow:dashed', 'Dashed connector', '점선 연결선', () => createNode('ARROW', { name: 'Dashed connector', width: 160, height: 0, strokes: [solid(C.grey)], strokeWeight: 2, strokeDashes: [6, 5] })),
  ...SVG_ARROWS.map(drawing('arrow')),
  ...MORE_SVG_ARROWS.map(drawing('arrow')),
];

// ───────── icons: the app's own stroke icons, as vector layers

const ICON_SKIP = /^(anim|recentDir)/;
const iconSvg = (name, color = '#1E1E1E') => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconMarkup(name).replace(/currentColor/g, color)}</svg>`;
const words = (id) => id.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
let iconCache = null;
// Whole rows of the six-column icon grid (insertpanel ASSET_COLUMNS): the last few icons are left out.
const ICONS = () => (iconCache ??= ((list) => list.slice(0, list.length - (list.length % 8)))(ICON_NAMES.filter((n) => !ICON_SKIP.test(n) && !iconMarkup(n).includes('<text')))
  .map((n) => ({ id: `icon:${n}`, name: words(n), ko: words(n), svg: iconSvg(n), icon: true })));

// ───────── emoji: one text layer each

const EMOJI = [
  ['😀', 'Smile', '웃음'], ['😂', 'Laugh', '폭소'], ['😍', 'Love eyes', '하트 눈'], ['😎', 'Cool', '멋짐'], ['🤔', 'Thinking', '생각'], ['😴', 'Sleepy', '졸림'], ['😢', 'Sad', '슬픔'], ['😡', 'Angry', '화남'],
  ['👍', 'Thumbs up', '좋아요'], ['👎', 'Thumbs down', '싫어요'], ['👏', 'Clap', '박수'], ['🙌', 'Hooray', '만세'], ['👋', 'Wave', '손 인사'], ['🙏', 'Thanks', '감사'], ['💪', 'Strong', '힘'], ['✌️', 'Peace', '브이'],
  ['❤️', 'Heart', '하트'], ['🔥', 'Fire', '불'], ['⭐', 'Star', '별'], ['✨', 'Sparkles', '반짝'], ['🎉', 'Party', '파티'], ['🎁', 'Gift', '선물'], ['🏆', 'Trophy', '트로피'], ['🎯', 'Target', '과녁'],
  ['🚀', 'Rocket', '로켓'], ['💡', 'Idea', '아이디어'], ['📌', 'Pin', '핀'], ['📎', 'Clip', '클립'], ['📷', 'Camera', '카메라'], ['🎵', 'Music', '음악'], ['📱', 'Phone', '휴대폰'], ['💻', 'Laptop', '노트북'],
  ['☀️', 'Sun', '해'], ['🌙', 'Moon', '달'], ['🌧️', 'Rain', '비'], ['❄️', 'Snow', '눈'], ['🌈', 'Rainbow', '무지개'], ['🌸', 'Blossom', '꽃'], ['🌳', 'Tree', '나무'], ['🍀', 'Clover', '클로버'],
  ['🍕', 'Pizza', '피자'], ['☕', 'Coffee', '커피'], ['🍎', 'Apple', '사과'], ['🍔', 'Burger', '버거'], ['🐶', 'Dog', '강아지'], ['🐱', 'Cat', '고양이'], ['🐼', 'Panda', '판다'], ['🦄', 'Unicorn', '유니콘'],
  ['✅', 'Done', '완료'], ['❌', 'Cross', '취소'], ['⚠️', 'Warning', '경고'], ['❓', 'Question', '물음표'], ['🔒', 'Locked', '잠금'], ['🔔', 'Bell', '종'], ['📅', 'Calendar', '달력'], ['⏰', 'Alarm', '알람'],
  ['😊', 'Blush', '미소'], ['🤩', 'Star-struck', '감탄'], ['🎂', 'Cake', '케이크'], ['✈️', 'Plane', '비행기'],
  ...MORE_EMOJI,
];
const EMOJIS = EMOJI.map(([ch, name, ko], i) => node(`emoji:${i}`, name, ko, () => text(ch, 0, 0, { size: 48, name: `${name} emoji`, font: 'Segoe UI Emoji' })));

// ───────── UI parts

const chip = (label, active = false) => frame(`Chip ${label}`, 0, 0, 80, 32, { fill: active ? C.blue : C.soft, radius: 16, layout: 'horizontal', pad: { t: 6, r: 14, b: 6, l: 14 }, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text(label, 0, 0, { size: 13, weight: 600, color: active ? C.white : C.ink, name: 'Label' })]);
const toggle = (on = true) => frame('Switch', 0, 0, 52, 32, { fill: on ? C.green : '#D0D3D9', radius: 16, clip: false }, [ellipse('Knob', on ? 23 : 3, 3, 26, 26, C.white, { effects: [{ type: 'dropShadow', color: '#000000', opacity: 0.18, x: 0, y: 1, blur: 3, spread: 0, visible: true }] })]);
const check = (label, on = true) => frame(`Checkbox ${label}`, 0, 0, 160, 24, { fill: null, layout: 'horizontal', gap: 10, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [
  frame('Box', 0, 0, 22, 22, { fill: on ? C.blue : C.white, radius: 5, stroke: on ? null : '#B9BEC7' }, on ? [createNode('VECTOR', { name: 'Tick', x: 5, y: 6, width: 12, height: 9, strokes: [solid(C.white)], strokeWeight: 2.2, path: { subpaths: [{ closed: false, nodes: [{ x: 0, y: 5 }, { x: 4, y: 9 }, { x: 12, y: 0 }] }] } })] : []),
  text(label, 0, 0, { size: 15, name: 'Label' }),
]);
const radio = (label, on = true) => frame(`Radio ${label}`, 0, 0, 160, 24, { fill: null, layout: 'horizontal', gap: 10, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [
  frame('Ring', 0, 0, 22, 22, { fill: C.white, radius: 11, stroke: on ? C.blue : '#B9BEC7', strokeWeight: 2 }, on ? [ellipse('Dot', 6, 6, 10, 10, C.blue)] : []),
  text(label, 0, 0, { size: 15, name: 'Label' }),
]);
const avatar = (initials, color = C.violet, size = 48) => frame(`Avatar ${initials}`, 0, 0, size, size, { fill: color, radius: size / 2, layout: 'horizontal', align: 'center', counter: 'center' }, [text(initials, 0, 0, { size: Math.round(size * 0.38), weight: 700, color: C.white, name: 'Initials' })]);
const vstack = (name, w, children, { gap = 12, pad = 16, fill = C.white, radius = 12, stroke = C.line, shadow = false } = {}) => frame(name, 0, 0, w, 100, { fill, radius, stroke, shadow, layout: 'vertical', gap, pad, layoutSizingH: 'fixed', layoutSizingV: 'hug' }, children);
const hstack = (name, children, { gap = 8, pad = 0, fill = null, counter = 'center' } = {}) => frame(name, 0, 0, 100, 40, { fill, layout: 'horizontal', gap, pad, counter, layoutSizingH: 'hug', layoutSizingV: 'hug' }, children);
const fillW = (n) => sized(n, { layoutSizingH: 'fill' });

const UI = [
  node('ui:button', 'Primary button', '기본 버튼', () => button('Button', 0, 0, { name: 'Primary button' })),
  node('ui:buttonSecondary', 'Secondary button', '보조 버튼', () => button('Button', 0, 0, { fill: C.white, color: C.blue, stroke: C.blue, name: 'Secondary button' })),
  node('ui:buttonGhost', 'Text button', '텍스트 버튼', () => button('Button', 0, 0, { fill: null, color: C.blue, name: 'Text button' })),
  node('ui:buttonDanger', 'Danger button', '위험 버튼', () => button('Delete', 0, 0, { fill: C.red, name: 'Danger button' })),
  node('ui:iconButton', 'Icon button', '아이콘 버튼', () => frame('Icon button', 0, 0, 44, 44, { fill: C.soft, radius: 22, layout: 'horizontal', align: 'center', counter: 'center' }, [text('+', 0, 0, { size: 22, weight: 600, name: 'Icon' })])),
  node('ui:fab', 'Floating button', '플로팅 버튼', () => frame('Floating button', 0, 0, 56, 56, { fill: C.blue, radius: 28, shadow: true, layout: 'horizontal', align: 'center', counter: 'center' }, [text('+', 0, 0, { size: 28, weight: 500, color: C.white, name: 'Icon' })])),
  node('ui:input', 'Text field', '텍스트 입력', () => input('Your name', 0, 0, 280, { name: 'Text field' })),
  node('ui:labeledInput', 'Labeled field', '레이블 입력', () => frame('Labeled field', 0, 0, 280, 70, { fill: null, layout: 'vertical', gap: 6, layoutSizingV: 'hug' }, [text('Email', 0, 0, { size: 13, weight: 600, name: 'Label' }), fillW(input('name@example.com', 0, 0, 280))])),
  node('ui:password', 'Password field', '암호 입력', () => input('••••••••', 0, 0, 280, { name: 'Password field' })),
  node('ui:search', 'Search field', '검색창', () => frame('Search field', 0, 0, 280, 40, { fill: C.soft, radius: 20, layout: 'horizontal', gap: 8, pad: { t: 10, r: 16, b: 10, l: 16 }, counter: 'center' }, [ellipse('Lens', 0, 0, 14, 14, null, { strokes: [solid(C.grey)], strokeWeight: 2 }), text('Search', 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })])),
  node('ui:textarea', 'Text area', '여러 줄 입력', () => frame('Text area', 0, 0, 280, 110, { fill: C.white, radius: 8, stroke: C.line, layout: 'vertical', pad: 12 }, [text('Write a message…', 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })])),
  node('ui:dropdown', 'Drop-down', '드롭다운', () => frame('Drop-down', 0, 0, 220, 44, { fill: C.white, radius: 8, stroke: C.line, layout: 'horizontal', pad: { t: 12, r: 14, b: 12, l: 14 }, align: 'spaceBetween', counter: 'center' }, [text('Choose…', 0, 0, { size: 15, name: 'Value' }), text('▾', 0, 0, { size: 14, color: C.grey, name: 'Caret' })])),
  node('ui:checkbox', 'Checkbox', '체크박스', () => check('Remember me', true)),
  node('ui:checkboxOff', 'Checkbox (off)', '체크박스 (해제)', () => check('Send me news', false)),
  node('ui:radio', 'Radio button', '라디오 버튼', () => radio('Monthly', true)),
  node('ui:radioOff', 'Radio button (off)', '라디오 버튼 (해제)', () => radio('Yearly', false)),
  node('ui:switch', 'Switch', '스위치', () => toggle(true)),
  node('ui:switchOff', 'Switch (off)', '스위치 (끔)', () => toggle(false)),
  node('ui:slider', 'Slider', '슬라이더', () => frame('Slider', 0, 0, 240, 24, { fill: null, clip: false }, [rect('Track', 0, 10, 240, 4, '#D0D3D9', { radius: 2 }), rect('Value', 0, 10, 140, 4, C.blue, { radius: 2 }), ellipse('Thumb', 128, 0, 24, 24, C.white, { strokes: [solid(C.blue)], strokeWeight: 2 })])),
  node('ui:stepper', 'Stepper', '스테퍼', () => hstack('Stepper', [frame('Minus', 0, 0, 36, 36, { fill: C.soft, radius: 8, layout: 'horizontal', align: 'center', counter: 'center' }, [text('−', 0, 0, { size: 18, name: 'Icon' })]), text('1', 0, 0, { size: 16, weight: 600, name: 'Value' }), frame('Plus', 0, 0, 36, 36, { fill: C.soft, radius: 8, layout: 'horizontal', align: 'center', counter: 'center' }, [text('+', 0, 0, { size: 18, name: 'Icon' })])], { gap: 14 })),
  node('ui:segmented', 'Segmented control', '세그먼트 컨트롤', () => frame('Segmented control', 0, 0, 260, 36, { fill: C.soft, radius: 10, layout: 'horizontal', gap: 0, pad: 3 }, ['Day', 'Week', 'Month'].map((l, i) => sized(frame(l, 0, 0, 84, 30, { fill: i === 0 ? C.white : null, radius: 8, layout: 'horizontal', align: 'center', counter: 'center', shadow: i === 0 }, [text(l, 0, 0, { size: 13, weight: 600, name: 'Label' })]), { layoutSizingH: 'fill' })))),
  node('ui:tabs', 'Tabs', '탭', () => frame('Tabs', 0, 0, 320, 44, { fill: null, stroke: null, layout: 'horizontal', gap: 24, pad: { t: 0, r: 4, b: 0, l: 4 }, counter: 'center' }, ['Overview', 'Details', 'Reviews'].map((l, i) => frame(l, 0, 0, 80, 44, { fill: null, layout: 'vertical', gap: 10, align: 'center', counter: 'center', layoutSizingH: 'hug' }, [text(l, 0, 0, { size: 15, weight: i === 0 ? 700 : 500, color: i === 0 ? C.blue : C.grey, name: 'Label' }), rect('Underline', 0, 0, 40, 3, i === 0 ? C.blue : null, { radius: 2 })])))),
  node('ui:chips', 'Chips', '칩', () => hstack('Chips', [chip('All', true), chip('Design'), chip('Code'), chip('Music')])),
  node('ui:badge', 'Badge', '배지', () => frame('Badge', 0, 0, 40, 22, { fill: C.red, radius: 11, layout: 'horizontal', pad: { t: 2, r: 8, b: 2, l: 8 }, align: 'center', counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text('12', 0, 0, { size: 12, weight: 700, color: C.white, name: 'Count' })])),
  node('ui:tag', 'Status tag', '상태 태그', () => frame('Status tag', 0, 0, 80, 26, { fill: '#E3F7EC', radius: 6, layout: 'horizontal', gap: 6, pad: { t: 4, r: 10, b: 4, l: 10 }, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [ellipse('Dot', 0, 0, 8, 8, C.green), text('Active', 0, 0, { size: 12, weight: 600, color: C.green, name: 'Label' })])),
  node('ui:avatar', 'Avatar', '아바타', () => avatar('JK')),
  node('ui:avatarGroup', 'Avatar group', '아바타 그룹', () => hstack('Avatar group', [avatar('AN', C.blue, 40), avatar('MS', C.pink, 40), avatar('TK', C.orange, 40), avatar('+3', C.grey, 40)], { gap: -10 })),
  node('ui:progress', 'Progress bar', '진행 막대', () => frame('Progress bar', 0, 0, 240, 8, { fill: '#E3E5E8', radius: 4 }, [rect('Value', 0, 0, 150, 8, C.blue, { radius: 4 })])),
  node('ui:ringProgress', 'Progress ring', '진행 원', () => frame('Progress ring', 0, 0, 72, 72, { fill: null, clip: false }, [ellipse('Track', 0, 0, 72, 72, '#E3E5E8', { arc: { start: 0, sweep: 360, inner: 0.8 } }), ellipse('Value', 0, 0, 72, 72, C.green, { arc: { start: -90, sweep: 250, inner: 0.8 } }), text('70%', 18, 26, { size: 15, weight: 700, w: 36, align: 'center', name: 'Value label' })])),
  node('ui:spinner', 'Spinner', '스피너', () => ellipse('Spinner', 0, 0, 36, 36, C.blue, { arc: { start: 0, sweep: 270, inner: 0.78 } })),
  node('ui:tooltip', 'Tooltip', '툴팁', () => frame('Tooltip', 0, 0, 120, 32, { fill: C.ink, radius: 6, layout: 'horizontal', pad: { t: 7, r: 12, b: 7, l: 12 }, layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text('Copy link', 0, 0, { size: 13, color: C.white, name: 'Text' })])),
  node('ui:toast', 'Toast', '토스트', () => frame('Toast', 0, 0, 320, 52, { fill: C.ink, radius: 10, shadow: true, layout: 'horizontal', gap: 12, pad: { t: 14, r: 16, b: 14, l: 16 }, align: 'spaceBetween', counter: 'center' }, [text('Saved to your library', 0, 0, { size: 14, color: C.white, name: 'Message' }), text('Undo', 0, 0, { size: 14, weight: 700, color: '#7FB0FF', name: 'Action' })])),
  node('ui:alert', 'Alert', '알림 상자', () => frame('Alert', 0, 0, 340, 64, { fill: '#FFF4D6', radius: 10, stroke: '#FFC53D', layout: 'vertical', gap: 4, pad: 14, layoutSizingV: 'hug' }, [text('Heads up', 0, 0, { size: 14, weight: 700, name: 'Title' }), sized(text('Your trial ends in 3 days.', 0, 0, { size: 13, color: C.dim, w: 300, name: 'Text' }), { layoutSizingH: 'fill' })])),
  node('ui:dialog', 'Dialog', '대화 상자', () => vstack('Dialog', 320, [text('Delete this file?', 0, 0, { size: 18, weight: 700, name: 'Title' }), fillW(text('This cannot be undone. The file goes away for everyone.', 0, 0, { size: 14, color: C.dim, w: 280, name: 'Text' })), hstack('Buttons', [button('Cancel', 0, 0, { fill: C.soft, color: C.ink, name: 'Cancel' }), button('Delete', 0, 0, { fill: C.red, name: 'Delete' })])], { gap: 14, pad: 20, radius: 16, stroke: null, shadow: true })),
  node('ui:card', 'Card', '카드', () => vstack('Card', 260, [rect('Picture', 0, 0, 228, 120, gradient(C.violet, '#FFFFFF', 160), { radius: 8, layoutSizingH: 'fill' }), text('Card title', 0, 0, { size: 17, weight: 700, name: 'Title' }), fillW(text('A short line that says what this is.', 0, 0, { size: 13, color: C.grey, w: 228, name: 'Caption' }))], { shadow: true, stroke: null })),
  node('ui:listItem', 'List item', '목록 항목', () => frame('List item', 0, 0, 340, 64, { fill: C.white, layout: 'horizontal', gap: 12, pad: { t: 10, r: 16, b: 10, l: 16 }, counter: 'center' }, [avatar('MS', C.pink, 40), sized(frame('Text', 0, 0, 200, 40, { fill: null, layout: 'vertical', gap: 2, layoutSizingV: 'hug' }, [text('Mina Seo', 0, 0, { size: 15, weight: 600, name: 'Title' }), text('Sounds good, see you then!', 0, 0, { size: 13, color: C.grey, name: 'Subtitle' })]), { layoutSizingH: 'fill' }), text('9:41', 0, 0, { size: 12, color: C.grey, name: 'Time' })])),
  node('ui:menu', 'Menu', '메뉴', () => vstack('Menu', 200, ['Edit', 'Duplicate', 'Share', 'Delete'].map((l, i) => fillW(frame(l, 0, 0, 184, 34, { fill: i === 0 ? C.soft : null, radius: 6, layout: 'horizontal', pad: { t: 8, r: 10, b: 8, l: 10 }, counter: 'center' }, [text(l, 0, 0, { size: 14, color: i === 3 ? C.red : C.ink, name: 'Label' })]))), { gap: 2, pad: 8, radius: 10, shadow: true, stroke: null })),
  node('ui:pagination', 'Pagination', '페이지 번호', () => hstack('Pagination', ['‹', '1', '2', '3', '…', '9', '›'].map((l, i) => frame(`Page ${l}`, 0, 0, 34, 34, { fill: i === 1 ? C.blue : null, radius: 8, layout: 'horizontal', align: 'center', counter: 'center' }, [text(l, 0, 0, { size: 14, weight: 600, color: i === 1 ? C.white : C.ink, name: 'Label' })])), { gap: 4 })),
  node('ui:breadcrumb', 'Breadcrumb', '이동 경로', () => hstack('Breadcrumb', ['Home', '/', 'Projects', '/', 'Mobile app'].map((l, i) => text(l, 0, 0, { size: 13, weight: i === 4 ? 600 : 400, color: i === 4 ? C.ink : C.grey, name: l === '/' ? 'Divider' : l })), { gap: 6 })),
  node('ui:steps', 'Steps', '단계 표시', () => hstack('Steps', [1, 2, 3].flatMap((n, i) => [frame(`Step ${n}`, 0, 0, 28, 28, { fill: n <= 2 ? C.blue : C.soft, radius: 14, layout: 'horizontal', align: 'center', counter: 'center' }, [text(String(n), 0, 0, { size: 13, weight: 700, color: n <= 2 ? C.white : C.grey, name: 'Number' })]), i < 2 ? rect('Bar', 0, 0, 48, 3, n < 2 ? C.blue : '#D0D3D9', { radius: 2 }) : null]).filter(Boolean), { gap: 6 })),
  node('ui:rating', 'Rating', '별점', () => hstack('Rating', Array.from({ length: 5 }, (_, i) => star(`Star ${i + 1}`, 0, 0, 22, 22, i < 4 ? C.yellow : '#D0D3D9')), { gap: 4 })),
  node('ui:divider', 'Divider', '구분선', () => line('Divider', 0, 0, 320, C.line)),
  node('ui:accordion', 'Accordion', '접는 목록', () => vstack('Accordion', 320, [['Shipping', true], ['Returns', false], ['Warranty', false]].map(([l, open]) => fillW(frame(l, 0, 0, 288, open ? 72 : 36, { fill: null, layout: 'vertical', gap: 6, layoutSizingV: 'hug' }, [
    fillW(frame('Header', 0, 0, 288, 24, { fill: null, layout: 'horizontal', align: 'spaceBetween', counter: 'center' }, [text(l, 0, 0, { size: 14, weight: 600, name: 'Title' }), text(open ? '−' : '+', 0, 0, { size: 16, color: C.grey, name: 'Icon' })])),
    ...(open ? [fillW(text('Free delivery on orders over $50.', 0, 0, { size: 13, color: C.dim, w: 288, name: 'Text' }))] : []),
  ]))), { gap: 10 })),
  node('ui:skeleton', 'Skeleton', '로딩 자리', () => vstack('Skeleton', 280, [rect('Line', 0, 0, 248, 14, '#E8EAEE', { radius: 7 }), rect('Line', 0, 0, 200, 14, '#E8EAEE', { radius: 7 }), rect('Line', 0, 0, 140, 14, '#E8EAEE', { radius: 7 })], { gap: 10 })),
];

// ───────── mobile sections

const MOBILE = [
  node('mobile:statusBar', 'Status bar', '상태 표시줄', () => statusBar(393)),
  node('mobile:navBar', 'Navigation bar', '내비게이션 바', () => frame('Navigation bar', 0, 0, 393, 56, { fill: C.white, layout: 'horizontal', pad: { t: 0, r: 16, b: 0, l: 16 }, align: 'spaceBetween', counter: 'center' }, [text('‹ Back', 0, 0, { size: 16, color: C.blue, name: 'Back' }), text('Title', 0, 0, { size: 17, weight: 700, name: 'Title' }), text('Edit', 0, 0, { size: 16, color: C.blue, name: 'Action' })])),
  node('mobile:largeTitle', 'Large title', '큰 제목', () => frame('Large title', 0, 0, 393, 64, { fill: C.white, layout: 'horizontal', pad: { t: 8, r: 20, b: 8, l: 20 }, counter: 'center' }, [text('Inbox', 0, 0, { size: 34, weight: 800, name: 'Title' })])),
  node('mobile:tabBar', 'Tab bar', '탭 바', () => tabBar(393, ['Home', 'Search', 'Saved', 'Profile'])),
  node('mobile:searchHeader', 'Search header', '검색 머리글', () => frame('Search header', 0, 0, 393, 64, { fill: C.white, layout: 'horizontal', pad: { t: 12, r: 16, b: 12, l: 16 }, counter: 'center' }, [fillW(frame('Search field', 0, 0, 361, 40, { fill: C.soft, radius: 20, layout: 'horizontal', gap: 8, pad: { t: 10, r: 16, b: 10, l: 16 }, counter: 'center' }, [text('Search', 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })]))])),
  node('mobile:profile', 'Profile header', '프로필 머리글', () => frame('Profile header', 0, 0, 393, 200, { fill: C.white, layout: 'vertical', gap: 8, pad: 20, align: 'center', counter: 'center' }, [avatar('JK', C.violet, 80), text('Jordan Kim', 0, 0, { size: 20, weight: 700, name: 'Name' }), text('Product designer · Seoul', 0, 0, { size: 14, color: C.grey, name: 'Bio' })])),
  node('mobile:list', 'Settings list', '설정 목록', () => frame('Settings list', 0, 0, 393, 200, { fill: C.white, layout: 'vertical', gap: 0, layoutSizingV: 'hug' }, ['Notifications', 'Privacy', 'Appearance', 'Help'].map((l) => fillW(frame(l, 0, 0, 393, 50, { fill: C.white, stroke: null, layout: 'horizontal', pad: { t: 0, r: 20, b: 0, l: 20 }, align: 'spaceBetween', counter: 'center' }, [text(l, 0, 0, { size: 16, name: 'Label' }), text('›', 0, 0, { size: 18, color: C.grey, name: 'Chevron' })]))))),
  node('mobile:sheet', 'Bottom sheet', '바텀 시트', () => frame('Bottom sheet', 0, 0, 393, 260, { fill: C.white, radius: 20, shadow: true, layout: 'vertical', gap: 14, pad: { t: 10, r: 20, b: 24, l: 20 }, counter: 'center' }, [rect('Grabber', 0, 0, 40, 5, '#D0D3D9', { radius: 3 }), text('Share to', 0, 0, { size: 18, weight: 700, name: 'Title' }), hstack('Targets', ['Mail', 'Chat', 'Copy', 'More'].map((l, i) => frame(l, 0, 0, 64, 80, { fill: null, layout: 'vertical', gap: 6, counter: 'center' }, [ellipse('Icon', 0, 0, 52, 52, [C.blue, C.green, C.orange, C.grey][i]), text(l, 0, 0, { size: 12, name: 'Label' })])), { gap: 18 })])),
  node('mobile:keyboard', 'Keyboard', '키보드', () => frame('Keyboard', 0, 0, 393, 216, { fill: '#D1D4DA', layout: 'vertical', gap: 10, pad: { t: 10, r: 4, b: 10, l: 4 } }, ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].map((row) => fillW(frame(`Row ${row[0]}`, 0, 0, 385, 42, { fill: null, layout: 'horizontal', gap: 6, align: 'center' }, [...row].map((k) => frame(k, 0, 0, 33, 42, { fill: C.white, radius: 5, layout: 'horizontal', align: 'center', counter: 'center' }, [text(k, 0, 0, { size: 18, name: 'Key' })]))))))),
  node('mobile:chatBubbles', 'Chat bubbles', '대화 말풍선', () => frame('Chat bubbles', 0, 0, 393, 180, { fill: C.white, layout: 'vertical', gap: 10, pad: 16, layoutSizingV: 'hug' }, [
    frame('Incoming', 0, 0, 220, 40, { fill: C.soft, radius: 18, layout: 'horizontal', pad: { t: 10, r: 14, b: 10, l: 14 }, layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text('Are we still on for lunch?', 0, 0, { size: 14, name: 'Text' })]),
    fillW(frame('Outgoing row', 0, 0, 361, 40, { fill: null, layout: 'horizontal', align: 'max', layoutSizingV: 'hug' }, [frame('Outgoing', 0, 0, 180, 40, { fill: C.blue, radius: 18, layout: 'horizontal', pad: { t: 10, r: 14, b: 10, l: 14 }, layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text('Yes! See you at 12', 0, 0, { size: 14, color: C.white, name: 'Text' })])])),
    frame('Incoming', 0, 0, 120, 40, { fill: C.soft, radius: 18, layout: 'horizontal', pad: { t: 10, r: 14, b: 10, l: 14 }, layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text('Great 👍', 0, 0, { size: 14, name: 'Text' })]),
  ])),
  node('mobile:actionSheet', 'Action sheet', '동작 시트', () => frame('Action sheet', 0, 0, 393, 230, { fill: '#F2F3F5', layout: 'vertical', gap: 8, pad: 10, layoutSizingV: 'hug' }, [
    fillW(frame('Actions', 0, 0, 373, 150, { fill: C.white, radius: 14, layout: 'vertical', gap: 0, layoutSizingV: 'hug' }, ['Share', 'Copy link', 'Delete'].map((l, i) => fillW(frame(l, 0, 0, 373, 50, { fill: null, layout: 'horizontal', align: 'center', counter: 'center' }, [text(l, 0, 0, { size: 17, color: i === 2 ? C.red : C.blue, name: 'Label' })]))))),
    fillW(frame('Cancel', 0, 0, 373, 54, { fill: C.white, radius: 14, layout: 'horizontal', align: 'center', counter: 'center' }, [text('Cancel', 0, 0, { size: 17, weight: 700, color: C.blue, name: 'Label' })])),
  ])),
  node('mobile:onboarding', 'Onboarding', '온보딩', () => frame('Onboarding', 0, 0, 393, 360, { fill: C.white, layout: 'vertical', gap: 16, pad: 28, counter: 'center' }, [ellipse('Picture', 0, 0, 160, 160, gradient(C.blue, C.violet)), text('Plan your week', 0, 0, { size: 24, weight: 800, name: 'Title' }), text('Everything in one place.', 0, 0, { size: 15, color: C.grey, name: 'Text' }), hstack('Dots', [ellipse('Dot', 0, 0, 8, 8, C.blue), ellipse('Dot', 0, 0, 8, 8, '#D0D3D9'), ellipse('Dot', 0, 0, 8, 8, '#D0D3D9')])])),
];

// ───────── web sections

const WEB = [
  node('web:header', 'Header', '머리글', () => frame('Header', 0, 0, 1200, 72, { fill: C.white, stroke: null, layout: 'horizontal', pad: { t: 0, r: 40, b: 0, l: 40 }, align: 'spaceBetween', counter: 'center' }, [text('Brand', 0, 0, { size: 20, weight: 800, name: 'Logo' }), hstack('Links', ['Product', 'Pricing', 'Docs', 'Blog'].map((l) => text(l, 0, 0, { size: 15, color: C.dim, name: l })), { gap: 28 }), button('Sign up', 0, 0, { name: 'Sign up' })])),
  node('web:hero', 'Hero', '히어로', () => frame('Hero', 0, 0, 1200, 480, { fill: gradient('#EEF3FF', '#FFFFFF', 180), layout: 'vertical', gap: 20, pad: 80, align: 'center', counter: 'center' }, [text('Design the next big thing', 0, 0, { size: 56, weight: 800, name: 'Title' }), text('Plan, draw and try your app before you build it.', 0, 0, { size: 20, color: C.dim, name: 'Subtitle' }), hstack('Buttons', [button('Get started', 0, 0, { name: 'Primary' }), button('See a demo', 0, 0, { fill: C.white, color: C.ink, stroke: C.line, name: 'Secondary' })], { gap: 12 })])),
  node('web:features', 'Feature grid', '기능 목록', () => frame('Feature grid', 0, 0, 1200, 300, { fill: C.white, layout: 'horizontal', gap: 24, pad: 40 }, [['Fast', C.blue], ['Shared', C.green], ['Secure', C.violet]].map(([l, c]) => sized(vstack(l, 360, [rect('Icon', 0, 0, 48, 48, c, { radius: 12 }), text(l, 0, 0, { size: 20, weight: 700, name: 'Title' }), fillW(text('A line about why this matters to you.', 0, 0, { size: 15, color: C.dim, w: 320, name: 'Text' }))], { pad: 24 }), { layoutSizingH: 'fill' })))),
  node('web:pricing', 'Pricing card', '요금제 카드', () => vstack('Pricing card', 300, [text('Pro', 0, 0, { size: 16, weight: 700, color: C.blue, name: 'Plan' }), text('$12 / month', 0, 0, { size: 32, weight: 800, name: 'Price' }), ...['Unlimited files', 'Version history', 'Shared libraries'].map((l) => text(`✓  ${l}`, 0, 0, { size: 14, color: C.dim, name: l })), fillW(button('Choose Pro', 0, 0, { name: 'Choose' }))], { pad: 24, radius: 16, shadow: true, stroke: null })),
  node('web:testimonial', 'Testimonial', '추천사', () => vstack('Testimonial', 380, [text('“The fastest way our team has ever shipped a design.”', 0, 0, { size: 18, weight: 500, w: 332, name: 'Quote' }), hstack('Person', [avatar('LP', C.orange, 40), text('Lee Park · Head of design', 0, 0, { size: 14, color: C.dim, name: 'Name' })], { gap: 10 })], { pad: 24, radius: 16 })),
  node('web:cta', 'Call to action', '행동 유도', () => frame('Call to action', 0, 0, 1200, 200, { fill: gradient(C.blue, C.violet), layout: 'horizontal', pad: 48, align: 'spaceBetween', counter: 'center' }, [text('Ready to start?', 0, 0, { size: 36, weight: 800, color: C.white, name: 'Title' }), button('Try it free', 0, 0, { fill: C.white, color: C.blue, name: 'Button' })])),
  node('web:form', 'Sign-up form', '가입 양식', () => vstack('Sign-up form', 360, [text('Create an account', 0, 0, { size: 22, weight: 800, name: 'Title' }), fillW(input('Name', 0, 0, 312)), fillW(input('Email', 0, 0, 312)), fillW(input('Password', 0, 0, 312)), fillW(button('Sign up', 0, 0, { name: 'Submit' }))], { pad: 24, radius: 16, shadow: true, stroke: null })),
  node('web:table', 'Table', '표', () => frame('Table', 0, 0, 560, 200, { fill: C.white, stroke: C.line, radius: 8, layout: 'vertical', gap: 0, layoutSizingV: 'hug' }, [['Name', 'Role', 'Status'], ['Ana', 'Designer', 'Active'], ['Ben', 'Engineer', 'Away'], ['Cho', 'Manager', 'Active']].map((cells, r) => fillW(frame(`Row ${r + 1}`, 0, 0, 560, 44, { fill: r === 0 ? C.soft : C.white, layout: 'horizontal', gap: 0, pad: { t: 0, r: 16, b: 0, l: 16 }, counter: 'center' }, cells.map((c) => sized(text(c, 0, 0, { size: 14, weight: r === 0 ? 700 : 400, w: 176, name: c }), { layoutSizingH: 'fill' }))))))),
  node('web:footer', 'Footer', '바닥글', () => frame('Footer', 0, 0, 1200, 160, { fill: C.ink, layout: 'horizontal', gap: 80, pad: 40 }, [text('Brand', 0, 0, { size: 20, weight: 800, color: C.white, name: 'Logo' }), ...[['Product', 'Features', 'Pricing'], ['Company', 'About', 'Careers'], ['Help', 'Docs', 'Contact']].map(([h, ...ls]) => frame(h, 0, 0, 140, 80, { fill: null, layout: 'vertical', gap: 8, layoutSizingV: 'hug' }, [text(h, 0, 0, { size: 14, weight: 700, color: C.white, name: 'Heading' }), ...ls.map((l) => text(l, 0, 0, { size: 13, color: '#A8ADB7', name: l }))]))])),
  node('web:faq', 'FAQ', '자주 묻는 질문', () => vstack('FAQ', 640, [text('Frequently asked questions', 0, 0, { size: 24, weight: 800, name: 'Title' }), ...[['Can I cancel any time?', 'Yes. Your plan stays active until the end of the month.'], ['Is there a free plan?', 'Yes, for up to three projects.']].map(([q, a]) => fillW(frame(q, 0, 0, 608, 60, { fill: null, layout: 'vertical', gap: 4, layoutSizingV: 'hug' }, [text(q, 0, 0, { size: 16, weight: 700, name: 'Question' }), fillW(text(a, 0, 0, { size: 14, color: C.dim, w: 608, name: 'Answer' }))])))], { gap: 18, pad: 24 })),
  node('web:newsletter', 'Newsletter sign-up', '뉴스레터 신청', () => frame('Newsletter sign-up', 0, 0, 900, 140, { fill: C.soft, radius: 16, layout: 'horizontal', gap: 24, pad: 32, align: 'spaceBetween', counter: 'center' }, [
    frame('Text', 0, 0, 380, 60, { fill: null, layout: 'vertical', gap: 6, layoutSizingV: 'hug' }, [text('Stay in the loop', 0, 0, { size: 22, weight: 800, name: 'Title' }), text('One email a month. No spam.', 0, 0, { size: 14, color: C.dim, name: 'Text' })]),
    hstack('Form', [input('you@example.com', 0, 0, 260), button('Subscribe', 0, 0, { name: 'Subscribe button' })], { gap: 10 }),
  ])),
  node('web:stats', 'Stats row', '통계 줄', () => frame('Stats row', 0, 0, 900, 120, { fill: C.white, layout: 'horizontal', gap: 24, pad: 24 }, [['12k', 'Teams'], ['98%', 'Happy users'], ['4.9', 'Rating']].map(([v, l]) => sized(frame(l, 0, 0, 260, 72, { fill: null, layout: 'vertical', gap: 4, counter: 'center' }, [text(v, 0, 0, { size: 34, weight: 800, color: C.blue, name: 'Value' }), text(l, 0, 0, { size: 14, color: C.grey, name: 'Label' })]), { layoutSizingH: 'fill' })))),
];

// ───────── charts

const bars = (name, values, color, w = 280, h = 160) => {
  const step = w / values.length;
  return frame(name, 0, 0, w, h, { fill: C.white, radius: 8, clip: false }, [
    line('Axis', 0, h, w, C.line),
    ...values.map((v, i) => rect(`Bar ${i + 1}`, Math.round(i * step + step * 0.2), Math.round(h - v * h), Math.round(step * 0.6), Math.round(v * h), color, { radius: 3 })),
  ]);
};
const polyline = (name, values, color, w, h, area = false) => {
  const pts = values.map((v, i) => ({ x: (i / (values.length - 1)) * w, y: h - v * h }));
  const nodes = area ? [...pts, { x: w, y: h }, { x: 0, y: h }] : pts;
  return createNode('VECTOR', { name, x: 0, y: 0, width: w, height: h, fills: area ? [{ ...solid(color), opacity: 0.25 }] : [], strokes: area ? [] : [solid(color)], strokeWeight: 3, path: { subpaths: [{ closed: area, nodes }] } });
};
const CHARTS = [
  node('chart:bar', 'Bar chart', '막대 차트', () => bars('Bar chart', [0.4, 0.7, 0.55, 0.9, 0.65, 0.8], C.blue)),
  node('chart:column', 'Grouped bars', '묶은 막대', () => { const f = bars('Grouped bars', [0.5, 0.8, 0.6, 0.7], C.blue); f.children.push(...[0.3, 0.6, 0.45, 0.9].map((v, i) => rect(`Bar B${i + 1}`, Math.round(i * 70 + 42), Math.round(160 - v * 160), 14, Math.round(v * 160), C.orange, { radius: 3 }))); for (const c of f.children) if (c.name.startsWith('Bar ') && !c.name.startsWith('Bar B')) c.width = 14; return f; }),
  node('chart:line', 'Line chart', '꺾은선 차트', () => frame('Line chart', 0, 0, 280, 160, { fill: C.white, radius: 8, clip: false }, [line('Axis', 0, 160, 280, C.line), polyline('Line', [0.2, 0.5, 0.4, 0.7, 0.6, 0.9], C.blue, 280, 160)])),
  node('chart:area', 'Area chart', '영역 차트', () => frame('Area chart', 0, 0, 280, 160, { fill: C.white, radius: 8, clip: false }, [polyline('Area', [0.3, 0.45, 0.4, 0.75, 0.55, 0.85], C.violet, 280, 160, true), polyline('Line', [0.3, 0.45, 0.4, 0.75, 0.55, 0.85], C.violet, 280, 160)])),
  node('chart:pie', 'Pie chart', '원형 차트', () => frame('Pie chart', 0, 0, 160, 160, { fill: null, clip: false }, [[0, 150, C.blue], [150, 120, C.orange], [270, 90, C.green]].map(([s, w, c], i) => ellipse(`Slice ${i + 1}`, 0, 0, 160, 160, c, { arc: { start: s, sweep: w, inner: 0 } })))),
  node('chart:donut', 'Donut chart', '도넛 차트', () => frame('Donut chart', 0, 0, 160, 160, { fill: null, clip: false }, [...[[0, 200, C.violet], [200, 100, C.pink], [300, 60, C.yellow]].map(([s, w, c], i) => ellipse(`Slice ${i + 1}`, 0, 0, 160, 160, c, { arc: { start: s, sweep: w, inner: 0.62 } })), text('64%', 50, 66, { size: 22, weight: 800, w: 60, align: 'center', name: 'Value' })])),
  node('chart:sparkline', 'Sparkline', '스파크라인', () => polyline('Sparkline', [0.3, 0.6, 0.4, 0.8, 0.5, 0.7, 0.95], C.green, 120, 36)),
  node('chart:kpi', 'KPI card', 'KPI 카드', () => vstack('KPI card', 220, [text('Revenue', 0, 0, { size: 13, color: C.grey, name: 'Label' }), text('$48,200', 0, 0, { size: 28, weight: 800, name: 'Value' }), text('▲ 12% this month', 0, 0, { size: 13, weight: 600, color: C.green, name: 'Change' }), polyline('Sparkline', [0.3, 0.5, 0.4, 0.7, 0.6, 0.9], C.green, 188, 36)], { gap: 6, pad: 16, radius: 12, shadow: true, stroke: null })),
  node('chart:progressList', 'Progress list', '진행 목록', () => vstack('Progress list', 260, [['Design', 0.8, C.blue], ['Build', 0.5, C.orange], ['Test', 0.3, C.green]].map(([l, v, c]) => fillW(frame(l, 0, 0, 228, 34, { fill: null, layout: 'vertical', gap: 6, layoutSizingV: 'hug' }, [text(l, 0, 0, { size: 13, weight: 600, name: 'Label' }), fillW(frame('Bar', 0, 0, 228, 8, { fill: '#E3E5E8', radius: 4 }, [rect('Value', 0, 0, Math.round(228 * v), 8, c, { radius: 4 })]))]))), { pad: 16 })),
  node('chart:stacked', 'Stacked bars', '누적 막대', () => frame('Stacked bars', 0, 0, 280, 160, { fill: C.white, radius: 8, clip: false }, [line('Axis', 0, 160, 280, C.line), ...[[0.4, 0.3], [0.5, 0.35], [0.3, 0.25], [0.6, 0.3], [0.45, 0.4]].flatMap(([a, b], i) => [
    rect(`Bar A${i + 1}`, i * 56 + 12, Math.round(160 - a * 160), 32, Math.round(a * 160), C.blue, { radius: 2 }),
    rect(`Bar B${i + 1}`, i * 56 + 12, Math.round(160 - (a + b) * 160), 32, Math.round(b * 160), C.teal, { radius: 2 }),
  ])])),
  node('chart:scatter', 'Scatter plot', '분산형 차트', () => frame('Scatter plot', 0, 0, 280, 160, { fill: C.white, radius: 8, clip: false }, [line('Axis', 0, 160, 280, C.line),
    ...[[20, 120], [48, 100], [70, 110], [96, 80], [120, 86], [150, 60], [172, 70], [200, 44], [226, 52], [252, 24]].map(([x, y], i) => ellipse(`Point ${i + 1}`, x, y, 12, 12, i % 3 === 0 ? C.orange : C.violet)),
  ])),
  node('chart:gauge', 'Gauge', '게이지', () => frame('Gauge', 0, 0, 180, 100, { fill: null, clip: true }, [ellipse('Track', 0, 0, 180, 180, '#E3E5E8', { arc: { start: 180, sweep: 180, inner: 0.7 } }), ellipse('Value', 0, 0, 180, 180, C.teal, { arc: { start: 180, sweep: 120, inner: 0.7 } }), text('67', 60, 58, { size: 26, weight: 800, w: 60, align: 'center', name: 'Value label' })])),
];

// ───────── devices: empty screens of common sizes

const DEVICES = FRAME_PRESETS.filter((g) => ['Phone', 'Tablet', 'Desktop', 'Watch', 'Presentation', 'Social media', 'Paper'].includes(g.group)).flatMap((g) => g.items.map(([name, w, hh]) => ({
  id: `device:${name.replace(/\W+/g, '')}`, name: `${name} (${w}×${hh})`, ko: `${name} (${w}×${hh})`, group: g.group, size: [w, hh],
  build: () => frame(name, 0, 0, w, hh, { fill: C.white, radius: g.group === 'Watch' ? 40 : 0 }),
})));

// ───────── backgrounds

const BG = [
  ['sky', 'Sky', '하늘', '#6FB1FC', '#C2E3FF'], ['sunset', 'Sunset', '노을', '#FF7A45', '#FFC53D'], ['grape', 'Grape', '포도', '#7B4DFF', '#E2459A'], ['ocean', 'Ocean', '바다', '#12A4B5', '#2F6BFF'],
  ['mint', 'Mint', '민트', '#A8F0D1', '#E8FFF5'], ['night', 'Night', '밤', '#0F172A', '#334155'], ['peach', 'Peach', '복숭아', '#FFD3C4', '#FFF1EA'], ['forest', 'Forest', '숲', '#1FAA6B', '#0B5D3B'],
  ...MORE_GRADIENTS,
];
const BACKGROUNDS = [
  ...BG.map(([id, name, ko, a, b]) => node(`bg:${id}`, `${name} gradient`, `${ko} 그러데이션`, () => rect(`${name} gradient`, 0, 0, 400, 300, gradient(a, b, 160)))),
  ...SVG_PATTERNS.map(drawing('bg')),
  ...MORE_SVG_PATTERNS.map(drawing('bg')),
];

// ───────── pictures: placeholders to drop a real picture onto

const placeholder = (name, w, h, radius = 0) => frame(name, 0, 0, w, h, { fill: '#E8EAEE', radius }, [
  rect('Frame', Math.round(w / 2 - 20), Math.round(h / 2 - 16), 40, 32, null, { radius: 4, stroke: '#A8ADB7', strokeWeight: 2 }),
  ellipse('Sun', Math.round(w / 2 - 10), Math.round(h / 2 - 9), 7, 7, '#A8ADB7'),
]);
const PICTURES = [
  node('pic:wide', 'Picture 16:9', '그림 16:9', () => placeholder('Picture 16:9', 320, 180, 8)),
  node('pic:square', 'Picture 1:1', '그림 1:1', () => placeholder('Picture 1:1', 200, 200, 8)),
  node('pic:portrait', 'Picture 3:4', '그림 3:4', () => placeholder('Picture 3:4', 180, 240, 8)),
  node('pic:banner', 'Banner', '배너', () => placeholder('Banner', 600, 160, 12)),
  node('pic:round', 'Round picture', '원형 그림', () => placeholder('Round picture', 120, 120, 60)),
  node('pic:thumb', 'Thumbnail', '썸네일', () => placeholder('Thumbnail', 80, 80, 12)),
  node('pic:cover', 'Cover', '표지', () => placeholder('Cover', 393, 240, 0)),
  node('pic:gallery', 'Gallery', '갤러리', () => frame('Gallery', 0, 0, 340, 340, { fill: null, layout: 'horizontal', gap: 8, layoutWrap: true, counterAxisSpacing: 8 }, Array.from({ length: 9 }, (_, i) => placeholder(`Picture ${i + 1}`, 108, 108, 6)))),
  ...SVG_ILLUSTRATIONS.map(drawing('pic')),
];

// ───────── text presets

const TEXT = [
  node('text:display', 'Display', '디스플레이', () => text('Display', 0, 0, { size: 64, weight: 800, name: 'Display' })),
  node('text:h1', 'Heading 1', '제목 1', () => text('Heading 1', 0, 0, { size: 40, weight: 700, name: 'Heading 1' })),
  node('text:h2', 'Heading 2', '제목 2', () => text('Heading 2', 0, 0, { size: 28, weight: 700, name: 'Heading 2' })),
  node('text:h3', 'Heading 3', '제목 3', () => text('Heading 3', 0, 0, { size: 22, weight: 600, name: 'Heading 3' })),
  node('text:body', 'Body', '본문', () => text('The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs.', 0, 0, { size: 16, w: 320, lineHeight: 150, name: 'Body' })),
  node('text:small', 'Small print', '작은 글씨', () => text('Terms apply. Prices include tax.', 0, 0, { size: 12, color: C.grey, name: 'Small print' })),
  node('text:caption', 'Caption', '캡션', () => text('Figure 1 — The new home screen', 0, 0, { size: 13, color: C.dim, name: 'Caption' })),
  node('text:overline', 'Overline', '머리 표시', () => text('NEW FEATURE', 0, 0, { size: 12, weight: 700, color: C.blue, letterSpacing: { unit: 'percent', value: 10 }, name: 'Overline' })),
  node('text:quote', 'Quote', '인용', () => frame('Quote', 0, 0, 340, 80, { fill: null, layout: 'horizontal', gap: 14, layoutSizingV: 'hug' }, [sized(rect('Bar', 0, 0, 4, 60, C.blue, { radius: 2 }), { layoutSizingV: 'fill' }), text('Simple things should be simple, complex things should be possible.', 0, 0, { size: 17, italic: true, w: 320, name: 'Quote' })])),
  node('text:list', 'Bulleted list', '글머리 목록', () => text('First thing\nSecond thing\nThird thing', 0, 0, { size: 16, listStyle: 'bullet', name: 'Bulleted list' })),
  node('text:numbered', 'Numbered list', '번호 목록', () => text('Open the app\nPick a plan\nStart designing', 0, 0, { size: 16, listStyle: 'number', name: 'Numbered list' })),
  node('text:link', 'Link', '링크', () => text('Learn more →', 0, 0, { size: 15, weight: 600, color: C.blue, textDecoration: 'underline', name: 'Link' })),
  node('text:label', 'Label', '레이블', () => text('Label', 0, 0, { size: 13, weight: 600, color: C.dim, name: 'Label' })),
  node('text:price', 'Price', '가격', () => text('$24.99', 0, 0, { size: 28, weight: 800, name: 'Price' })),
  node('text:code', 'Code', '코드', () => frame('Code', 0, 0, 320, 80, { fill: '#1E1E1E', radius: 8, layout: 'vertical', pad: 14, layoutSizingV: 'hug' }, [text('const answer = 42;\nconsole.log(answer);', 0, 0, { size: 13, color: '#9CDCFE', font: 'Consolas', name: 'Code' })])),
  node('text:paragraph', 'Paragraph', '문단', () => text('Good design is as little design as possible. Less, but better, because it concentrates on the essential aspects.', 0, 0, { size: 15, w: 360, lineHeight: 160, color: C.dim, name: 'Paragraph' })),
];

// ───────── colour palettes: a row of swatches each

const PAL = [
  ['brand', 'Brand blue', '브랜드 파랑', ['#0B3D91', '#1D5BD6', '#2F6BFF', '#7FA6FF', '#DCE6FF']],
  ['sunset', 'Sunset', '노을', ['#5A1E3C', '#B23A48', '#FF7A45', '#FFB347', '#FFE5B4']],
  ['forest', 'Forest', '숲', ['#0B3D2E', '#1F6E43', '#1FAA6B', '#7ED6A5', '#DDF5E8']],
  ['grape', 'Grape', '포도', ['#2D1457', '#5B2DBD', '#7B4DFF', '#B69CFF', '#ECE5FF']],
  ['greys', 'Neutral greys', '중립 회색', ['#111111', '#3A3D44', '#8A8F98', '#D0D3D9', '#F4F5F7']],
  ['candy', 'Candy', '사탕', ['#E2459A', '#FF7A45', '#FFC53D', '#1FAA6B', '#2F6BFF']],
  ['ocean', 'Ocean', '바다', ['#012A4A', '#014F86', '#2A6F97', '#61A5C2', '#A9D6E5']],
  ['earth', 'Earth', '흙', ['#3E2723', '#6D4C41', '#A1887F', '#D7CCC8', '#EFEBE9']],
  ['pastel', 'Pastel', '파스텔', ['#FFD6E0', '#FFEFCF', '#D4F6E1', '#D6E9FF', '#E9DCFF']],
  ['status', 'Status colours', '상태 색', ['#1FAA6B', '#2F6BFF', '#FFC53D', '#FF7A45', '#E5484D']],
  ['neon', 'Neon', '네온', ['#0D0221', '#FF2A6D', '#05D9E8', '#D1F7FF', '#FDF500']],
  ['coffee', 'Coffee', '커피', ['#2C1810', '#6F4E37', '#A67B5B', '#D2B48C', '#F5E6D3']],
  ...MORE_PALETTES,
];
/** A palette as layers: a row of swatches, each with its hex code under it. */
export const paletteNode = (name, colors) => frame(name, 0, 0, colors.length * 56 + (colors.length - 1) * 8, 76, { fill: null, layout: 'horizontal', gap: 8, layoutSizingH: 'hug', layoutSizingV: 'hug' }, colors.map((c) => frame(c, 0, 0, 56, 76, { fill: null, layout: 'vertical', gap: 4 }, [rect('Swatch', 0, 0, 56, 56, c, { radius: 8 }), text(c, 0, 0, { size: 10, color: C.dim, name: 'Hex' })])));
const PALETTES = PAL.map(([id, name, ko, colors]) => node(`palette:${id}`, name, ko, () => paletteNode(name, colors)));

// The user's own palettes (settings.customPalettes, domain/palettes.js), set by the app when the settings change.
let customPalettes = [];
/** The user's palettes as library items (`mypalette:<id>`). */
export const customPaletteItems = () => customPalettes.map((p) => ({ ...node(`${PALETTE_PREFIX}${p.id}`, p.name || p.colors.join(' '), p.name || p.colors.join(' '), () => paletteNode(p.name || 'Palette', p.colors)), key: p.colors.join() }));
export function useCustomPalettes(list) { customPalettes = Array.isArray(list) ? list : []; }

const LOGOS = [...SVG_LOGOS, ...MORE_SVG_LOGOS].map(drawing('logo'));

// The second half of the layer pieces (assets-more.js), made with the same builders.
const MORE = moreLayerAssets({ node, C, button, ellipse, frame, gradient, input, line, rect, star, text, createNode, solid, chip, toggle, avatar, vstack, hstack, fillW, bars, polyline, placeholder });

/** The groups of the insert library, in panel order: { id, icon, items, custom } (`items` may be a function, built when first shown; `custom`: the user's own items, any number). */
export const ASSET_GROUPS = [
  { id: 'shapes', icon: 'shapesGroup', items: SHAPES },
  { id: 'arrows', icon: 'arrowTool', items: ARROWS },
  { id: 'ui', icon: 'uiKit', items: [...UI, ...MORE.ui] },
  { id: 'mobile', icon: 'devicePhone', items: [...MOBILE, ...MORE.mobile] },
  { id: 'web', icon: 'deviceDesktop', items: [...WEB, ...MORE.web] },
  { id: 'charts', icon: 'chartBar', items: [...CHARTS, ...MORE.charts] },
  { id: 'devices', icon: 'device', items: DEVICES },
  { id: 'text', icon: 'textTool', items: [...TEXT, ...MORE.text] },
  { id: 'pictures', icon: 'imageTool', items: [...PICTURES, ...MORE.pictures] },
  { id: 'backgrounds', icon: 'imageBg', items: BACKGROUNDS },
  { id: 'palettes', icon: 'colorSwatches', items: PALETTES },
  { id: 'myPalettes', icon: 'paletteMine', items: customPaletteItems, custom: true },
  { id: 'logos', icon: 'logoMark', items: LOGOS },
  { id: 'emoji', icon: 'emojiFace', items: EMOJIS },
  { id: 'icons', icon: 'iconSet', items: ICONS },
];

export const groupItems = (group) => (typeof group.items === 'function' ? group.items() : group.items);

let byId = null;
/** The item with this id (`shape.heart`, `icon.save` …), or null. */
export function assetById(id) {
  if (String(id).startsWith(PALETTE_PREFIX)) return customPaletteItems().find((item) => item.id === id) ?? null;
  if (!byId) byId = new Map(ASSET_GROUPS.flatMap((g) => groupItems(g).map((item) => [item.id, item])));
  return byId.get(id) ?? null;
}

/** Items of every group matching a search (English or Korean name, or the id). */
export function searchAssets(query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return null;
  return ASSET_GROUPS.map((g) => ({ ...g, items: groupItems(g).filter((item) => item.name.toLowerCase().includes(q) || item.ko.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)) })).filter((g) => g.items.length);
}

// ───────── preset tools: a layer tree that fills a drawn box

const r1 = (v) => Math.round(v);
/** The layers a preset tool (Screen, Sticky note, Table …) makes in a w × h box, or null. */
export function buildPreset(preset, w, h) {
  switch (preset) {
    case 'screen': {
      const phone = w < 520 && h > w;
      const f = frame('Screen', 0, 0, w, h, { fill: C.white, radius: 0 }, phone ? [statusBar(w)] : []);
      return f;
    }
    case 'hotspot':
      return frame('Hotspot', 0, 0, w, h, { fill: { ...solid('#0D99FF'), opacity: 0.06 }, stroke: '#0D99FF', strokeDashes: [4, 3], radius: 4, clip: false });
    case 'bubble': {
      const tail = Math.min(24, h * 0.25);
      const body = h - tail;
      const rr = Math.min(14, body / 3, w / 4);
      const d = `M${rr} 0 H${w - rr} Q${w} 0 ${w} ${rr} V${body - rr} Q${w} ${body} ${w - rr} ${body} H${r1(w * 0.36)} L${r1(w * 0.2)} ${h} L${r1(w * 0.22)} ${body} H${rr} Q0 ${body} 0 ${body - rr} V${rr} Q0 0 ${rr} 0 Z`;
      const shape = createNode('VECTOR', { name: 'Bubble', x: 0, y: 0, width: w, height: h, fills: [solid(C.white)], strokes: [solid(C.ink)], strokeWeight: 1.5, path: parsePathD(d) });
      return frame('Speech bubble', 0, 0, w, h, { fill: null, clip: false }, [shape, text('Hello!', 14, Math.max(6, r1(body / 2 - 11)), { size: 16, w: Math.max(20, w - 28), name: 'Text' })]);
    }
    case 'sticky':
      return frame('Sticky note', 0, 0, w, h, { fill: '#FFE97A', radius: 4, shadow: true, layout: 'vertical', pad: 16 }, [sized(text('Note', 0, 0, { size: 18, w: Math.max(20, w - 32), name: 'Text' }), { layoutSizingH: 'fill' })]);
    case 'table': {
      const rows = Math.max(2, Math.min(12, Math.round(h / 44)));
      const cols = Math.max(2, Math.min(8, Math.round(w / 120)));
      const rh = h / rows; const cw = w / cols;
      const cells = [];
      for (let r = 0; r < rows; r += 1) {
        cells.push(rect(`Row ${r + 1}`, 0, r1(r * rh), w, r1((r + 1) * rh) - r1(r * rh), r === 0 ? C.soft : C.white, { strokes: [solid(C.line)], strokeAlign: 'inside' }));
        for (let c = 0; c < cols; c += 1) cells.push(text(r === 0 ? `Column ${c + 1}` : '—', r1(c * cw + 10), r1(r * rh + rh / 2 - 9), { size: 13, weight: r === 0 ? 700 : 400, color: r === 0 ? C.ink : C.dim, w: Math.max(10, r1(cw - 20)), name: `Cell ${r + 1}.${c + 1}` }));
      }
      for (let c = 1; c < cols; c += 1) cells.push(line(`Column line ${c}`, r1(c * cw), 0, 0, C.line, { width: 0, height: h, rotation: 0 }));
      return frame('Table', 0, 0, w, h, { fill: C.white, stroke: C.line, radius: 6 }, cells.filter((n) => n.type !== 'LINE'));
    }
    case 'annotation':
      return frame('Annotation', 0, 0, w, h, { fill: '#FFF0F6', radius: 8, stroke: C.pink, layout: 'horizontal', gap: 10, pad: 12, counter: 'center' }, [
        frame('Number', 0, 0, 24, 24, { fill: C.pink, radius: 12, layout: 'horizontal', align: 'center', counter: 'center' }, [text('1', 0, 0, { size: 12, weight: 700, color: C.white, name: 'Number' })]),
        sized(text('Note about this part', 0, 0, { size: 13, color: C.ink, w: Math.max(20, w - 70), name: 'Text' }), { layoutSizingH: 'fill' }),
      ]);
    default: return null;
  }
}
