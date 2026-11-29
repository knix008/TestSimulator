// text/event-stream parser (src/protocols/sse.js): spec edge cases and the test server's /sse stream.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SseParser, formatSse, parseSse } from '../../src/protocols/sse.js';
import { utf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
before(async () => { ({ urls } = await startServers({ only: ['http'] })); });
after(async () => { await closeAll(); await stopServers(); });

test('basic fields, default type, multi-line data, last event id', () => {
  const events = parseSse('data: one\n\nevent: custom\ndata: a\ndata: b\nid: 7\n\ndata:no space\n\n');
  assert.deepEqual(events, [
    { type: 'message', data: 'one', id: '' },
    { type: 'custom', data: 'a\nb', id: '7' },
    { type: 'message', data: 'no space', id: '7' },
  ]);
});

test('CRLF, CR and LF line ends, also mixed', () => {
  for (const nl of ['\r\n', '\r', '\n']) {
    assert.deepEqual(parseSse(`data: x${nl}data: y${nl}${nl}`).map((e) => e.data), ['x\ny'], JSON.stringify(nl));
  }
  assert.deepEqual(parseSse('data: a\r\n\rdata: b\n\r\n').map((e) => e.data), ['a', 'b']);
});

test('CR at a chunk end followed by LF in the next chunk is one line end', () => {
  const p = new SseParser();
  const out = [...p.push('data: a\r'), ...p.push('\n\r'), ...p.push('\n')];
  assert.deepEqual(out.map((e) => e.data), ['a']);
});

test('BOM only at the very start, comments, unknown fields, empty data', () => {
  const comments = [];
  const p = new SseParser({ onComment: (c) => comments.push(c) });
  const out = [...p.push('﻿: hello\nfoo: bar\ndata\n\n'), ...p.push('data: ﻿kept\n\n')];
  assert.deepEqual(comments, ['hello']);
  assert.deepEqual(out.map((e) => e.data), ['', '﻿kept']);
  assert.deepEqual(parseSse('event: x\n\n'), [], 'no data → no event');
  assert.deepEqual(parseSse('data:\n\n').map((e) => e.data), ['']);
  assert.deepEqual(parseSse('data:  two spaces\n\n').map((e) => e.data), [' two spaces']);
});

test('id with NUL is ignored, empty id resets, retry must be digits', () => {
  const retries = [];
  const p = new SseParser({ onRetry: (ms) => retries.push(ms) });
  const out = [...p.push('id: 1\ndata: a\n\nid: 2\0x\ndata: b\n\nid\ndata: c\n\nretry: 1500\nretry: 2s\nretry: -1\ndata: d\n\n')];
  assert.deepEqual(out.map((e) => e.id), ['1', '1', '', '']);
  assert.deepEqual(retries, [1500]);
  assert.equal(out[3].retry, 1500);
  assert.equal(p.retry, 1500);
});

test('UTF-8 split across byte chunks; unterminated last event dropped at end()', () => {
  const bytes = utf8('data: 한국어 🎉\n\ndata: tail');
  const p = new SseParser();
  const out = [];
  for (const b of bytes) out.push(...p.push(Uint8Array.of(b)));
  out.push(...p.end());
  assert.deepEqual(out.map((e) => e.data), ['한국어 🎉']);
});

test('formatSse round trip', () => {
  const text = formatSse({ type: 'update', id: 3, retry: 10, data: 'l1\nl2', comment: 'c' });
  assert.equal(text, ': c\nevent: update\nid: 3\nretry: 10\ndata: l1\ndata: l2\n\n');
  assert.deepEqual(parseSse(text), [{ type: 'update', data: 'l1\nl2', id: '3', retry: 10 }]);
});

test('streams the test server /sse through an HttpTransport', async () => {
  const events = [];
  const comments = [];
  const p = new SseParser({ onEvent: (e) => events.push(e), onComment: (c) => comments.push(c) });
  const res = await T.http.request({ url: `${urls.http}/sse?count=4&interval=5&retry=1234`, headers: [['Accept', 'text/event-stream']], onChunk: (c) => p.push(c) });
  p.end();
  assert.equal(res.status, 200);
  assert.match(res.headers.find(([k]) => k === 'content-type')[1], /text\/event-stream/);
  assert.deepEqual(comments, ['MyPostMaster test stream']);
  assert.equal(p.retry, 1234);
  assert.deepEqual(events.map((e) => e.type), ['message', 'tick', 'tick', 'message', 'done']);
  assert.equal(JSON.parse(events[0].data).i, 0);
  assert.match(events[1].data, /\ndata: |line 2 of 1/);
  assert.equal(events[1].data.split('\n').length, 2);
  assert.equal(events[3].id, '3');
  // resume with Last-Event-ID
  const p2 = new SseParser();
  const more = [];
  await T.http.request({ url: `${urls.http}/sse?count=1&interval=1`, headers: [['Last-Event-ID', '10']], onChunk: (c) => more.push(...p2.push(c)) });
  assert.equal(more[0].id, '11');
});
