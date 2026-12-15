// The converter: argument lists, and (where FFmpeg is installed) every format and preset converted for real.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { AUDIO_CODECS, FORMAT_COUNT, FORMATS, formatOf, kindOf, PRESET_GROUPS, PRESETS, VIDEO_FORMATS } from '../../src/convert/formats.js';
import { bitrateFor, convertSteps, filterPath, joinArgs, outputSize, optionsWith, readLog, readProbe, resultSeconds, tempoFilters, videoFilters } from '../../src/convert/args.js';

const run = promisify(execFile);
const source = { kind: 'video', width: 1920, height: 1080, duration: 60, fps: 30, hasVideo: true, hasAudio: true };
const argsOf = (format, options = {}, src = source) => convertSteps({ input: 'in.mov', output: 'out', format, source: src, options });

test('more than 180 formats and 100 presets, no id twice, every preset in a group', () => {
  assert.ok(FORMAT_COUNT >= 180, `formats ${FORMAT_COUNT}`);
  assert.ok(PRESETS.length >= 100, `presets ${PRESETS.length}`);
  for (const list of [FORMATS, PRESETS]) assert.equal(new Set(list.map((x) => x.id)).size, list.length);
  for (const p of PRESETS) { assert.ok(PRESET_GROUPS.some((g) => g.id === p.group), p.id); assert.equal(formatOf(p.format).id, p.format); assert.ok(p.ko && p.en); }
  for (const ext of '3g2 3gp 3gpp amv asf avi f4v flv m1v m2p m4v mjpeg mkv mod mov mp4 mpe mpeg mpg mxf ogm ogv qt ram rmvb swf tod trp ts vob webm wmv wtv'.split(' ')) assert.ok(VIDEO_FORMATS.some((f) => f.ext === ext), `writes ${ext}`);
});

test('sizes keep the shape; "1080p" is the short side and never enlarges', () => {
  const size = (o, s = source) => { const r = outputSize(s, optionsWith(o)); return [r.width, r.height]; };
  assert.deepEqual(size({ height: 720 }), [1280, 720]);
  assert.deepEqual(size({ height: 720 }, { width: 1080, height: 1920 }), [720, 1280]);
  assert.deepEqual(size({ height: 2160 }), [1920, 1080]);
  assert.deepEqual(size({ width: 640 }), [640, 360]);
  assert.deepEqual(size({ rotate: 90 }), [1080, 1920]);
  assert.deepEqual(size({ width: 1080, height: 1920 }), [1080, 1920]);
});

test('trim, speed and size become the right numbers', () => {
  assert.equal(resultSeconds(source, optionsWith({ from: 10, to: 30, speed: 2 })), 10);
  assert.deepEqual(tempoFilters(0.2), ['atempo=0.5', 'atempo=0.5', 'atempo=0.8']);
  assert.deepEqual(tempoFilters(100), ['atempo=100']);
  const [step] = argsOf('mp4', { from: 10, to: 30 });
  assert.deepEqual(step.args.slice(0, 4), ['-ss', '10', '-i', 'in.mov']);
  assert.equal(step.args[step.args.indexOf('-t') + 1], '20');
  assert.ok(bitrateFor(10, 60, 128) < 1200 && bitrateFor(10, 60, 128) > 1000);
});

test('a target size takes two passes, copying takes none', () => {
  const two = argsOf('mp4', { targetMb: 8 });
  assert.equal(two.length, 2);
  assert.ok(two[0].args.includes('null') && !two[0].args.join(' ').includes('0:a') && two[1].args.join(' ').includes('0:a:0?'));
  const copy = argsOf('mkv', { copy: true })[0].args.join(' ');
  assert.match(copy, /-c copy/);
  assert.doesNotMatch(copy, /-vf|libx264/);
});

test('paths cannot break out of a filter', () => {
  assert.equal(filterPath("C:\\sub's\\a.srt"), "'C\\:/sub'\\\\\\''s/a.srt'");
  assert.ok(videoFilters(source, optionsWith({ subtitles: 'a.srt' })).includes("subtitles='a.srt'"));
});

test('facts are read from ffprobe and from the log', () => {
  const probe = readProbe({ format: { duration: '12.5', bit_rate: '1000000', size: '99' }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ rotation: -90 }] }, { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000' }] });
  assert.deepEqual([probe.width, probe.height, probe.fps, probe.duration, probe.hasAudio], [1080, 1920, 29.97, 12.5, true]);
  const log = readLog("Input #0, mov,mp4, from 'a.mp4':\n  Duration: 00:01:02.50, start: 0.0, bitrate: 900 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv), 1280x720 [SAR 1:1 DAR 16:9], 800 kb/s, 25 fps, 25 tbr\n  Stream #0:1: Audio: aac (LC), 44100 Hz, stereo, fltp, 128 kb/s\n");
  assert.deepEqual([log.width, log.height, log.duration, log.fps, log.channels, log.vcodec], [1280, 720, 62.5, 25, 2, 'h264']);
  assert.equal(kindOf('A.MKV'), 'video');
});

// ───────────────────────── for real

let encoders = null;
try { encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').map((l) => l.trim().split(/\s+/)[1]).filter(Boolean); } catch { /* not installed */ }
/** A format or preset whose only sound codec this FFmpeg cannot write (AMR and Speex are left out of many). */
const writable = (format) => format.kind !== 'audio' || format.audio.some((id) => encoders.includes(AUDIO_CODECS[id].encoder));
const skip = encoders ? false : 'FFmpeg is not installed';

async function pool(list, work, n = 8) {
  const left = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (left.length) await work(left.shift()); }));
}

const ffmpeg = (args) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26 });
async function facts(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', file]);
  return readProbe(stdout);
}

test('every video, audio and picture format is written and can be read again', { skip, timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mve-convert-'));
  try {
    const clip = path.join(dir, 'in.mp4');
    const still = path.join(dir, 'in.png');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=d=1.2:s=640x360:r=25', '-f', 'lavfi', '-i', 'sine=440:d=1.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red@0.5:s=300x200,format=rgba', '-frames:v', '1', still]);
    const failures = [];
    const src = { ...source, width: 640, height: 360, duration: 1.2, fps: 25 };
    await pool(FORMATS.filter(writable), async (format) => {
      const image = format.kind === 'image';
      const output = path.join(dir, `${format.id}.${format.ext}`);
      for (const [vcodec, acodec] of image ? [['', '']] : [...format.video.map((v) => [v, '']), ...format.audio.map((a) => ['', a])]) {
        try {
          const steps = convertSteps({ input: image ? still : clip, output, format: format.id, source: image ? { kind: 'image', width: 300, height: 200 } : src, options: { vcodec, acodec }, encoders, passlog: path.join(dir, format.id) });
          for (const step of steps) await ffmpeg(step.args);
          assert.ok(fs.statSync(output).size > 40, 'empty file');
          if (!['xbm', 'ra', 'webp-anim'].includes(format.id)) { const f = await facts(output); if (format.kind !== 'audio') assert.ok(f.width > 0, 'no picture'); if (format.kind === 'audio') assert.ok(f.hasAudio, 'no sound'); if (format.kind === 'video' && format.audio.length) assert.ok(f.hasAudio, 'sound is missing'); }
        } catch (error) { failures.push(`${format.id} ${vcodec}${acodec}: ${String(error.stderr || error.message).trim().split('\n').slice(0, 3).join(' | ')}`); }
      }
    });
    assert.deepEqual(failures, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('every preset converts, at the size it says', { skip, timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mve-preset-'));
  try {
    const clip = path.join(dir, 'in.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=d=0.6:s=1280x720:r=30', '-f', 'lavfi', '-i', 'sine=440:d=0.6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    const src = { ...source, width: 1280, height: 720, duration: 0.6, fps: 30 };
    const failures = [];
    await pool(PRESETS.filter((p) => writable(formatOf(p.format))), async (p) => {
      const output = path.join(dir, `${p.id}.${formatOf(p.format).ext}`);
      try {
        for (const step of convertSteps({ input: clip, output, format: p.format, source: src, options: p.options, encoders, passlog: path.join(dir, p.id) })) await ffmpeg(step.args);
        const f = await facts(output);
        if (p.options.width && p.options.height) assert.deepEqual([f.width, f.height], [p.options.width, p.options.height]);
        else if (p.options.height && p.options.height < 720) assert.equal(f.height, p.options.height);
        if (p.options.targetMb) assert.ok(fs.statSync(output).size <= p.options.targetMb * 1e6, 'too large');
      } catch (error) { failures.push(`${p.id}: ${String(error.stderr || error.message).trim().split('\n').slice(0, 3).join(' | ')}`); }
    });
    assert.deepEqual(failures, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('picture and sound changes run: crop, turn, denoise, stabilise, subtitles, speed, loudness, joining', { skip, timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mve-it's, [x] "));
  try {
    const clip = path.join(dir, 'in.mp4');
    const srt = path.join(dir, 'a.srt');
    const logo = path.join(dir, 'logo.png');
    fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=d=2:s=640x360:r=25', '-f', 'lavfi', '-i', 'sine=440:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=blue:s=80x40', '-frames:v', '1', logo]);
    const src = { ...source, width: 640, height: 360, duration: 2, fps: 25 };
    const out = path.join(dir, 'out.mp4');
    const convert = async (options) => { for (const s of convertSteps({ input: clip, output: out, format: 'mp4', source: src, options, encoders })) await ffmpeg(s.args); return facts(out); };
    const turned = await convert({ crop: { x: 0.25, y: 0, w: 0.5, h: 1 }, rotate: 90, flipH: true, denoise: 40, stabilize: 50, sharpen: 30, brightness: 10, contrast: 5, saturation: -20, deinterlace: true, subtitles: srt, logo, normalize: true, audioDenoise: true });
    assert.deepEqual([turned.width, turned.height], [360, 320]);
    const fast = await convert({ speed: 4 });
    assert.ok(Math.abs(fast.duration - 0.5) < 0.12, `4× speed: ${fast.duration}`);
    const joined = path.join(dir, 'joined.mp4');
    await ffmpeg(joinArgs({ inputs: [{ path: clip, source: src }, { path: logo, source: { kind: 'image', width: 80, height: 40 } }, { path: clip, source: src }], output: joined, format: 'mp4', options: {}, encoders }));
    const j = await facts(joined);
    assert.ok(Math.abs(j.duration - 9) < 0.3 && j.width === 640, `joined ${j.duration}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
