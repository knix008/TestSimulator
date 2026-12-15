// The pure parts of the AI features: speech chunks → caption cues, mask keys and frame lookup, the mask
// file format, and the AI server adapters (request and answer shapes, with a fake sender).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, cuesFromChunks, splitAtSilence, splitChunk, widthOf, wrapLines } from '../../src/ai/cues.js';
import { blendPlanes, covers, maskFrameAt, maskKey, maskSize, maskTimes, packMasks, unpackMasks } from '../../src/render/mask.js';
import {
  chat, chatRequest, defaultConnection, listModels, normalizeConnection, parseJsonArray, readScript, readTitles, readTranslation, testConnection,
  transcribeOnServer, transcriptionBody, translateCues,
} from '../../src/ai/providers.js';
import { normalizeSettings } from '../../src/domain/settings.js';
import { normalizeProject } from '../../src/domain/project.js';

// ───────────────────────── cues

test('cues: sentences become captions with their share of the chunk time', () => {
  const cues = cuesFromChunks([{ text: ' Welcome to the editor. Today we will learn how to cut a clip and add music.', timestamp: [0, 4.8] }]);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Welcome to the editor.');
  assert.equal(cues[0].start, 0);
  assert.ok(cues[0].end > 1 && cues[0].end < 2, `split by length: ${cues[0].end}`);
  assert.equal(cues[1].end, 4.8);
  assert.equal(cues[1].text, 'Today we will learn how to\ncut a clip and add music.');
});

test('cues: never longer than the limits, at most two lines', () => {
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
  const cues = cuesFromChunks([{ text: long, timestamp: [10, 40] }], { maxSeconds: 6, maxChars: 84 });
  assert.ok(cues.length >= 5);
  for (const c of cues) {
    assert.ok(c.end - c.start <= 6.01, `duration ${c.end - c.start}`);
    assert.ok(widthOf(c.text.replace('\n', ' ')) <= 84, c.text);
    assert.ok(c.text.split('\n').length <= 2);
  }
  assert.equal(cues[0].start, 10);
  for (let i = 1; i < cues.length; i += 1) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, 'no overlap');
});

test('cues: short phrases merge, offsets apply, open ends are closed', () => {
  const cues = cuesFromChunks([
    { text: ' Hello,', timestamp: [0, 0.6] },
    { text: ' and welcome', timestamp: [0.6, 1.4] },
    { text: ' to the show', timestamp: [1.5, null] },
  ], { offset: 100, end: 3 });
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, 'Hello, and welcome to the show');
  assert.equal(cues[0].start, 100);
  assert.ok(cues[0].end > 101.5 && cues[0].end <= 103);
});

test('cues: Korean sentences, noise markers dropped', () => {
  assert.equal(cleanText(' [음악] 안녕하세요 (박수) ♪ '), '안녕하세요');
  const cues = cuesFromChunks([
    { text: ' 안녕하세요.', timestamp: [0, 1.76] },
    { text: ' 오늘은 동영상을 자르고 음악을 넣는 방법을 알아보겠습니다.', timestamp: [1.76, 6.6] },
  ]);
  // Together they would last longer than 6 s: two captions.
  assert.deepEqual(cues.map((c) => c.text.replace('\n', ' ')), ['안녕하세요.', '오늘은 동영상을 자르고 음악을 넣는 방법을 알아보겠습니다.']);
  const merged = cuesFromChunks([{ text: ' 안녕하세요.', timestamp: [0, 1] }, { text: ' 오늘은 동영상을 자르고 음악을 넣는 방법을 알아보겠습니다.', timestamp: [1, 5] }]);
  assert.equal(merged.length, 1, 'a short greeting joins the next sentence');
  assert.ok(merged[0].text.includes('\n'), 'wrapped into two lines');
});

test('cues: text without spaces is split by characters', () => {
  const pieces = splitChunk({ text: 'こんにちは。今日は動画を編集します。', start: 0, end: 4 });
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].text, 'こんにちは。');
  assert.equal(wrapLines('一二三四五六七八九十', 12), '一二三四五\n六七八九十');
  assert.equal(widthOf('가a'), 3);
});

test('splitAtSilence cuts long sound at the quietest moment', () => {
  const rate = 100;
  const samples = new Float32Array(rate * 70).fill(0.5);
  samples.fill(0, 25 * rate, 25 * rate + 20); // a quiet moment at 25 s
  const pieces = splitAtSilence(samples, rate, { maxSeconds: 28, window: 0.1 });
  assert.equal(pieces[0].from, 0);
  assert.ok(Math.abs(pieces[0].to - 25 * rate) <= 10, `cut at ${pieces[0].to}`);
  assert.equal(pieces.at(-1).to, samples.length);
  for (const p of pieces) assert.ok(p.to - p.from <= 28 * rate);
  assert.deepEqual(splitAtSilence(new Float32Array(50), rate), [{ from: 0, to: 50 }]);
});

// ───────────────────────── masks

test('mask keys name the media, range and settings', () => {
  assert.equal(maskKey('m1', 1.234, 5), 'mask:v1:m1:1.23-5.00:10:320');
  assert.notEqual(maskKey('m1', 0, 5), maskKey('m1', 0, 6));
  assert.notEqual(maskKey('m1', 0, 5), maskKey('m2', 0, 5));
  assert.deepEqual(maskSize(1920, 1080), { width: 320, height: 192 });
  assert.deepEqual(maskSize(1080, 1920), { width: 192, height: 320 });
  assert.equal(maskTimes(2, 3, 10).length, 11);
  assert.deepEqual(maskTimes(0, 0), [0]);
});

test('mask frame lookup blends the two nearest frames', () => {
  const set = { start: 2, end: 3, fps: 10, count: 11 };
  assert.deepEqual(maskFrameAt(set, 2), { a: 0, b: 1, w: 0 });
  const mid = maskFrameAt(set, 2.25);
  assert.equal(mid.a, 2);
  assert.equal(mid.b, 3);
  assert.ok(Math.abs(mid.w - 0.5) < 1e-9);
  assert.deepEqual(maskFrameAt(set, 0), { a: 0, b: 1, w: 0 }, 'before: the first');
  assert.deepEqual(maskFrameAt(set, 9), { a: 10, b: 10, w: 0 }, 'after: the last');
  assert.deepEqual(maskFrameAt({ count: 1, fps: 0 }, 5), { a: 0, b: 0, w: 0 }, 'a picture');
  assert.equal(maskFrameAt({ count: 0 }, 0), null);
  assert.ok(covers(set, 2.97) && covers(set, 1.97) && !covers(set, 3.2));
  assert.ok(covers({ kind: 'image' }, 99));
  assert.deepEqual([...blendPlanes(new Uint8Array([0, 200]), new Uint8Array([200, 0]), 0.5)], [100, 100]);
});

test('mask sets round-trip through their file format', () => {
  const frames = [new Uint8Array([1, 2, 3, 4, 5, 6]), new Uint8Array([9, 8, 7, 6, 5, 4])];
  const bytes = packMasks({ width: 3, height: 2, fps: 10, start: 1, end: 1.1, frames, kind: 'video' });
  const back = unpackMasks(bytes.buffer.slice(0));
  assert.equal(back.count, 2);
  assert.deepEqual([...back.frames[1]], [9, 8, 7, 6, 5, 4]);
  assert.equal(back.start, 1);
  assert.equal(unpackMasks(new Uint8Array([1, 2, 3])), null);
});

test('removeBg survives saving, only on video and picture clips', () => {
  const p = normalizeProject({
    media: [{ id: 'm1', kind: 'video', name: 'a.mp4', duration: 5 }],
    tracks: [{ id: 't1', kind: 'visual' }],
    clips: [{ id: 'c1', type: 'video', trackId: 't1', mediaId: 'm1', duration: 5, removeBg: true }, { id: 'c2', type: 'text', trackId: 't1', start: 5, duration: 2, removeBg: true, text: { content: 'x' } }],
  });
  assert.equal(p.clips.find((c) => c.id === 'c1').removeBg, true);
  assert.equal(p.clips.find((c) => c.id === 'c2').removeBg, false);
});

// ───────────────────────── AI server adapters

function fakeServer(routes) {
  const seen = [];
  const send = async (request) => {
    seen.push(request);
    const route = routes.find(([method, pattern]) => method === request.method && pattern.test(request.url));
    if (!route) return { status: 404, body: JSON.stringify({ error: { message: 'no route' } }) };
    const answer = route[2](request);
    return { status: answer.status ?? 200, body: typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? answer) };
  };
  return { send, seen };
}

test('Ollama: model list and chat', async () => {
  const server = fakeServer([
    ['GET', /\/api\/tags$/, () => ({ models: [{ name: 'qwen2.5:3b' }, { name: 'gemma3:1b' }] })],
    ['POST', /\/api\/chat$/, (r) => ({ message: { role: 'assistant', content: `<think>hm</think> echo:${JSON.parse(r.body).messages.at(-1).content}` } })],
  ]);
  const config = { url: 'http://127.0.0.1:11434/', key: '', model: 'gemma3:1b' };
  assert.deepEqual(await listModels('ollama', config, server.send), ['gemma3:1b', 'qwen2.5:3b']);
  assert.equal(await chat('ollama', config, { system: 'be brief', prompt: 'hi' }, server.send), 'echo:hi');
  const body = JSON.parse(server.seen[1].body);
  assert.equal(server.seen[1].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages[0], { role: 'system', content: 'be brief' });
});

test('compatible /v1 server: bearer key, models, chat, errors', async () => {
  const server = fakeServer([
    ['GET', /\/v1\/models$/, (r) => (r.headers.Authorization === 'Bearer sk-1' ? { data: [{ id: 'm-a' }] } : { status: 401, body: { error: { message: 'bad key' } } })],
    ['POST', /\/v1\/chat\/completions$/, () => ({ choices: [{ message: { content: 'OK' } }] })],
  ]);
  const config = { url: 'http://localhost:1234/v1', key: 'sk-1', model: 'm-a' };
  const result = await testConnection('compatible', config, server.send);
  assert.deepEqual(result, { models: ['m-a'], reply: 'OK' });
  await assert.rejects(listModels('compatible', { ...config, key: 'wrong' }, server.send), (e) => e.code === 'auth' && /401: bad key/.test(e.message));
  await assert.rejects(chat('compatible', { ...config, model: '' }, { prompt: 'x' }, server.send), (e) => e.code === 'noModel');
});

test('cloud adapters shape their requests', () => {
  const m = chatRequest('messages', { url: 'https://api.anthropic.com', key: 'k', model: 'x' }, { system: 's', prompt: 'p', maxTokens: 10 });
  assert.equal(m.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(m.headers['x-api-key'], 'k');
  assert.equal(m.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.deepEqual(JSON.parse(m.body), { model: 'x', max_tokens: 10, temperature: 0.3, system: 's', messages: [{ role: 'user', content: 'p' }] });
  const g = chatRequest('generate', { url: 'https://generativelanguage.googleapis.com', key: 'g', model: 'flash' }, { prompt: 'p' });
  assert.equal(g.url, 'https://generativelanguage.googleapis.com/v1beta/models/flash:generateContent');
  assert.equal(g.headers['x-goog-api-key'], 'g');
  assert.deepEqual(JSON.parse(g.body).contents, [{ role: 'user', parts: [{ text: 'p' }] }]);
});

test('cloud adapters read their answers and model lists', async () => {
  const server = fakeServer([
    ['GET', /\/v1\/models/, () => ({ data: [{ id: 'b' }, { id: 'a' }] })],
    ['POST', /\/v1\/messages$/, () => ({ content: [{ type: 'text', text: 'Hi ' }, { type: 'text', text: 'there' }] })],
    ['GET', /\/v1beta\/models/, () => ({ models: [{ name: 'models/flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] })],
    ['POST', /generateContent$/, () => ({ candidates: [{ content: { parts: [{ text: 'Yo' }] } }] })],
  ]);
  assert.deepEqual(await listModels('messages', { url: 'https://h', key: 'k' }, server.send), ['a', 'b']);
  assert.equal(await chat('messages', { url: 'https://h', key: 'k', model: 'a' }, { prompt: 'p' }, server.send), 'Hi there');
  assert.deepEqual(await listModels('generate', { url: 'https://g', key: 'k' }, server.send), ['flash']);
  assert.equal(await chat('generate', { url: 'https://g', key: 'k', model: 'flash' }, { prompt: 'p' }, server.send), 'Yo');
  await assert.rejects(listModels('messages', { url: 'https://h', key: '' }, server.send), (e) => e.code === 'noKey');
});

test('translation keeps times and order, in batches', async () => {
  const cues = Array.from({ length: 5 }, (_, i) => ({ start: i, end: i + 1, text: `line ${i}` }));
  const batches = [];
  const ask = async (request) => {
    const texts = JSON.parse(request.prompt.slice(request.prompt.indexOf('[')));
    batches.push(texts.length);
    return `Here you go:\n\`\`\`json\n${JSON.stringify(texts.map((x) => x.toUpperCase()))}\n\`\`\``;
  };
  const done = await translateCues(cues, 'ko', ask, { batch: 2 });
  assert.deepEqual(batches, [2, 2, 1]);
  assert.deepEqual(done.map((c) => [c.start, c.text]), [[0, 'LINE 0'], [1, 'LINE 1'], [2, 'LINE 2'], [3, 'LINE 3'], [4, 'LINE 4']]);
  assert.throws(() => readTranslation('["a"]', 2), (e) => e.code === 'shape');
  assert.deepEqual(readTranslation('1. one\n2. two', 2), ['one', 'two']);
  assert.deepEqual(parseJsonArray('no array'), null);
});

test('scripts and titles are cleaned up', () => {
  assert.equal(readScript('```\n# Script\n**Hello** there.\n```'), 'Hello there.');
  assert.deepEqual(readTitles('["A", "\\"B\\"", "A"]'), ['A', 'B']);
  assert.deepEqual(readTitles('1. First\n- Second'), ['First', 'Second']);
});

test('server speech recognition: multipart body and segments', async () => {
  const { contentType, bytes } = transcriptionBody(new Uint8Array([82, 73, 70, 70]), { model: 'speech-1', language: 'ko' });
  const text = new TextDecoder().decode(bytes);
  assert.match(contentType, /^multipart\/form-data; boundary=/);
  assert.ok(text.includes('name="file"; filename="speech.wav"') && text.includes('RIFF') && text.includes('name="language"\r\n\r\nko'));
  const server = fakeServer([['POST', /\/audio\/transcriptions$/, () => ({ segments: [{ start: 0, end: 2, text: ' Hi.' }] })]]);
  const chunks = await transcribeOnServer({ url: 'http://x/v1', key: '' }, new Uint8Array(4), { model: 'speech-1' }, server.send);
  assert.deepEqual(chunks, [{ text: ' Hi.', timestamp: [0, 2] }]);
  await assert.rejects(transcribeOnServer({ url: 'http://x/v1' }, new Uint8Array(4), {}, server.send), (e) => e.code === 'noModel');
});

test('connection settings: defaults, repair, keys kept', () => {
  assert.equal(defaultConnection().provider, 'ollama');
  assert.equal(defaultConnection().providers.ollama.url, 'http://127.0.0.1:11434');
  const c = normalizeConnection({ provider: 'nope', providers: { compatible: { url: 'ftp://x', key: ' k ', model: 'm' } } });
  assert.equal(c.provider, 'ollama');
  assert.equal(c.providers.compatible.url, 'http://127.0.0.1:1234/v1');
  assert.equal(c.providers.compatible.key, 'k');
  const s = normalizeSettings({ ai: { speechSize: 'huge', speechEngine: 'server', provider: 'messages' } });
  assert.equal(s.ai.speechSize, 'base');
  assert.equal(s.ai.speechEngine, 'server');
  assert.equal(s.ai.provider, 'messages');
});
