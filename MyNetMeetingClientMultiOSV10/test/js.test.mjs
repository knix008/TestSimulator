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

const { isSameServer, parseCode, parseLink } = await load('meet/link.js');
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

await test('one stays the same person in team chat: the secret is made once and kept', async () => {
  const { teamSecret } = await import(pathToFileURL(join(SRC, 'meet/store.js')).href);
  const first = teamSecret();
  assert.match(first, /^[0-9a-f]{40,64}$/);
  assert.equal(teamSecret(), first);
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

// ───────── sharing, hands, surveys, captions' files, sound

const { opusParams, heard, sent } = await load('meet/sdp.js');
const { cuesOf, marksOf, srtOf, vttOf, chaptersOf } = await load('meet/cues.js');
const { SignHolder, SIGNS, libraryLine } = await load('meet/gestures.js');
const { tidyRegion, outSize, faceBox, FACE } = await load('meet/share.js');
const { drawMoving, MOVING } = await load('meet/backdrops.js');
const { qrMatrix, qrSvg } = await load('ui/qr.js');
const { countAnswers, dragRegion } = await load('dialogs-plus.js');
const { clockText } = await load('sharebar.js');

await test('original sound: the parameters of Opus are set and removed again, video is left alone', () => {
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\n';
  const music = sent(sdp, { stereo: true, bitrate: 256000 });
  assert.match(music, /a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;maxaveragebitrate=256000\r\n/);
  assert.equal(sent(music), sdp, 'speech again');
  assert.ok(music.endsWith('m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\n'));
  const bare = sdp.replace(/a=fmtp.*\r\n/, '');
  assert.match(heard(bare), /opus\/48000\/2\r\na=fmtp:111 stereo=1\r\n/);
  assert.equal(opusParams('', { stereo: 1 }), '');
});

await test('caption files: each line shown while it was said, never over the one before; chapters start at 0', () => {
  const cues = cuesOf([{ at: 3000, name: 'A', text: 'Hello there' }, { at: 3500, name: 'B <x>', text: 'Yes\nno' }, { at: 900, name: 'A', text: 'early' }], 1000, 60000);
  assert.equal(cues.length, 2);
  assert.ok(cues[0].from >= 0 && cues[0].to === 2000 && cues[1].from >= cues[0].from && cues[1].to >= cues[1].from + 400, JSON.stringify(cues));
  assert.match(srtOf(cues), /^1\r\n00:00:0\d,\d{3} --> 00:00:02,000\r\nA: Hello there\r\n\r\n2\r\n/);
  assert.match(vttOf(cues), /^WEBVTT\n\n00:00:0\d\.\d{3} --> 00:00:02\.000\n<v A>Hello there\n\n/);
  assert.ok(vttOf(cues).includes('<v B &lt;x&gt;>Yes no'));
  const marks = marksOf([[61000, 'Budget'], [3661000, 'End'], [99999999, 'late']], 1000, 4000000);
  assert.equal(chaptersOf(marks), '0:00:00 Start · 시작\n0:01:00 Budget\n1:01:00 End\n');
  assert.deepEqual(marksOf([[500, 'Before']], 1000, 0), [[0, 'Before']]);
});

await test('hand signs: held long enough counts once, a missed frame does not break it, an unknown sign never counts', () => {
  const h = new SignHolder({ hold: 800, again: 5000 });
  const at = (name, ...times) => times.map((t) => h.see(name, t)).filter(Boolean);
  assert.deepEqual(at('Victory', 1000, 1400), []);
  assert.equal(h.see('', 1500), null);
  assert.deepEqual(at('Victory', 1600, 1850, 2000, 3000), ['Victory']);
  assert.deepEqual(at('Victory', 6900), ['Victory'], 'again after a while');
  assert.deepEqual(at('None', 8000, 9000, 10000), []);
  assert.equal(SIGNS.Open_Palm, 'hand');
});

await test('hand signs: the library\'s notes stay out of the console, its errors are shown', () => {
  const real = console.error;
  const shown = [];
  console.error = (x) => shown.push(x);
  try { for (const x of ['INFO: Created a delegate', 'W1215 10:40 gl.cc] checking is disabled', 'E1215 10:40 graph.cc] it failed', 'Aborted()']) libraryLine(x); } finally { console.error = real; }
  assert.deepEqual(shown, ['E1215 10:40 graph.cc] it failed', 'Aborted()']);
});

await test('a part of the screen: kept inside the picture, even sizes, dragged by its edges', () => {
  assert.equal(tidyRegion(null), null);
  assert.equal(tidyRegion({ x: 0, y: 0, w: 1, h: 1 }), null);
  const r = tidyRegion({ x: 0.9, y: -1, w: 0.5, h: 0.001 });
  assert.deepEqual(r, { x: 0.5, y: 0, w: 0.5, h: 0.05 });
  assert.deepEqual(outSize(1921, 1081, { w: 0.5, h: 0.5 }), [960, 540]);
  assert.ok(Math.max(...outSize(7680, 4320)) <= 2560 && outSize(7680, 4320).every((n) => n % 2 === 0));
  const was = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
  const near = (a, b) => Object.keys(b).forEach((k) => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} ≠ ${b[k]}`));
  near(dragRegion(was, 'move', { x: 0, y: 0 }, { x: 0.9, y: 0.1 }), { x: 0.6, y: 0.3, w: 0.4, h: 0.4 });
  near(dragRegion(was, 'se', { x: 0.6, y: 0.6 }, { x: 0.7, y: 0.8 }), { x: 0.2, y: 0.2, w: 0.5, h: 0.6 });
  near(dragRegion(was, 'nw', { x: 0.2, y: 0.2 }, { x: 0.1, y: 0.9 }), { x: 0.1, y: 0.55, w: 0.5, h: 0.05 });
  near(dragRegion(was, 'new', { x: 0.8, y: 0.7 }, { x: 0.5, y: 0.3 }), { x: 0.5, y: 0.3, w: 0.3, h: 0.4 });
});

await test('the presenter over the material: in the chosen corner, inside the picture, the cut-out on the lower edge', () => {
  for (const shape of ['circle', 'rect', 'cutout']) for (const corner of ['tl', 'tr', 'bl', 'br']) for (const size of [1, FACE.def, 99]) {
    const b = faceBox(1280, 720, { corner, size, shape });
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1280.01 && b.y + b.h <= 720.01, `${shape} ${corner} ${size}`);
    assert.equal(b.x < 640 - b.w / 2, corner.endsWith('l'));
    if (shape === 'cutout') assert.ok(Math.abs(b.y + b.h - 720) < 0.01);
    if (shape === 'circle') assert.ok(Math.abs(b.w - b.h) < 0.01);
  }
});

await test('moving backgrounds: every one fills the whole picture and changes with time', () => {
  for (const id of MOVING) {
    const run = (seconds) => {
      const log = [];
      const light = { addColorStop: (at, c) => log.push(`${at.toFixed(2)} ${c}`) };
      const g = new Proxy({}, { get: (o, k) => o[k] ?? ((...a) => { log.push(`${String(k)} ${a.map((x) => (typeof x === 'number' ? x.toFixed(1) : '·')).join(' ')}`); return light; }), set: (o, k, v) => { o[k] = v; return true; } });
      drawMoving(g, 640, 360, id, seconds);
      return log;
    };
    const now = run(1);
    // The sea: the sky above, the waves down to the lower corner.
    assert.ok(now.includes('fillRect 0.0 0.0 640.0 360.0') || (now.some((l) => /^fillRect 0\.0 0\.0 640\.0 2/.test(l)) && now.includes('lineTo 640.0 360.0')), `${id} fills the picture`);
    assert.notDeepEqual(now, run(2), `${id} moves`);
  }
});

await test('QR codes: the three finders, the size of the version, and a picture that says what it is', () => {
  const m = qrMatrix('otpauth://totp/MyNetMeeting:pat%40example.org?secret=JBSWY3DPEHPK3PXP');
  const n = m.length;
  assert.equal((n - 17) % 4, 0);
  for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) for (let i = 0; i < 7; i += 1) assert.ok(m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6], `finder ${x},${y}`);
  for (let i = 8; i < n - 8; i += 1) assert.equal(Boolean(m[6][i]), i % 2 === 0, 'timing');
  assert.match(qrSvg('x', { label: 'A code' }), /^<svg[^>]*aria-label="A code"/);
});

await test('survey answers are counted: choices, several choices, the mean of the stars, written ones listed', () => {
  const answers = [{ values: { a: [0], b: [0, 1], c: 5, d: 'Good' } }, { values: { a: [1], b: [1], c: 4 } }, { values: {} }];
  assert.deepEqual(countAnswers({ id: 'a', kind: 'choice', options: ['Yes', 'No'] }, answers).rows, [['Yes', 1], ['No', 1]]);
  assert.deepEqual(countAnswers({ id: 'b', kind: 'multi', options: ['x', 'y'] }, answers).rows, [['x', 1], ['y', 2]]);
  const stars = countAnswers({ id: 'c', kind: 'rating' }, answers);
  assert.deepEqual([stars.mean, stars.rows[0], stars.rows[1]], [4.5, ['5★', 1], ['4★', 1]]);
  assert.deepEqual(countAnswers({ id: 'd', kind: 'text' }, answers).values, ['Good']);
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(605.9), '10:05');
});

// ───────── documents written together (src/docs)

const D = await load('docs/delta.js');
const { DocSync } = await load('docs/sync.js');
const { toMarkdown, toHtml, docHtml } = await load('docs/doctext.js');

/** The server's side of a document (the rules of src/docs.rs). */
class FakeServer {
  constructor(text) { this.text = text; this.rev = 0; this.epoch = 'e1'; this.log = []; this.windows = new Map(); }
  opened(msg) {
    const known = msg.epoch === this.epoch;
    return { op: 'opened', rev: this.rev, epoch: this.epoch, ...(known ? { edits: this.log.filter((e) => e.rev > msg.rev) } : { text: this.text }) };
  }
  edit(msg) {
    if (this.log.some((e) => e.cid === msg.cid && e.seq === msg.seq)) return;
    let delta = msg.delta;
    for (const e of this.log.filter((x) => x.rev > msg.rev)) delta = D.transform(e.delta, delta, true);
    this.text = D.compose(this.text, delta);
    this.rev += 1;
    const done = { op: 'edit', rev: this.rev, cid: msg.cid, seq: msg.seq, delta };
    this.log.push(done);
    for (const w of this.windows.values()) if (w.on) w.inbox.push(done);
  }
  /** It starts again: the changes are forgotten, the text is there. */
  restart() { this.epoch += '+'; this.log = []; for (const w of this.windows.values()) w.drop(); }
}

await test('documents: changes joined, undone and found by comparing say the same thing (2000 random ones)', () => {
  let seed = 11;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const attrs = () => [undefined, { b: true }, { link: 'https://x.example/' }, { b: true, i: true }][rnd(4)];
  const words = () => ['a', '한글', 'x\n', '😀', 'bc '][rnd(5)];
  let doc = [D.insert('Hello 세계\n')];
  for (let i = 0; i < 2000; i += 1) {
    const change = [];
    let left = D.lengthOf(doc) - 1;
    while (left > 0 && rnd(4)) {
      const n = Math.min(left, 1 + rnd(5));
      if (rnd(3) === 0) D.push(change, D.insert(words(), attrs()));
      D.push(change, rnd(4) === 0 ? { d: n } : D.keep(n, rnd(4) ? undefined : { b: rnd(2) ? true : null }));
      left -= n;
    }
    D.trim(change);
    const next = D.compose(doc, change);
    assert.deepEqual(D.compose(next, D.invert(change, doc)), doc, `undone ${i}`);
    assert.equal(D.textOf(D.compose(doc, D.diff(doc, next))), D.textOf(next), `compared ${i}`);
    assert.deepEqual(D.compose(doc, D.diff(doc, next)), next, `compared with looks ${i}`);
    doc = D.lengthOf(next) > 200 ? [D.insert('Hello 세계\n')] : next;
  }
});

await test('documents: three windows write at once, lose the connection and the server starts again; all end with one text', () => {
  let seed = 5;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 150; round += 1) {
    const server = new FakeServer([D.insert('The plan\n')]);
    for (const name of ['a', 'b', 'c']) {
      const w = { inbox: [], out: [], on: true, sync: null, drop() { this.on = false; this.inbox = []; this.out = []; this.sync.offline(); } };
      w.sync = new DocSync('d', { send: (m) => { if (w.on) w.out.push(m); } });
      w.sync.cid = name;
      w.sync.open();
      server.windows.set(name, w);
    }
    const pump = (w, n = Infinity) => {
      for (let i = 0; i < n && w.out.length; i += 1) { const m = w.out.shift(); if (m.op === 'open') w.inbox.push(server.opened(m)); else if (m.op === 'edit') server.edit(m); }
      for (let i = 0; i < n && w.inbox.length; i += 1) { const m = w.inbox.shift(); if (m.op === 'opened') w.sync.onOpened(m); else w.sync.onEdit(m); }
    };
    for (const w of server.windows.values()) pump(w);
    for (let step = 0; step < 120; step += 1) {
      const w = [...server.windows.values()][rnd(3)];
      const what = rnd(20);
      if (what < 11) {
        const at = rnd(D.lengthOf(w.sync.text));
        const d = D.push([], { k: at });
        if (rnd(3) === 0) D.push(d, { d: Math.min(3, D.lengthOf(w.sync.text) - 1 - at) });
        else if (rnd(4) === 0) D.push(d, D.keep(Math.min(4, D.lengthOf(w.sync.text) - at), { b: rnd(2) ? true : null }));
        else D.push(d, D.insert('abcdefgh'[rnd(8)].repeat(1 + rnd(3))));
        w.sync.edit(D.trim(d), { typing: rnd(2) === 0 });
      } else if (what === 11) w.sync.undo();
      else if (what === 12) w.sync.redo();
      else if (what === 13) w.drop();
      else if (what === 14 && !w.on) { w.on = true; w.sync.open(); } else if (what === 15 && rnd(6) === 0) server.restart();
      else pump(w, 1 + rnd(3));
    }
    for (const w of server.windows.values()) if (!w.on) { w.on = true; w.sync.open(); }
    for (let i = 0; i < 30; i += 1) for (const w of server.windows.values()) pump(w);
    for (const [name, w] of server.windows) {
      assert.deepEqual(w.sync.text, server.text, `round ${round}: ${name}`);
      assert.ok(w.sync.saved, `round ${round}: ${name} is saved`);
    }
  }
});

await test('documents: nothing is written twice when the answer, or the server, was lost on the way', () => {
  const sent = [];
  const s = new DocSync('d', { send: (m) => sent.push(m) });
  s.open();
  s.onOpened({ text: [{ i: 'One\n' }], rev: 4, epoch: 'x' });
  s.edit([{ k: 3 }, { i: ' two' }]);
  s.offline();
  s.edit([{ k: 7 }, { i: ' three' }]);
  // The server had taken " two" before it started again.
  s.onOpened({ text: [{ i: 'One two\n' }], rev: 5, epoch: 'y' });
  assert.equal(D.textOf(s.text), 'One two three\n');
  assert.deepEqual([sent.at(-1).rev, sent.at(-1).delta], [5, [{ k: 7 }, { i: ' three' }]]);
});

await test('documents: as Markdown and as a web page; a link of another kind never gets onto the page', () => {
  const doc = [{ i: 'Plan' }, { i: '\n', a: { h: 1 } }, { i: 'Do ' }, { i: 'this', a: { b: true } }, { i: ' now', a: { link: 'https://x.example/a' } }, { i: '\n' }, { i: 'one' }, { i: '\n', a: { list: 'number' } }, { i: 'deep' }, { i: '\n', a: { list: 'number', indent: 1 } }, { i: 'two' }, { i: '\n', a: { list: 'number' } }, { i: 'done' }, { i: '\n', a: { list: 'checked' } }, { i: 'x<y' }, { i: '\n', a: { pre: true } }];
  assert.equal(toMarkdown(doc), '# Plan\n\nDo **this** [now](https://x.example/a)\n\n1. one\n   1. deep\n2. two\n- [x] done\n\n```\nx<y\n```\n');
  const html = toHtml([{ i: 'bad', a: { link: 'javascript:alert(1)', fg: 'red;x' } }, { i: '<b>\n' }], '<T>');
  assert.ok(!html.includes('javascript') && !html.includes('red;x') && html.includes('&lt;b&gt;') && html.includes('<title>&lt;T&gt;</title>'), html.slice(-200));
  assert.deepEqual(docHtml([{ i: 'a' }, { i: '\n', a: { list: 'number' } }, { i: 'b' }, { i: '\n', a: { list: 'number' } }]).map((l) => /data-n="(\d+)\."/.exec(l)?.[1]), ['1', '2']);
});

test('an invitation that names another address of the same server keeps the connection', () => {
  const conn = { state: 'open', host: '127.0.0.1', port: 47800, tls: true };
  const welcome = { addresses: ['172.16.3.72', 'fd00::5'] };
  for (const a of ['172.16.3.72:47800', '172.16.3.72', 'https://172.16.3.72:47800/#123', '[fd00::5]:47800', 'localhost:47800', '127.0.0.1']) assert.equal(isSameServer(a, conn, welcome), true, a);
  for (const a of ['172.16.3.72:47801', 'http://172.16.3.72:47800', '172.16.3.99:47800', 'meet.example', '']) assert.equal(isSameServer(a, conn, welcome), false, a);
  assert.equal(isSameServer('172.16.3.72', { ...conn, host: 'meet.example' }, welcome), false, 'a server elsewhere may have the same private address');
  assert.equal(isSameServer('172.16.3.72', { ...conn, state: 'retry' }, welcome), false);
  assert.equal(isSameServer('172.16.3.72', conn, null), false);
});
