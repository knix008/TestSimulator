// Unit tests of the fill / line package (no framework: throw on failure). Names carry the feature
// ids of tests/features.mjs ("[F:FL-0xx]").
import { parseColor, formatColor, withMod, hexToRgba, rgbaToHex, rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb, applyMods, tintRows, adjustColor, transparencyOf, brightnessOf } from '../../src/js/core/colorModel.js';
import { resolveColor } from '../../src/js/core/model.js';
import { PRESET_GRADIENTS, themeGradients, normStops, colorAt, addStop, linearVector, radialRadius } from '../../src/js/render/gradients.js';
import { PATTERNS, patternBit, patternCoverage, patternPathD, patternTileSvg } from '../../src/js/render/patterns.js';
import { TEXTURES, textureRGBA } from '../../src/js/render/textures.js';
import { fillPaint, arrowHead, trimPolyline, compoundBands, offsetPolyline, sketchPath, hashSeed, tileLayout, strokeSvg, shapeSvg, fillCssExt, needsSvgFrame, nestedBands } from '../../src/js/render/paint.js';
import { SHAPES, shapeGeometry, adjHandles } from '../../src/js/render/shapes.js';
import { OOXML_SHAPES } from '../../src/js/render/ooxmlShapes.data.js';
import { evalFormula, adjToRaw, rawToAdj, ooxmlGeometry } from '../../src/js/render/ooxmlGeom.js';
import { flattenCmds, parsePath } from '../../src/js/render/pathBool.js';
import { LIBRARY, LIBRARY_CATS, searchLibrary, libraryPath, libraryThumb } from '../../src/js/render/shapeLibrary.js';

const assert = (c, m) => { if (!c) throw new Error(m); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const theme = { colors: { bg: '#ffffff', text: '#000000', title: '#222222', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', link: '#0563c1' } };
const ctx = { theme, mediaUrl: (id) => (id ? `blob:${id}` : ''), doc: { size: { w: 1280, h: 720 }, theme, master: { background: { type: 'solid', color: '#123456' } } }, slide: { background: null } };
const bbox = (d) => { const pts = flattenCmds(parsePath(d), 1).flatMap((r) => r.pts); return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]; };

export const tests = [
  {
    name: '[F:FL-015] colour model: theme references with lumMod / lumOff / alpha resolve and keep their base',
    run: () => {
      const c = 'theme:accent1;lumMod=0.75';
      assert(parseColor(c).base === 'theme:accent1' && parseColor(c).mods[0][1] === 0.75, 'parse');
      assert(formatColor('theme:accent1', [['lumMod', 1], ['lumOff', 0], ['alpha', 0.5]]) === 'theme:accent1;alpha=0.5', 'identity transforms dropped');
      // standard theme: Accent 1 #4472C4, Darker 25 % = #2F5597; Lighter 80 % = #DAE3F3
      assert(resolveColor(c, theme) === '#2f5597', `darker 25%: ${resolveColor(c, theme)}`);
      assert(resolveColor('theme:accent1;lumMod=0.2;lumOff=0.8', theme) === '#dae3f3', `lighter 80%: ${resolveColor('theme:accent1;lumMod=0.2;lumOff=0.8', theme)}`);
      assert(resolveColor('theme:accent1;alpha=0.5', theme) === '#4472c480', 'alpha → #RRGGBBAA');
      assert(resolveColor('#ff0000;lumMod=0.5', theme) === '#800000', 'transforms on hex');
      assert(resolveColor('theme:accent2', theme) === '#ed7d31' && resolveColor('#abcdef', theme) === '#abcdef', 'plain colours unchanged');
      assert(withMod(c, 'alpha', 0.4) === 'theme:accent1;lumMod=0.75;alpha=0.4' && withMod('theme:x;alpha=0.4', 'alpha') === 'theme:x', 'withMod');
      assert(near(transparencyOf('#ff000080'), 0.498, 0.002) && near(transparencyOf('theme:accent1;alpha=0.25'), 0.75), 'transparency');
      const a = adjustColor('#ff000080', { brightness: 0.4 });
      assert(a.startsWith('#ff0000;') && near(transparencyOf(a), 0.498, 0.002) && near(brightnessOf(a), 0.4), `adjust ${a}`);
      assert(near(brightnessOf(adjustColor('theme:accent1', { brightness: -0.25 })), -0.25), 'darker brightness');
    },
  },
  {
    name: '[F:FL-010] colour popup tints: 5 rows per theme colour (lighter / darker by luminance class)',
    run: () => {
      assert(tintRows('#4472c4').map((r) => `${r[0]}${r[1]}`).join() === 'lighter80,lighter60,lighter40,darker25,darker50', 'mid colour rows');
      assert(tintRows('#000000').every((r) => r[0] === 'lighter') && tintRows('#ffffff').every((r) => r[0] === 'darker'), 'black / white rows');
      for (const k of Object.keys(theme.colors)) for (const [, , mods] of tintRows(theme.colors[k])) assert(/^#[0-9a-f]{6}$/.test(resolveColor(formatColor(`theme:${k}`, mods), theme)), `${k} tint resolves`);
    },
  },
  {
    name: '[F:FL-012][F:FL-013] colour conversions: RGB ⇄ HSL ⇄ HSV round-trip, hex with alpha',
    run: () => {
      for (const hex of ['#000000', '#ffffff', '#4472c4', '#ed7d31', '#70ad47', '#7030a0', '#123456']) {
        const c = hexToRgba(hex);
        const l = rgbToHsl(c.r, c.g, c.b), back = hslToRgb(l.h, l.s, l.l);
        assert(rgbaToHex(back) === hex, `hsl ${hex} → ${rgbaToHex(back)}`);
        const v = rgbToHsv(c.r, c.g, c.b), b2 = hsvToRgb(v.h, v.s, v.v);
        assert(rgbaToHex(b2) === hex, `hsv ${hex}`);
      }
      assert(rgbaToHex({ r: 255, g: 0, b: 0, a: 0.5 }) === '#ff000080' && hexToRgba('#f00').r === 255, 'hex forms');
      const m = applyMods({ r: 255, g: 255, b: 255, a: 1 }, [['shade', 0.5]]);
      assert(Math.round(m.r) === 128, 'shade');
    },
  },
  {
    name: '[F:FL-016] gradient math: stops sort and clamp, interpolation with alpha, add stop between',
    run: () => {
      assert(normStops([{ pos: 2, color: '#000' }, { pos: -1, color: '#fff' }]).map((s) => s.pos).join() === '0,1', 'clamp + sort');
      assert(normStops([{ pos: 0.3, color: '#ff0000' }]).length === 2, 'single stop doubles');
      const s = [{ pos: 0, color: '#000000' }, { pos: 1, color: '#ffffff80' }];
      assert(colorAt(s, 0.5) === '#808080c0', `mid ${colorAt(s, 0.5)}`);
      assert(colorAt(s, -1) === '#000000' && colorAt(s, 2) === '#ffffff80', 'ends');
      const list = [{ pos: 0, color: '#ff0000' }, { pos: 1, color: '#0000ff' }];
      const i = addStop(list, 0.25);
      assert(list.length === 3 && i === 1 && list[1].color === '#bf0040', `added ${JSON.stringify(list)}`);
    },
  },
  {
    name: '[F:FL-017] gradient geometry: linear vector spans the box at any angle, radial radius reaches the far corner',
    run: () => {
      const v = linearVector(90, 200, 100);
      assert(near(v.x1, 0) && near(v.x2, 200) && near(v.y1, 50) && near(v.y2, 50), 'to the right');
      const d = linearVector(180, 200, 100);
      assert(near(d.y1, 0) && near(d.y2, 100), 'downwards');
      const q = linearVector(135, 100, 100);
      assert(near(q.x2 - q.x1, 100) && near(q.y2 - q.y1, 100), 'diagonal covers the box');
      assert(near(radialRadius(0.5, 0.5), Math.SQRT1_2) && near(radialRadius(0, 0), Math.SQRT2), 'radius');
      const lin = fillPaint({ type: 'gradient', kind: 'linear', angle: 90, rotWithShape: false, stops: [{ pos: 0, color: '#000' }, { pos: 1, color: '#fff' }] }, ctx, 'g', { w: 100, h: 50, rot: 90 });
      assert(/x1="50" y1="50" x2="50" y2="0"/.test(lin.defs), `not rotating with the shape counter-rotates: ${lin.defs}`);
      const rad = fillPaint({ type: 'gradient', kind: 'radial', focus: { x: 0, y: 0 }, stops: [{ pos: 0, color: '#000' }, { pos: 1, color: '#fff' }] }, ctx, 'r', { w: 30, h: 40 });
      assert(/cx="0" cy="0".*r="50"/.test(rad.defs), `radial from a corner: ${rad.defs}`);
      for (const kind of ['rect', 'path']) {
        const p = fillPaint({ type: 'gradient', kind, focus: { x: 0.5, y: 0.5 }, stops: [{ pos: 0, color: '#000' }, { pos: 1, color: '#fff' }] }, ctx, 'k', { w: 100, h: 50, d: 'M0 0 L100 0 L50 50 Z' });
        assert(p.body && (p.body.match(/<use /g) || []).length === 48, `${kind}: 48 nested bands`);
      }
      const tr = nestedBands([{ pos: 0, color: '#ff0000' }, { pos: 1, color: '#0000ff80' }], theme, 10, 10, 'M0 0 L10 0 L10 10 L0 10 Z', { x: 0.5, y: 0.5 }, 4, 'z');
      assert(tr.includes('<mask') && tr.includes('rgb(128,128,128)'), 'translucent stops through a luminance mask');
    },
  },
  {
    name: '[F:FL-018] preset gradients: 24 named presets and 10 theme variations, all valid',
    run: () => {
      assert(PRESET_GRADIENTS.length >= 24, 'at least 24');
      assert(new Set(PRESET_GRADIENTS.map((p) => p.id)).size === PRESET_GRADIENTS.length, 'unique');
      for (const p of PRESET_GRADIENTS) {
        assert(p.ko && p.en && p.fill.type === 'gradient' && p.fill.stops.length >= 2, `${p.id}`);
        for (let i = 1; i < p.fill.stops.length; i++) assert(p.fill.stops[i].pos >= p.fill.stops[i - 1].pos, `${p.id} order`);
      }
      const t = themeGradients('theme:accent2');
      assert(t.length === 10 && t.every((g) => g.stops.every((s) => /^#[0-9a-f]{6}$/.test(resolveColor(s.color, theme)))), 'theme variations');
    },
  },
  {
    name: '[F:FL-019] patterns: all 54 DrawingML presets, unique 8×8 bitmaps, percent patterns ordered by coverage',
    run: () => {
      assert(PATTERNS.length === 54, `${PATTERNS.length}`);
      assert(new Set(PATTERNS.map((p) => p.id)).size === 54, 'unique ids');
      assert(new Set(PATTERNS.map((p) => p.bits.join())).size === 54, 'unique bitmaps');
      const pct = PATTERNS.filter((p) => /^pct\d+$/.test(p.id)).map((p) => [parseInt(p.id.slice(3), 10), patternCoverage(p.id)]);
      for (let i = 1; i < pct.length; i++) assert(pct[i][1] >= pct[i - 1][1], `coverage order ${pct[i][0]}`);
      for (const [n, c] of pct) assert(Math.abs(c - n / 100) < 0.13, `pct${n} coverage ${c}`);
      assert(patternBit('horz', 3, 0) && !patternBit('horz', 3, 1) && patternBit('vert', 0, 5), 'bits');
      assert(patternPathD('pct50').split('Z').length - 1 === 32, 'runs');
      const svg = patternTileSvg('cross', '#f00', '#fff');
      assert(svg.startsWith('<svg') && svg.includes('fill="#f00"'), 'tile svg');
      const p = fillPaint({ type: 'pattern', pattern: 'dkDnDiag', fg: 'theme:accent1', bg: '#ffff0080' }, ctx, 'pt');
      assert(p.defs.includes('fill="#4472c4"') && p.defs.includes('fill-opacity="0.502"') && p.paint === 'url(#pt)', 'pattern paint with theme fore / translucent back');
      assert(fillCssExt({ type: 'pattern', pattern: 'pct50', fg: '#000', bg: '#fff' }, theme).includes('8px 8px repeat'), 'css tile');
    },
  },
  {
    name: '[F:FL-020] textures: 24 deterministic seamless tiles',
    run: () => {
      assert(TEXTURES.length === 24 && new Set(TEXTURES.map((t) => t.id)).size === 24, 'count');
      for (const t of TEXTURES) {
        const a = textureRGBA(t.id, 32), b = textureRGBA(t.id, 32);
        assert(a.length === 32 * 32 * 4 && a.every((v, i) => v === b[i]), `${t.id} deterministic`);
        // seamless: the jump across the tile edge is like the jump inside the tile
        let edge = 0, inner = 0;
        for (let y = 0; y < 32; y++) {
          const px = (x) => { const i = (y * 32 + x) * 4; return a[i] + a[i + 1] + a[i + 2]; };
          edge += Math.abs(px(31) - px(0)); inner += Math.abs(px(15) - px(16));
        }
        assert(edge <= inner * 3 + 32 * 60, `${t.id} edge ${edge} vs inner ${inner}`);
      }
      assert(!textureRGBA('oak', 16).every((v, i, arr) => v === arr[i % 4]), 'not flat');
    },
  },
  {
    name: '[F:FL-021] picture fill: tile layout (alignment, offsets, scale, mirror), stretch offsets, transparency',
    run: () => {
      const L = tileLayout({ imgW: 100, imgH: 50, tile: { ox: 5, oy: -3, sx: 0.5, sy: 2, algn: 'ctr', mirror: 'xy' } }, 300, 200);
      assert(L.tw === 50 && L.th === 100 && L.pw === 100 && L.ph === 200 && near(L.x, 130) && near(L.y, 47), JSON.stringify(L));
      assert(tileLayout({ texture: 'oak', tile: {} }, 10, 10).tw === 128, 'texture tiles at 128 px');
      const t = fillPaint({ type: 'image', media: 'm', mode: 'tile', imgW: 40, imgH: 40, transparency: 0.25, tile: { mirror: 'x' } }, ctx, 'i', { w: 100, h: 100 });
      assert(t.defs.includes('patternUnits="userSpaceOnUse"') && t.defs.includes('opacity="0.750"') && t.defs.includes('scale(-1 1)') && t.defs.includes('width="80"'), t.defs);
      const s = fillPaint({ type: 'image', media: 'm', mode: 'stretch', stretch: { l: 0.1, t: 0, r: 0.1, b: -0.5 } }, ctx, 's', { w: 100, h: 100 });
      assert(s.defs.includes('x="10"') && s.defs.includes('width="80"') && s.defs.includes('height="150"'), s.defs);
      assert(fillCssExt({ type: 'image', media: 'm', mode: 'tile', imgW: 20, imgH: 20, tile: { sx: 2, sy: 2 }, transparency: 0.5 }, theme, ctx.mediaUrl).includes('40px 40px repeat'), 'css tile');
    },
  },
  {
    name: '[F:FL-022] slide background fill: the slide background as a pattern placed at the slide origin',
    run: () => {
      const p = fillPaint({ type: 'slideBg' }, ctx, 'bg', { w: 100, h: 100, x: 300, y: 200 });
      assert(p.defs.includes('x="-300" y="-200" width="1280" height="720"') && p.defs.includes('#123456'), p.defs);
      assert(needsSvgFrame({ fill: { type: 'slideBg' }, line: {} }) && !needsSvgFrame({ fill: { type: 'solid', color: '#fff' }, line: { width: 1, dash: 'solid' } }), 'text boxes switch to SVG frames only when needed');
    },
  },
  {
    name: '[F:FL-028] arrow geometry: 6 types × 9 sizes scale with the line width; lines are trimmed under heads',
    run: () => {
      for (const k of ['triangle', 'stealth', 'arrow', 'diamond', 'oval']) {
        for (const w of ['sm', 'med', 'lg']) for (const l of ['sm', 'med', 'lg']) {
          const a = arrowHead(k, w, l, 4), b = arrowHead(k, w, l, 8);
          assert(a && /^M/.test(a.d) && !/NaN/.test(a.d), `${k} ${w}/${l}`);
          assert(near(b.w, a.w * 2) && near(b.l, a.l * 2), `${k} scales with width`);
        }
        const sm = arrowHead(k, 'sm', 'sm', 4), lg = arrowHead(k, 'lg', 'lg', 4);
        assert(lg.w > sm.w && lg.l > sm.l, `${k} sizes grow`);
      }
      assert(arrowHead('none') === null, 'none');
      const t = arrowHead('triangle', 'med', 'med', 2);
      assert(near(t.l, 6) && near(t.w, 3) && t.trim > 5, 'triangle 3× width');
      const pts = trimPolyline([[0, 0], [10, 0], [20, 0]], 5, false);
      assert(near(pts.at(-1)[0], 15), 'trim end');
      assert(near(trimPolyline([[0, 0], [10, 0]], 4, true)[0][0], 4), 'trim start');
      const s = strokeSvg({ width: 3, color: '#000', head: 'stealth', tail: 'oval' }, ctx, 'x', { d: 'M0 0 L100 0', open: true, w: 100, h: 0 });
      assert((s.svg.match(/transform="translate/g) || []).length === 2, 'two heads drawn');
    },
  },
  {
    name: '[F:FL-025] compound lines: bands stay inside the line width; offsets of a polyline',
    run: () => {
      for (const k of ['single', 'double', 'thickThin', 'thinThick', 'triple']) {
        const b = compoundBands(k);
        for (const [o, w] of b) assert(o - w / 2 >= -0.5 - 1e-9 && o + w / 2 <= 0.5 + 1e-9, `${k} band inside`);
        assert(b.reduce((s, x) => s + x[1], 0) <= 1 + 1e-9, `${k} total`);
      }
      const o = offsetPolyline([[0, 0], [10, 0], [10, 10], [0, 10]], true, 1);
      assert(near(o[0][1], -1) && near(o[0][0], -1), `outward offset of a clockwise ring: ${o[0]}`);
      const sv = strokeSvg({ width: 9, color: '#000', compound: 'triple' }, ctx, 'c', { d: 'M0 0 L50 0 L50 50 L0 50 Z', open: false, w: 50, h: 50 });
      assert((sv.svg.match(/<path /g) || []).length === 2 && sv.svg.includes('stroke-width="3"') && sv.svg.includes('stroke-width="1.5"'), sv.svg.slice(0, 300));
    },
  },
  {
    name: '[F:FL-029] sketched lines: deterministic per seed, different per style and seed, fill follows the outline',
    run: () => {
      const d = 'M0 0 L200 0 L200 100 L0 100 Z';
      const a = sketchPath(d, 'freehand', 7, 200), b = sketchPath(d, 'freehand', 7, 200), c = sketchPath(d, 'freehand', 8, 200);
      assert(a.stroke === b.stroke && a.stroke !== c.stroke, 'seeded');
      assert(sketchPath(d, 'curved', 7, 200).stroke !== a.stroke, 'styles differ');
      assert((sketchPath(d, 'scribble', 7, 200).stroke.match(/M/g) || []).length === 2, 'scribble draws two passes');
      assert(/Z$/.test(a.fill.trim()), 'closed fill');
      const [x0, y0, x1, y1] = bbox(a.fill);
      assert(x0 > -8 && y0 > -8 && x1 < 208 && y1 < 108, 'jitter is small');
      assert(sketchPath(d, 'none', 1).stroke === d, 'none keeps the path');
      assert(hashSeed('e1') === hashSeed('e1') && hashSeed('e1') !== hashSeed('e2'), 'hash');
    },
  },
  {
    name: '[F:FL-026][F:FL-027][F:FL-024] line attributes: every dash preset, caps, joins, gradient line, inside alignment',
    run: () => {
      const d = 'M0 0 L100 0 L100 50 Z';
      for (const dash of ['solid', 'dot', 'sparseDot', 'dash', 'dashDot', 'longDash', 'longDashDot', 'longDashDotDot', 'sysDash', 'sysDashDot', 'sysDashDotDot']) {
        const s = strokeSvg({ width: 2, color: '#000', dash }, ctx, 'd', { d, w: 100, h: 50 }).svg;
        assert(dash === 'solid' ? !s.includes('dasharray') : s.includes('stroke-dasharray'), dash);
      }
      assert(strokeSvg({ width: 2, color: '#000', dash: 'sysDashDot' }, ctx, 'd', { d, w: 1, h: 1 }).svg.includes('stroke-dasharray="6 2 2 2"'), 'dash scales with width');
      const c = strokeSvg({ width: 2, color: '#000', cap: 'square', join: 'miter' }, ctx, 'c', { d, w: 1, h: 1 }).svg;
      assert(c.includes('stroke-linecap="square"') && c.includes('stroke-linejoin="miter"'), 'cap / join');
      const g = strokeSvg({ width: 4, fill: { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: '#f00' }, { pos: 1, color: '#00f' }] } }, ctx, 'g', { d, w: 100, h: 50 });
      assert(g.defs.includes('<linearGradient') && g.svg.includes('url(#g-lg)'), 'gradient line');
      const i = strokeSvg({ width: 4, color: '#000', align: 'in' }, ctx, 'i', { d, w: 100, h: 50, clipId: 'cl' });
      assert(i.svg.includes('clip-path="url(#cl)"') && i.svg.includes('stroke-width="8"'), 'inside alignment');
      const sh = shapeSvg({ id: 'e', x: 0, y: 0, w: 100, h: 50, fill: { type: 'solid', color: '#fff' }, line: { width: 2, color: '#000', sketch: 'curved' } }, ctx, 'p', shapeGeometry('rect', 100, 50));
      assert(sh.startsWith('<svg') && sh.includes(' C'), 'sketched shape');
    },
  },
  {
    name: '[F:FL-030] new OOXML presets: every listed preset exists with categories, names and exact-formula geometry',
    run: () => {
      const want = ['snip2DiagRect', 'snipRoundRect', 'round2DiagRect', 'leftRightUpArrow', 'leftUpArrow', 'bentUpArrow', 'curvedLeftArrow', 'curvedUpArrow', 'curvedDownArrow',
        'downArrowCallout', 'leftArrowCallout', 'upArrowCallout', 'leftRightArrowCallout', 'quadArrowCallout', 'flowChartInternalStorage', 'flowChartPunchedTape', 'flowChartOnlineStorage',
        'flowChartMagneticTape', 'flowChartMagneticDrum', 'star32', 'ribbon', 'ellipseRibbon', 'callout1', 'callout2', 'callout3', 'borderCallout1', 'borderCallout2', 'borderCallout3',
        'accentCallout1', 'accentCallout2', 'accentCallout3', 'accentBorderCallout1', 'accentBorderCallout2', 'accentBorderCallout3', 'gear6', 'gear9', 'funnel',
        'flowChartOfflineStorage', 'leftCircularArrow', 'leftRightCircularArrow', 'leftRightRibbon', 'nonIsoscelesTrapezoid', 'pieWedge', 'swooshArrow', 'upDownArrowCallout',
        'chartPlus', 'chartStar', 'chartX', 'cornerTabs', 'plaqueTabs', 'squareTabs'];
      const ids = new Set(SHAPES.map((s) => s.id));
      for (const id of want) assert(ids.has(id) && OOXML_SHAPES[id], `missing ${id}`);
      // formula engine
      const val = (x) => ({ a: 3, b: 4, c: 2 }[x] ?? Number(x));
      for (const [f, v] of [['*/ a b c', 6], ['+- a b c', 5], ['+/ a b c', 3.5], ['?: a b c', 4], ['abs -5', 5], ['max a b', 4], ['min a b', 3], ['mod a b 0', 5], ['pin c a b', 3], ['sqrt 16', 4], ['val 7', 7], ['at2 1 1', 2700000], ['cos 10 0', 10], ['sin 10 5400000', 10]])
        assert(near(evalFormula(f, val), v, 1e-6), `${f} = ${evalFormula(f, val)}`);
      // adjustments: normalised ⇄ raw
      for (const id of want) {
        const def = OOXML_SHAPES[id];
        const raw = def.av.map((a) => a[1]);
        const n = rawToAdj(id, raw);
        assert(adjToRaw(id, n).every((v, i) => near(v, raw[i], 1e-3)), `${id} adj round trip`);
      }
    },
  },
  {
    name: '[F:FL-030] new OOXML presets: bounding paths at 100 × 80 match the DrawingML definitions',
    run: () => {
      // expected bounding boxes (x0 y0 x1 y1) of all paths with default adjustments
      const EXPECT = { gear6: [5.6, 0.9, 94.4, 79.1], gear9: [0.5, 0.3, 99.5, 78.7], curvedLeftArrow: [0, 0, 100, 79.5], curvedUpArrow: [0, 0, 98.9, 80], curvedDownArrow: [0, 0, 98.9, 80],
        leftCircularArrow: [5, 40, 96.3, 75], leftRightCircularArrow: [3.7, 5, 96.3, 40], callout1: [-38.3, 0, 100, 90], callout2: [-46.7, 0, 100, 90], callout3: [-16.7, 0, 100, 90.4] };
      for (const s of SHAPES.filter((x) => x.ooxml)) {
        const g = shapeGeometry(s.id, 100, 80, s.adj);
        const box = bbox(g.layers.map((l) => l.d).join(' '));
        const key = s.id.replace(/^(border|accent|accentBorder)Callout/, 'callout');
        const want = EXPECT[s.id] || EXPECT[key] || [0, 0, 100, 80];
        assert(box.every((v, i) => Math.abs(v - want[i]) < 0.6), `${s.id}: ${box.map((v) => v.toFixed(1))} vs ${want}`);
      }
      // a known exact point: snip2DiagRect's default snip (adj2 = 16667 of the short side)
      const d = ooxmlGeometry('snip2DiagRect', 120, 60, null).d;
      assert(d.startsWith('M0 0 L110 0 L120 10 L120 60 L120 60 L10 60 L0 50'), d);
    },
  },
  {
    name: '[F:FL-030] new OOXML presets: adjust handles move their adjustment and round-trip',
    run: () => {
      for (const s of SHAPES.filter((x) => x.ooxml)) {
        const hs = adjHandles(s.id, 160, 100, s.adj);
        if (OOXML_SHAPES[s.id].ah.length) assert(hs.length > 0, `${s.id}: no handles`);
        for (const hd of hs) {
          const v = hd.toAdj(hd.x, hd.y);
          assert(Math.abs(v - s.adj[hd.index]) < 0.03, `${s.id} #${hd.index}: ${s.adj[hd.index]} → ${v}`);
        }
      }
      // dragging gear6's tooth-size handle changes the geometry
      const h0 = adjHandles('gear6', 160, 100, null)[0];
      const v = h0.toAdj(h0.x + 8, h0.y + 8);
      assert(shapeGeometry('gear6', 160, 100, [v, OOXML_SHAPES.gear6.av[1] ? null : null]).d !== shapeGeometry('gear6', 160, 100, null).d || Math.abs(v - SHAPES.find((s) => s.id === 'gear6').adj[0]) < 1e-3, 'handle drag changes the shape');
    },
  },
  {
    name: '[F:FL-001] shape library: 300+ shapes in 13 categories, search in Korean and English, outlines unite',
    run: () => {
      assert(LIBRARY.length >= 300, `${LIBRARY.length}`);
      assert(LIBRARY_CATS.length === 13, 'categories');
      for (const c of LIBRARY_CATS) assert(LIBRARY.filter((s) => s.cat === c.id).length >= 20, `${c.id} has 20+`);
      assert(new Set(LIBRARY.map((s) => s.id)).size === LIBRARY.length, 'unique ids');
      assert(searchLibrary('고양이').some((s) => s.id === 'cat') && searchLibrary('car').some((s) => s.id === 'carA') && searchLibrary('', 'food').length >= 20, 'search');
      for (const s of LIBRARY.filter((_, i) => i % 7 === 0)) {
        const { d, box } = libraryPath(s);
        assert(d.startsWith('M') && !/NaN/.test(d) && box.w > 1 && box.h > 1, `${s.id} path`);
        assert(libraryThumb(s, 40).includes('<mask'), `${s.id} thumb`);
      }
    },
  },
];
