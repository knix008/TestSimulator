// Subtitles as tracks of a video, and the files they come from; addresses of shared files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { convertSteps, readLog } from '../../src/convert/args.js';
import { keptTracks, languageOfName, readSubtitleText, threeLetters } from '../../src/convert/subtitles.js';
import { directAddress, nameOf } from '../../src/platform/net.js';

const source = { kind: 'video', width: 640, height: 360, duration: 60, hasVideo: true, hasAudio: true, subtitleTracks: [{ codec: 'subrip', language: 'eng' }, { codec: 'hdmv_pgs_subtitle', language: 'fra' }] };
const run = (format, options) => convertSteps({ input: 'in.mkv', output: `o.${format}`, format, source, options }).at(-1).args;
const track = { path: 's.srt', language: 'ko', title: '한국어' };

test('a subtitle file becomes a track in the form its container wants', () => {
  for (const [format, codec] of [['mp4', 'mov_text'], ['mov', 'mov_text'], ['mkv', 'subrip'], ['webm', 'webvtt']]) {
    const a = run(format, { tracks: [track] });
    assert.ok(!a.includes('-sn'), format);
    assert.equal(a[a.indexOf('-c:s:0') + 1], codec);
    assert.ok(a.includes('language=kor') && a.includes('title=한국어'));
    assert.equal(a[a.indexOf('s.srt') + 0], 's.srt');
    assert.ok(a.join(' ').includes('-map 1:0'));
  }
  assert.ok(run('avi', { tracks: [track] }).includes('-sn'), 'AVI holds none');
});

test('tracks stay with a cut, another speed, a logo, a copy and two passes', () => {
  assert.match(run('mp4', { tracks: [track], from: 5 }).join(' '), /-ss 5 -i s\.srt/);
  const fast = run('mkv', { tracks: [track], keepSubtitles: true, speed: 2 }).join(' ');
  assert.match(fast, /-itsscale 0\.5 -i in\.mkv -itsscale 0\.5 -i s\.srt/);
  assert.match(fast, /-map 1:s:0 -map 1:s:1 -map 2:0/);
  assert.match(run('mp4', { tracks: [track], logo: 'l.png' }).join(' '), /-map 2:0/);
  const copied = run('mp4', { tracks: [track], copy: true });
  assert.ok(copied.lastIndexOf('-c:s:0') > copied.indexOf('-c'));
  const two = convertSteps({ input: 'i', output: 'o', format: 'mp4', source, options: { tracks: [track], targetMb: 5 } });
  assert.ok(two[0].args.includes('-sn') && !two[1].args.includes('-sn'));
});

test('tracks of the source are kept where the container can hold them', () => {
  assert.deepEqual(keptTracks(source, 'mp4').map((x) => x.codec), ['mov_text']);
  assert.deepEqual(keptTracks(source, 'matroska').map((x) => x.codec), ['copy', 'copy']);
  assert.deepEqual(readLog('  Stream #0:2(kor): Subtitle: subrip (srt) (default)\n  Stream #0:3[0x4](eng): Subtitle: mov_text (tx3g / 0x67337874)').subtitleTracks, [{ codec: 'subrip', language: 'kor' }, { codec: 'mov_text', language: 'eng' }]);
});

test('languages of names and codes; old encodings', () => {
  assert.equal(languageOfName('My film.ko.srt'), 'ko');
  assert.equal(languageOfName('film_eng.srt'), 'en');
  assert.equal(languageOfName('holiday 2024.srt'), '');
  assert.equal(threeLetters('en'), 'eng');
  assert.equal(threeLetters('?'), 'und');
  assert.equal(readSubtitleText(Uint8Array.of(0xc7, 0xd1, 0xb1, 0xdb)), '한글');
  assert.equal(readSubtitleText(Uint8Array.of(0xff, 0xfe, 0x5c, 0xd5)), '한');
  assert.equal(readSubtitleText(new TextEncoder().encode('한글')), '한글');
});

test('shared pages become addresses of the file', () => {
  assert.equal(directAddress('https://www.dropbox.com/s/abc/clip.mp4?dl=0'), 'https://dl.dropboxusercontent.com/s/abc/clip.mp4?dl=1');
  assert.equal(directAddress('https://drive.google.com/file/d/1AbC-_9/view?usp=sharing'), 'https://drive.usercontent.google.com/download?id=1AbC-_9&export=download&confirm=t');
  assert.equal(directAddress('https://a.example/x.mp4'), 'https://a.example/x.mp4');
  for (const bad of ['', 'x.mp4', 'file:///c:/x', 'javascript:alert(1)']) assert.equal(directAddress(bad), null);
  assert.equal(nameOf('https://a.example/a%20b.mp4?x=1'), 'a b.mp4');
  assert.equal(nameOf('https://a.example/get', "attachment; filename*=UTF-8''%ED%95%9C.mp4"), '한.mp4');
});
