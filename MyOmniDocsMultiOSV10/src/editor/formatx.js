// The finer formatting of letters and paragraphs on the page's elements, for the dialogs of
// wordformat.js: what the selection has (lettersOf, paragraphOf) and changing some of it
// (setLetters, setParagraph). The markup is the core's (fmtx.rs: CharX::html, ParaX::html).
import * as fmt from './format.js';
import { bulletPicture } from './numbers.js';
import { parseEffect, effectText, textEffectCss } from '../ui/wordart.js';

const BLOCK = /^(P|H[1-6]|LI|TD|TH|PRE|DIV|BLOCKQUOTE|CAPTION|FIGCAPTION|DT|DD|UL|OL)$/;
const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const PT = 72 / 96;
const r2 = (v) => Math.round(v * 100) / 100;
/** The letters' own element chain, from the text up to (not with) its paragraph. */
function* inlineUp(node) {
  for (let el = node?.nodeType === 1 ? node : node?.parentElement; el && !BLOCK.test(el.tagName) && el.getAttribute('contenteditable') !== 'true'; el = el.parentElement) yield el;
}

export const FEATURES = {
  numForm: ['', 'onum', 'lnum'],
  numSpacing: ['', 'pnum', 'tnum'],
};

// ───────────────────────── letters

/** The text nodes of the selection (a caret: the word it is in). Formulas, shapes and note marks are left alone. */
function pieces() {
  const range = fmt.selectionRange();
  if (!range) return [];
  if (range.collapsed) {
    const { startContainer: node, startOffset: at } = range;
    if (node.nodeType !== 3) return [];
    const letter = /[\p{L}\p{N}\p{M}]/u;
    let [a, b] = [at, at];
    while (a > 0 && letter.test(node.data[a - 1])) a -= 1;
    while (b < node.length && letter.test(node.data[b])) b += 1;
    if (a === b) return [];
    range.setStart(node, a);
    range.setEnd(node, b);
  }
  return fmt.textNodesIn(range).filter(({ node }) => !node.parentElement?.closest('.math, .shape, .toc, sup.fn-ref, .equation') && (node.data.trim() || !/^(TABLE|TBODY|TR|UL|OL)$/.test(node.parentElement?.tagName ?? '')));
}

/** The element of the first selected letter. */
function firstElement() {
  const range = fmt.selectionRange();
  if (!range) return null;
  const list = range.collapsed ? [] : fmt.textNodesIn(range);
  return (list.find((p) => p.node.data.slice(p.start, p.end).trim()) ?? list[0])?.node.parentElement ?? fmt.caretElement();
}

const fontName = (v) => String(v ?? '').split(',')[0].trim().replace(/^['"]|['"]$/g, '');
const featureOn = (css, tag) => { const m = new RegExp(`["']${tag}["'](?:\\s+(\\d|on|off))?`).exec(css ?? ''); return m ? (m[1] === '0' || m[1] === 'off' ? 'off' : 'on') : ''; };

/** "0.5pt solid #ff0000" → { width, style, color }. */
export function lineParts(css) {
  const width = /([\d.]+)(pt|px)/.exec(css ?? '');
  const style = /\b(solid|dashed|dotted|double)\b/.exec(css ?? '')?.[1] ?? '';
  const color = /#[0-9a-f]{6}\b|rgba?\([^)]*\)/i.exec(css ?? '')?.[0] ?? '';
  if (!style || !width || Number(width[1]) === 0) return { width: 0.5, style: '', color: '#000000' };
  return { width: r2(Number(width[1]) * (width[2] === 'px' ? PT : 1)), style, color: fmt.rgbToHex(color) || '#000000' };
}

/** What the letters of the selection have (those of its first letter). */
export function lettersOf() {
  const el = firstElement();
  const marks = fmt.currentMarks();
  const out = { ...marks, font: '', asianFont: '', scale: 100, rise: 0, emphasis: '', frame: lineParts(''), underline: '', lineColor: '', strike: '', overline: false, position: marks.sup ? 'sup' : marks.sub ? 'sub' : '', caps: marks.caps ? 'all' : marks.smallCaps ? 'small' : '', spacing: r2(marks.spacing), hidden: false, relief: '', lang: '', numForm: '', numSpacing: '', liga: '', dlig: '', calt: '', set: '', style: '' };
  if (!el) return out;
  const seen = new Set();
  const once = (key, value) => { if (!seen.has(key)) { seen.add(key); Object.assign(out, value); } };
  for (const at of inlineUp(el)) {
    const s = at.style;
    const own = (name) => s.getPropertyValue(name).trim();
    if (own('--cw')) once('scale', { scale: parseFloat(own('--cw')) || 100 });
    if (/pt|px/.test(s.verticalAlign)) once('rise', { rise: r2(parseFloat(s.verticalAlign) * (s.verticalAlign.endsWith('px') ? PT : 1)) });
    const em = own('text-emphasis') || own('-webkit-text-emphasis') || own('text-emphasis-style');
    if (em) {
      const shape = /\b(dot|circle|sesame)\b/.exec(em)?.[1] ?? '';
      once('emphasis', { emphasis: !shape ? '' : own('text-emphasis-position').includes('under') ? 'under-dot' : shape !== 'sesame' && em.includes('open') ? `open-${shape}` : shape });
    }
    if (own('--cb')) once('frame', { frame: lineParts(own('--cb')) });
    if (s.fontFamily || at.getAttribute('face')) {
      const asian = own('--ea').replace(/^['"]|['"]$/g, '');
      once('font', { font: own('--eo') ? '' : fontName(s.fontFamily || at.getAttribute('face')), asianFont: asian });
    }
    if (at.tagName === 'U' || /underline/.test(s.textDecorationLine || s.textDecoration)) once('underline', { underline: /double|dotted|dashed|wavy/.exec(s.textDecorationStyle)?.[0] ?? 'single', lineColor: fmt.rgbToHex(s.textDecorationColor) });
    if (/^(S|STRIKE)$/.test(at.tagName) || /line-through/.test(s.textDecorationLine || s.textDecoration)) once('strike', { strike: at.dataset.double ? 'double' : 'single' });
    if (at.dataset.over) once('overline', { overline: true });
    if (at.dataset.hidden) once('hidden', { hidden: true });
    if (at.dataset.fx) once('relief', { relief: parseEffect(at.dataset.fx).relief ?? '' });
    if (at.dataset.lang) once('lang', { lang: at.dataset.lang });
    if (at.dataset.cs) once('style', { style: at.dataset.cs });
    const features = own('font-feature-settings');
    if (features) once('features', {
      numForm: ['onum', 'lnum'].find((f) => featureOn(features, f) === 'on') ?? '', numSpacing: ['pnum', 'tnum'].find((f) => featureOn(features, f) === 'on') ?? '',
      liga: featureOn(features, 'liga'), dlig: featureOn(features, 'dlig'), calt: featureOn(features, 'calt'), set: ['ss01', 'ss02'].find((f) => featureOn(features, f) === 'on') ?? '',
    });
  }
  return out;
}

/** `el` keeps only the way down to `node`; what stood before and after it goes into elements like it. */
function isolate(el, node) {
  for (const before of [true, false]) {
    const r = document.createRange();
    if (before) { r.setStart(el, 0); r.setEndBefore(node); } else { r.setStartAfter(node); r.setEnd(el, el.childNodes.length); }
    const part = r.extractContents();
    if (!part.textContent && !part.querySelector?.('img, br, .field, .shape, .math')) continue;
    const twin = el.cloneNode(false);
    twin.append(part);
    if (before) el.before(twin); else el.after(twin);
  }
}

const unwrapBare = (el) => { if (el.tagName === 'SPAN' && !el.getAttribute('style') && [...el.attributes].every((a) => a.name === 'style')) el.replaceWith(...el.childNodes); };

/** Takes what `has` finds off the letters of `node` (`strip` removes it from an element), and only off them. */
function liftOut(node, has, strip) {
  for (const el of [...inlineUp(node)]) {
    if (!el.isConnected || !has(el)) continue;
    isolate(el, node);
    strip(el);
    unwrapBare(el);
  }
}
const styleOff = (...names) => [(el) => names.some((n) => el.style.getPropertyValue(n)), (el) => names.forEach((n) => el.style.removeProperty(n))];
const tagOff = (names) => [(el) => names.includes(el.tagName), (el) => el.replaceWith(...el.childNodes)];

/** Changes the selected letters: only the keys `change` has. `full`: what they are then (lettersOf + change). */
export function setLetters(root, change, full = { ...lettersOf(), ...change }) {
  const list = pieces();
  if (!list.length) return false;
  const has = (...keys) => keys.some((k) => k in change);
  // Each piece as a text node of its own.
  const nodes = list.map(({ node, start, end }) => {
    if (end < node.length) node.splitText(end);
    return start > 0 ? node.splitText(start) : node;
  }).filter((n) => n.length);
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const select = () => {
    const r = document.createRange();
    r.setStart(first, 0);
    r.setEnd(last, last.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  };
  const wrap = (node, tag, fill) => { const el = document.createElement(tag); node.replaceWith(el); el.append(node); fill(el); return el; };
  const off = (node, [test, strip]) => liftOut(node, test, strip);

  for (const node of nodes) {
    const css = [];
    const attrs = [];
    if (has('font', 'asianFont')) {
      off(node, styleOff('font-family', '--ea', '--eo', '--run-line'));
      const [latin, asian] = [full.font, full.asianFont].map((f) => String(f ?? '').replace(/['";{}\\]/g, ''));
      if (asian && asian !== latin) css.push(['--ea', `'${asian}'`], ['font-family', latin ? `'${latin}','${asian}'` : `'Segoe UI','${asian}'`], ...(latin ? [] : [['--eo', '1']]));
      else if (latin) css.push(['font-family', `'${latin}'`]);
    }
    if (has('size')) { off(node, styleOff('font-size')); if (full.size > 0) css.push(['font-size', `${full.size}pt`]); }
    if (has('color')) { off(node, styleOff('color')); if (full.color) css.push(['color', full.color]); }
    if (has('highlight')) { off(node, styleOff('background-color')); if (full.highlight) css.push(['background-color', full.highlight]); }
    if (has('spacing')) { off(node, styleOff('letter-spacing')); if (full.spacing) css.push(['letter-spacing', `${full.spacing}pt`]); }
    if (has('scale')) { off(node, styleOff('--cw')); if (full.scale > 0 && full.scale !== 100) css.push(['--cw', String(full.scale)]); }
    if (has('rise')) { off(node, [(el) => /pt|px/.test(el.style.verticalAlign), (el) => el.style.removeProperty('vertical-align')]); if (full.rise) css.push(['vertical-align', `${full.rise}pt`]); }
    if (has('caps')) {
      off(node, styleOff('font-variant', 'font-variant-caps', 'text-transform'));
      if (full.caps === 'small') css.push(['font-variant', 'small-caps']);
      if (full.caps === 'all') css.push(['text-transform', 'uppercase']);
    }
    if (has('emphasis')) {
      off(node, styleOff('text-emphasis', '-webkit-text-emphasis', 'text-emphasis-style', 'text-emphasis-color', 'text-emphasis-position'));
      const mark = { dot: 'filled dot', 'under-dot': 'filled dot', circle: 'filled circle', sesame: 'filled sesame', 'open-dot': 'open dot', 'open-circle': 'open circle' }[full.emphasis];
      if (mark) css.push(['text-emphasis', mark]);
      if (full.emphasis === 'under-dot') css.push(['text-emphasis-position', 'under right']);
    }
    if (has('frame')) { off(node, styleOff('--cb')); if (full.frame?.style) css.push(['--cb', `${full.frame.width}pt ${full.frame.style} ${full.frame.color}`]); }
    if (has('numForm', 'numSpacing', 'liga', 'dlig', 'calt', 'set')) {
      off(node, styleOff('font-feature-settings'));
      const tags = [...[full.numForm, full.numSpacing, full.set].filter(Boolean).map((f) => `"${f}" 1`), ...['liga', 'dlig', 'calt'].filter((k) => full[k]).map((k) => `"${k}" ${full[k] === 'off' ? 0 : 1}`)];
      if (tags.length) css.push(['font-feature-settings', tags.join(', ')]);
    }
    if (has('overline')) { off(node, [(el) => el.dataset.over, (el) => delete el.dataset.over]); if (full.overline) attrs.push(['data-over', '1']); }
    if (has('hidden')) { off(node, [(el) => el.dataset.hidden, (el) => delete el.dataset.hidden]); if (full.hidden) attrs.push(['data-hidden', '1']); }
    if (has('lang')) {
      off(node, [(el) => el.dataset.lang, (el) => ['data-lang', 'lang', 'spellcheck'].forEach((a) => el.removeAttribute(a))]);
      if (full.lang) attrs.push(['data-lang', full.lang], ['lang', full.lang], ...(full.lang === 'zxx' ? [['spellcheck', 'false']] : []));
    }
    if (has('style')) { off(node, [(el) => el.dataset.cs, (el) => delete el.dataset.cs]); if (full.style) attrs.push(['data-cs', full.style]); }
    if (has('relief')) {
      // Raised or cut-in letters are one more effect of the run (data-fx), beside its outline, shadow and glow.
      const host = [...inlineUp(node)].find((el) => el.dataset.fx);
      const fx = host ? parseEffect(host.dataset.fx) : {};
      fx.relief = full.relief || undefined;
      const paint = (el) => {
        const text = effectText(fx);
        if (text) el.dataset.fx = text; else delete el.dataset.fx;
        for (const [k, v] of Object.entries(textEffectCss(fx))) if (v) el.style.setProperty(k, v); else el.style.removeProperty(k);
      };
      if (host) { isolate(host, node); paint(host); unwrapBare(host); } else if (full.relief) wrap(node, 'span', paint);
    }
    if (css.length || attrs.length) wrap(node, 'span', (el) => { for (const [k, v] of css) el.style.setProperty(k, v); for (const [k, v] of attrs) el.setAttribute(k, v); });
    if (has('underline', 'lineColor')) {
      off(node, [(el) => /underline/.test(el.style.textDecorationLine || el.style.textDecoration) && el.tagName !== 'U', (el) => el.style.removeProperty('text-decoration')]);
      off(node, tagOff(['U']));
      if (full.underline) wrap(node, 'u', (el) => { if (full.underline !== 'single') el.style.textDecorationStyle = full.underline; if (full.lineColor) el.style.textDecorationColor = full.lineColor; });
    }
    if (has('strike')) {
      off(node, tagOff(['S', 'STRIKE']));
      if (full.strike) wrap(node, 's', (el) => { if (full.strike === 'double') { el.dataset.double = '1'; el.style.textDecorationStyle = 'double'; } });
    }
  }
  select();
  // Bold, italic and raised letters: the browser knows what their style has already.
  for (const [key, command] of [['bold', 'bold'], ['italic', 'italic']]) if (has(key) && fmt.markState(command) !== Boolean(full[key])) fmt.toggleMark(command);
  if (has('position')) {
    for (const [value, command] of [['sup', 'superscript'], ['sub', 'subscript']]) if (fmt.markState(command) !== (full.position === value)) fmt.toggleMark(command);
  }
  return true;
}

// ───────────────────────── paragraphs

const px = (el, name) => r2((parseFloat(fmt.ownStyle(el)[name]) || 0) * PT);
const flagsOf = (block) => new Set((block.dataset.px ?? '').split(/\s+/).filter(Boolean));

/** What the selection's first paragraph has. */
export function paragraphOf(root) {
  const block = fmt.selectedBlocks(root)[0];
  if (!block) return null;
  const s = block.style;
  const cs = getComputedStyle(block);
  const { rule, value: lineValue } = fmt.lineRuleOf(block);
  const flags = flagsOf(block);
  const first = px(block, 'textIndent');
  const sides = SIDES.map((side) => lineParts(s.getPropertyValue(`border-${side.toLowerCase()}`)));
  const line = sides.find((x) => x.style) ?? lineParts('');
  const pad = Number(block.dataset.pb ?? block.dataset.pad) || 0;
  return {
    align: s.textAlignLast === 'justify' ? (s.textJustify === 'inter-word' ? 'divide' : 'distribute') : fmt.currentAlign(root),
    outline: /^H[1-6]$/.test(block.tagName) ? Number(block.tagName[1]) : Number(block.dataset.ol) || 0,
    heading: /^H[1-6]$/.test(block.tagName),
    left: px(block, 'marginLeft'), right: px(block, 'marginRight'), firstKind: first > 0 ? 'first' : first < 0 ? 'hanging' : '', firstBy: Math.abs(first),
    before: px(block, 'marginTop'), after: px(block, 'marginBottom'), contextual: flags.has('contextual'),
    rule, line: lineValue,
    valign: s.getPropertyValue('--ta').trim(), breaks: { 'keep-all': 'word', 'break-all': 'letter' }[s.wordBreak] ?? '',
    widows: !flags.has('widows'), keepNext: fmt.keptWithNext(block), keepLines: s.breakInside === 'avoid', pageBreakBefore: s.breakBefore === 'page', noLines: flags.has('nolines'), noHyphens: flags.has('nohyphens'), oneLine: flags.has('oneline'), tight: Number(block.dataset.tight) || 0,
    rtl: cs.direction === 'rtl',
    shading: fmt.rgbToHex(s.backgroundColor), sides: sides.map((x) => Boolean(x.style)), borderStyle: line.style, borderWidth: line.width, borderColor: line.color, padding: pad,
  };
}

/** A paragraph's line as another rule says it: the rule changed in the dialog, its value not. */
function sameLine(block, rule) {
  const { rule: was, value } = fmt.lineRuleOf(block);
  const size = px(block, 'fontSize') || 10;
  const font = parseFloat(getComputedStyle(block).getPropertyValue('--line')) || 1.15;
  const points = was === '' ? value * font * size : was === 'em' ? value * size : was === 'gap' ? size + value : value;
  return rule === '' ? points / size / font : rule === 'em' ? points / size : rule === 'gap' ? Math.max(0, points - size) : points;
}

/** Changes the selected paragraphs: only the keys `change` has; `full` is all they are then. */
export function setParagraph(root, change, full) {
  const has = (...keys) => keys.some((k) => k in change);
  if (has('align')) {
    const ends = /^di/.test(full.align);
    fmt.setAlign(root, ends ? 'justify' : full.align);
    if (ends) for (const b of fmt.selectedBlocks(root)) { b.style.textAlignLast = 'justify'; if (full.align === 'divide') b.style.textJustify = 'inter-word'; }
  }
  if (has('left')) fmt.setIndent(root, 'left', full.left);
  if (has('right')) fmt.setIndent(root, 'right', full.right);
  if (has('firstKind', 'firstBy')) fmt.setIndent(root, 'first', full.firstKind === 'first' ? full.firstBy : full.firstKind === 'hanging' ? -full.firstBy : 0);
  if (has('before')) fmt.setSpacing(root, 'before', full.before);
  if (has('after')) fmt.setSpacing(root, 'after', full.after);
  for (const key of ['keepNext', 'keepLines', 'pageBreakBefore', 'rtl']) if (has(key)) fmt.setKeep(root, key, full[key]);
  if (has('shading')) fmt.setShading(root, full.shading);
  if (has('rule', 'line')) {
    const multiple = full.rule === '' || full.rule === 'em';
    const value = multiple ? Math.min(fmt.MAX_LINE_SPACING, Math.max(fmt.MIN_LINE_SPACING, full.line)) : Math.max(full.rule === 'gap' ? 0 : 1, full.line);
    for (const b of fmt.selectedBlocks(root)) fmt.setLineRule(b, full.rule, r2(has('line') ? value : sameLine(b, full.rule)));
  }
  for (const b of fmt.selectedBlocks(root)) {
    const flags = flagsOf(b);
    for (const [key, name, on] of [['contextual', 'contextual', full.contextual], ['widows', 'widows', !full.widows], ['noLines', 'nolines', full.noLines], ['noHyphens', 'nohyphens', full.noHyphens], ['oneLine', 'oneline', full.oneLine]]) if (has(key)) { if (on) flags.add(name); else flags.delete(name); }
    if (flags.size) b.dataset.px = [...flags].join(' '); else delete b.dataset.px;
    if (has('outline') && !/^H[1-6]$/.test(b.tagName)) { if (full.outline > 0) b.dataset.ol = String(full.outline); else delete b.dataset.ol; }
    if (has('tight')) { const tight = Math.min(75, Math.max(0, Math.round(full.tight) || 0)); if (tight) b.dataset.tight = String(tight); else delete b.dataset.tight; }
    if (has('valign')) { if (full.valign) b.style.setProperty('--ta', full.valign); else b.style.removeProperty('--ta'); }
    if (has('breaks')) b.style.wordBreak = { word: 'keep-all', letter: 'break-all' }[full.breaks] ?? '';
    if (has('sides', 'borderStyle', 'borderWidth', 'borderColor', 'padding')) setParagraphBorder(b, full);
  }
  return true;
}

function setParagraphBorder(b, { sides, borderStyle, borderWidth, borderColor, padding }) {
  b.style.border = '';
  b.style.padding = '';
  delete b.dataset.pb;
  delete b.dataset.pad;
  const line = `${borderWidth}pt ${borderStyle} ${borderColor}`;
  if (!borderStyle || !sides.some(Boolean)) {
    if (padding > 0) { b.style.padding = `${padding}pt`; b.dataset.pad = String(padding); }
    return;
  }
  if (sides.every(Boolean) && !padding) { b.style.border = line; b.style.padding = '2pt 4pt'; return; }
  sides.forEach((on, i) => { if (on) { b.style[`border${SIDES[i]}`] = line; b.style[`padding${SIDES[i]}`] = `${padding || 4}pt`; } });
  b.dataset.pb = String(padding || 0);
}

// ───────────────────────── numbers of lists

/** The list of the paragraph with the caret. */
export function listAt(root) {
  const li = fmt.selectedBlocks(root)[0]?.closest?.('li');
  const list = li?.parentElement;
  return list && root.contains(list) && /^(UL|OL)$/.test(list.tagName) ? { li, list, index: [...list.children].indexOf(li) } : null;
}

/** The format of a list as the core keeps it ("decimal:(%1)", "bullet:★"). */
export const listFormat = (list) => list.dataset.lf || list.style.listStyleType || (list.tagName === 'OL' ? 'decimal' : 'disc');

const CSS_LISTS = new Set(['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman', 'hangul', 'decimal-leading-zero', 'disc', 'circle', 'square']);

export function setListFormat(list, format) {
  const [base, text] = format.includes(':') ? [format.slice(0, format.indexOf(':')), format.slice(format.indexOf(':') + 1)] : [format, ''];
  list.style.listStyleImage = '';
  delete list.dataset.side;
  if (bulletPicture(format)) { list.dataset.lf = format; list.style.listStyleType = 'disc'; return; }
  if (!text && CSS_LISTS.has(base)) { delete list.dataset.lf; list.style.listStyleType = base; return; }
  list.dataset.lf = format;
  list.style.listStyleType = base === 'bullet' ? `"${text.replace(/["\\]/g, '')} "` : CSS_LISTS.has(base) ? base : 'decimal';
}

/** Numbers start again at the item with the caret ("restart") or go on from the list before ("continue"). */
export function renumberAt(root, how, start = 1) {
  const at = listAt(root);
  if (!at || at.list.tagName !== 'OL') return false;
  let { list } = at;
  if (at.index > 0) {
    if (how === 'continue') return false;
    const rest = list.cloneNode(false);
    rest.append(...[...list.children].slice(at.index));
    list.after(rest);
    list = rest;
  }
  let first = start;
  if (how === 'continue') {
    const before = [...root.querySelectorAll('ol')].filter((o) => o !== list && !o.contains(list) && (o.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) && !o.parentElement.closest('li') === !list.parentElement.closest('li')).pop();
    if (!before) return false;
    first = (before.start || 1) + [...before.children].filter((c) => c.tagName === 'LI').length;
  }
  if (first === 1) list.removeAttribute('start'); else list.setAttribute('start', String(first));
  return true;
}

// ───────────────────────── text with the same look

/** Every piece of text of `root` that looks like the one at the caret: ranges. */
export function similarText(root) {
  const el = firstElement();
  if (!el) return [];
  const look = (e) => { const c = getComputedStyle(e); return [c.fontFamily, c.fontSize, c.fontWeight, c.fontStyle, c.color, c.textDecorationLine, c.verticalAlign].join('|'); };
  const want = look(el);
  const out = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || !n.parentElement || look(n.parentElement) !== want) continue;
    const prev = out[out.length - 1];
    if (prev && prev.endNode.nextSibling === n) { prev.endNode = n; continue; }
    out.push({ startNode: n, endNode: n });
  }
  return out;
}
