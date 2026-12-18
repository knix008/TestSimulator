import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepEq, eq, ok } from '../assert.js';
import { archiveStem, createOptions, dayStart, looksLikeArchive, validateCreate } from '../../src/lib/format.js';
import { listingReport, REPORT_KINDS } from '../../src/lib/report.js';
import { DEFAULT_SETTINGS, toggleFavorite } from '../../src/lib/settings.js';
import { cleanSetup, geometryOf, packBlocks, pagesToPrint, printJob } from '../../src/lib/printLayout.js';
import { ANIMATIONS, bgIntervalSeconds, otherBackground } from '../../src/lib/background.js';
import { mergeStrings } from '../../src/i18n-more.js';
import { resources } from '../../src/i18n.js';

export const title = 'Commands of 1.0.2: filters, reports, menus';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const flat = (obj, prefix = '', out = {}) => {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') flat(v, `${prefix}${k}.`, out);
    else out[`${prefix}${k}`] = v;
  }
  return out;
};
const ko = flat(resources.ko.translation);
const en = flat(resources.en.translation);

const form = (p) => ({
  format: 'zip', sources: [{ path: '/a', isDir: true }], output: '/o/a.zip', password: '', confirm: '', split: 'none', splitText: '100', splitUnit: 'MB', level: 5, zipStyle: 'span', ...p,
});

const INFO = {
  path: '/x/a b.zip',
  format: 'zip',
  packedSize: 30,
  entries: [
    { path: 'docs', isDir: true, size: null, packed: null, mtime: null, crc: null, method: '', encrypted: false },
    { path: 'docs/r,1.txt', isDir: false, size: 100, packed: 20, mtime: 1766000000, crc: 0xcbf43926, method: 'Deflate', encrypted: false },
    { path: 'x<y>.bin', isDir: false, size: 10, packed: 10, mtime: 1766000000, crc: 1, method: 'Store', encrypted: true },
  ],
};
const LABELS = {
  title: 'Contents of a b.zip', path: 'Location', format: 'Format', files: 'Files', folders: 'Folders', size: 'Size', packed: 'Packed', name: 'Name',
  modified: 'Modified', method: 'Method', crc: 'CRC', ratio: 'Ratio', encrypted: 'Encrypted', yes: 'Yes', no: 'No',
};

export default async function (test) {
  await test('read-only formats of other programs open', () => {
    for (const n of ['a.lzma', 'a.tlz', 'a.Z', 'a.taz', 'a.cpio', 'a.deb', 'a.rpm', 'a.lzh', 'a.lha', 'a.arj']) ok(looksLikeArchive(n), n);
    // A static library is an ar archive, but not one to guess at.
    ok(!looksLikeArchive('libfoo.a'), 'libfoo.a');
    eq(archiveStem('setup.lzh'), 'setup');
    eq(archiveStem('pkg.rpm'), 'pkg');
  });

  await test('dates: start of the day, local time', () => {
    const t = dayStart('2026-12-18');
    eq(new Date(t * 1000).getDate(), 18);
    eq(new Date(t * 1000).getHours(), 0);
    eq(dayStart(''), null);
    eq(dayStart('18.12.2026'), null);
  });

  await test('create: include, path mode and dates reach the engine', () => {
    const o = createOptions(form({ include: '*.docx; *.xlsx\n*.pdf', pathMode: 'none', newerThan: '2026-01-01', olderThan: '2026-01-31' }));
    deepEq(o.include, ['*.docx', '*.xlsx', '*.pdf']);
    eq(o.pathMode, 'none');
    eq(o.newerThan, dayStart('2026-01-01'));
    // "To" the 31st includes all of the 31st.
    eq(o.olderThan, dayStart('2026-01-31') + 86400);
    const plain = createOptions(form({ pathMode: 'relative' }));
    eq(plain.include, undefined);
    eq(plain.pathMode, undefined);
    eq(plain.newerThan, undefined);
  });

  await test('create: a date range the wrong way round is refused', () => {
    eq(validateCreate(form({ newerThan: '2026-02-01', olderThan: '2026-01-01' })), 'create.errDates');
    eq(validateCreate(form({ newerThan: '2026-01-01', olderThan: '2026-02-01' })), null);
  });

  await test('report: CSV quotes what needs it and starts with a BOM', () => {
    const csv = listingReport(INFO, 'csv', LABELS);
    ok(csv.startsWith('\uFEFFName,Size,Packed'), csv.slice(0, 40));
    ok(csv.includes('"docs/r,1.txt",100,20,20%'), csv);
    ok(csv.includes('CBF43926'), 'CRC in hexadecimal');
    ok(csv.includes('docs/,'), 'folders end in /');
    eq(csv.split('\r\n').filter(Boolean).length, 4);
  });

  await test('report: HTML escapes names, text lines up', () => {
    const html = listingReport(INFO, 'html', LABELS);
    ok(html.startsWith('<!DOCTYPE html>'));
    ok(html.includes('x&lt;y&gt;.bin') && !html.includes('x<y>.bin'), 'escaped');
    ok(html.includes('<title>Contents of a b.zip</title>'));
    const txt = listingReport(INFO, 'txt', LABELS);
    const lines = txt.split('\r\n');
    eq(lines[0], 'Contents of a b.zip');
    ok(lines.includes('Files: 2'), 'facts');
    const head = lines.findIndex((l) => l.startsWith('Name'));
    ok(/^-+ +-+/.test(lines[head + 1]), 'a rule under the heading');
    eq(lines[head + 2].indexOf('docs/'), 0);
    eq(REPORT_KINDS.join(), 'html,txt,csv');
  });

  await test('favorites: the same call adds and removes', () => {
    let list = [];
    list = toggleFavorite(list, 'C:/a');
    list = toggleFavorite(list, 'C:/b.zip');
    deepEq(list, ['C:/a', 'C:/b.zip']);
    deepEq(toggleFavorite(list, 'C:/a'), ['C:/b.zip']);
    deepEq(toggleFavorite(undefined, 'C:/a'), ['C:/a']);
  });

  await test('translations: added tables merge, they do not replace', () => {
    const base = { a: { x: 1, y: 2 }, b: 'b' };
    mergeStrings(base, { a: { y: 3, z: 4 }, c: 'c' });
    deepEq(base, { a: { x: 1, y: 3, z: 4 }, b: 'b', c: 'c' });
    // The older keys of a table that 1.0.2 adds to are still there.
    ok('create.title' in ko && 'create.include' in ko, 'create');
    ok('extract.title' in en && 'extract.dropRoot' in en, 'extract');
  });

  await test('menu bar: every menu and shortcut has its name in both languages', () => {
    for (const m of ['start', 'file', 'edit', 'view', 'commands', 'tools', 'help']) ok(ko[`menubar.${m}`] && en[`menubar.${m}`], m);
    const text = fs.readFileSync(path.join(root, 'src/components/dialogs/MoreDialogs.jsx'), 'utf8');
    const ids = [...text.matchAll(/\['[^']+', '([a-zA-Z]+)'\]/g)].map((m) => m[1]);
    ok(ids.length >= 15, `${ids.length} shortcuts`);
    for (const id of ids) ok(ko[`keys.${id}`] && en[`keys.${id}`], id);
  });

  await test('menus: no icon twice in one menu', () => {
    const text = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
    const start = text.indexOf('const MENUS = {');
    const end = text.indexOf('const MENU_BAR = [', start);
    ok(start > 0 && end > start, 'the menu table');
    const body = text.slice(start, end);
    for (const block of body.split(/\n {4}[a-z]+: \[\n/).slice(1)) {
      const icons = [...block.matchAll(/icon: (Icon\w+)/g)].map((m) => m[1]);
      const twice = icons.filter((x, i) => icons.indexOf(x) !== i);
      eq(twice.join(), '', `repeated in a menu: ${twice.join()}`);
    }
  });
  await test('start background: a different one at random, and a sensible interval', () => {
    for (const current of ANIMATIONS) {
      for (const r of [0, 0.25, 0.5, 0.999999]) {
        const next = otherBackground(current, () => r);
        ok(ANIMATIONS.includes(next), `${next} is a background`);
        ok(next !== current, 'never the same one');
      }
    }
    const seen = new Set();
    for (let i = 0; i < 19; i += 1) seen.add(otherBackground('zipper', () => i / 19));
    eq(seen.size, 19, 'every other one can come');
    eq(bgIntervalSeconds('60'), 60);
    eq(bgIntervalSeconds('1'), 5, 'not too often');
    eq(bgIntervalSeconds('99999'), 3600, 'at least once an hour');
    eq(bgIntervalSeconds('abc'), 60, 'nonsense: a minute');
    eq(bgIntervalSeconds(''), 60);
    eq(DEFAULT_SETTINGS.startBgRandom, false, 'off at first');
    eq(DEFAULT_SETTINGS.startBgAuto, false, 'off at first');
    eq(DEFAULT_SETTINGS.startBgInterval, '60');
  });
  await test('print: paper, margins and scale in millimetres; pages packed without cutting a block', () => {
    const a4 = geometryOf({});
    eq(a4.width, 210);
    eq(a4.height, 297);
    eq(a4.text.width, 180, 'normal margins of 15 mm');
    const land = geometryOf({ orientation: 'landscape', paper: 'Letter' });
    eq(land.width, 279.4, 'landscape turns the paper');
    const custom = geometryOf({ marginPreset: 'custom', margins: { top: 10, right: 5, bottom: 10, left: 5 }, scale: 50 });
    eq(custom.text.width, 200);
    eq(custom.inner.width, 400, 'at half size the text area holds twice as much');
    eq(cleanSetup({ scale: 9999, copies: 0, paper: 'nonsense', marginPreset: 'custom', margins: { top: -4 } }).scale, 200);
    eq(cleanSetup({ copies: 0 }).copies, 1);
    eq(cleanSetup({ paper: 'nonsense' }).paper, 'A4');
    eq(cleanSetup({ marginPreset: 'custom', margins: { top: -4, right: 99, bottom: 'x', left: 3 } }).margins.top, 0);
    eq(cleanSetup({ marginPreset: 'custom', margins: { top: -4, right: 99, bottom: 'x', left: 3 } }).margins.right, 50);
    // Blocks fill pages in order; one that does not fit goes to the next page whole.
    deepEq(packBlocks([{ h: 40 }, { h: 40 }, { h: 40 }], 100), [[{ block: 0 }, { block: 1 }], [{ block: 2 }]]);
    // A heading never ends a page.
    deepEq(packBlocks([{ h: 70 }, { h: 10, keepWithNext: true }, { h: 30 }], 100), [[{ block: 0 }], [{ block: 1 }, { block: 2 }]]);
    // A long table continues on the next page.
    const table = packBlocks([{ h: 20 }, { h: 260, head: 10, rows: Array(25).fill(10) }], 100);
    ok(table.length >= 3, `${table.length} pages`);
    const pieces = table.flat().filter((p) => p.rows);
    eq(pieces[0].rows[0], 0, 'from the first row');
    eq(pieces.at(-1).rows[1], 25, 'to the last');
    for (let i = 1; i < pieces.length; i += 1) eq(pieces[i].rows[0], pieces[i - 1].rows[1], 'no row lost or twice');
    // Which pages print.
    deepEq(pagesToPrint({}, 3), [1, 2, 3]);
    deepEq(pagesToPrint({ range: 'custom', from: 2, to: 9 }, 4), [2, 3, 4]);
    deepEq(pagesToPrint({ range: 'custom', from: 3, to: 1 }, 4), [3]);
    deepEq(pagesToPrint({}, 0), []);
    // What the printer is told.
    deepEq(printJob({ printer: 'Gone', copies: 2, paper: 'A3' }, ['Office']), { printer: '', copies: 2, widthMm: 297, heightMm: 420 });
    eq(printJob({ printer: 'Office' }, ['Office']).printer, 'Office');
  });
}
