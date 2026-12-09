// A small toolkit for building design documents in code: the templates, the samples and the tests
// use it. Every helper returns a plain layer (design/model.js createNode) with the given children.
import { createDocument, createNode, createPage, linear, newId, solid } from '../design/model.js';
import { addFlow, createInteraction } from '../design/prototype.js';
import { createStyle } from '../design/styles.js';
import { createCollection, createVariable } from '../design/variables.js';
import { arrangeVariants } from '../design/components.js';

export const C = {
  white: '#FFFFFF', black: '#111111', ink: '#1E1E1E', grey: '#8A8F98', line: '#E3E5E8', soft: '#F4F5F7', dim: '#5B616E',
  blue: '#2F6BFF', violet: '#7B4DFF', pink: '#E2459A', orange: '#FF7A45', green: '#1FAA6B', yellow: '#FFC53D', red: '#E5484D', teal: '#12A4B5',
};

const fills = (color) => (color === null || color === undefined ? [] : Array.isArray(color) ? color : typeof color === 'object' ? [color] : [solid(color)]);

/** A frame: frame(name, x, y, w, h, { fill, radius, layout, gap, pad, … }, children). */
export function frame(name, x, y, w, h, props = {}, children = []) {
  const { fill = C.white, radius = 0, layout = null, gap = 10, pad = null, align = null, counter = null, clip = true, stroke = null, shadow = false, type = 'FRAME', ...rest } = props;
  const node = createNode(type, { name, x, y, width: w, height: h, fills: fills(fill), cornerRadius: radius, clipsContent: clip, ...rest });
  if (stroke) { node.strokes = [solid(stroke)]; node.strokeWeight = rest.strokeWeight ?? 1; }
  if (shadow) node.effects = [{ type: 'dropShadow', color: '#000000', opacity: 0.12, x: 0, y: 4, blur: 16, spread: 0, visible: true }];
  if (layout) {
    node.layoutMode = layout;
    node.itemSpacing = gap;
    const p = pad ?? 0;
    node.padding = typeof p === 'number' ? { t: p, r: p, b: p, l: p } : p;
    if (align) node.primaryAxisAlign = align;
    if (counter) node.counterAxisAlign = counter;
    node.layoutSizingH = rest.layoutSizingH ?? 'fixed';
    node.layoutSizingV = rest.layoutSizingV ?? 'fixed';
  }
  node.children = children.filter(Boolean);
  return node;
}

export const component = (name, x, y, w, h, props = {}, children = []) => frame(name, x, y, w, h, { ...props, type: 'COMPONENT' }, children);

export function rect(name, x, y, w, h, color = '#D9D9D9', props = {}) {
  const { radius = 0, stroke = null, ...rest } = props;
  const node = createNode('RECTANGLE', { name, x, y, width: w, height: h, fills: fills(color), cornerRadius: radius, ...rest });
  if (stroke) node.strokes = [solid(stroke)];
  return node;
}

export function ellipse(name, x, y, w, h, color = '#D9D9D9', props = {}) {
  return createNode('ELLIPSE', { name, x, y, width: w, height: h, fills: fills(color), ...props });
}

export function line(name, x, y, w, color = C.line, props = {}) {
  return createNode('LINE', { name, x, y, width: w, height: 0, strokes: [solid(color)], strokeWeight: props.weight ?? 1, ...props });
}

/** Text: text(characters, x, y, { size, weight, color, w (fixed width), align, name }). */
export function text(characters, x, y, props = {}) {
  const { size = 16, weight = 400, color = C.ink, w = null, align = 'left', name = null, lineHeight = null, font = 'Inter', ...rest } = props;
  const lines = String(characters).split('\n').length;
  const width = w ?? Math.max(10, Math.round(String(characters).split('\n').reduce((m, l) => Math.max(m, l.length), 0) * size * 0.56));
  return createNode('TEXT', {
    name: name ?? String(characters).slice(0, 40), x, y, width, height: Math.round(size * 1.3 * lines), characters: String(characters), fontSize: size, fontWeight: weight, fontFamily: font,
    fills: [solid(color)], textAlignH: align, textAutoResize: w ? 'height' : 'width', ...(lineHeight ? { lineHeight: { unit: 'percent', value: lineHeight } } : {}), ...rest,
  });
}

export function star(name, x, y, w, h, color = C.yellow, props = {}) {
  return createNode('STAR', { name, x, y, width: w, height: h, fills: fills(color), ...props });
}

export function group(name, children, props = {}) {
  const node = createNode('GROUP', { name, ...props });
  node.children = children.filter(Boolean);
  const xs = node.children.map((c) => c.x); const ys = node.children.map((c) => c.y);
  const x0 = Math.min(...xs); const y0 = Math.min(...ys);
  node.x = x0; node.y = y0;
  node.width = Math.max(...node.children.map((c) => c.x + c.width)) - x0;
  node.height = Math.max(...node.children.map((c) => c.y + c.height)) - y0;
  for (const c of node.children) { c.x -= x0; c.y -= y0; }
  return node;
}

export const gradient = (from, to, angle = 135) => linear([{ position: 0, color: from, opacity: 1 }, { position: 1, color: to, opacity: 1 }], angle);

/** A simple icon-like glyph: a rounded square with a dot (placeholder icons of the samples). */
export const glyph = (name, x, y, size = 24, color = C.dim) => frame(name, x, y, size, size, { fill: null, clip: false }, [
  rect('Shape', size * 0.12, size * 0.12, size * 0.76, size * 0.76, null, { radius: size * 0.22, stroke: color, strokeWeight: Math.max(1.5, size / 12) }),
  ellipse('Dot', size * 0.38, size * 0.38, size * 0.24, size * 0.24, color),
]);

/** A button: an auto-layout frame with a label (hugs its text). */
export function button(label, x, y, { fill = C.blue, color = C.white, radius = 8, size = 15, pad = { t: 10, r: 18, b: 10, l: 18 }, name = 'Button', stroke = null } = {}) {
  const b = frame(name, x, y, 120, 40, { fill, radius, layout: 'horizontal', gap: 8, pad, align: 'center', counter: 'center', stroke, layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text(label, 0, 0, { size, weight: 600, color, name: 'Label' })]);
  return b;
}

/** A text field: a frame with a placeholder. */
export const input = (placeholder, x, y, w, { name = 'Input', password = /^•+$/.test(placeholder) } = {}) => frame(name, x, y, w, 44, { fill: C.white, radius: 8, stroke: C.line, layout: 'horizontal', pad: { t: 12, r: 14, b: 12, l: 14 }, counter: 'center', control: { kind: 'input', placeholder, ...(password ? { password: true } : {}) } }, [text(placeholder, 0, 0, { size: 15, color: C.grey, name: 'Placeholder' })]);

/** A status bar of a phone screen. */
export const statusBar = (w, dark = false) => frame('Status bar', 0, 0, w, 44, { fill: null }, [
  text('9:41', 24, 13, { size: 15, weight: 600, color: dark ? C.white : C.ink, name: 'Time' }),
  rect('Battery', w - 46, 17, 24, 11, dark ? C.white : C.ink, { radius: 3 }),
  rect('Signal', w - 80, 17, 18, 11, dark ? C.white : C.ink, { radius: 2 }),
]);

/** A tab bar with labelled glyphs. */
export function tabBar(w, labels, active = 0, y = 0) {
  const step = w / labels.length;
  return frame('Tab bar', 0, y, w, 84, { fill: C.white, stroke: C.line, control: { kind: 'tabs', value: active } }, labels.map((label, i) => frame(`Tab ${label}`, Math.round(i * step), 8, Math.round(step), 60, { fill: null }, [
    glyph('Icon', Math.round(step / 2 - 12), 4, 24, i === active ? C.blue : C.grey),
    text(label, 0, 34, { size: 11, weight: i === active ? 600 : 400, color: i === active ? C.blue : C.grey, w: Math.round(step), align: 'center', name: 'Label' }),
  ])));
}

/** A card with a picture area, a title and a caption. */
export const card = (title, caption, x, y, w, h, color = C.violet) => frame(title, x, y, w, h, { fill: C.white, radius: 16, shadow: true }, [
  rect('Picture', 0, 0, w, Math.round(h * 0.58), gradient(color, '#FFFFFF', 160), { radius: 0 }),
  text(title, 16, Math.round(h * 0.58) + 14, { size: 17, weight: 700, w: w - 32, name: 'Title' }),
  text(caption, 16, Math.round(h * 0.58) + 40, { size: 13, color: C.grey, w: w - 32, name: 'Caption' }),
]);

/** A document with one page, then pages built by fn(doc, page). */
export function documentWith(name, pages) {
  const doc = createDocument(name);
  doc.pages = pages.map(([pageName, build, props = {}]) => {
    const page = createPage(pageName, props);
    page.children = (build(doc, page) ?? []).filter(Boolean);
    return page;
  });
  return doc;
}

/** Navigate on click from a layer to a frame (and a flow starting at the first frame). */
export function link(from, to, transition = 'smartAnimate', direction = 'left') {
  from.interactions = [...(from.interactions ?? []), createInteraction('click', { type: 'navigate', destinationId: to.id, transition: { type: transition, direction, easing: 'easeOut', duration: 300 } })];
  return from;
}

export const back = (from) => { from.interactions = [...(from.interactions ?? []), createInteraction('click', { type: 'back', transition: { type: 'smartAnimate', direction: 'right', easing: 'easeOut', duration: 300 } })]; return from; };

export const flow = (page, frameNode, name) => addFlow(page, frameNode.id, name);

/** Colour and text styles plus a Light / Dark collection with the brand colours. */
export function brandStyles(doc, { primary = C.blue, accent = C.pink, text: ink = C.ink, surface = C.white } = {}) {
  const styles = {
    primary: createStyle(doc, 'paint', 'Brand/Primary', [solid(primary)]),
    accent: createStyle(doc, 'paint', 'Brand/Accent', [solid(accent)]),
    ink: createStyle(doc, 'paint', 'Text/Primary', [solid(ink)]),
    muted: createStyle(doc, 'paint', 'Text/Secondary', [solid(C.grey)]),
    surface: createStyle(doc, 'paint', 'Surface/Background', [solid(surface)]),
    h1: createStyle(doc, 'text', 'Heading/H1', { fontFamily: 'Inter', fontSize: 40, fontWeight: 700, italic: false, lineHeight: { unit: 'percent', value: 120 }, letterSpacing: { unit: 'percent', value: -2 }, paragraphSpacing: 0, textCase: 'original', textDecoration: 'none' }),
    h2: createStyle(doc, 'text', 'Heading/H2', { fontFamily: 'Inter', fontSize: 24, fontWeight: 700, italic: false, lineHeight: { unit: 'percent', value: 130 }, letterSpacing: { unit: 'px', value: 0 }, paragraphSpacing: 0, textCase: 'original', textDecoration: 'none' }),
    body: createStyle(doc, 'text', 'Body/Regular', { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: { unit: 'percent', value: 150 }, letterSpacing: { unit: 'px', value: 0 }, paragraphSpacing: 0, textCase: 'original', textDecoration: 'none' }),
    shadow: createStyle(doc, 'effect', 'Shadow/Card', [{ type: 'dropShadow', color: '#000000', opacity: 0.12, x: 0, y: 4, blur: 16, spread: 0, visible: true }]),
    grid: createStyle(doc, 'grid', 'Grid/12 columns', [{ pattern: 'columns', count: 12, gutter: 24, margin: 80, align: 'stretch', color: '#FF000019', visible: true }]),
  };
  const theme = createCollection(doc, 'Theme', ['Light', 'Dark']);
  const [light, dark] = theme.modes;
  const v = (name, type, a, b) => { const x = createVariable(doc, theme.id, name, type, a); x.values[light.id] = a; x.values[dark.id] = b; return x; };
  const vars = {
    bg: v('color/background', 'color', '#FFFFFF', '#121212'),
    fg: v('color/foreground', 'color', '#1E1E1E', '#F2F2F2'),
    primary: v('color/primary', 'color', primary, primary),
    radius: v('radius/card', 'number', 16, 16),
    spacing: v('spacing/medium', 'number', 16, 16),
  };
  const sizes = createCollection(doc, 'Spacing', ['Mobile', 'Desktop']);
  createVariable(doc, sizes.id, 'space/page', 'number', 16).values[sizes.modes[1].id] = 80;
  return { styles, theme, vars };
}

/** A set of button variants (State × Kind) for design-system pages. */
export function buttonSet(x, y, primary = C.blue) {
  const kinds = [['Primary', primary, C.white, null], ['Secondary', C.white, primary, primary], ['Ghost', null, primary, null]];
  const states = [['Default', 1], ['Hover', 0.85], ['Disabled', 0.4]];
  const variants = [];
  for (const [kind, fill, color, stroke] of kinds) {
    for (const [stateName, opacity] of states) {
      const c = component(`Kind=${kind}, State=${stateName}`, 0, 0, 140, 44, { fill, radius: 8, stroke, layout: 'horizontal', pad: { t: 12, r: 20, b: 12, l: 20 }, align: 'center', counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug', opacity }, [text('Button', 0, 0, { size: 15, weight: 600, color, name: 'Label' })]);
      variants.push(c);
    }
  }
  const set = createNode('COMPONENT_SET', { name: 'Button', x, y, fills: [], strokes: [solid('#9747FF')], strokeDashes: [6, 4], cornerRadius: 5, description: 'Buttons in three kinds and three states.' });
  set.children = variants;
  arrangeVariants(set, 20);
  return set;
}

export const uid = () => newId();
