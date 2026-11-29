// transports.js: the desktop transports against a fake Tauri engine (invoke/listen implemented with Node sockets,
// following dev/ENGINE-API.md event shapes), and the web transports (global WebSocket / fetch of Node 22).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { desktopTransports, headerPairs, webTransports } from '../../src/protocols/transports.js';
import { MqttClient } from '../../src/protocols/mqtt.js';
import { SocketIOClient } from '../../src/protocols/socketio.js';
import { call, loadFromReflection } from '../../src/protocols/grpc.js';
import { fromBase64, fromUtf8, toBase64, utf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
before(async () => { ({ urls } = await startServers()); });
after(async () => { await closeAll(); await stopServers(); });

/** A fake engine: commands as in ENGINE-API.md, events delivered through listen(name, handler({ payload })). */
function fakeEngine() {
  const listeners = new Map();
  const calls = [];
  const emit = (name, payload) => setTimeout(() => { for (const fn of listeners.get(name) ?? []) fn({ event: name, payload }); }, 0);
  const conns = new Map();
  const listen = async (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); };
  const invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case 'ws_connect': {
        let conn;
        try { conn = await T.ws.connect(args.url, { headers: args.headers, protocols: args.protocols }); } catch (err) { throw `ECONNREFUSED: ${err.message}`; }
        conns.set(args.id, conn);
        conn.on('text', (d) => emit('ws-event', { id: args.id, type: 'text', at: Date.now(), data: d }));
        for (const t of ['binary', 'ping', 'pong']) conn.on(t, (d) => emit('ws-event', { id: args.id, type: t, at: Date.now(), data: toBase64(d) }));
        conn.on('close', (e) => emit('ws-event', { id: args.id, type: 'close', at: Date.now(), code: e.code, reason: e.reason }));
        return { status: 101, headers: conn.handshake.headers, protocol: conn.protocol, extensions: null };
      }
      case 'ws_send': { const c = conns.get(args.id); if (args.kind === 'text') await c.send('text', args.data); else if (args.kind === 'ping') await c.ping(fromBase64(args.data)); else await c.send('binary', fromBase64(args.data)); return null; }
      case 'ws_close': await conns.get(args.id).close(args.code, args.reason); return null;
      case 'sock_open': {
        const s = await T.socket.open({ host: args.host, port: args.port, tls: args.tls });
        conns.set(args.id, s);
        s.on('data', (d) => emit('sock-event', { id: args.id, type: 'data', data: toBase64(d) }));
        s.on('close', () => emit('sock-event', { id: args.id, type: 'close' }));
        return { remoteAddress: s.info.remoteAddress, localAddress: s.info.localAddress, tls: null };
      }
      case 'sock_write': await conns.get(args.id).write(fromBase64(args.data)); return null;
      case 'sock_close': await conns.get(args.id).close(); return null;
      case 'grpc_open': {
        const c = await T.grpc.open({ url: args.url, path: args.path, metadata: args.metadata });
        conns.set(args.id, c);
        c.on('headers', (h) => emit('grpc-event', { id: args.id, type: 'headers', at: Date.now(), headers: h }));
        c.on('message', (m) => emit('grpc-event', { id: args.id, type: 'message', at: Date.now(), data: toBase64(m) }));
        c.on('end', (e) => emit('grpc-event', { id: args.id, type: 'end', at: Date.now(), ...e }));
        c.on('error', (e) => emit('grpc-event', { id: args.id, type: 'error', at: Date.now(), error: `ECONNRESET: ${e.message}` }));
        return {};
      }
      case 'grpc_send': await conns.get(args.id).send(fromBase64(args.data)); return null;
      case 'grpc_end': await conns.get(args.id).end(); return null;
      case 'grpc_cancel': await conns.get(args.id).cancel(); return null;
      case 'http_send': {
        const { req } = args;
        const body = req.body?.kind === 'text' ? req.body.text : req.body?.kind === 'base64' ? fromBase64(req.body.data) : undefined;
        const res = await fetch(req.url, { method: req.method, headers: req.headers, body });
        const buf = new Uint8Array(await res.arrayBuffer());
        if (req.options.stream) emit('http-chunk', { id: req.id, data: toBase64(buf), received: buf.length });
        await new Promise((r) => setTimeout(r, 5));
        return { status: res.status, statusText: res.statusText, headers: [...res.headers], body: toBase64(buf), bodySize: buf.length };
      }
      case 'http_cancel': return null;
      default: throw `EINVAL: unknown command ${cmd}`;
    }
  };
  return { invoke, listen, calls };
}

describe('desktop transports over the engine API', () => {
  test('ws: headers, subprotocol, text, binary, ping/pong, close code', async () => {
    const engine = fakeEngine();
    const D = desktopTransports(engine);
    const conn = await D.ws.connect(urls.ws, { headers: [{ key: 'X-A', value: '1' }], protocols: ['chat'] });
    assert.equal(conn.protocol, 'chat');
    const got = [];
    conn.on('text', (t) => got.push(t));
    conn.on('binary', (b) => got.push([...b]));
    const pong = new Promise((r) => conn.on('pong', r));
    const closed = new Promise((r) => conn.on('close', r));
    await conn.send('text', 'hello');
    await conn.send('binary', Uint8Array.of(1, 2, 3));
    await conn.ping(utf8('p'));
    assert.equal(fromUtf8(await pong), 'p');
    await conn.send('text', 'close:4003:bye');
    const e = await closed;
    assert.deepEqual(got, ['hello', [1, 2, 3]]);
    assert.deepEqual(e, { code: 4003, reason: 'bye' });
    const connect = engine.calls.find(([c]) => c === 'ws_connect')[1];
    assert.deepEqual(connect.headers, [['X-A', '1']]);
    assert.equal(engine.calls.find(([c, a]) => c === 'ws_send' && a.kind === 'binary')[1].data, 'AQID');
  });

  test('errors keep the engine CODE', async () => {
    const D = desktopTransports(fakeEngine());
    await assert.rejects(D.ws.connect('ws://127.0.0.1:1/ws'), (err) => err.code === 'ECONNREFUSED');
  });

  test('socket: MQTT 5 over the engine sock_* commands', async () => {
    const D = desktopTransports(fakeEngine());
    const c = new MqttClient({ url: urls.mqtt, version: 5, clientId: 'desktop-sock' });
    await c.connect(D);
    await c.subscribe('desk/x', { qos: 1 });
    const got = new Promise((r) => c.on('message', r));
    await c.publish('desk/x', 'via engine', { qos: 2 });
    assert.equal((await got).text, 'via engine');
    await c.disconnect();
  });

  test('ws: Socket.IO v4 over ws_* commands', async () => {
    const D = desktopTransports(fakeEngine());
    const c = new SocketIOClient({ url: urls.socketio, version: 4 });
    await c.connect(D);
    assert.deepEqual(await c.emitWithAck('x', [{ a: 1 }, utf8('bin')]).then((a) => [a[0], fromUtf8(a[1])]), [{ a: 1 }, 'bin']);
    await c.close();
  });

  test('grpc: reflection and a call over grpc_* commands', async () => {
    const D = desktopTransports(fakeEngine());
    const schema = await loadFromReflection(D.grpc, { url: urls.grpc });
    const r = await call(D.grpc, { url: urls.grpc, schema, method: 'mypm.echo.Echo/Bidi', messages: [{ message: 'a' }, { message: 'b' }] });
    assert.equal(r.statusName, 'OK');
    assert.deepEqual(r.messages.map((m) => m.echo.message), ['a', 'b']);
  });

  test('http: request and streamed chunks through http_send', async () => {
    const engine = fakeEngine();
    const D = desktopTransports(engine);
    const chunks = [];
    const res = await D.http.request({ method: 'POST', url: `${urls.http}/post`, headers: { 'Content-Type': 'application/json' }, body: '{"a":1}', onChunk: (c) => chunks.push(c) });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(fromUtf8(res.body)).json, { a: 1 });
    assert.ok(chunks.length >= 1);
    assert.equal(engine.calls.find(([c]) => c === 'http_send')[1].req.options.stream, true);
  });
});

describe('web transports (browser APIs)', () => {
  test('capabilities and WebSocket echo with the global WebSocket', async () => {
    const W = webTransports();
    assert.equal(W.ws.capabilities.customHeaders, false);
    assert.equal(W.socket, undefined);
    const conn = await W.ws.connect(urls.ws, { protocols: ['mqtt'] });
    assert.equal(conn.protocol, 'mqtt');
    const got = new Promise((r) => conn.on('binary', r));
    await conn.send('binary', Uint8Array.of(9, 8));
    assert.deepEqual([...(await got)], [9, 8]);
    await assert.rejects(conn.ping(), /cannot send pings/);
    const closed = new Promise((r) => conn.on('close', r));
    await conn.close(1000, 'done');
    assert.equal((await closed).code, 1000);
  });

  test('MQTT over the browser WebSocket', async () => {
    const W = webTransports();
    const c = new MqttClient({ url: urls.mqttWs, version: 4, clientId: 'web-ws' });
    await c.connect(W);
    await c.subscribe('web/t', { qos: 1 });
    const got = new Promise((r) => c.on('message', r));
    await c.publish('web/t', 'browser', { qos: 1 });
    assert.equal((await got).text, 'browser');
    await c.disconnect();
    await assert.rejects(new MqttClient({ url: urls.mqtt }).connect(W), /only available in the desktop app/);
  });

  test('headerPairs accepts every header form', () => {
    assert.deepEqual(headerPairs([['a', 1]]), [['a', '1']]);
    assert.deepEqual(headerPairs([{ key: 'a', value: 'b' }, { key: 'c', value: 'd', disabled: true }, { key: '', value: 'x' }]), [['a', 'b']]);
    assert.deepEqual(headerPairs({ x: 'y' }), [['x', 'y']]);
    assert.deepEqual(headerPairs(null), []);
  });
});
