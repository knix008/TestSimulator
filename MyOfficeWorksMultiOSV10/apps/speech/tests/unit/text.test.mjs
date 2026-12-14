// Unit tests for the 'text' package's DOM-free modules: LaTeX → MathML / OMML (render/math.js),
// polygon booleans and path editing (render/pathBool.js), text effects / Art Text / tabs / change
// case (render/textfx.js).
import { parseLatex, latexToMathML, latexToOmml, latexToText, attachOmml, mathAlnum } from '../../src/js/render/math.js';
import { parsePath, serializePath, flattenCmds, booleanOp, fragment, ringArea, boundsOfRings, components, splitSubpaths, cmdsToNodes, nodesToCmds, splitSegment, setNodeType, arcToCubics, insideShape } from '../../src/js/render/pathBool.js';
import { warpPoint, WARPS, layoutTabs, changeCaseText, SHAPE_STYLES, ART_TEXT_STYLES, SHADOW_PRESETS, REFLECTION_PRESETS, ROT3D_PRESETS, BEVELS, elementFx, rot3dCss, runFxCss, applyShapeStyle, applyArtText, textBlockFx, extrudeSvg } from '../../src/js/render/textfx.js';
import { EQ_GALLERIES_TEX } from './text.fixtures.mjs';

const assert = (c, m) => { if (!c) throw new Error(m); };
const has = (s, ...parts) => { for (const p of parts) assert(s.includes(p), `missing ${p} in ${s.slice(0, 400)}`); };
const theme = { colors: { bg: '#ffffff', text: '#111111', title: '#000000', accent1: '#3b82f6', accent2: '#f97316', accent3: '#22c55e', accent4: '#a855f7', accent5: '#06b6d4', accent6: '#ef4444', link: '#2563eb' }, fonts: { heading: 'Arial', body: 'Arial' } };
const sq = (x, y, w, h) => ({ rings: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], rule: 'nonzero' });
const area = (rings) => rings.reduce((s, r) => s + ringArea(r), 0);
const near = (a, b, tol, m) => assert(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

export const tests = [
  // ── math ──
  { name: 'LaTeX: fractions, scripts, radicals with index', run: () => {
    has(latexToMathML('\\frac{a}{b}'), '<mfrac>', '<mi>a</mi>', '<mi>b</mi>');
    has(latexToMathML('x_i^2'), '<msubsup>');
    has(latexToMathML('\\sqrt[3]{x}'), '<mroot>');
    has(latexToMathML('\\sqrt{x}'), '<msqrt>');
    has(latexToMathML('\\binom{n}{k}'), 'linethickness="0"');
    has(latexToMathML("f'(x)"), '′');
  } },
  { name: 'LaTeX: large operators take limits above / below in display style, beside in inline style', run: () => {
    has(latexToMathML('\\sum_{i=1}^{n} i', { display: true }), '<munderover>', 'largeop="true"', 'movablelimits="true"');
    has(latexToMathML('\\sum_{i=1}^{n} i', { display: false }), '<msubsup>');
    has(latexToMathML('\\int_0^1 x\\,dx'), '<msubsup>', '∫', '<mspace width="0.1667em"/>');
    has(latexToMathML('\\lim_{x\\to 0} f(x)'), '<munder>', '<mi>lim</mi>', '→');
    has(latexToMathML('\\sum\\limits_{k} a_k', { display: false }), '<munder>');
  } },
  { name: 'LaTeX: \\left \\right brackets stretch (with \\middle), plain brackets do not', run: () => {
    const m = latexToMathML('\\left(\\frac{a}{b}\\middle|c\\right]');
    has(m, 'form="prefix"', 'stretchy="true"', '|', ']');
    has(latexToMathML('f(x)'), '<mo stretchy="false">(</mo>');
    has(latexToMathML('\\left.\\frac{a}{b}\\right|_{0}'), '<msub>');
    has(latexToMathML('\\Big( x \\Big)'), 'minsize="1.8em"');
  } },
  { name: 'LaTeX: functions, accents, over / under braces, text, Greek, arrows, negations', run: () => {
    has(latexToMathML('\\sin x'), '<mi>sin</mi>', '⁡');
    has(latexToMathML('\\hat{x}\\vec{v}\\overline{AB}'), 'accent="true"', '^', '→', '‾');
    has(latexToMathML('\\overbrace{a+b}^{n}'), '⏞', '<mover>');
    has(latexToMathML('\\underbrace{a+b}_{n}'), '⏟', '<munder>');
    has(latexToMathML('\\text{if } x'), '<mtext>if </mtext>');
    has(latexToMathML('\\alpha\\Omega\\infty'), 'α', 'Ω', '∞');
    has(latexToMathML('a\\Rightarrow b \\iff c'), '⇒', '⟺');
    has(latexToMathML('a\\not= b, x\\not\\in A'), '≠', '∉');
    has(latexToMathML('\\mathbb{R}\\mathcal{L}\\mathbf{v}'), 'ℝ', 'ℒ', '𝐯');
    assert(mathAlnum('C', 'double-struck') === 'ℂ' && mathAlnum('a', 'fraktur') === '𝔞', 'alphanumerics');
  } },
  { name: 'LaTeX: matrices, cases, arrays and aligned equations', run: () => {
    has(latexToMathML('\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}'), '<mtable>', '<mtr>', '<mtd', '(', ')');
    has(latexToMathML('\\begin{bmatrix}a\\\\b\\end{bmatrix}'), '[');
    has(latexToMathML('\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}'), '|');
    has(latexToMathML('f=\\begin{cases}1&x>0\\\\0&\\text{else}\\end{cases}'), '{', 'text-align:left');
    has(latexToMathML('\\begin{array}{lr}a&b\\end{array}'), 'text-align:left', 'text-align:right');
    has(latexToMathML('\\begin{aligned}a&=b\\\\c&=d\\end{aligned}'), 'text-align:right');
    const ast = parseLatex('\\begin{matrix}1&2&3\\\\4&5&6\\end{matrix}');
    assert(ast.items[0].t === 'matrix' && ast.items[0].rows.length === 2 && ast.items[0].rows[0].length === 3, 'matrix shape');
  } },
  { name: 'LaTeX: unknown commands are shown, broken input never throws', run: () => {
    has(latexToMathML('\\foo x'), 'mathcolor', '\\foo');
    for (const s of ['\\frac{', '}{', '\\left(', '\\right)', '^^', '_', '\\begin{matrix}', '{{{', '\\sqrt[', '\\']) {
      const m = latexToMathML(s); assert(m.startsWith('<math') && m.endsWith('</math>'), s);
      const o = latexToOmml(s); assert(o.startsWith('<m:oMathPara'), s);
    }
  } },
  { name: 'every gallery template and built-in equation parses without unknown commands', run: () => {
    for (const tex of EQ_GALLERIES_TEX) { const m = latexToMathML(tex); assert(!m.includes('mathcolor="#c0392b"'), `unknown in ${tex}: ${m.slice(0, 200)}`); }
  } },
  { name: 'OMML: fractions, n-ary with operand, functions with limits, delimiters, radicals, accents, matrices', run: () => {
    const o = latexToOmml('x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}');
    has(o, 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"', '<m:oMath>', '<m:f>', '<m:num>', '<m:den>', '<m:rad>', '<m:degHide m:val="1"/>', '<m:sSup>');
    const n = latexToOmml('\\sum_{k=0}^{n} k^2 = S');
    has(n, '<m:nary>', '<m:chr m:val="∑"/>', '<m:limLoc m:val="undOvr"/>', '<m:e>');
    assert(n.indexOf('</m:nary>') < n.lastIndexOf('<m:t xml:space="preserve">=</m:t>'), 'operand stops at the relation');
    has(latexToOmml('\\int_0^1 f'), '<m:limLoc m:val="subSup"/>');
    has(latexToOmml('\\lim_{x\\to0}\\sin x'), '<m:func>', '<m:limLow>', '<m:sty m:val="p"/>');
    has(latexToOmml('\\left[x\\right]'), '<m:d>', '<m:begChr m:val="["/>', '<m:endChr m:val="]"/>');
    has(latexToOmml('\\hat{x}'), '<m:acc>', '<m:chr m:val="̂"/>');
    has(latexToOmml('\\overline{x}'), '<m:bar>');
    has(latexToOmml('\\overbrace{x}^{n}'), '<m:groupChr>', '<m:limUpp>');
    has(latexToOmml('\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}'), '<m:m>', '<m:mr>', '<m:mcJc m:val="center"/>');
    has(latexToOmml('\\mathbb{R}'), '<m:scr m:val="double-struck"/>');
    has(latexToOmml('\\text{for } n'), '<m:nor/>');
  } },
  { name: 'attachOmml and latexToText for exporters', run: () => {
    const d = { slides: [{ elements: [{ type: 'equation', latex: 'a^2' }, { type: 'group', children: [{ type: 'equation', latex: '\\frac{1}{2}' }] }] }], master: { elements: [] } };
    attachOmml(d);
    has(d.slides[0].elements[0].omml, '<m:sSup>'); has(d.slides[0].elements[1].children[0].omml, '<m:f>');
    assert(latexToText('\\frac{a}{b}+\\alpha') === '(a)/(b)+α', latexToText('\\frac{a}{b}+\\alpha'));
  } },

  // ── paths and booleans ──
  { name: 'path parser: relative commands, H/V, S/T, Q → C, arcs → cubic Béziers', run: () => {
    const c = parsePath('m10 10 h20 v20 h-20 z M0 0 Q 10 0 10 10 T 20 20 C 1 2 3 4 5 6 S 7 8 9 10 A 5 5 0 0 1 20 30');
    assert(c[0].c === 'M' && c[1].pts[0][0] === 30 && c[2].pts[0][1] === 30, 'relative / H / V');
    assert(c.every((x) => ['M', 'L', 'C', 'Z'].includes(x.c)), 'only M L C Z');
    const arc = arcToCubics(0, 0, 10, 10, 0, 0, 1, 20, 0);
    near(arc.at(-1)[2][0], 20, 1e-9, 'arc end');
    const ring = flattenCmds(parsePath('M0,0 A10,10 0 1 1 20,0 A10,10 0 1 1 0,0 Z'), 0.5)[0].pts;
    near(Math.abs(ringArea(ring)), Math.PI * 100, 2, 'circle area');
    assert(/^M0,0 L10,0 C/.test(serializePath(parsePath('M0 0 L10 0 C 1 1 2 2 3 3'))), 'serialize');
  } },
  { name: 'booleans of two overlapping squares: union, combine (xor), intersect, subtract, fragment', run: () => {
    const A = sq(0, 0, 10, 10), B = sq(5, 5, 10, 10);
    near(area(booleanOp([A, B], 'union')), 175, 1e-6, 'union');
    near(area(booleanOp([A, B], 'combine')), 150, 1e-6, 'combine');
    near(area(booleanOp([A, B], 'intersect')), 25, 1e-6, 'intersect');
    near(area(booleanOp([A, B], 'subtract')), 75, 1e-6, 'subtract');
    const fr = fragment([A, B]).map((c) => area(c)).sort((a, b) => a - b);
    assert(fr.length === 3 && Math.abs(fr[0] - 25) < 1e-6 && Math.abs(fr[2] - 75) < 1e-6, `fragments ${fr}`);
  } },
  { name: 'booleans: holes (even-odd), touching corners stay separate, shared edges merge, identical shapes', run: () => {
    const h = booleanOp([sq(0, 0, 10, 10), sq(3, 3, 4, 4)], 'subtract');
    assert(h.length === 2 && h.some((r) => ringArea(r) < 0), 'outer + hole');
    near(area(h), 84, 1e-6, 'area with hole');
    assert(components(h).length === 1 && components(h)[0].length === 2, 'one component with its hole');
    assert(booleanOp([sq(0, 0, 1, 1), sq(1, 1, 1, 1)], 'union').length === 2, 'touching');
    const e = booleanOp([sq(0, 0, 2, 2), sq(2, 0, 2, 2)], 'union');
    assert(e.length === 1 && Math.abs(ringArea(e[0]) - 8) < 1e-6 && e[0].length === 4, `shared edge ${JSON.stringify(e)}`);
    assert(booleanOp([sq(0, 0, 4, 4), sq(0, 0, 4, 4)], 'combine').length === 0, 'xor of identical');
    assert(booleanOp([sq(0, 0, 1, 1), sq(5, 5, 1, 1)], 'intersect').length === 0, 'disjoint intersect');
  } },
  { name: 'booleans of curves: two circles (lens area), a ring from even-odd input, three shapes', run: () => {
    const circ = (cx, cy, r) => ({ rings: flattenCmds(parsePath(`M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z`), 0.5), rule: 'nonzero' });
    const lens = 2 * 100 * Math.acos(0.5) - 5 * Math.sqrt(300);
    near(area(booleanOp([circ(0, 0, 10), circ(10, 0, 10)], 'intersect')), lens, 1.5, 'lens');
    near(area(booleanOp([circ(0, 0, 10), circ(10, 0, 10)], 'union')), 2 * Math.PI * 100 - lens, 3, 'union of circles');
    const ring = { rings: [...circ(0, 0, 10).rings, ...circ(0, 0, 5).rings], rule: 'evenodd' };
    assert(insideShape(ring, 7, 0) && !insideShape(ring, 0, 0), 'even-odd ring');
    near(area(booleanOp([ring, sq(-20, -20, 40, 20)], 'intersect')), (Math.PI * 75) / 2, 2, 'half ring');
    near(area(booleanOp([sq(0, 0, 10, 10), sq(10, 0, 10, 10), sq(20, 0, 10, 10)], 'union')), 300, 1e-6, 'three in a row');
  } },
  { name: 'edit points: nodes round-trip, split a curve, smooth / straight / corner points, sub-paths', run: () => {
    const cmds = parsePath('M0,0 C10,0 20,10 20,20 L0,20 Z');
    const subs = cmdsToNodes(cmds);
    assert(subs.length === 1 && subs[0].closed && subs[0].nodes.length === 3, JSON.stringify(subs));
    const back = serializePath(nodesToCmds(subs));
    assert(/^M0,0 C10,0 20,10 20,20 L0,20 L0,0 Z$/.test(back), back);
    const i = splitSegment(subs[0], 0, 0.5);
    const n = subs[0].nodes[i];
    near(n.x, 13.75, 1e-9, 'de Casteljau x'); near(n.y, 6.25, 1e-9, 'de Casteljau y');
    setNodeType(subs[0].nodes[2], 'smooth', subs[0], 2);
    const k = subs[0].nodes[2];
    near(Math.hypot(k.in[0] - k.x, k.in[1] - k.y), Math.hypot(k.out[0] - k.x, k.out[1] - k.y), 1e-9, 'smooth = equal handles');
    assert(splitSubpaths(parsePath('M0 0 L1 0 L1 1 Z M5 5 L6 5 L6 6 Z')).length === 2, 'two sub-paths');
    const b = boundsOfRings(flattenCmds(parsePath('M0 0 L10 0 L10 5 Z')));
    assert(b.w === 10 && b.h === 5, 'bounds');
  } },

  // ── text effects ──
  { name: 'Art Text warps: every kind maps the box to finite points; plain is the identity', run: () => {
    assert(WARPS.length >= 30, `warps ${WARPS.length}`);
    for (const k of WARPS) for (const u of [0, 0.25, 0.5, 1]) for (const v of [0, 0.5, 1]) {
      const [x, y] = warpPoint(k, u, v, 300, 120, 0.5, { line: 0, lines: 3 });
      assert(Number.isFinite(x) && Number.isFinite(y), `${k} ${u} ${v}`);
      assert(x > -200 && x < 500 && y > -200 && y < 320, `${k} out of range ${x},${y}`);
    }
    const [x, y] = warpPoint('textPlain', 0.5, 0.5, 300, 100);
    assert(x === 150 && y === 50, 'identity');
    const top = warpPoint('textArchUp', 0.5, 0, 300, 300), mid = warpPoint('textArchUp', 0.5, 0.5, 300, 300);
    assert(top[1] < mid[1] && Math.abs(top[0] - 150) < 1e-6, 'arch: the middle of the text is at the top');
  } },
  { name: 'tab layout: left, center, right and decimal stops, default stops after the last one', run: () => {
    const m = (s) => s.length * 10;   // 10 px per character
    const seg = (...parts) => parts.map((text) => ({ text, font: '' }));
    assert(layoutTabs(seg('ab', '\t', 'cd'), 0, [{ pos: 100, align: 'l' }], 96, m)[0] === 80, 'left');
    assert(layoutTabs(seg('ab', '\t', 'cd'), 0, [{ pos: 100, align: 'r' }], 96, m)[0] === 60, 'right');
    assert(layoutTabs(seg('ab', '\t', 'cd'), 0, [{ pos: 100, align: 'ctr' }], 96, m)[0] === 70, 'center');
    assert(layoutTabs(seg('a', '\t', '12.5'), 0, [{ pos: 100, align: 'dec' }], 96, m)[0] === 70, 'decimal');
    assert(layoutTabs(seg('abc', '\t', 'x'), 0, [], 96, m)[0] === 66, 'default 96');
    assert(layoutTabs(seg('a', '\t', 'b', '\t', 'c'), 0, [{ pos: 50, align: 'l' }], 96, m).join() === '40,36', 'second tab → default stop');
  } },
  { name: 'tab layout counts letter-spacing and reports the stop each tab goes to', run: () => {
    const m = (s) => s.length * 10;
    const tabs = layoutTabs([{ text: 'ab', font: '', spacing: 2 }, { text: '\t', font: '' }, { text: '1.5', font: '', spacing: 3 }], 0, [{ pos: 100, align: 'dec' }], 96, m);
    assert(tabs[0] === 100 - 24 - 13, `with spacing ${tabs[0]}`);
    assert(tabs.stops[0].pos === 100 && tabs.stops[0].align === 'dec', JSON.stringify(tabs.stops));
    const d = layoutTabs([{ text: 'abc', font: '' }, { text: '\t', font: '' }], 0, [], 96, m);
    assert(d.stops[0].pos === 96 && d.stops[0].align === 'l', 'default stop');
  } },
  { name: 'solid extrusion: side faces only toward the depth, lit by their normals, back face behind', run: () => {
    const e = { type: 'shape', shape: 'rect', w: 100, h: 50, format3d: { depth: { size: 20, color: '#808080' }, lighting: 'threePt' } };
    const svg = extrudeSvg(e, theme);
    const paths = svg.match(/<path /g) || [];
    assert(paths.length === 3, `back + two visible sides: ${paths.length}`);   // depth goes down-right: right and bottom sides
    const fills = [...svg.matchAll(/fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]);
    assert(new Set(fills).size === 3, `three shades ${fills}`);
    assert(extrudeSvg({ ...e, type: 'text' }, theme) === '' && extrudeSvg({ ...e, format3d: {} }, theme) === '', 'only shapes with depth');
    const oval = extrudeSvg({ type: 'shape', shape: 'ellipse', w: 100, h: 100, format3d: { depth: { size: 10, color: '#336699' } } }, theme);
    assert((oval.match(/<path /g) || []).length > 10, 'curved sides are many faces');
  } },
  { name: 'change case: sentence, lower, upper, capitalize, toggle (length preserved)', run: () => {
    assert(changeCaseText('hello WORLD. next one', 'sentence') === 'Hello world. Next one', 'sentence');
    assert(changeCaseText('Hello World', 'lower') === 'hello world', 'lower');
    assert(changeCaseText('Hello World', 'upper') === 'HELLO WORLD', 'upper');
    assert(changeCaseText("it's a dog's day", 'capitalize') === "It's A Dog's Day", 'capitalize');
    assert(changeCaseText('Hello', 'toggle') === 'hELLO', 'toggle');
    assert(changeCaseText('straße', 'upper').length === 6, 'length kept');
  } },
  { name: 'presets: 42 shape styles, 20 Art Text styles, 23 shadows, 9 reflections, 12 bevels, 3-D rotations', run: () => {
    assert(SHAPE_STYLES.length === 42 && ART_TEXT_STYLES.length === 20, 'styles');
    assert(SHADOW_PRESETS.outer.length + SHADOW_PRESETS.inner.length + SHADOW_PRESETS.perspective.length === 23, 'shadows');
    assert(REFLECTION_PRESETS.length === 9 && Object.keys(BEVELS).length === 12 && ROT3D_PRESETS.length >= 25, 'galleries');
    const e = { fill: { type: 'none' }, line: { width: 0 }, text: { paragraphs: [{ runs: [{ text: 'x' }] }] } };
    applyShapeStyle(e, SHAPE_STYLES.at(-1), theme);
    assert(e.fill.type === 'gradient' && e.shadow && e.format3d.bevel, 'intense');
    const tb = { paragraphs: [{ runs: [{ text: 'x', color: '#000' }] }] };
    applyArtText(tb, ART_TEXT_STYLES[6]);
    assert(tb.paragraphs[0].runs[0].fill.type === 'gradient' && tb.reflection, 'Art Text 7');
  } },
  { name: 'element effects → CSS / SVG filters (shadow kinds, glow, soft edge, bevel, depth, 3-D rotation, reflection)', run: () => {
    assert(elementFx({}, theme) === null, 'none');
    let fx = elementFx({ shadow: { kind: 'outer', color: '#00000080', blur: 8, dx: 3, dy: 4 }, glow: { color: 'theme:accent1', size: 10 } }, theme);
    has(fx.wrap, 'drop-shadow(3px 4px 4px', 'drop-shadow(0 0 5px rgba(59,130,246');
    fx = elementFx({ shadow: { kind: 'inner', color: '#000000', blur: 6, dx: 2, dy: 2 }, softEdge: 10 }, theme);
    has(fx.defs, 'feComponentTransfer', 'feMorphology'); has(fx.geo, 'url(#fx-is-', 'url(#fx-se-');
    fx = elementFx({ format3d: { bevel: { kind: 'circle', w: 6, h: 6 }, depth: { size: 9, color: '#123456' }, material: 'metal', lighting: 'sunset' }, rot3d: { x: 30, y: 10, z: 0, persp: 45 }, w: 200, h: 100 }, theme);
    has(fx.defs, 'feSpecularLighting', 'feDiffuseLighting'); has(fx.geo, 'drop-shadow(');
    has(fx.wrap, 'perspective(', 'rotateY(-30deg)', 'rotateX(10deg)');
    fx = elementFx({ shadow: { kind: 'perspective', color: '#00000059', blur: 6, skew: 40, scale: 0.4 } }, theme);
    has(fx.persp, 'skewX(-40deg)', 'scaleY(0.4)');
    has(elementFx({ reflection: { opacity: 0.5, gap: 4, size: 50 } }, theme).wrap, '-webkit-box-reflect:below 4px');
    assert(rot3dCss({ preset: 'obliqueTopLeft' }).startsWith('transform:skew('), 'oblique');
    has(textBlockFx({ dir: 'vert270' }, theme, { w: 100, h: 100 }).outer, 'vertical-rl');
    assert(textBlockFx({ dir: 'vert270' }, theme, { w: 100, h: 100 }).transform === 'rotate(180deg)', '270');
  } },
  { name: 'run effects → CSS: double / wavy underline, small caps, glow, outline, gradient fill, inner shadow', run: () => {
    const css = (r) => runFxCss(r, {}, theme).join(';');
    has(css({ u: 'dbl', uColor: '#ff0000' }), 'text-decoration-line:underline', 'text-decoration-style:double', 'text-decoration-color:#ff0000');
    has(css({ u: 'wavy', s: true }), 'underline line-through', 'wavy');
    has(css({ smallCaps: true }), 'font-variant:small-caps');
    has(css({ glow: { color: '#00ff00', size: 8 } }), 'text-shadow:0 0 8px');
    has(css({ outline: { width: 2, color: '#000000' } }), '-webkit-text-stroke:2px #000000');
    has(css({ fill: { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: '#f00' }, { pos: 1, color: '#00f' }] } }), 'background-clip:text', 'linear-gradient(90deg');
    has(css({ shadow: { kind: 'inner', color: '#000000', blur: 3, dx: 1, dy: 1 } }), 'background-clip:text', 'text-shadow:1px 1px 3px');
    has(css({ shadow: true }), 'text-shadow:0px 2px 4px');
  } },
];
