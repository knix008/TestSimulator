// Developer hand-off: properties of a layer as CSS, SwiftUI, Jetpack Compose or plain list, the
// distances between two layers (red lines on the canvas) and the assets to export.
import { rgbaString, toHex, visiblePaints } from './paint.js';
import { radiiOf } from './geometry.js';
import { lineHeightPx, letterSpacingPx } from './text.js';

export const CODE_LANGUAGES = ['css', 'swiftui', 'compose', 'tailwind'];

const px = (v) => `${Math.round((Number(v) || 0) * 100) / 100}px`;
const num = (v) => Math.round((Number(v) || 0) * 100) / 100;

const colorOf = (paint) => {
  const a = (paint.opacity ?? 1);
  return a < 1 ? rgbaString(paint.color, a) : toHex(paint.color).toUpperCase();
};

function cssPaint(paint) {
  if (paint.type === 'solid') return colorOf(paint);
  const stops = (paint.stops ?? []).map((s) => `${rgbaString(s.color, s.opacity ?? 1)} ${Math.round(s.position * 100)}%`).join(', ');
  if (paint.type === 'linear') return `linear-gradient(${num(paint.angle ?? 90) + 90}deg, ${stops})`;
  if (paint.type === 'radial') return `radial-gradient(50% 50% at ${Math.round((paint.cx ?? 0.5) * 100)}% ${Math.round((paint.cy ?? 0.5) * 100)}%, ${stops})`;
  if (paint.type === 'angular') return `conic-gradient(from ${num(paint.angle ?? 0)}deg at ${Math.round((paint.cx ?? 0.5) * 100)}% ${Math.round((paint.cy ?? 0.5) * 100)}%, ${stops})`;
  if (paint.type === 'diamond') return `radial-gradient(50% 50% at 50% 50%, ${stops})`;
  if (paint.type === 'image') return `url(image.png) ${paint.scaleMode === 'fit' ? 'center / contain no-repeat' : paint.scaleMode === 'tile' ? 'repeat' : 'center / cover no-repeat'}`;
  return '';
}

/** CSS declarations of a resolved layer: [[property, value], …]. */
export function cssProperties(node, { absolute = true } = {}) {
  const out = [];
  if (absolute) { out.push(['position', 'absolute'], ['left', px(node.x)], ['top', px(node.y)]); }
  if (node.type !== 'TEXT' || node.textAutoResize !== 'width') out.push(['width', px(node.width)]);
  if (node.type !== 'TEXT' || node.textAutoResize === 'none' || node.textAutoResize === 'truncate') out.push(['height', px(node.height)]);
  if (node.rotation) out.push(['transform', `rotate(${num(-node.rotation)}deg)`]);
  if (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') {
    out.push(['display', 'flex'], ['flex-direction', node.layoutMode === 'horizontal' ? 'row' : 'column']);
    if (node.layoutWrap) out.push(['flex-wrap', 'wrap']);
    const justify = { min: 'flex-start', center: 'center', max: 'flex-end', spaceBetween: 'space-between' }[node.primaryAxisAlign ?? 'min'];
    const align = { min: 'flex-start', center: 'center', max: 'flex-end', baseline: 'baseline' }[node.counterAxisAlign ?? 'min'];
    out.push(['justify-content', justify], ['align-items', align]);
    if (node.primaryAxisAlign !== 'spaceBetween') out.push(['gap', px(node.itemSpacing ?? 0)]);
    const p = node.padding ?? {};
    out.push(['padding', [p.t, p.r, p.b, p.l].map((v) => px(v ?? 0)).join(' ')]);
  }
  if (node.type === 'TEXT') {
    out.push(['font-family', `'${node.fontFamily}'`], ['font-size', px(node.fontSize)], ['font-weight', String(node.fontWeight ?? 400)]);
    if (node.italic) out.push(['font-style', 'italic']);
    out.push(['line-height', node.lineHeight?.unit === 'auto' ? 'normal' : px(lineHeightPx(node))]);
    const ls = letterSpacingPx(node);
    if (ls) out.push(['letter-spacing', px(ls)]);
    if (node.textAlignH && node.textAlignH !== 'left') out.push(['text-align', node.textAlignH === 'justified' ? 'justify' : node.textAlignH]);
    if (node.textDecoration && node.textDecoration !== 'none') out.push(['text-decoration', node.textDecoration === 'strikethrough' ? 'line-through' : 'underline']);
    if (node.textCase === 'upper') out.push(['text-transform', 'uppercase']);
    else if (node.textCase === 'lower') out.push(['text-transform', 'lowercase']);
    else if (node.textCase === 'title') out.push(['text-transform', 'capitalize']);
    const fill = visiblePaints(node.fills)[0];
    if (fill?.type === 'solid') out.push(['color', colorOf(fill)]);
    else if (fill) out.push(['background', cssPaint(fill)], ['-webkit-background-clip', 'text'], ['color', 'transparent']);
  } else {
    const fills = visiblePaints(node.fills);
    if (fills.length === 1 && fills[0].type === 'solid') out.push(['background', colorOf(fills[0])]);
    else if (fills.length) out.push(['background', [...fills].reverse().map(cssPaint).join(', ')]);
  }
  const stroke = visiblePaints(node.strokes)[0];
  if (stroke && node.strokeWeight > 0 && node.type !== 'TEXT') {
    const style = node.strokeDashes?.length ? 'dashed' : 'solid';
    const c = stroke.type === 'solid' ? colorOf(stroke) : '#000';
    if (node.type === 'LINE' || node.type === 'ARROW' || node.type === 'VECTOR') out.push(['border-top', `${px(node.strokeWeight)} ${style} ${c}`]);
    else if (node.strokeAlign === 'outside') out.push(['outline', `${px(node.strokeWeight)} ${style} ${c}`]);
    else if (node.strokeAlign === 'center') out.push(['border', `${px(node.strokeWeight)} ${style} ${c}`], ['box-sizing', 'border-box']);
    else out.push(['box-shadow', `inset 0 0 0 ${px(node.strokeWeight)} ${c}`]);
  }
  const radii = node.type === 'ELLIPSE' ? null : radiiOf(node);
  if (node.type === 'ELLIPSE') out.push(['border-radius', '50%']);
  else if (radii && radii.some((r) => r > 0)) out.push(['border-radius', radii.every((r) => r === radii[0]) ? px(radii[0]) : radii.map(px).join(' ')]);
  const shadows = []; const filters = []; const backdrop = [];
  for (const e of (node.effects ?? []).filter((x) => x.visible !== false)) {
    const c = rgbaString(e.color ?? '#000000', e.opacity ?? 0.25);
    if (e.type === 'dropShadow') shadows.push(`${px(e.x)} ${px(e.y)} ${px(e.blur)} ${e.spread ? `${px(e.spread)} ` : ''}${c}`);
    else if (e.type === 'innerShadow') shadows.push(`inset ${px(e.x)} ${px(e.y)} ${px(e.blur)} ${e.spread ? `${px(e.spread)} ` : ''}${c}`);
    else if (e.type === 'layerBlur') filters.push(`blur(${px(e.blur / 2)})`);
    else if (e.type === 'backgroundBlur') backdrop.push(`blur(${px(e.blur / 2)})`);
  }
  if (shadows.length) out.push([node.type === 'TEXT' ? 'text-shadow' : 'box-shadow', shadows.join(', ')]);
  if (filters.length) out.push(['filter', filters.join(' ')]);
  if (backdrop.length) out.push(['backdrop-filter', backdrop.join(' ')]);
  if ((node.opacity ?? 1) < 1) out.push(['opacity', String(num(node.opacity))]);
  if (node.blendMode && !['normal', 'passThrough'].includes(node.blendMode)) out.push(['mix-blend-mode', node.blendMode]);
  if (node.clipsContent && node.children?.length) out.push(['overflow', 'hidden']);
  return out;
}

const cssName = (name) => String(name ?? 'layer').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'layer';
const camel = (name) => { const s = String(name ?? 'layer').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')); return /^\d/.test(s) ? `_${s}` : s.charAt(0).toLowerCase() + s.slice(1) || 'layer'; };

export function cssCode(node, options = {}) {
  const props = cssProperties(node, options);
  const text = node.type === 'TEXT' ? `/* ${String(node.characters ?? '').slice(0, 60).replace(/\*\//g, '* /')} */\n` : '';
  return `${text}.${cssName(node.name)} {\n${props.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`;
}

/** Tailwind classes (arbitrary values where needed). */
export function tailwindCode(node) {
  const cls = [];
  const v = (x) => `[${num(x)}px]`;
  cls.push(`w-${v(node.width)}`, `h-${v(node.height)}`);
  if (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') {
    cls.push('flex', node.layoutMode === 'horizontal' ? 'flex-row' : 'flex-col');
    cls.push({ min: 'justify-start', center: 'justify-center', max: 'justify-end', spaceBetween: 'justify-between' }[node.primaryAxisAlign ?? 'min']);
    cls.push({ min: 'items-start', center: 'items-center', max: 'items-end', baseline: 'items-baseline' }[node.counterAxisAlign ?? 'min']);
    if (node.itemSpacing) cls.push(`gap-${v(node.itemSpacing)}`);
    const p = node.padding ?? {};
    if (p.t || p.r || p.b || p.l) cls.push(`pt-${v(p.t ?? 0)}`, `pr-${v(p.r ?? 0)}`, `pb-${v(p.b ?? 0)}`, `pl-${v(p.l ?? 0)}`);
  }
  const fill = visiblePaints(node.fills)[0];
  if (fill?.type === 'solid') cls.push(`${node.type === 'TEXT' ? 'text' : 'bg'}-[${toHex(fill.color).toUpperCase()}]`);
  if (node.type === 'TEXT') cls.push(`text-${v(node.fontSize)}`, `font-[${node.fontWeight ?? 400}]`);
  const r = radiiOf(node)[0];
  if (node.type === 'ELLIPSE') cls.push('rounded-full'); else if (r) cls.push(`rounded-${v(r)}`);
  if ((node.opacity ?? 1) < 1) cls.push(`opacity-[${num(node.opacity)}]`);
  return `<div class="${cls.join(' ')}"></div>`;
}

const swiftColor = (paint) => {
  const hex = toHex(paint.color).replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255));
  return `Color(red: ${r}, green: ${g}, blue: ${b}${(paint.opacity ?? 1) < 1 ? `, opacity: ${num(paint.opacity)}` : ''})`;
};

export function swiftUiCode(node) {
  const lines = [];
  const fill = visiblePaints(node.fills)[0];
  const stroke = visiblePaints(node.strokes)[0];
  if (node.type === 'TEXT') {
    lines.push(`Text(${JSON.stringify(node.characters ?? '')})`);
    lines.push(`  .font(Font.custom(${JSON.stringify(node.fontFamily)}, size: ${num(node.fontSize)}).weight(${swiftWeight(node.fontWeight)}))`);
    if (node.italic) lines.push('  .italic()');
    if (fill?.type === 'solid') lines.push(`  .foregroundColor(${swiftColor(fill)})`);
    if (node.textAlignH && node.textAlignH !== 'left') lines.push(`  .multilineTextAlignment(.${node.textAlignH === 'right' ? 'trailing' : 'center'})`);
  } else if (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') {
    const stack = node.layoutMode === 'horizontal' ? 'HStack' : 'VStack';
    lines.push(`${stack}(alignment: .${node.counterAxisAlign === 'center' ? 'center' : node.counterAxisAlign === 'max' ? (stack === 'HStack' ? 'bottom' : 'trailing') : (stack === 'HStack' ? 'top' : 'leading')}, spacing: ${num(node.itemSpacing)}) {`);
    lines.push('  // children');
    lines.push('}');
    const p = node.padding ?? {};
    lines.push(`.padding(EdgeInsets(top: ${num(p.t)}, leading: ${num(p.l)}, bottom: ${num(p.b)}, trailing: ${num(p.r)}))`);
    lines.push(`.frame(width: ${num(node.width)}, height: ${num(node.height)})`);
    if (fill?.type === 'solid') lines.push(`.background(${swiftColor(fill)})`);
  } else {
    const shape = node.type === 'ELLIPSE' ? 'Ellipse()' : radiiOf(node)[0] ? `RoundedRectangle(cornerRadius: ${num(radiiOf(node)[0])})` : 'Rectangle()';
    lines.push(shape);
    if (fill?.type === 'solid') lines.push(`  .fill(${swiftColor(fill)})`);
    lines.push(`  .frame(width: ${num(node.width)}, height: ${num(node.height)})`);
    if (stroke?.type === 'solid' && node.strokeWeight) lines.push(`  .overlay(${shape}.stroke(${swiftColor(stroke)}, lineWidth: ${num(node.strokeWeight)}))`);
  }
  for (const e of (node.effects ?? []).filter((x) => x.visible !== false && x.type === 'dropShadow')) lines.push(`  .shadow(color: ${swiftColor({ color: e.color ?? '#000000', opacity: e.opacity ?? 0.25 })}, radius: ${num(e.blur / 2)}, x: ${num(e.x)}, y: ${num(e.y)})`);
  if ((node.opacity ?? 1) < 1) lines.push(`  .opacity(${num(node.opacity)})`);
  if (node.rotation) lines.push(`  .rotationEffect(.degrees(${num(-node.rotation)}))`);
  return lines.join('\n');
}

const swiftWeight = (w) => ({ 100: '.ultraLight', 200: '.thin', 300: '.light', 400: '.regular', 500: '.medium', 600: '.semibold', 700: '.bold', 800: '.heavy', 900: '.black' })[w ?? 400] ?? '.regular';

const composeColor = (paint) => {
  const hex = toHex(paint.color).replace('#', '').toUpperCase();
  const a = Math.round((paint.opacity ?? 1) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `Color(0x${a}${hex.slice(0, 6)})`;
};

export function composeCode(node) {
  const fill = visiblePaints(node.fills)[0];
  const stroke = visiblePaints(node.strokes)[0];
  const mods = [`.width(${num(node.width)}.dp)`, `.height(${num(node.height)}.dp)`];
  const r = node.type === 'ELLIPSE' ? 'CircleShape' : radiiOf(node)[0] ? `RoundedCornerShape(${num(radiiOf(node)[0])}.dp)` : 'RectangleShape';
  for (const e of (node.effects ?? []).filter((x) => x.visible !== false && x.type === 'dropShadow')) mods.push(`.shadow(${num(e.blur / 2)}.dp, ${r})`);
  if (fill?.type === 'solid' && node.type !== 'TEXT') mods.push(`.background(${composeColor(fill)}, ${r})`);
  if (stroke?.type === 'solid' && node.strokeWeight && node.type !== 'TEXT') mods.push(`.border(${num(node.strokeWeight)}.dp, ${composeColor(stroke)}, ${r})`);
  if (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') {
    const p = node.padding ?? {};
    mods.push(`.padding(start = ${num(p.l)}.dp, top = ${num(p.t)}.dp, end = ${num(p.r)}.dp, bottom = ${num(p.b)}.dp)`);
  }
  if ((node.opacity ?? 1) < 1) mods.push(`.alpha(${num(node.opacity)}f)`);
  const modifier = `Modifier\n    ${mods.join('\n    ')}`;
  if (node.type === 'TEXT') {
    return `Text(\n  text = ${JSON.stringify(node.characters ?? '')},\n  modifier = ${modifier},\n  style = TextStyle(\n    fontSize = ${num(node.fontSize)}.sp,\n    fontWeight = FontWeight(${node.fontWeight ?? 400}),\n    color = ${fill?.type === 'solid' ? composeColor(fill) : 'Color.Black'},\n  )\n)`;
  }
  if (node.layoutMode === 'horizontal') return `Row(\n  modifier = ${modifier},\n  horizontalArrangement = Arrangement.spacedBy(${num(node.itemSpacing)}.dp),\n) {\n  // children\n}`;
  if (node.layoutMode === 'vertical') return `Column(\n  modifier = ${modifier},\n  verticalArrangement = Arrangement.spacedBy(${num(node.itemSpacing)}.dp),\n) {\n  // children\n}`;
  return `Box(\n  modifier = ${modifier}\n)`;
}

/** Code of a layer in one of CODE_LANGUAGES. */
export function codeFor(node, language) {
  switch (language) {
    case 'swiftui': return swiftUiCode(node);
    case 'compose': return composeCode(node);
    case 'tailwind': return tailwindCode(node);
    default: return cssCode(node);
  }
}

/** A whole frame as HTML with inline CSS (Copy as code → HTML). */
export function htmlFor(node, depth = 0) {
  const indent = '  '.repeat(depth);
  const style = cssProperties(node, { absolute: depth > 0 }).filter(([k]) => !(depth === 0 && (k === 'left' || k === 'top'))).map(([k, v]) => `${k}: ${v}`).join('; ');
  const tag = node.type === 'TEXT' ? 'p' : 'div';
  const inner = node.type === 'TEXT' ? escapeHtml(node.characters ?? '') : (node.children ?? []).filter((c) => c.visible !== false).map((c) => `\n${htmlFor(c, depth + 1)}`).join('') + (node.children?.length ? `\n${indent}` : '');
  const flow = (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') ? '' : '; position: relative';
  return `${indent}<${tag} class="${cssName(node.name)}" style="${style}${depth === 0 ? flow : ''}">${inner}</${tag}>`;
}

const escapeHtml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** Distances between two boxes (page coordinates) for the red measuring lines. */
export function measureBetween(a, b) {
  const lines = [];
  const inside = a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
  if (inside) {
    // Selected inside the hovered one: distances to each side.
    const cy = a.y + a.height / 2; const cx = a.x + a.width / 2;
    lines.push({ x1: b.x, y1: cy, x2: a.x, y2: cy, value: a.x - b.x });
    lines.push({ x1: a.x + a.width, y1: cy, x2: b.x + b.width, y2: cy, value: b.x + b.width - a.x - a.width });
    lines.push({ x1: cx, y1: b.y, x2: cx, y2: a.y, value: a.y - b.y });
    lines.push({ x1: cx, y1: a.y + a.height, x2: cx, y2: b.y + b.height, value: b.y + b.height - a.y - a.height });
    return lines.filter((l) => l.value > 0.001);
  }
  const overlapY = Math.max(a.y, b.y) < Math.min(a.y + a.height, b.y + b.height);
  const overlapX = Math.max(a.x, b.x) < Math.min(a.x + a.width, b.x + b.width);
  const midY = overlapY ? (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2 : a.y + a.height / 2;
  const midX = overlapX ? (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2 : a.x + a.width / 2;
  if (b.x >= a.x + a.width) lines.push({ x1: a.x + a.width, y1: midY, x2: b.x, y2: midY, value: b.x - a.x - a.width });
  else if (a.x >= b.x + b.width) lines.push({ x1: b.x + b.width, y1: midY, x2: a.x, y2: midY, value: a.x - b.x - b.width });
  if (b.y >= a.y + a.height) lines.push({ x1: midX, y1: a.y + a.height, x2: midX, y2: b.y, value: b.y - a.y - a.height });
  else if (a.y >= b.y + b.height) lines.push({ x1: midX, y1: b.y + b.height, x2: midX, y2: a.y, value: a.y - b.y - b.height });
  return lines.map((l) => ({ ...l, value: Math.round(l.value * 100) / 100 }));
}

/** Every layer that has export settings, under a root (Export panel of the hand-off view). */
export function exportables(root) {
  const list = [];
  const visit = (n) => { if (n.exports?.length) list.push(n); for (const c of n.children ?? []) visit(c); };
  visit(root);
  return list;
}

export { camel as codeIdentifier, cssName };
