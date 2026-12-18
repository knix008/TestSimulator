import { deepEq, eq, ok } from '../assert.js';
import {
  archiveStem, createOptions, errorKey, fileExtension, fileIconFor, FORMAT_NAMES, FORMATS, formatDate, formatSize, looksLikeArchive, parseSize, ratioText,
  splitBytes, SPLIT_PRESETS, suggestName, validateCreate, withFormatExt, deleteSourcesProblem } from '../../src/lib/format.js';

import { SIZE_STEP, stepValue } from '../../src/components/Stepper.jsx';
import { defaultLayout, fitLayout, GAP, LAYOUT_VERSION, MIN_H, MIN_W, movedBy, resizedBy, settleMove, settleResize } from '../../src/lib/startLayout.js';

export const title = 'Sizes, names and option rules';

const form = (p) => ({
  format: 'zip', sources: [{ path: '/a', isDir: false }], output: '/o/a.zip', password: '', confirm: '', split: 'none', splitText: '100', splitUnit: 'MB', level: 5, zipStyle: 'span', ...p,
});

export default async function (test) {
  await test('parseSize: units and decimals', () => {
    eq(parseSize('100', 'MB'), 104857600);
    eq(parseSize('1', 'KB'), 1024);
    eq(parseSize('1.5 GB'), 1610612736);
    eq(parseSize('700m'), 734003200);
    eq(parseSize('4,092 MB'), 4290772992);
    eq(parseSize('512 b'), 512);
    eq(parseSize('2gib'), 2147483648);
    eq(parseSize('10', 'B'), 10);
  });
  await test('parseSize: invalid values give null', () => {
    for (const bad of ['', 'abc', '-5', '0', '1.2.3', '5 XB', null, undefined]) eq(parseSize(bad), null, String(bad));
  });
  await test('formatSize', () => {
    eq(formatSize(0), '0 B');
    eq(formatSize(1023), '1023 B');
    eq(formatSize(1024), '1.00 KB');
    eq(formatSize(1536), '1.50 KB');
    eq(formatSize(1048576), '1.00 MB');
    eq(formatSize(5 * 1024 ** 3), '5.00 GB');
    eq(formatSize(null), '—');
  });
  await test('formatDate, ratioText', () => {
    ok(/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(formatDate(1600000000)));
    eq(formatDate(null), '');
    eq(ratioText(100, 25), '25%');
    eq(ratioText(0, 0), '');
    eq(ratioText(100, null), '');
  });
  await test('split presets: media capacities are exact', () => {
    const p = Object.fromEntries(SPLIT_PRESETS.map((x) => [x.id, x.bytes]));
    eq(p['1.44mb'], 1457664);
    eq(p['650mb'], 681574400);
    eq(p['700mb'], 734003200);
    eq(p['4092mb'], 4290772992, 'FAT32 limit');
    eq(p.dvd, 4700372992);
    eq(p['dvd-dl'], 8543666176);
    eq(p.bd, 25025314816);
    eq(new Set(SPLIT_PRESETS.map((x) => x.id)).size, SPLIT_PRESETS.length);
  });
  await test('archiveStem: same name from any part', () => {
    eq(archiveStem('report.zip'), 'report');
    eq(archiveStem('a.tar.gz'), 'a');
    eq(archiveStem('a.tgz'), 'a');
    eq(archiveStem('set.7z.003'), 'set');
    eq(archiveStem('x.part02.rar'), 'x');
    eq(archiveStem('x.z03'), 'x');
    eq(archiveStem('x.r00'), 'x');
    eq(archiveStem('noext'), 'noext');
  });
  await test('withFormatExt: the extension follows the format', () => {
    eq(withFormatExt('C:\\a b\\x.zip', '7z'), 'C:\\a b\\x.7z');
    eq(withFormatExt('/o/x.7z', 'tar.gz'), '/o/x.tar.gz');
    eq(withFormatExt('/o/x.tar.gz', 'zip'), '/o/x.zip');
    eq(withFormatExt('/o/x.zip', 'zip', true, true), '/o/x.exe');
    eq(withFormatExt('/o/x.exe', 'zip', false), '/o/x.zip');
    eq(withFormatExt('/o/x.zip', 'zip', true, false), '/o/x');
  });
  await test('looksLikeArchive, fileExtension, suggestName', () => {
    for (const n of ['a.zip', 'a.7z', 'a.RAR', 'a.tar.gz', 'a.tgz', 'a.z01', 'a.r00', 'a.001', 'a.iso', 'a.cab', 'a.zst']) ok(looksLikeArchive(n), n);
    for (const n of ['a.txt', 'a.exe', 'a.docx', 'noext']) ok(!looksLikeArchive(n), n);
    eq(fileExtension('A.TAR.GZ'), 'tar.gz');
    eq(fileExtension('.hidden'), '');
    eq(suggestName(['photo.png']), 'photo');
    eq(suggestName(['folder']), 'folder');
    eq(suggestName(['a', 'b']), 'archive');
  });
  await test('fileIconFor: icon name per format', () => {
    const cases = { 'a.zip': 'zip', 'a.z01': 'zip', 'a.7z': '7z', 'a.rar': 'rar', 'a.r00': 'rar', 'a.tar': 'tar', 'a.gz': 'gz', 'a.tgz': 'gz', 'a.bz2': 'bz2', 'a.xz': 'xz', 'a.zst': 'zst', 'a.cab': 'cab', 'a.iso': 'iso', 'a.7z.001': 'part' };
    for (const [n, want] of Object.entries(cases)) eq(fileIconFor(n), want, n);
    eq(fileIconFor('a.txt'), null);
    eq(fileIconFor('noext'), null);
  });
  await test('validateCreate: reports problems, null when fine', () => {
    eq(validateCreate(form()), null);
    eq(validateCreate(form({ format: 'nope' })), 'create.errFormat');
    eq(validateCreate(form({ sources: [] })), 'create.errNoSources');
    eq(validateCreate(form({ output: '  ' })), 'create.errNoOutput');
    eq(validateCreate(form({ password: 'a', confirm: 'b' })), 'create.errPasswordMatch');
    eq(validateCreate(form({ password: 'a', confirm: 'a' })), null);
    eq(validateCreate(form({ format: 'gz', sources: [{ path: '/a', isDir: true }] })), 'create.errSingle');
    eq(validateCreate(form({ format: 'gz', sources: [{ path: '/a' }, { path: '/b' }] })), 'create.errSingle');
    eq(validateCreate(form({ format: 'gz' })), null);
    eq(validateCreate(form({ split: 'custom', splitText: 'x' })), 'create.errSplitSize');
    eq(validateCreate(form({ split: 'custom', splitText: '10', splitUnit: 'KB' })), 'create.errZipSplitMin');
    eq(validateCreate(form({ split: 'custom', splitText: '10', splitUnit: 'KB', zipStyle: 'numbered' })), null);
    eq(validateCreate(form({ format: '7z', split: 'custom', splitText: '100', splitUnit: 'B' })), 'create.errSplitMin');
    eq(validateCreate(form({ sfx: true, split: '10mb' })), 'create.errSfxSplit');
    eq(validateCreate(form({ convert: true, sources: [] })), null);
  });
  await test('splitBytes', () => {
    eq(splitBytes(form()), null);
    eq(splitBytes(form({ split: '100mb' })), 104857600);
    eq(splitBytes(form({ split: 'custom', splitText: '1.5', splitUnit: 'GB' })), 1610612736);
  });
  await test('createOptions: only options the format has reach the engine', () => {
    let o = createOptions(form({ method: 'lzma', password: 'p', confirm: 'p', cipher: 'aes128', split: '10mb', comment: 'c', solid: true, encryptNames: true }));
    eq(o.method, 'lzma');
    eq(o.encryption, 'aes128');
    eq(o.volumeSize, 10485760);
    eq(o.zipSplitStyle, 'span');
    eq(o.comment, 'c');
    eq(o.solid, undefined, 'ZIP has no solid mode');
    eq(o.encryptNames, undefined, 'ZIP cannot hide names');
    o = createOptions(form({ format: '7z', password: 'p', confirm: 'p', solid: true, encryptNames: true, comment: 'c', recovery: 5 }));
    eq(o.solid, true);
    eq(o.encryptNames, true);
    eq(o.encryption, undefined);
    eq(o.comment, undefined, '7z has no comment');
    eq(o.recoveryPercent, undefined);
    o = createOptions(form({ format: 'rar', recovery: '5', rarVersion: 'rar4' }));
    eq(o.recoveryPercent, 5);
    eq(o.rarVersion, 'rar4');
    eq(o.method, undefined);
    o = createOptions(form({ format: 'tar', password: 'x', confirm: 'x', level: 9 }));
    eq(o.password, undefined, 'tar has no password');
    eq(o.level, 6, 'tar has no level');
    deepEq(createOptions(form({ exclude: '*.tmp; node_modules\n*.log' })).exclude, ['*.tmp', 'node_modules', '*.log']);
    eq(createOptions(form({ sfx: true })).sfx, true);
    eq(createOptions(form({ format: '7z', sfx: true })).sfx, undefined);
  });
  await test('stepper: lands on multiples of its step, stays in range', () => {
    eq(stepValue('100', 1, 10), 110);
    eq(stepValue('100', -1, 10), 90);
    eq(stepValue('105', 1, 10), 110);
    eq(stepValue('105', -1, 10), 100);
    eq(stepValue('10', -1, 10, 1), 1, 'floor');
    eq(stepValue('1', 1, 10, 1), 10, 'from the floor to the first step');
    eq(stepValue('300', 1, 10, 0, 300), 300, 'ceiling');
    eq(stepValue('abc', 1, 5, 0), 5, 'text starts from the floor');
    eq(SIZE_STEP.MB, 10, 'ten megabytes at a time');
  });

  await test('originals may go only when everything in them is in the archive, and the archive is not in them', () => {
    const form = (p) => ({ output: 'C:/out/a.zip', exclude: '', sources: [{ path: 'C:/src/f.txt' }], ...p });
    eq(deleteSourcesProblem(form()), null);
    eq(deleteSourcesProblem(form({ exclude: '*.tmp' })), 'create.deleteNoExclude');
    eq(deleteSourcesProblem(form({ sources: [{ path: 'C:\\OUT' }] })), 'create.deleteInside', 'folder holding the archive, any case and slash');
    eq(deleteSourcesProblem(form({ sources: [{ path: 'C:/out/a.zip' }] })), 'create.deleteInside', 'the archive itself');
    eq(deleteSourcesProblem(form({ sources: [{ path: 'C:/ou' }] })), null, 'a name that only begins alike');
  });
  await test('start cards: the background card is only as tall as its contents by default', () => {
    const l = defaultLayout(900, 800, 240, 260);
    eq(l.main.h, 240);
    eq(l.background.h, 260, 'its contents, not the rest of the board');
    eq(l.background.y, 240 + GAP);
    eq(defaultLayout(900, 500, 240, 400).background.h, 500 - 240 - GAP, 'too tall for the board: what is left');
    eq(defaultLayout(900, 800, 240, 20).background.h, MIN_H, 'never below the smallest card');
    eq(defaultLayout(900, 800, 240).background.h, 800 - 240 - GAP, 'not measured yet: the rest');
  });
  await test('start cards: two wide cards by default, kept on the board, never left overlapping', () => {
    const d = defaultLayout(1000, 600);
    eq(d.main.x, 0);
    eq(d.main.y, 0);
    eq(d.main.w, 1000, 'full width');
    eq(d.background.w, 1000, 'full width');
    eq(d.background.y, d.main.h + GAP, 'the background under the main card');
    eq(d.background.y + d.background.h, 600, 'filling the board');
    ok(d.main.h < d.background.h, 'the main card short');
    eq(defaultLayout(1000, 200).main.h, MIN_H, 'never too small');
    eq(fitLayout({ main: { x: 'a' } }, 800, 400).main.w, defaultLayout(800, 400).main.w, 'nonsense is ignored');
    eq(fitLayout({ main: { x: 0, y: 0, w: 400, h: 300 }, background: { x: 412, y: 0, w: 588, h: 300 } }, 1000, 600).main.w, 1000, 'a layout saved for the old default is set aside');
    const v = (l) => ({ ...l, v: LAYOUT_VERSION });
    eq(fitLayout(v(d), 1000, 600).main.h, d.main.h, 'a saved one is kept');
    // Stacked: resizing the top one pushes the other, the order stays, the width does not change.
    const shorter = settleResize({ ...d, main: resizedBy(d.main, -200, -40) }, 'main', 1000);
    eq(shorter.main.w, 1000);
    eq(shorter.main.h % 8, 0, 'lands on the grid');
    ok(shorter.main.h < d.main.h);
    eq(shorter.background.y, shorter.main.h + GAP);
    eq(resizedBy(d.main, -5000, -5000).w, MIN_W);
    eq(resizedBy(d.main, -5000, -5000).h, MIN_H);
    // Moved a little: back in place.
    const same = settleMove({ ...d, main: movedBy(d.main, 3, 5) }, 'main', 1000);
    eq(same.main.x, 0);
    eq(same.main.y, 0);
    // Moved below the other: they change places.
    const below = settleMove({ ...d, main: movedBy(d.main, 0, d.background.y + d.background.h / 2 + 20) }, 'main', 1000);
    eq(below.background.y, 0);
    eq(below.main.y, d.background.h + GAP);
    eq(below.main.w, 1000);
    // Moved beside the other's middle: side by side, each at about half, with no hole.
    const beside = settleMove({ ...d, main: movedBy(d.main, 300, d.background.y + d.background.h / 2 - d.main.h / 2) }, 'main', 1000);
    eq(beside.main.y, 0);
    eq(beside.background.y, 0);
    ok(beside.main.w < 1000 && beside.background.w < 1000, 'each at about half');
    eq(Math.min(beside.main.x, beside.background.x), 0);
    eq(beside.main.w + GAP + beside.background.w, 1000);
    // Side by side: resizing one, the other takes what is left.
    const narrower = settleResize({ ...beside, main: resizedBy(beside.main, -100, 0) }, 'main', 1000);
    eq(narrower.main.w + GAP + narrower.background.w, 1000);
    eq(settleResize({ ...beside, main: { ...beside.main, w: 5000 } }, 'main', 1000).background.w, MIN_W, 'it never takes all the room');
    // A narrower window keeps them arranged, stacked when there is no room.
    const shrunk = fitLayout(v(narrower), 700, 400);
    eq(Math.max(shrunk.main.x + shrunk.main.w, shrunk.background.x + shrunk.background.w), 700);
    eq(fitLayout(v(narrower), 500, 400).background.y !== fitLayout(v(narrower), 500, 400).main.y, true, 'stacked when there is no room');
  });

  await test('errorKey: engine errors to messages', () => {
    eq(errorKey('corrupt', 'x'), 'error.corrupt');
    eq(errorKey('invalid', 'single_file_only'), 'error.single_file_only');
    eq(errorKey('unsupported', 'volumes_read_only'), 'error.volumes_read_only');
    eq(errorKey('unsupported', 'other'), 'error.unsupported');
    eq(errorKey('invalid', 'appimage_many_programs: a, b'), 'error.appimage_many_programs');
    eq(errorKey('io', 'C:/appimage_x'), 'error.io');
  });
  await test('AppImage: its own choices go out, and a program is asked for', () => {
    const form = { format: 'appimage', method: 'zstd', level: 5, sources: [{ path: '/a/app', isDir: true }], output: withFormatExt('/a/app.zip', 'appimage'), split: 'none', rootFolder: 'x', pathMode: 'none', appProgram: 'usr/bin/b', appName: ' B ', appIcon: '', appArch: '' };
    eq(form.output, '/a/app.AppImage');
    const o = createOptions(form);
    eq(JSON.stringify(o.appImage), '{"program":"usr/bin/b","name":"B"}');
    ok(!('rootFolder' in o) && !('pathMode' in o), 'the layout is fixed');
    ok(!('appImage' in createOptions({ ...form, format: 'zip', method: 'deflate' })), 'not for other formats');
    const found = (c) => validateCreate({ ...form, appProgram: '', appCheck: { appRun: false, programs: [], program: null, ...c } });
    eq(found({}), 'create.errNoProgram');
    eq(found({ programs: ['a', 'b'] }), 'create.errChooseProgram');
    eq(found({ programs: ['a', 'b'], program: 'a' }), null);
    eq(found({ appRun: true }), null);
  });
  await test('format table: ZIP, 7z, RAR encrypt; all split', () => {
    for (const f of ['zip', '7z', 'rar']) ok(FORMATS[f].password, f);
    for (const f of FORMAT_NAMES) ok(FORMATS[f].split, `${f} splits`);
    eq(FORMAT_NAMES.length, 14);
    ok(FORMATS.zip.methods.includes('ppmd'), 'ZIP offers PPMd');
    ok(FORMATS.lzma.single, '.lzma holds one file');
  });
}
