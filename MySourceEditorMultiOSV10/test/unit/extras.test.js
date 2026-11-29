// The modules added for the rest of UltraEdit and Source Insight: file encryption, UltraEdit wordfiles (user
// languages: highlighting tokens, function list), Source Insight project import (SI4 .siproj, SI3 .PR, file lists),
// the git output parsers and the remote URL helpers. No network, no real files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptBytes, encryptBytes, isEncrypted } from '../../src/domain/crypto.js';
import { SAMPLE_WORDFILE, functionList, languageEntry, parseWordfile, streamMode, ueRegex, userLanguageFor } from '../../src/domain/wordfile.js';
import { binaryStrings, commonFolder, fileListText, parseSiProject, resolvePath } from '../../src/project/siproject.js';
import { parseBlame, parseLog, parseStatus } from '../../src/git/git.js';
import { joinRemote, parentRemote, remoteUrl } from '../../src/remote/remote.js';

const enc = (s) => new TextEncoder().encode(s);

test('encryption: AES-256-GCM round trip, the header, a wrong password', async () => {
  const plain = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb, 0x0d, 0x0a, 0x00, 0xff]);
  const sealed = await encryptBytes(plain, '비밀 password', { rounds: 1000 });
  assert.ok(isEncrypted(sealed));
  assert.equal(new TextDecoder().decode(sealed.slice(0, 8)), 'MYSRCENC');
  assert.equal(sealed.length, 8 + 1 + 4 + 16 + 12 + plain.length + 16);
  assert.ok(!isEncrypted(plain));
  assert.deepEqual([...await decryptBytes(sealed, '비밀 password')], [...plain]);
  await assert.rejects(decryptBytes(sealed, 'wrong'), (e) => e.code === 'password');
  // a flipped byte of the ciphertext is refused too (authenticated)
  const damaged = sealed.slice();
  damaged[damaged.length - 20] ^= 1;
  await assert.rejects(decryptBytes(damaged, '비밀 password'), (e) => e.code === 'password');
  // a fresh salt and nonce each time
  const again = await encryptBytes(plain, '비밀 password', { rounds: 1000 });
  assert.notDeepEqual([...again.slice(13, 41)], [...sealed.slice(13, 41)]);
});

test('wordfile: the language line, delimiters, keyword groups, function strings', () => {
  const [d] = parseWordfile(SAMPLE_WORDFILE);
  assert.equal(d.name, 'Mini Script');
  assert.equal(d.id, 'user:mini-script');
  assert.equal(d.nocase, true);
  assert.deepEqual(d.exts, ['mini', 'mns']);
  assert.deepEqual(d.lineComments, ['#']);
  assert.deepEqual(d.blockComments, [['{*', '*}']]);
  assert.equal(d.escape, '\\');
  assert.deepEqual(d.strings, ['"', "'"]);
  assert.deepEqual(d.groups.map((g) => g.name), ['Keywords', 'Built-ins', 'Operators']);
  assert.ok(d.groups[0].words.has('proc') && d.groups[1].prefixes.includes('$'));
  assert.deepEqual(d.indent, ['do', 'then']);
  assert.equal(d.functions.length, 2);
  assert.equal(languageEntry(d).lineComment, '#');
  assert.equal(userLanguageFor([d], 'C:/x/game.MNS')?.id, d.id);
  assert.equal(userLanguageFor([d], 'a.c'), null);
  // an old wordfile with two languages and a Perl function string
  const two = parseWordfile('/L1"Alpha" Line Comment = // File Extensions = AL\n/C1\nif\n/L2"Beta" Nocase Block Comment On = (* Block Comment Off = *) File Extensions = BE\n/Regexp Type = Perl\n/TGBegin "Routines"\n/TGFindStr = "^\\s*routine\\s+(\\w+)"\n/TGEnd\n');
  assert.deepEqual(two.map((x) => x.name), ['Alpha', 'Beta']);
  assert.equal(two[1].functions[0].perl, true);
  assert.deepEqual(functionList(two[1], 'Routine first\n  routine second\n').map((f) => [f.name, f.line, f.group]), [['first', 1, 'Routines'], ['second', 2, 'Routines']]);
});

test('wordfile: UltraEdit regular expressions and the function list', () => {
  assert.equal(ueRegex('%[ ^t]++proc[ ^t]+^([a-z]+^)'), '^[ \\t]*proc[ \\t]+([a-z]+)');
  assert.equal(ueRegex('^{abc^}^{def^}'), '(?:abc|def)');
  assert.equal(ueRegex('[~;]?*$'), '[^;][^\\n][^\\n]*$');
  assert.equal(ueRegex('a.b'), 'a\\.b');
  const [d] = parseWordfile(SAMPLE_WORDFILE);
  const list = functionList(d, 'proc main do\n  print "x"\nend\nclass Shape\n  PROC area\n');
  assert.deepEqual(list.map((f) => [f.name, f.line]), [['main', 1], ['Shape', 4], ['area', 5]]);
});

test('wordfile: the stream mode colours keywords, comments, strings, numbers', () => {
  const [d] = parseWordfile(SAMPLE_WORDFILE);
  const mode = streamMode(d);
  const tokens = (line, state = mode.startState()) => {
    // a minimal StringStream (the CodeMirror one has the same methods)
    const s = { string: line, pos: 0, start: 0, eol() { return this.pos >= this.string.length; }, sol() { return this.pos === 0; }, peek() { return this.string.charAt(this.pos) || undefined; }, next() { return this.pos < this.string.length ? this.string.charAt(this.pos++) : undefined; }, eatSpace() { const st = this.pos; while (/\s/.test(this.string.charAt(this.pos))) this.pos += 1; return this.pos > st; }, skipToEnd() { this.pos = this.string.length; }, match(re) { const m = this.string.slice(this.pos).match(re); if (m && m.index === 0) { this.pos += m[0].length; return m; } return null; } };
    const out = [];
    while (!s.eol()) { s.start = s.pos; const style = mode.token(s, state); const text = s.string.slice(s.start, s.pos); if (text.trim()) out.push([text, style]); }
    return { out, state };
  };
  const { out } = tokens('PROC run "a\\"b" 42 # note');
  assert.deepEqual(out, [['PROC', 'keyword'], ['run', null], ['"a\\"b"', 'string'], ['42', 'number'], ['# note', 'comment']]);
  assert.deepEqual(tokens('print $home + 1').out.map((x) => x[1]), ['builtin', 'builtin', 'operator', 'number']);
  // a block comment over two lines
  const first = tokens('x {* open');
  assert.equal(first.out.at(-1)[1], 'comment');
  assert.deepEqual(tokens('still *} end', first.state).out, [['still *}', 'comment'], ['end', 'keyword']]);
});

test('Source Insight import: SI4 .siproj, SI3 .PR strings, file lists, paths', () => {
  const siproj = enc(`<?xml version="1.0" encoding="utf-8"?>
<SourceInsightProject AppVer="4.00.0124">
  <ProjectSourceDir Path="..\\src" />
  <Files>
    <File Path="..\\src\\main.c" />
    <File Path="..\\src\\util\\list.h" />
    <File Path="C:\\other\\shared.cpp" />
    <File Path="..\\src\\main.c" />
  </Files>
  <Setting Name="Tab" Value="4" />
</SourceInsightProject>`);
  const a = parseSiProject('Firmware.siproj', siproj, 'D:/work/fw/SI');
  assert.equal(a.kind, 'si4');
  assert.equal(a.name, 'Firmware');
  assert.equal(a.root, 'D:/work/fw/src');
  assert.deepEqual(a.files, ['D:/work/fw/src/main.c', 'D:/work/fw/src/util/list.h', 'C:/other/shared.cpp']);
  // SI 3.x: binary with ASCII and UTF-16 paths among other bytes
  const utf16 = (s) => { const b = new Uint8Array(s.length * 2); [...s].forEach((c, i) => { b[i * 2] = c.charCodeAt(0); }); return b; };
  const pr = new Uint8Array([0, 1, 2, ...enc('D:\\proj\\drv\\uart.c'), 0, 9, 9, ...utf16('D:\\proj\\drv\\uart.h'), 0, 0, ...enc('garbage'), 0, ...enc('..\\inc\\board.h'), 0]);
  const b = parseSiProject('drv.PR', pr, 'D:/proj/si');
  assert.equal(b.kind, 'si3');
  assert.deepEqual([...b.files].sort(), ['D:/proj/drv/uart.c', 'D:/proj/drv/uart.h', 'D:/proj/inc/board.h']);
  assert.equal(b.root, 'D:/proj');
  // a file list with comments, quotes and relative paths
  const c = parseSiProject('files.txt', enc('; exported\r\n"src/a.c"\r\n\r\nsrc\\b.h\r\n# note\r\n/abs/c.c\r\n'), '/home/me/p');
  assert.equal(c.kind, 'list');
  assert.deepEqual(c.files, ['/home/me/p/src/a.c', '/home/me/p/src/b.h', '/abs/c.c']);
  assert.equal(fileListText(['a.c', 'b.h']), 'a.c\r\nb.h\r\n');
  assert.equal(resolvePath('C:/a/b', '../c/./d.c'), 'C:/a/c/d.c');
  assert.equal(commonFolder(['C:/a/b/x.c', 'c:/a/b/y/z.c']), 'C:/a/b');
  assert.ok(binaryStrings(enc('ab\u0000cdef\u0000')).includes('cdef'));
});

test('git: status, log and blame output parsed', () => {
  const s = parseStatus('## main...origin/main [ahead 2, behind 1]\n M src/a.c\nA  src/new.c\nR  old.c -> new2.c\n?? notes.txt\n');
  assert.equal(s.branch, 'main');
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.deepEqual(s.files.map((f) => [f.path, f.staged, f.untracked]), [['src/a.c', false, false], ['src/new.c', true, false], ['new2.c', true, false], ['notes.txt', false, true]]);
  assert.equal(s.files[2].from, 'old.c');
  assert.equal(parseStatus('## No commits yet on master\n').branch, 'master');
  const log = parseLog('abc123def4567890\x1fKim\x1f1700000000\x1ffix: a\x1e\n0123456789abcdef\x1fLee\x1f1600000000\x1finit\x1e\n');
  assert.deepEqual(log.map((c) => [c.short, c.author, c.subject]), [['abc123de', 'Kim', 'fix: a'], ['01234567', 'Lee', 'init']]);
  assert.equal(log[0].time, 1700000000000);
  const h1 = 'a'.repeat(40);
  const h0 = '0'.repeat(40);
  const blame = parseBlame(`${h1} 1 1 2\nauthor Kim\nauthor-time 1700000000\nsummary first\nfilename a.c\n\tint a;\n${h1} 2 2\n\tint b;\n${h0} 3 3 1\nauthor Not Committed Yet\nauthor-time 1700000100\nsummary Version of a.c from a.c\n\tint c;\n`);
  assert.deepEqual(blame.map((l) => [l.line, l.hash.slice(0, 1), l.author, l.text]), [[1, 'a', 'Kim', 'int a;'], [2, 'a', 'Kim', 'int b;'], [3, '0', 'Not Committed Yet', 'int c;']]);
  assert.equal(blame[1].summary, 'first');
});

test('remote: URLs and paths', () => {
  assert.equal(remoteUrl({ protocol: 'sftp', host: 'h', port: 22, user: 'me' }, '/x/a.c'), 'sftp://me@h/x/a.c');
  assert.equal(remoteUrl({ protocol: 'ftp', host: 'h', port: 2121, user: '' }, 'a.c'), 'ftp://h:2121/a.c');
  assert.equal(remoteUrl({ protocol: 'ftps-implicit', host: 'h', port: 990, user: 'u' }, '/a'), 'ftps://u@h/a');
  assert.equal(joinRemote('/', 'a'), '/a');
  assert.equal(joinRemote('/x', 'a'), '/x/a');
  assert.equal(parentRemote('/x/y/'), '/x');
  assert.equal(parentRemote('/x'), '/');
});
