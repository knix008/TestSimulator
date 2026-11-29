// gRPC client (src/protocols/grpc.js) against the @grpc/grpc-js test server (echo.proto + reflection) over node:http2,
// plus gRPC-Web through the test HTTP server's proxy and codec unit tests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, test } from 'node:test';
import {
  Deframer, GrpcSchema, STATUS_NAMES, call, callWeb, encodeGrpcWebRequest, frameMessage, httpToGrpcStatus, loadDescriptorSet,
  loadFromReflection, loadProtoFiles, methodKind, normalizeGrpcUrl, openCall, parseGrpcWebResponse, parseTrailerBlock, statusName,
} from '../../src/protocols/grpc.js';
import { fromUtf8, toBase64, utf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { ECHO_PROTO } from '../servers/grpc-server.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
const ECHO = fs.readFileSync(ECHO_PROTO, 'utf8');
before(async () => { ({ urls } = await startServers({ only: ['grpc', 'http'] })); });
after(async () => { await closeAll(); await stopServers(); });

describe('grpc schema from .proto text', () => {
  test('services, methods and streaming kinds', () => {
    const schema = loadProtoFiles([{ name: 'echo.proto', text: ECHO }]);
    const [svc] = schema.services();
    assert.equal(svc.name, 'mypm.echo.Echo');
    assert.deepEqual(svc.methods.map((m) => [m.name, m.kind]), [['Unary', 'unary'], ['ServerStream', 'server'], ['ClientStream', 'client'], ['Bidi', 'bidi'], ['Fail', 'unary']]);
    assert.equal(svc.methods[0].path, '/mypm.echo.Echo/Unary');
    assert.equal(svc.methods[0].requestType, 'mypm.echo.EchoRequest');
    assert.match(svc.methods[0].comment, /One request/);
    assert.equal(schema.method('Echo/Bidi').kind, 'bidi');
    assert.equal(schema.method('/mypm.echo.Echo/Fail').name, 'Fail');
    assert.equal(schema.method('mypm.echo.Echo.ClientStream').kind, 'client');
    assert.equal(methodKind(true, false), 'client');
    assert.ok(schema.messageTypes().includes('mypm.echo.EchoRequest.Point'));
  });

  test('imports between given files and well-known types', () => {
    const files = {
      'protos/common/types.proto': 'syntax = "proto3"; package shop.common; import "google/protobuf/wrappers.proto"; import "google/protobuf/duration.proto"; message Money { string currency = 1; int64 units = 2; google.protobuf.StringValue note = 3; google.protobuf.Duration ttl = 4; }',
      'protos/shop.proto': 'syntax = "proto3"; package shop; import "common/types.proto"; import "google/protobuf/empty.proto"; import "google/protobuf/struct.proto"; import "google/protobuf/any.proto"; service Shop { rpc Price(google.protobuf.Empty) returns (shop.common.Money); rpc Meta(google.protobuf.Struct) returns (google.protobuf.Any); }',
    };
    const schema = loadProtoFiles(files);
    const m = schema.method('shop.Shop/Price');
    assert.equal(m.requestType, 'google.protobuf.Empty');
    assert.equal(m.responseType, 'shop.common.Money');
    const ex = schema.exampleMessage('shop.common.Money');
    assert.deepEqual(ex, { currency: '', units: '0', note: { value: '' }, ttl: '0s' });
    const bytes = schema.encode('shop.common.Money', { currency: 'EUR', units: '12', note: 'gift', ttl: '1.5s' });
    assert.deepEqual(schema.decode('shop.common.Money', bytes), { currency: 'EUR', units: '12', note: { value: 'gift' }, ttl: '1.5s' });
    assert.throws(() => loadProtoFiles({ 'a.proto': 'syntax = "proto3"; import "missing.proto"; message A { Missing m = 1; }' }), /missing\.proto/);
    assert.throws(() => loadProtoFiles('syntax = "proto3"; message {'), /main\.proto/);
  });

  test('exampleMessage, encode / decode JSON mapping', () => {
    const schema = loadProtoFiles(ECHO);
    const ex = schema.exampleMessage('mypm.echo.EchoRequest');
    assert.deepEqual(Object.keys(ex), ['message', 'big', 'priority', 'tags', 'counts', 'text', 'sent_at', 'origin', 'path', 'flag', 'unsigned_big']);
    assert.equal(ex.big, '0'); assert.equal(ex.priority, 'PRIORITY_UNSPECIFIED'); assert.deepEqual(ex.counts, { key: 0 }); assert.equal(ex.sent_at, '1970-01-01T00:00:00Z');
    const json = { message: 'm', big: '-9223372036854775808', priority: 'HIGH', tags: ['a', 'b'], counts: { x: 1 }, blob: toBase64(Uint8Array.of(1, 2, 3)), sentAt: '2024-02-29T12:00:00.5Z', origin: { x: 1.5 }, path: [{ y: 2 }], unsigned_big: '18446744073709551615' };
    const back = schema.decode('mypm.echo.EchoRequest', schema.encode('mypm.echo.EchoRequest', json));
    assert.equal(back.big, '-9223372036854775808');
    assert.equal(back.unsigned_big, '18446744073709551615');
    assert.equal(back.priority, 'HIGH');
    assert.equal(back.blob, 'AQID');
    assert.equal(back.sent_at, '2024-02-29T12:00:00.500Z');
    assert.deepEqual(back.origin, { x: 1.5, y: 0 });
    assert.deepEqual(back.path, [{ x: 0, y: 2 }]);
    assert.equal(back.flag, false, 'defaults shown');
    assert.equal(back.text, undefined, 'other oneof members absent');
    assert.throws(() => schema.encode('mypm.echo.EchoRequest', { nope: 1 }), /nope: no such field/);
    assert.throws(() => schema.encode('mypm.echo.EchoRequest', { sent_at: 'yesterday' }), /RFC 3339/);
    assert.throws(() => schema.encode('mypm.echo.EchoRequest', { tags: 'x' }), /expected an array/);
    assert.deepEqual(schema.decode('mypm.echo.EchoRequest', schema.encode('mypm.echo.EchoRequest', '{}'), { defaults: false }), {});
  });

  test('descriptor set round trip', () => {
    const schema = loadProtoFiles(ECHO);
    const set = schema.root.toDescriptor('proto3');
    const again = loadDescriptorSet({ file: set.file });
    assert.ok(again instanceof GrpcSchema);
    assert.equal(again.method('Echo/Unary').responseType, 'mypm.echo.EchoReply');
  });
});

describe('grpc calls (h2c) with the .proto schema', () => {
  const schema = loadProtoFiles([{ name: 'echo.proto', text: ECHO }]);

  test('unary with metadata, response headers and trailers', async () => {
    const r = await call(T.grpc, { url: urls.grpc, schema, method: 'mypm.echo.Echo/Unary', metadata: [['x-trace', 'abc'], { key: 'x-off', value: '1', disabled: true }], messages: [{ message: 'hi', big: '9007199254740993', priority: 'LOW', sent_at: '2024-01-02T03:04:05Z' }] });
    assert.equal(r.status, 0); assert.equal(r.statusName, 'OK'); assert.equal(r.ok, true);
    assert.equal(r.messages.length, 1);
    const reply = r.messages[0];
    assert.equal(reply.echo.message, 'hi');
    assert.equal(reply.echo.big, '9007199254740993');
    assert.equal(reply.echo.priority, 'LOW');
    assert.equal(reply.echo.sent_at, '2024-01-02T03:04:05Z');
    assert.equal(reply.metadata['x-trace'], 'abc');
    assert.equal(reply.metadata['x-off'], undefined);
    assert.match(reply.received_at, /^\d{4}-\d\d-\d\dT/);
    assert.ok(r.headers.some(([k, v]) => k === 'x-echo' && v === 'unary'));
    assert.ok(r.trailers.some(([k]) => k === 'grpc-status'));
  });

  test('server streaming', async () => {
    const seen = [];
    const r = await call(T.grpc, { url: `grpc://${urls.grpc}`, schema, method: 'Echo/ServerStream', messages: [{ message: 'tick', count: 4, interval_ms: 5 }], onMessage: (m) => seen.push(m.index) });
    assert.equal(r.statusName, 'OK');
    assert.deepEqual(seen, [0, 1, 2, 3]);
    assert.equal(r.messages[3].echo.message, 'tick #3');
  });

  test('client streaming', async () => {
    const r = await call(T.grpc, { url: urls.grpc, schema, method: 'Echo/ClientStream', messages: [{ message: 'a', big: '5' }, { message: 'b', big: '7' }, '{"message":"c"}'] });
    assert.equal(r.statusName, 'OK');
    assert.deepEqual(r.messages[0], { count: 3, messages: ['a', 'b', 'c'], total_big: '12' });
  });

  test('bidi streaming, interactive', async () => {
    const got = [];
    const c = await openCall(T.grpc, { url: urls.grpc, schema, method: 'Echo/Bidi', onMessage: (m) => got.push(m.echo.message) });
    await c.send({ message: 'one' });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(got, ['one'], 'answer before the stream ends');
    await c.send({ message: 'two', point: { x: 3, y: 4 } });
    await c.end();
    const r = await c.done;
    assert.equal(r.statusName, 'OK');
    assert.deepEqual(got, ['one', 'two']);
    assert.deepEqual(r.messages[1].echo.point, { x: 3, y: 4 });
  });

  test('error status, message and trailers', async () => {
    const r = await call(T.grpc, { url: urls.grpc, schema, method: 'Echo/Fail', messages: [{ code: 5, message: 'no such thing — ünïcode' }] });
    assert.equal(r.status, 5); assert.equal(r.statusName, 'NOT_FOUND'); assert.equal(r.ok, false);
    assert.equal(r.message, 'no such thing — ünïcode');
    assert.ok(r.trailers.some(([k, v]) => k === 'x-fail' && v === 'yes'));
    const r2 = await call(T.grpc, { url: urls.grpc, schema, method: 'Echo/Unary', messages: [{ message: 'invalid' }] });
    assert.equal(r2.statusName, 'INVALID_ARGUMENT');
    const r3 = await call(T.grpc, { url: urls.grpc, method: '/mypm.echo.Echo/Nope', messages: [new Uint8Array(0)] });
    assert.equal(r3.statusName, 'UNIMPLEMENTED');
  });

  test('cancel a server stream', async () => {
    const c = await openCall(T.grpc, { url: urls.grpc, schema, method: 'Echo/ServerStream' });
    await c.send({ message: 'slow', count: 100, interval_ms: 50 });
    await c.end();
    await new Promise((r) => setTimeout(r, 80));
    await c.cancel();
    const r = await c.done;
    assert.equal(r.statusName, 'CANCELLED');
    assert.ok(r.messages.length < 100);
  });

  test('raw bytes without a schema', async () => {
    const bytes = schema.encode('mypm.echo.EchoRequest', { message: 'raw' });
    const r = await call(T.grpc, { url: urls.grpc, method: '/mypm.echo.Echo/Unary', messages: [bytes] });
    assert.ok(r.messages[0] instanceof Uint8Array);
    assert.equal(schema.decode('mypm.echo.EchoReply', r.messages[0]).echo.message, 'raw');
  });
});

describe('grpc server reflection', () => {
  test('lists services and builds the schema (v1), then calls with it', async () => {
    const schema = await loadFromReflection(T.grpc, { url: urls.grpc });
    assert.equal(schema.meta.reflection, 'v1');
    assert.ok(schema.meta.services.includes('mypm.echo.Echo'));
    const names = schema.services().map((s) => s.name);
    assert.ok(names.includes('mypm.echo.Echo'));
    const echo = schema.services().find((s) => s.name === 'mypm.echo.Echo');
    assert.deepEqual(echo.methods.map((m) => m.kind), ['unary', 'server', 'client', 'bidi', 'unary']);
    assert.deepEqual(schema.exampleMessage('mypm.echo.EchoRequest'), loadProtoFiles(ECHO).exampleMessage('mypm.echo.EchoRequest'));
    const r = await call(T.grpc, { url: urls.grpc, schema, method: 'mypm.echo.Echo/Unary', messages: [{ message: 'reflected', sent_at: '2020-05-06T07:08:09.123456789Z', priority: 'HIGH' }] });
    assert.equal(r.messages[0].echo.sent_at, '2020-05-06T07:08:09.123456789Z');
    assert.equal(r.messages[0].echo.priority, 'HIGH');
    const r2 = await call(T.grpc, { url: urls.grpc, schema, method: 'mypm.echo.Echo/ClientStream', messages: [{ message: 'x' }, { message: 'y' }] });
    assert.deepEqual(r2.messages[0].messages, ['x', 'y']);
  });

  test('falls back to v1alpha when v1 is UNIMPLEMENTED', async () => {
    const paths = [];
    const spy = { open: (o) => { paths.push(o.path); return T.grpc.open(o.path.includes('.v1.') ? { ...o, path: '/grpc.reflection.v1.Missing/ServerReflectionInfo' } : o); } };
    const schema = await loadFromReflection(spy, { url: urls.grpc });
    assert.equal(schema.meta.reflection, 'v1alpha');
    assert.deepEqual(paths, ['/grpc.reflection.v1.ServerReflection/ServerReflectionInfo', '/grpc.reflection.v1alpha.ServerReflection/ServerReflectionInfo']);
  });

  test('a server without reflection gives a clear error', async () => {
    const spy = { open: (o) => T.grpc.open({ ...o, path: '/none.Missing/X' }) };
    await assert.rejects(loadFromReflection(spy, { url: urls.grpc }), /UNIMPLEMENTED/);
  });
});

describe('grpc-web', () => {
  test('frames and trailers codec', () => {
    const f = frameMessage(utf8('abc'));
    assert.deepEqual([...f], [0, 0, 0, 0, 3, 97, 98, 99]);
    const trailer = utf8('grpc-status: 3\r\ngrpc-message: bad%20input\r\nx-extra: 1\r\n');
    const body = new Uint8Array([...encodeGrpcWebRequest([utf8('m1'), utf8('m2')]), ...frameMessage(trailer, 0x80)]);
    const d = new Deframer();
    const frames = [...d.push(body.subarray(0, 4)), ...d.push(body.subarray(4, 9)), ...d.push(body.subarray(9))];
    assert.deepEqual(frames.map((x) => x.flag), [0, 0, 0x80]);
    const parsed = parseGrpcWebResponse(body);
    assert.deepEqual(parsed.messages.map(fromUtf8), ['m1', 'm2']);
    assert.equal(parsed.status, 3); assert.equal(parsed.message, 'bad input');
    assert.deepEqual(parseTrailerBlock(trailer)[2], ['x-extra', '1']);
    // -text: concatenated base64 chunks
    const textBody = utf8(toBase64(encodeGrpcWebRequest([utf8('m1')])) + toBase64(frameMessage(utf8('grpc-status: 0\r\n'), 0x80)));
    const t = parseGrpcWebResponse(textBody, { contentType: 'application/grpc-web-text+proto' });
    assert.deepEqual(t.messages.map(fromUtf8), ['m1']); assert.equal(t.status, 0);
    // trailers-only: status in the headers
    assert.equal(parseGrpcWebResponse(new Uint8Array(0), { headers: [['grpc-status', '16'], ['grpc-message', 'who']] }).status, 16);
    assert.equal(parseGrpcWebResponse(new Uint8Array(0)).status, 2);
    assert.equal(httpToGrpcStatus(503), 14);
  });

  test('unary and server streaming through the test proxy (fetch)', async () => {
    const schema = loadProtoFiles(ECHO);
    const r = await callWeb(T.http, { url: urls.grpcWeb, schema, method: 'Echo/Unary', metadata: [['x-web', 'yes']], message: { message: 'over web' } });
    assert.equal(r.statusName, 'OK');
    assert.equal(r.messages[0].echo.message, 'over web');
    assert.equal(r.messages[0].metadata['x-web'], 'yes');
    const s = await callWeb(T.http, { url: urls.grpcWeb, schema, method: 'Echo/ServerStream', message: { message: 's', count: 3 }, text: true });
    assert.deepEqual(s.messages.map((m) => m.index), [0, 1, 2]);
    const e = await callWeb(T.http, { url: urls.grpcWeb, schema, method: 'Echo/Fail', message: { code: 7, message: 'denied' } });
    assert.equal(e.statusName, 'PERMISSION_DENIED'); assert.equal(e.message, 'denied');
  });
});

test('status names and URL normalisation', () => {
  assert.equal(STATUS_NAMES.length, 17);
  assert.equal(statusName(0), 'OK'); assert.equal(statusName(16), 'UNAUTHENTICATED'); assert.equal(statusName(99), 'UNKNOWN_STATUS_99');
  assert.equal(normalizeGrpcUrl('h:1'), 'http://h:1');
  assert.equal(normalizeGrpcUrl('h:1', true), 'https://h:1');
  assert.equal(normalizeGrpcUrl('grpcs://h:1/'), 'https://h:1');
  assert.equal(normalizeGrpcUrl('grpc://h:1'), 'http://h:1');
  assert.equal(normalizeGrpcUrl('https://h'), 'https://h');
});
