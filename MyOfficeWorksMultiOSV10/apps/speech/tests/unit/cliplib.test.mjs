// Unit tests for the 'cliplib' package: the image library catalogue (counts, ids, names in both
// languages, well-formed self-contained SVG), the full-row grid rule, search, editable-shape
// paths, and the strings / icons the dock needs.
import { categories, allItems, itemById, search, columnsFor, layoutRow, COLUMN_STEPS, ROW_UNIT, MIN_TILE } from '../../src/js/imglib/catalog.js';
import { scalePath, shade, heartD, starPts } from '../../src/js/imglib/kit.js';
import { GLYPHS } from '../../src/js/imglib/decor.js';
import { STRINGS } from '../../src/js/core/strings.js';
import CL from '../../src/js/core/strings/cliplib.js';
import { ICONS } from '../../src/js/editor/uiIcons.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

const ELEMENTS = new Set(['svg', 'defs', 'g', 'path', 'circle', 'ellipse', 'rect', 'polygon', 'line', 'text', 'linearGradient', 'radialGradient', 'stop', 'clipPath']);
/** A small XML well-formedness check for the generated SVG: balanced tags, known elements,
 *  quoted attributes, no attribute twice, ids unique, every url(#id) defined. Returns problems. */
export function checkSvg(src) {
  const bad = [];
  const ids = new Set(), refs = new Set();
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  let m, root = 0, pos = 0;
  while ((m = re.exec(src))) {
    if (m.index !== pos) bad.push(`junk at ${pos}`);
    pos = re.lastIndex;
    if (m[6]) { bad.push(`stray < at ${m.index}`); continue; }
    if (m[5] !== undefined) { if (!stack.length && m[5].trim()) bad.push('text outside the root'); if (stack.at(-1) !== 'text' && m[5].trim()) bad.push(`text in <${stack.at(-1)}>`); continue; }
    const [, close, name, attrText, self] = m;
    if (!ELEMENTS.has(name)) bad.push(`unknown element <${name}>`);
    if (close) { if (stack.pop() !== name) bad.push(`</${name}> does not close`); continue; }
    if (!stack.length) root++;
    const seen = new Set();
    for (const a of attrText.matchAll(/([\w:-]+)="([^"]*)"/g)) {
      if (seen.has(a[1])) bad.push(`<${name}> has ${a[1]} twice`);
      seen.add(a[1]);
      if (/NaN|undefined|Infinity|null|\[object/.test(a[2])) bad.push(`<${name} ${a[1]}="${a[2].slice(0, 40)}">`);
      if (a[1] === 'id') { if (ids.has(a[2])) bad.push(`id ${a[2]} twice`); ids.add(a[2]); }
      for (const r of a[2].matchAll(/url\(#([^)]+)\)/g)) refs.add(r[1]);
      if (/^(href|xlink:href|src)$/.test(a[1])) bad.push(`external reference ${a[1]}`);
    }
    if (!self) stack.push(name);
  }
  if (pos !== src.length) bad.push('unparsed tail');
  if (stack.length) bad.push(`unclosed <${stack.join('><')}>`);
  if (root !== 1) bad.push(`${root} root elements`);
  for (const r of refs) if (!ids.has(r)) bad.push(`url(#${r}) not defined`);
  if (!/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 [\d.]+ [\d.]+" width="\d+" height="\d+">/.test(src)) bad.push('root <svg> needs xmlns, viewBox, width and height');
  return bad;
}

export const tests = [
  { name: 'at least 500 pictures and 100 emoticons (108–120 target), a dozen-plus categories', run: () => {
    const items = allItems();
    assert(items.length >= 500, `total ${items.length}`);
    const emo = categories().find((c) => c.id === 'emoticons');
    assert(emo.count >= 108 && emo.count <= 120, `emoticons ${emo.count}`);
    assert(categories().length >= 20, `categories ${categories().length}`);
    for (const id of ['people', 'office', 'charts', 'nature', 'weather', 'holidays', 'food', 'travel', 'animals', 'science', 'medical', 'sports', 'music', 'badges', 'frames', 'backgrounds', 'arrows', 'dividers', 'stickers', 'icons']) assert(categories().some((c) => c.id === id), `category ${id}`);
  } },
  { name: 'every category count is a multiple of every supported column count (no partial rows)', run: () => {
    assert(COLUMN_STEPS.every((c) => ROW_UNIT % c === 0), 'ROW_UNIT is a multiple of the columns');
    for (const c of categories()) for (const k of COLUMN_STEPS) assert(c.count % k === 0, `${c.id}: ${c.count} items in ${k} columns`);
    assert(allItems().length % 24 === 0, 'all');
  } },
  { name: 'ids are unique; every item has a Korean and an English name and keywords, and a category icon exists', run: () => {
    const seen = new Set();
    for (const it of allItems()) {
      assert(/^[a-z0-9-]+$/.test(it.id), `id ${it.id}`);
      assert(!seen.has(it.id), `duplicate ${it.id}`);
      seen.add(it.id);
      assert(it.ko && it.ko.trim() && it.en && it.en.trim(), `${it.id} names`);
      assert(/^[\x20-\x7e’]+$/.test(it.en), `${it.id} English name "${it.en}"`);
      assert(it.kw && it.kw.split(/\s+/).length >= 2, `${it.id} keywords`);
      assert(['clip', 'bg', 'frame', 'divider'].includes(it.kind), `${it.id} kind ${it.kind}`);
    }
    assert(allItems().filter((x) => /[가-힣]/.test(x.ko)).length > allItems().length * 0.8, 'Korean names are Korean');
    for (const c of categories()) assert(itemById(c.icon)?.cat === c.id, `icon of ${c.id}`);
  } },
  { name: 'every picture is a well-formed, self-contained SVG (balanced tags, no duplicate attributes, ids resolve, no NaN)', run: () => {
    const fails = [];
    for (const it of allItems()) {
      const bad = checkSvg(it.svg);
      if (bad.length) fails.push(`${it.id}: ${bad.slice(0, 3).join('; ')}`);
      const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(it.svg);
      if (!vb || +vb[1] !== it.w || +vb[2] !== it.h) fails.push(`${it.id}: size`);
      if (it.svg.length > 20000) fails.push(`${it.id}: ${it.svg.length} bytes`);
    }
    assert(!fails.length, fails.slice(0, 8).join('\n'));
    assert(checkSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" width="1" height="1"><path d="M0 0" stroke="red" stroke="blue"/></svg>').length, 'the checker catches duplicate attributes');
    assert(checkSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" width="1" height="1"><g><rect/></svg>').length, 'the checker catches unclosed tags');
  } },
  { name: 'backgrounds are 16:9, frames 4:3, dividers wide; everything else square', run: () => {
    for (const it of allItems()) {
      if (it.kind === 'bg') assert(Math.abs(it.w / it.h - 16 / 9) < 0.01, it.id);
      else if (it.kind === 'frame') assert(Math.abs(it.w / it.h - 4 / 3) < 0.01, it.id);
      else if (it.kind === 'divider') assert(it.w / it.h >= 4, it.id);
      else assert(it.w === it.h, it.id);
    }
    assert(allItems().filter((x) => x.kind === 'bg').length === 24 && allItems().filter((x) => x.kind === 'frame').length === 24, 'kinds');
  } },
  { name: 'grid rule: any count in 3/4/6/8 columns fills every row (the partial last row is stretched)', run: () => {
    for (const cols of COLUMN_STEPS) {
      for (let n = 1; n <= 80; n++) {
        const { sub, spans } = layoutRow(n, cols);
        assert(spans.length === n, 'one span per tile');
        let row = 0, rows = 0;
        for (const s of spans) { assert(Number.isInteger(s) && s >= 1, `span ${s}`); row += s; if (row === sub) { row = 0; rows++; } assert(row < sub, `row overflow n=${n} cols=${cols}`); }
        assert(row === 0, `last row not full: n=${n} cols=${cols}`);
        assert(rows === Math.ceil(n / cols), `rows n=${n} cols=${cols}`);
        if (n % cols === 0) assert(sub === cols, 'full rows need no sub-columns');
      }
    }
  } },
  { name: 'columns by width: only 3/4/6/8/12, more with more room, small tiles never under the minimum', run: () => {
    let prev = 0;
    for (let w = 120; w <= 600; w += 5) {
      const c = columnsFor(w);
      assert(COLUMN_STEPS.includes(c), `cols ${c}`);
      assert(c >= prev, 'monotonic');
      if (c > 3) assert((w - 4 * (c - 1)) / c >= MIN_TILE, `tile at ${w}`);
      prev = c;
    }
    assert(columnsFor(214) === 8 && columnsFor(408) === 12, `${columnsFor(214)} ${columnsFor(408)}`);
    assert((214 - 4 * 7) / 8 <= 26, 'tiles stay small (emoticons were far too big — user asked twice)');
  } },
  { name: 'search matches Korean and English names, keywords and category names; all words must match', run: () => {
    const en = search('heart').map((x) => x.id), ko = search('하트').map((x) => x.id);
    assert(en.length >= 10 && ko.length >= 10, `${en.length} ${ko.length}`);
    assert(en.includes('hh-heart-red') && ko.includes('hh-heart-red'), 'red heart');
    assert(search('케이크').some((x) => x.id === 'holidays-cake'), 'Korean name');
    assert(search('christmas tree').some((x) => x.id === 'holidays-xmas-tree'), 'two words');
    assert(search('christmas zzqq').length === 0, 'AND');
    assert(search('weather').length >= 24, 'category keyword');
    assert(search('').length === allItems().length, 'empty query');
    assert(search('2027').some((x) => x.id === 'holidays-ny-2027'), 'new year 2027');
    assert(search('설날').length >= 3 && search('추석').length >= 3, 'Seollal / Chuseok');
  } },
  { name: 'one-colour icons carry a path that scales to the freeform 0..1000 box', run: () => {
    const mono = allItems().filter((x) => x.mono);
    assert(mono.length === 24 && mono.every((x) => x.cat === 'icons'), `mono ${mono.length}`);
    for (const it of mono) {
      assert(/^[MLHVCSQTAZ0-9 .\-]+$/.test(it.mono.d), `${it.id} absolute commands only`);
      const big = scalePath(it.mono.d, 10);
      const nums = big.match(/-?\d*\.?\d+/g).map(Number);
      assert(nums.every((v) => v >= -1 && v <= 1001), `${it.id} inside the box`);
      assert(big.match(/[A-Z]/g).length === it.mono.d.match(/[A-Z]/g).length, `${it.id} same commands`);
    }
    assert(scalePath('M1 2 L3 4 A5 5 0 0 1 6 7Z', 10) === 'M10 20L30 40A50 50 0 0 1 60 70Z', scalePath('M1 2 L3 4 A5 5 0 0 1 6 7Z', 10));
    assert(Object.keys(GLYPHS).length >= 48, 'glyph set');
  } },
  { name: 'kit helpers: colours, hearts and stars', run: () => {
    assert(shade('#808080', -1) === '#000000' && shade('#808080', 1) === '#ffffff', 'shade');
    assert(/^M[\d. ]+C/.test(heartD(0, 0, 10, 10)), 'heart');
    assert(starPts(0, 0, 10, 4, 5).length === 10, 'star');
  } },
  { name: 'strings in both languages, command and icons present', run: () => {
    for (const [k, v] of Object.entries(CL)) { assert(Array.isArray(v) && v.length === 2 && v[0] && v[1], k); assert(STRINGS[k] === v, `${k} merged`); }
    for (const k of ['cl.title', 'cl.navSection', 'cmd.imageLibrary', 'cl.insert', 'cl.insertShape', 'cl.setBg', 'cl.fav', 'cl.unfav', 'cl.copy', 'cl.foldSection', 'cl.unfoldSection']) assert(STRINGS[k], k);
    for (const k of ['imgLib', 'clFold', 'clUnfold', 'clInsert', 'clShape', 'clBackground', 'clFav', 'clUnfav', 'clCopy', 'clAll', 'clRecent', 'clChevron', 'clSearch', 'clClear']) assert(/^<svg[\s\S]*<\/svg>$/.test(ICONS[k] || ''), `icon ${k}`);
  } },
];
