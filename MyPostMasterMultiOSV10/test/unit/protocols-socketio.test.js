// Socket.IO / Engine.IO client (src/protocols/socketio.js) against a real socket.io 4 server (allowEIO3 → v2 too).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { SocketIOClient, decodeSocketPacket, deconstruct, describeSocketPacket, encodeSocketPacket, reconstruct, socketIoUrl } from '../../src/protocols/socketio.js';
import { fromUtf8, utf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
before(async () => { ({ urls } = await startServers({ only: ['socketio'] })); });
after(async () => { await closeAll(); await stopServers(); });

const wait = (emitter, type, pred = () => true, ms = 3000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { off(); reject(new Error(`timeout waiting for ${type}`)); }, ms);
  const off = emitter.on(type, (v) => { if (pred(v)) { clearTimeout(timer); off(); resolve(v); } });
});
const waitEvent = (c, name, ms) => wait(c, 'event', (e) => e.event === name, ms);

describe('socket.io codec', () => {
  test('encode / decode packets', () => {
    assert.equal(encodeSocketPacket({ type: 2, nsp: '/', data: ['hi', 1] }), '2["hi",1]');
    assert.equal(encodeSocketPacket({ type: 2, nsp: '/admin', id: 12, data: ['x'] }), '2/admin,12["x"]');
    assert.equal(encodeSocketPacket({ type: 0, nsp: '/', data: { token: 't' } }), '0{"token":"t"}');
    assert.equal(encodeSocketPacket({ type: 5, nsp: '/', attachments: 1, data: ['b', { _placeholder: true, num: 0 }] }), '51-["b",{"_placeholder":true,"num":0}]');
    assert.deepEqual(decodeSocketPacket('2/admin,12["x",{"a":1}]'), { type: 2, typeName: 'EVENT', nsp: '/admin', id: 12, data: ['x', { a: 1 }], attachments: 0 });
    assert.deepEqual(decodeSocketPacket('0'), { type: 0, typeName: 'CONNECT', nsp: '/', id: undefined, data: undefined, attachments: 0 });
    assert.equal(decodeSocketPacket('62-/n,3[{"_placeholder":true,"num":1}]').attachments, 2);
    assert.equal(decodeSocketPacket('44{"message":"no"}').data.message, 'no');
    assert.equal(decodeSocketPacket('1/admin,').nsp, '/admin');
    assert.throws(() => decodeSocketPacket('9'));
  });

  test('binary placeholders', () => {
    const bin = utf8('abc');
    const { data, attachments } = deconstruct(['e', { nested: [bin] }, bin]);
    assert.deepEqual(data, ['e', { nested: [{ _placeholder: true, num: 0 }] }, { _placeholder: true, num: 1 }]);
    assert.equal(attachments.length, 2);
    const back = reconstruct(data, attachments);
    assert.equal(fromUtf8(back[1].nested[0]), 'abc');
  });

  test('URLs: namespace from the path, EIO by version', () => {
    assert.deepEqual(socketIoUrl('http://h:1/admin', { version: 4 }), { wsUrl: 'ws://h:1/socket.io/?EIO=4&transport=websocket', nsp: '/admin', query: {} });
    assert.equal(socketIoUrl('https://h?x=1', { version: 2 }).wsUrl, 'wss://h/socket.io/?x=1&EIO=3&transport=websocket');
    assert.equal(socketIoUrl('h:2', { path: 'custom/', version: 3 }).wsUrl, 'ws://h:2/custom/?EIO=4&transport=websocket');
  });
});

for (const version of [4, 3, 2]) {
  describe(`socket.io v${version} client`, () => {
    test('handshake, welcome, emit, echo, onAny and packet log', async () => {
      const c = new SocketIOClient({ url: urls.socketio, version, auth: version > 2 ? { user: 'me' } : undefined, query: { q: '1' } });
      const log = [];
      c.on('packet', (e) => log.push(e));
      const welcome = waitEvent(c, 'welcome');
      const res = await c.connect(T);
      assert.equal(res.nsp, '/');
      assert.equal(c.eio, version === 2 ? 3 : 4);
      assert.ok(c.handshake.sid);
      const w = (await welcome).args[0];
      assert.equal(w.eio, version === 2 ? 3 : 4);
      if (version > 2) assert.deepEqual(w.auth, { user: 'me' });
      assert.equal(w.query.q, '1');
      const any = [];
      c.onAny((name, ...args) => any.push([name, args]));
      const echo = waitEvent(c, 'echo');
      await c.emitEvent('echo', ['hello', 42, { deep: [true, null] }]);
      assert.deepEqual((await echo).args, ['hello', 42, { deep: [true, null] }]);
      assert.ok(any.some(([n]) => n === 'echo'));
      assert.ok(log.some((e) => e.dir === 'out' && /EVENT/.test(describeSocketPacket(e))));
      await c.close();
    });

    test('acks both ways', async () => {
      const c = new SocketIOClient({ url: urls.socketio, version });
      await c.connect(T);
      const reply = await c.emitWithAck('sum', [1, 2, 'three']);
      assert.deepEqual(reply, [1, 2, 'three']);
      // server asks, client acks, server reports the ack
      c.onEvent('question', function question(text, ack) { assert.equal(text, 'name?'); assert.equal(typeof ack, 'function'); ack('mypm', 1); });
      const answer = waitEvent(c, 'answer');
      await c.emitEvent('ask', ['name?']);
      assert.deepEqual((await answer).args[0], ['mypm', 1]);
      await c.close();
    });

    test('binary attachments', async () => {
      const c = new SocketIOClient({ url: urls.socketio, version });
      await c.connect(T);
      const back = waitEvent(c, 'binary');
      const bytes = Uint8Array.from([0, 1, 2, 254, 255]);
      await c.emitEvent('binary', [{ name: 'file.bin', data: bytes }, utf8('second')]);
      const e = await back;
      assert.equal(e.binary, true);
      assert.deepEqual([...e.args[0].data], [...bytes]);
      assert.equal(e.args[0].name, 'file.bin');
      assert.equal(fromUtf8(e.args[1]), 'second');
      const acked = await c.emitWithAck('binack', [utf8('x')]);
      assert.equal(fromUtf8(acked[0]), 'x');
      await c.close();
    });

    test('namespaces: auth accepted, auth refused, leave', async () => {
      const c = new SocketIOClient({ url: urls.socketio, version, query: version === 2 ? { token: 'secret' } : {} });
      await c.connect(T);
      const welcome = wait(c, 'event', (e) => e.event === 'welcome' && e.nsp === '/admin');
      const r = await c.join('/admin', { auth: { token: 'secret' } });
      assert.equal(r.nsp, '/admin');
      assert.equal((await welcome).args[0].nsp, '/admin');
      const echo = wait(c, 'event', (e) => e.event === 'echo' && e.nsp === '/admin');
      await c.emitEvent('echo', ['in admin'], { nsp: '/admin' });
      assert.deepEqual((await echo).args, ['in admin']);
      const ack = await c.emitWithAck('x', [5], { nsp: '/admin' });
      assert.deepEqual(ack, [5]);
      await c.disconnect('/admin');
      assert.equal(c.namespaces.get('/admin').connected, false);
      await c.close();
      if (version > 2) {
        const bad = new SocketIOClient({ url: `${urls.socketio}/admin`, version, auth: { token: 'wrong' } });
        const errEvent = wait(bad, 'connect_error');
        await assert.rejects(bad.connect(T), /not authorized/);
        assert.equal((await errEvent).data.hint, 'auth { token: "secret" }');
        await bad.close();
      } else {
        const bad = new SocketIOClient({ url: urls.socketio, version, query: { token: 'wrong' } });
        await bad.connect(T);
        await assert.rejects(bad.join('/admin'), /secret/); // v2 servers send only the error data
        await bad.close();
      }
    });

    test('server disconnect and heartbeat', async () => {
      const c = new SocketIOClient({ url: urls.socketio, version });
      await c.connect(T);
      // the test server pings every 2 s (EIO4: server ping → client pong; EIO3: client ping → server pong)
      const beat = wait(c, 'packet', (e) => (version === 2 ? e.dir === 'in' && e.engine === 'pong' : e.dir === 'out' && e.engine === 'pong'), 4500);
      await beat;
      const gone = wait(c, 'disconnect');
      await c.emitEvent('bye');
      assert.equal((await gone).reason, 'io server disconnect');
      await c.close();
    });
  });
}
