// MQTT codec + client (src/protocols/mqtt.js) against the test broker (mqtt-packet based) over TCP and WebSocket.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import mqttPacket from 'mqtt-packet';
import {
  MqttClient, MqttParser, decodePacket, decodeVarint, describePacket, encodePacket, encodeVarint, parseMqttUrl, reasonName, topicMatches,
} from '../../src/protocols/mqtt.js';
import { fromUtf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
before(async () => { ({ urls } = await startServers({ only: ['mqtt'] })); });
after(async () => { await closeAll(); await stopServers(); });

const wait = (emitter, type, pred = () => true, ms = 3000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { off(); reject(new Error(`timeout waiting for ${type}`)); }, ms);
  const off = emitter.on(type, (v) => { if (pred(v)) { clearTimeout(timer); off(); resolve(v); } });
});
const client = async (opts) => { const c = new MqttClient(opts); c.on('error', () => {}); await c.connect(T); return c; };

describe('mqtt codec', () => {
  test('variable byte integer boundaries', () => {
    for (const [n, len] of [[0, 1], [127, 1], [128, 2], [16383, 2], [16384, 3], [2097151, 3], [2097152, 4], [268435455, 4]]) {
      const b = encodeVarint(n);
      assert.equal(b.length, len, `length of ${n}`);
      assert.deepEqual(decodeVarint(b), { value: n, length: len });
    }
    assert.throws(() => encodeVarint(268435456));
    assert.equal(decodeVarint(Uint8Array.of(0x80)), null);
    assert.throws(() => decodeVarint(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0x01)));
  });

  test('every packet type round-trips (v3.1.1) and matches mqtt-packet bytes', () => {
    const packets = [
      { cmd: 'connect', protocolVersion: 4, clientId: 'abc', clean: true, keepalive: 30, username: 'u', password: 'p', will: { topic: 'w', payload: 'bye', qos: 1, retain: true } },
      { cmd: 'connack', sessionPresent: true, returnCode: 0 },
      { cmd: 'publish', topic: 'a/b', payload: 'hello', qos: 1, retain: true, dup: false, messageId: 7 },
      { cmd: 'puback', messageId: 7 }, { cmd: 'pubrec', messageId: 8 }, { cmd: 'pubrel', messageId: 8 }, { cmd: 'pubcomp', messageId: 8 },
      { cmd: 'subscribe', messageId: 9, subscriptions: [{ topic: 'x/#', qos: 2 }, { topic: 'y/+', qos: 0 }] },
      { cmd: 'suback', messageId: 9, granted: [2, 0x80] },
      { cmd: 'unsubscribe', messageId: 10, unsubscriptions: ['x/#'] }, { cmd: 'unsuback', messageId: 10 },
      { cmd: 'pingreq' }, { cmd: 'pingresp' }, { cmd: 'disconnect' },
    ];
    for (const p of packets) {
      const mine = encodePacket(p, 4);
      const theirs = mqttPacket.generate({ ...p, payload: p.payload !== undefined ? Buffer.from(p.payload) : undefined, password: p.password !== undefined ? Buffer.from(p.password) : undefined, will: p.will ? { ...p.will, payload: Buffer.from(p.will.payload) } : undefined, protocolId: p.cmd === 'connect' ? 'MQTT' : undefined }, { protocolVersion: 4 });
      assert.deepEqual(Buffer.from(mine), theirs, `bytes of ${p.cmd}`);
      const back = decodePacket(mine, 4);
      assert.equal(back.cmd, p.cmd);
      if (p.messageId) assert.equal(back.messageId, p.messageId);
    }
    const c = decodePacket(encodePacket(packets[0], 4), 4);
    assert.equal(c.clientId, 'abc'); assert.equal(c.username, 'u'); assert.equal(fromUtf8(c.password), 'p');
    assert.equal(c.will.topic, 'w'); assert.equal(c.will.qos, 1); assert.equal(c.will.retain, true); assert.equal(fromUtf8(c.will.payload), 'bye');
  });

  test('MQTT 3.1 CONNECT uses MQIsdp / level 3', () => {
    const b = encodePacket({ cmd: 'connect', protocolVersion: 3, clientId: 'old', keepalive: 10 }, 3);
    const p = decodePacket(b, 3);
    assert.equal(p.protocolId, 'MQIsdp'); assert.equal(p.protocolVersion, 3);
    assert.equal(mqttPacket.parser().parse(Buffer.from(b)), 0);
  });

  test('v5 properties, user properties and reason codes are understood by mqtt-packet and back', () => {
    const connect = { cmd: 'connect', protocolVersion: 5, clientId: 'v5', clean: true, keepalive: 20, properties: { sessionExpiryInterval: 300, receiveMaximum: 10, userProperties: { a: '1', b: ['x', 'y'] } }, will: { topic: 'w', payload: 'gone', qos: 0, retain: false, properties: { willDelayInterval: 5, contentType: 'text/plain' } } };
    const bytes = Buffer.from(encodePacket(connect, 5));
    const parser = mqttPacket.parser({ protocolVersion: 5 });
    let parsed; parser.on('packet', (p) => { parsed = p; }); parser.on('error', (e) => { throw e; });
    parser.parse(bytes);
    assert.equal(parsed.properties.sessionExpiryInterval, 300);
    assert.deepEqual({ ...parsed.properties.userProperties }, { a: '1', b: ['x', 'y'] });
    assert.equal(parsed.will.properties.willDelayInterval, 5);
    const back = decodePacket(bytes, 5);
    assert.deepEqual(back.properties, connect.properties);

    const pub = { cmd: 'publish', topic: 't', payload: Buffer.from('x'), qos: 2, messageId: 3, retain: false, dup: false, properties: { payloadFormatIndicator: true, messageExpiryInterval: 60, contentType: 'application/json', responseTopic: 'r', correlationData: Buffer.from([1, 2]), subscriptionIdentifier: 5, userProperties: { k: 'v' } } };
    const theirs = mqttPacket.generate(pub, { protocolVersion: 5 });
    const mine = decodePacket(theirs, 5);
    assert.equal(mine.properties.contentType, 'application/json');
    assert.deepEqual([...mine.properties.correlationData], [1, 2]);
    assert.equal(mine.properties.subscriptionIdentifier, 5);
    assert.deepEqual(mine.properties.userProperties, { k: 'v' });

    for (const p of [{ cmd: 'puback', messageId: 1, reasonCode: 0x10 }, { cmd: 'disconnect', reasonCode: 0x04, properties: { reasonString: 'bye' } }, { cmd: 'auth', reasonCode: 0x18, properties: { authenticationMethod: 'SCRAM', authenticationData: new Uint8Array([9]) } }, { cmd: 'subscribe', messageId: 4, subscriptions: [{ topic: 'a', qos: 1, nl: true, rap: true, rh: 2 }], properties: { subscriptionIdentifier: 77 } }, { cmd: 'unsuback', messageId: 4, granted: [0, 0x11] }]) {
      const b = encodePacket(p, 5);
      const parsed2 = []; const pp = mqttPacket.parser({ protocolVersion: 5 }); pp.on('packet', (x) => parsed2.push(x)); pp.on('error', (e) => { throw e; }); pp.parse(Buffer.from(b));
      assert.equal(parsed2[0].cmd, p.cmd);
      const d = decodePacket(b, 5);
      if (p.reasonCode !== undefined) assert.equal(d.reasonCode, p.reasonCode);
      if (p.subscriptions) assert.deepEqual(d.subscriptions, p.subscriptions);
      if (p.granted) assert.deepEqual(d.granted, p.granted);
    }
    assert.equal(reasonName(0x87), 'Not authorized');
    assert.equal(reasonName(4, { version: 4, cmd: 'connack' }), 'Connection Refused, bad user name or password');
  });

  test('streaming parser splits and joins chunks', () => {
    const a = encodePacket({ cmd: 'publish', topic: 'a', payload: 'x'.repeat(300), qos: 0 }, 4);
    const b = encodePacket({ cmd: 'pingresp' }, 4);
    const all = new Uint8Array([...a, ...b]);
    const parser = new MqttParser(4);
    const got = [];
    for (let i = 0; i < all.length; i += 7) got.push(...parser.push(all.subarray(i, i + 7)));
    assert.deepEqual(got.map((p) => p.cmd), ['publish', 'pingresp']);
    assert.equal(got[0].payload.length, 300);
    assert.match(describePacket(got[0]), /PUBLISH a q0 300B/);
  });

  test('topic filters and URLs', () => {
    assert.ok(topicMatches('a/+/c', 'a/b/c'));
    assert.ok(topicMatches('a/#', 'a'));
    assert.ok(topicMatches('a/#', 'a/b/c'));
    assert.ok(!topicMatches('a/+', 'a/b/c'));
    assert.ok(!topicMatches('#', '$SYS/x'));
    assert.ok(topicMatches('$share/g/a/+', 'a/b'));
    assert.deepEqual(parseMqttUrl('mqtts://h'), { scheme: 'mqtts', ws: false, tls: true, host: 'h', port: 8883, wsUrl: null, username: undefined, password: undefined });
    assert.equal(parseMqttUrl('ws://h:9001').wsUrl, 'ws://h:9001/mqtt');
    assert.equal(parseMqttUrl('wss://h/path').port, 443);
    assert.equal(parseMqttUrl('mqtt://u:p%40@h').password, 'p@');
  });
});

describe('mqtt client against the broker', () => {
  for (const [label, version, key] of [['3.1.1 over TCP', 4, 'mqtt'], ['5.0 over TCP', 5, 'mqtt'], ['3.1 over WebSocket', 3, 'mqttWs'], ['5.0 over WebSocket', 5, 'mqttWs']]) {
    test(`${label}: connect, subscribe, publish QoS 0/1/2 both ways, unsubscribe, disconnect`, async () => {
      const url = urls[key];
      const sub = await client({ url, version, clientId: `sub-${version}-${key}` });
      const pub = await client({ url, version, clientId: `pub-${version}-${key}` });
      const log = [];
      sub.on('packet', (e) => log.push(`${e.dir} ${e.packet.cmd}`));
      const { granted } = await sub.subscribe([{ topic: `t/${key}/${version}/+`, qos: 2 }]);
      assert.deepEqual(granted, [2]);
      for (const qos of [0, 1, 2]) {
        const got = wait(sub, 'message', (m) => m.topic.endsWith(`/q${qos}`));
        const ack = await pub.publish(`t/${key}/${version}/q${qos}`, `payload ${qos}`, { qos });
        if (qos === 0) assert.equal(ack, null);
        else assert.equal(ack.cmd, qos === 1 ? 'puback' : 'pubcomp');
        const m = await got;
        assert.equal(m.text, `payload ${qos}`);
        assert.equal(m.qos, qos);
      }
      assert.ok(log.includes('out pubrec') && log.includes('in pubrel') && log.includes('out pubcomp'), `QoS 2 inbound flow: ${log}`);
      assert.ok(log.includes('out puback'), 'QoS 1 inbound acked');
      const un = await sub.unsubscribe(`t/${key}/${version}/+`);
      if (version === 5) assert.deepEqual(un.granted, [0]);
      const closed = wait(sub, 'close');
      await sub.disconnect();
      await closed;
      await pub.disconnect();
    });
  }

  test('retained messages and v5 retain handling', async () => {
    const url = urls.mqtt;
    const a = await client({ url, version: 5, clientId: 'ret-a' });
    await a.publish('ret/x', 'kept', { qos: 1, retain: true });
    const b = await client({ url, version: 5, clientId: 'ret-b' });
    const got = wait(b, 'message');
    await b.subscribe('ret/#', { qos: 1 });
    const m = await got;
    assert.equal(m.text, 'kept'); assert.equal(m.retain, true);
    // retainHandling 2: no retained messages on subscribe
    const c = await client({ url, version: 5, clientId: 'ret-c' });
    let count = 0; c.on('message', () => count++);
    await c.subscribe([{ topic: 'ret/#', qos: 0, rh: 2 }]);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(count, 0);
    await a.publish('ret/x', '', { qos: 1, retain: true }); // clear
    for (const x of [a, b, c]) await x.disconnect();
  });

  test('v5 noLocal, retainAsPublished, user properties, assigned client id, topic alias', async () => {
    const url = urls.mqtt;
    const c = await client({ url, version: 5, clientId: '', properties: { sessionExpiryInterval: 0 } });
    assert.match(c.clientId, /^auto-/);
    assert.equal(c.connack.properties.userProperties.broker, 'mypm-test');
    await c.subscribe([{ topic: 'nl/a', qos: 0, nl: true }, { topic: 'nl/b', qos: 1, rap: true }]);
    const msgs = [];
    c.on('message', (m) => msgs.push(m));
    await c.publish('nl/a', 'mine', { qos: 0 });
    await c.publish('nl/b', 'kept flag', { qos: 1, retain: true, properties: { userProperties: { trace: 'abc' }, contentType: 'text/plain' } });
    await c.publish('nl/b', 'via alias', { qos: 1, properties: { topicAlias: 3 } });
    await c.publish('', 'alias only', { qos: 1, properties: { topicAlias: 3 } });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!msgs.some((m) => m.topic === 'nl/a'), 'noLocal suppressed own message');
    const kept = msgs.find((m) => m.text === 'kept flag');
    assert.equal(kept.retain, true, 'retainAsPublished keeps the flag');
    assert.deepEqual(kept.properties.userProperties, { trace: 'abc' });
    assert.equal(kept.properties.contentType, 'text/plain');
    assert.ok(msgs.some((m) => m.text === 'alias only' && m.topic === 'nl/b'), 'topic alias resolved by the broker');
    await c.publish('nl/b', '', { qos: 1, retain: true });
    await c.disconnect();
  });

  for (const version of [4, 5]) {
    test(`will message on abnormal close (v${version})`, async () => {
      const url = urls.mqtt;
      const watcher = await client({ url, version, clientId: `will-watch-${version}` });
      await watcher.subscribe(`will/${version}`, { qos: 1 });
      const got = wait(watcher, 'message');
      const dying = await client({ url, version, clientId: `will-dying-${version}`, will: { topic: `will/${version}`, payload: 'gone', qos: 1, retain: false } });
      await dying.end(true); // no DISCONNECT
      const m = await got;
      assert.equal(m.text, 'gone');
      await watcher.disconnect();
    });
  }

  test('v5 DISCONNECT 0x04 sends the will, a normal DISCONNECT does not', async () => {
    const url = urls.mqtt;
    const watcher = await client({ url, version: 5, clientId: 'will5-watch' });
    await watcher.subscribe('will5/#', { qos: 0 });
    const seen = [];
    watcher.on('message', (m) => seen.push(m.topic));
    const a = await client({ url, version: 5, clientId: 'will5-a', will: { topic: 'will5/a', payload: 'x' } });
    await a.disconnect();
    const b = await client({ url, version: 5, clientId: 'will5-b', will: { topic: 'will5/b', payload: 'x' } });
    await b.disconnect({ reasonCode: 0x04 });
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(seen, ['will5/b']);
    await watcher.disconnect();
  });

  test('refused connection reports the reason (v3.1.1 and v5)', async () => {
    for (const version of [4, 5]) {
      const c = new MqttClient({ url: urls.mqtt, version, clientId: `bad-${version}`, username: 'bad', password: 'x' });
      c.on('error', () => {});
      await assert.rejects(c.connect(T), version === 5 ? /Bad User Name or Password/ : /bad user name or password/);
    }
  });

  test('persistent session: clean=false reconnect has sessionPresent', async () => {
    const opts = { url: urls.mqtt, version: 4, clientId: 'persist-1', clean: false };
    const a = await client(opts);
    assert.equal(a.connack.sessionPresent, false);
    await a.subscribe('persist/x', { qos: 1 });
    await a.disconnect();
    const b = await client(opts);
    assert.equal(b.connack.sessionPresent, true);
    const got = wait(b, 'message');
    await b.publish('persist/x', 'still subscribed', { qos: 1 });
    assert.equal((await got).text, 'still subscribed');
    await b.disconnect();
    const cleanup = await client({ ...opts, clean: true });
    await cleanup.disconnect();
  });

  test('keep alive sends PINGREQ and gets PINGRESP', async () => {
    const c = await client({ url: urls.mqtt, version: 4, clientId: 'ka', keepalive: 1 });
    const resp = await wait(c, 'packet', (e) => e.dir === 'in' && e.packet.cmd === 'pingresp', 4000);
    assert.equal(resp.packet.cmd, 'pingresp');
    await c.disconnect();
  });
});
