// The pages' pure modules under Node: meeting codes and links, repeating meetings, the gallery grid,
// whiteboard geometry, both languages complete, every icon the pages name drawn.
// One `@@{json}` line per test (see cdp.mjs suite()).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './cdp.mjs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const load = (rel) => import(pathToFileURL(join(SRC, rel)).href);
const { test } = suite();
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : []; });
const sources = files(SRC).filter((f) => !f.includes(`${join('src', 'i18n')}`)).map((f) => ({ file: f.slice(SRC.length + 1).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));

const { parseCode, parseLink } = await load('meet/link.js');
const { bestGrid, initialsOf, colorOf } = await load('meet/stage.js');
const { nextStart } = await load('meet/store.js');
const { bounds, hitTest, simplify } = await load('meet/whiteboard.js');
const { DICTIONARIES, t, setLanguage } = await load('i18n.js');
const { hasIcon } = await load('icons.js');
const { ulawEncode, ulawDecode, encodePiece, decodePiece, resample } = await load('meet/phone.js');
const { PersonSegmenter, overlap, headOf } = await load('meet/segment.js');

await test('meeting codes: digits with or without dashes, links, and anything else refused', () => {
  assert.equal(parseCode('1234567890'), '123-4567-890');
  assert.equal(parseCode('123-4567-890'), '123-4567-890');
  assert.equal(parseCode(' 123 4567 890 '), '123-4567-890');
  assert.equal(parseCode('https://10.0.0.5:47800/#123-4567-890'), '123-4567-890');
  assert.equal(parseCode('12345'), '');
  assert.equal(parseCode('123456789012'), '');
  assert.equal(parseCode(null), '');
});

await test('invitation links: server address and code, the plain web scheme kept', () => {
  assert.deepEqual(parseLink('https://meet.example:47800/#123-4567-890'), { address: 'meet.example:47800', code: '123-4567-890', passcode: '' });
  assert.deepEqual(parseLink('http://127.0.0.1:47911/#1234567890'), { address: 'http://127.0.0.1:47911', code: '123-4567-890', passcode: '' });
  // A webinar's panelist link carries the panelists' key.
  assert.deepEqual(parseLink('https://meet.example:47800/#123-4567-890?pwd=77&pk=0123456789abcdef01234567'), { address: 'meet.example:47800', code: '123-4567-890', passcode: '77', panelist: '0123456789abcdef01234567' });
  assert.deepEqual(parseLink('mymeet://10.1.2.3:47800#123-4567-890'), { address: '10.1.2.3:47800', code: '123-4567-890', passcode: '' });
  assert.deepEqual(parseLink('123-4567-890'), { address: '', code: '123-4567-890', passcode: '' });
  assert.equal(parseLink('host.lan').address, 'host.lan');
});

await test('invitation links carry the passcode; a whole pasted invitation is read', () => {
  assert.deepEqual(parseLink('https://10.0.0.5:47800/#123-4567-890?pwd=a%202468'), { address: '10.0.0.5:47800', code: '123-4567-890', passcode: 'a 2468' });
  assert.equal(parseCode('https://10.0.0.5:47800/#123-4567-890?pwd=9876543210'), '123-4567-890');
  assert.deepEqual(parseLink('mynetmeeting://h.lan:47800/#1234567890?pwd=1'), { address: 'h.lan:47800', code: '123-4567-890', passcode: '1' });
  const ko = '홍길동 님이 회의에 초대합니다.\n\n제목: 회의\n\n링크: https://10.0.0.5:47800/#123-4567-890\n회의 코드: 123-4567-890\n암호: 4321';
  assert.deepEqual(parseLink(ko), { address: '10.0.0.5:47800', code: '123-4567-890', passcode: '4321' });
  const en = 'Pat invites you.\n\nTitle: Plan\n\nLink: https://meet.example/#555-1234-000?pwd=x\nMeeting code: 555-1234-000\nPasscode: x';
  assert.deepEqual(parseLink(en), { address: 'meet.example', code: '555-1234-000', passcode: 'x' });
  assert.equal(parseCode('123 4567 890'), '123-4567-890');
});

await test('repeating meetings: the next start after now, a past one-off gives 0', () => {
  const start = new Date(2026, 0, 5, 9, 0).getTime();
  const now = new Date(2026, 0, 20, 12, 0).getTime();
  assert.equal(nextStart({ start, minutes: 60, repeat: 'none' }, now), 0);
  assert.equal(nextStart({ start, minutes: 60, repeat: 'none' }, start - 1), start);
  assert.equal(nextStart({ start, minutes: 60, repeat: 'always' }, now), start);
  assert.equal(new Date(nextStart({ start, minutes: 60, repeat: 'daily' }, now)).getDate(), 21);
  assert.equal(new Date(nextStart({ start, minutes: 60, repeat: 'weekly' }, now)).getDate(), 26);
  assert.equal(new Date(nextStart({ start, minutes: 60, repeat: 'monthly' }, now)).getMonth(), 1);
});

await test('gallery grid: the largest tiles that fit, every person placed', () => {
  assert.deepEqual([bestGrid(1, 1600, 900).cols, bestGrid(1, 1600, 900).rows], [1, 1]);
  const four = bestGrid(4, 1600, 900);
  assert.deepEqual([four.cols, four.rows], [2, 2]);
  for (const n of [2, 3, 5, 7, 9, 12, 16, 25, 49]) {
    for (const [w, h] of [[800, 450], [1200, 600], [400, 900]]) {
      const g = bestGrid(n, w, h);
      assert.ok(g.cols * g.rows >= n, `${n} in ${w}x${h}`);
      assert.ok(g.cols * g.tw + 8 * (g.cols - 1) <= w + 1 && g.rows * g.th + 8 * (g.rows - 1) <= h + 1, `${n} fits ${w}x${h}`);
    }
  }
});

await test('avatars: initials of one or two words, a steady colour per person', () => {
  assert.equal(initialsOf('Guest A'), 'GA');
  assert.ok(initialsOf('김철수').length >= 1);
  assert.equal(colorOf(7), colorOf(7));
});

await test('whiteboard: bounds, the eraser finds the newest shape, pen lines simplified', () => {
  const rect = { k: 'rect', x: 100, y: 100, ww: -50, hh: 40 };
  assert.deepEqual(bounds(rect), { x: 50, y: 100, w: 50, h: 40 });
  const line = { k: 'line', id: 2, x1: 0, y1: 0, x2: 100, y2: 0, w: 2 };
  const stroke = { k: 'stroke', id: 3, pts: [10, 10, 20, 10, 30, 10], w: 4 };
  assert.equal(hitTest([line, stroke], 20, 10)?.id, 3);
  assert.equal(hitTest([line, stroke], 50, 3)?.id, 2);
  assert.equal(hitTest([line, stroke], 500, 500), null);
  const pts = [];
  for (let i = 0; i <= 100; i += 1) pts.push(i * 0.2, 5);
  const out = simplify(pts);
  assert.ok(out.length < pts.length && out.length % 2 === 0);
  assert.deepEqual(out.slice(-2), [20, 5]);
});

await test('translations: Korean and English have the same keys and the same {placeholders}', () => {
  const { ko, en } = DICTIONARIES;
  const onlyKo = Object.keys(ko).filter((k) => !(k in en));
  const onlyEn = Object.keys(en).filter((k) => !(k in ko));
  assert.deepEqual([onlyKo, onlyEn], [[], []]);
  const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const differ = Object.keys(ko).filter((k) => holes(ko[k]) !== holes(en[k]));
  assert.deepEqual(differ, []);
  const empty = Object.keys(ko).filter((k) => !String(ko[k]).trim() || !String(en[k]).trim());
  assert.deepEqual(empty, []);
});

await test('translations: every key the pages name is there in both languages', () => {
  const { ko, en } = DICTIONARIES;
  const missing = new Set();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w]*(?:\.[\w]+)+)'/g)) if (!(m[1] in ko) || !(m[1] in en)) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/\blabel: '([a-zA-Z][\w]*(?:\.[\w]+)+)'/g)) if (!(m[1] in ko) || !(m[1] in en)) missing.add(`${m[1]} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

await test('person segmentation: the outline is found and followed, the room (a lamp the shirt\'s colour too) stays out', () => {
  const W = 128;
  const H = 72;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const room = (x, y) => {
    let c = [190, 185, 170];
    if (x < 30) c = [90, 110, 140];
    if (y > 55) c = [120, 90, 60];
    if (x > 100 && y < 30) c = [60, 140, 80];
    if (x > 108 && x < 116 && y > 32 && y < 50) c = [200, 40, 40]; // a red lamp
    const v = ((x >> 3) + (y >> 3)) % 2 ? 8 : -8;
    return c.map((k) => k + v);
  };
  // A person a little off the middle, one arm raised (not the shape the segmenter starts from).
  const truthOf = (px) => Float32Array.from({ length: W * H }, (_, i) => {
    const x = i % W;
    const y = (i - x) / W;
    return ((x - px) / 11) ** 2 + ((y - 24) / 14) ** 2 <= 1 || (y >= 37 && Math.abs(x - px) <= 14 + (y - 37) * 0.6) || (x >= px + 14 && x <= px + 20 && y >= 18 && y <= 45) ? 1 : 0;
  });
  const frame = (truth) => {
    const f = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const x = i % W;
      const y = (i - x) / W;
      const n = (rnd() - 0.5) * 12;
      const c = truth[i] ? (y < 37 ? [215, 160, 130] : [190, 45, 50]) : room(x, y);
      f.set([c[0] + n, c[1] + n, c[2] + n, 255], i * 4);
    }
    return f;
  };
  const oval = Float32Array.from({ length: W * H }, (_, i) => { const x = i % W; const y = (i - x) / W; return ((x - W / 2) / (W * 0.27)) ** 2 + ((y - H * 0.55) / (H * 0.52)) ** 2 <= 1 ? 1 : 0; });
  const seg = new PersonSegmenter(W, H);
  let px = 52;
  let truth = truthOf(px);
  let mask;
  for (let k = 0; k < 30; k += 1) mask = seg.step(frame(truth), { x: px / W, y: 24 / H, size: 0.5 });
  assert.ok(overlap(mask, truth) > 0.93, `the outline: ${overlap(mask, truth)}`);
  assert.ok(overlap(oval, truth) < 0.6, 'a fixed oval would miss much of it');
  const lamp = 40 * W + 112;
  assert.ok(mask[lamp] < 0.5, 'the lamp is background');
  // The person moves: the mask follows within a few frames.
  px = 64;
  truth = truthOf(px);
  for (let k = 0; k < 6; k += 1) mask = seg.step(frame(truth), { x: px / W, y: 24 / H, size: 0.5 });
  assert.ok(overlap(mask, truth) > 0.9, `after moving: ${overlap(mask, truth)}`);
  const head = headOf(mask, W, H);
  assert.ok(Math.abs(head.x - px / W) < 0.06 && head.y < 0.45, `the head: ${JSON.stringify(head)}`);
});

await test('phone audio: G.711 µ-law as the server codes it, pieces and rates', () => {
  // The standard table's corner values (the server's sip.rs agrees: ulaw_encode(0) = 0xFF).
  assert.equal(ulawEncode(0), 0xff);
  assert.equal(ulawDecode(0xff), 0);
  assert.equal(ulawDecode(0x00), -32124);
  assert.equal(ulawDecode(0x80), 32124);
  assert.equal(ulawEncode(32767), 0x80);
  assert.equal(ulawEncode(-32768), 0x00);
  // Every code decodes and encodes back to itself (0x7F, negative zero, comes back as 0xFF).
  for (let u = 0; u < 256; u += 1) if (u !== 0x7f) assert.equal(ulawEncode(ulawDecode(u)), u, `code ${u}`);
  // Within µ-law's step, a sine goes through a piece and back.
  const sine = Float32Array.from({ length: 160 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 8000));
  const back = decodePiece(encodePiece(sine));
  assert.equal(back.length, 160);
  for (let i = 0; i < 160; i += 1) assert.ok(Math.abs(back[i] - sine[i]) < 0.02, `sample ${i}`);
  assert.equal(resample(new Float32Array(480), 48000, 8000).length, 80);
  assert.equal(resample(new Float32Array(80), 8000, 48000).length, 480);
});

await test('translations: a placeholder is filled, an unknown key shows itself', () => {
  setLanguage('en');
  const key = Object.keys(DICTIONARIES.en).find((k) => /\{name\}/.test(DICTIONARIES.en[k]));
  assert.ok(key);
  assert.ok(t(key, { name: 'Zed' }).includes('Zed'));
  assert.equal(t('no.such.key'), 'no.such.key');
  setLanguage('ko');
});

await test('icons: every icon the pages name by a literal is drawn', () => {
  const missing = new Set();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\b(?:icon|iconButton)\(\s*'([a-zA-Z][\w]*)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/\bglyph: '([a-zA-Z][\w]*)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
    for (const m of text.matchAll(/data-glyph="([a-zA-Z][\w]*)"/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

await test('no third-party product names in the pages, the styles or the docs', () => {
  const banned = ['zo' + 'om meeting', 'zo' + 'om app', 'goo' + 'gle meet', 'team' + 's meeting', 'web' + 'ex', 'skyp' + 'e'];
  const root = join(SRC, '..');
  const more = ['index.html', 'README.md', 'doc/UsersGuide.md', 'doc/UsersGuide.en.md', 'doc/Tutorial.md', 'doc/Tutorial.en.md', '../MyNetMeetingServerMultiOSV10/PROTOCOL.md'].map((f) => join(root, f)).filter((f) => { try { return statSync(f).isFile(); } catch { return false; } });
  const all = [...files(SRC), ...readdirSync(SRC).filter((f) => f.endsWith('.css')).map((f) => join(SRC, f)), ...more];
  const hits = [];
  for (const f of all) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const b of banned) if (new RegExp(`\\b${b}\\b`).test(text)) hits.push(`${b} in ${f.slice(root.length + 1)}`);
  }
  assert.deepEqual(hits, []);
});

await test('a camera goes to the router in layers that fit its size, and a tile asks for the lines it shows', async () => {
  const { cameraLayers, linesFor } = await import(pathToFileURL(join(SRC, 'meet/rtc.js')).href);
  const on = (h, max = 1_200_000) => cameraLayers(h, max).filter((l) => l.active).map((l) => `${l.rid}/${l.scaleResolutionDownBy}`).join(' ');
  assert.equal(on(720), 'l/4 m/2 h/1');
  assert.equal(on(1080), 'l/6 m/3 h/1');
  assert.equal(on(480), 'l/3 h/1', 'no layer nearly as large as the whole picture');
  assert.equal(on(360), 'l/2 h/1');
  assert.equal(on(180), 'h/1');
  assert.equal(on(0), 'l/4 m/2 h/1', 'a track that does not tell its size');
  assert.deepEqual(cameraLayers(720, 350_000).map((l) => l.maxBitrate), [140_000, 175_000, 350_000]);
  assert.equal(linesFor(320, 180), 180);
  assert.equal(linesFor(320, 180, 2), 360);
  assert.equal(linesFor(640, 200), 360, 'a wide tile cuts the picture: it needs its full width');
});

await test('the banned word is nowhere: code, tests, tools, settings files and documents', () => {
  const word = new RegExp(`${'zo' + 'om'}|(?<![가-힣])${'\uc90c'}(?![가-힣])`, 'i');
  const top = join(SRC, '..');
  const skip = new Set(['target', 'dist', 'gen', 'node_modules', 'test-results', '.git']);
  const hits = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (word.test(e.name)) hits.push(p.slice(top.length + 1));
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(p); } else if (/\.(js|mjs|css|html|md|rs|toml|json|webmanifest|nsh|cmd|sh|ps1|txt|svg)$/.test(e.name)) {
        readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (word.test(line)) hits.push(`${p.slice(top.length + 1)}:${i + 1}`); });
      }
    }
  };
  walk(top);
  assert.deepEqual(hits, []);
});
