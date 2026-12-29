// The live equipment link: MQTT and OPC UA messages against a small broker and server
// written here, addresses, numbers inside messages, and what a value does to the model.
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectPacket, MqttClient, PacketReader, subscribePacket, topicMatches } from '../../src/live/mqtt.js';
import { OpcUaClient, Reader, statusText, Writer } from '../../src/live/opcua.js';
import * as sec from '../../src/live/security.js';
import { LiveLink, normalizeLive, numberIn, parseAddress } from '../../src/live/hub.js';
import { addLink, createModel, makeBlock, parseModel, serializeModel } from '../../src/sim/model.js';
import { Simulation } from '../../src/sim/engine.js';
import { addUnderlay, underlayBounds, underlayDrawing } from '../../src/data/underlay.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (f, ms = 3000) => { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) throw new Error('timed out'); await wait(5); } };
/** Two ends of a pipe; `cut` hands the bytes to the client in small pieces, as a network may. */
function pipe(server, cut = 0) {
  const p = { onData: null, onClose: null, closed: false, close() { p.closed = true; } };
  const back = (bytes) => { const list = cut ? Array.from({ length: Math.ceil(bytes.length / cut) }, (_, i) => bytes.slice(i * cut, (i + 1) * cut)) : [bytes]; for (const b of list) setTimeout(() => p.onData?.(b), 0); };
  p.send = (bytes) => server(bytes, back, p);
  return p;
}
const field = (s) => { const b = new TextEncoder().encode(s); return [b.length >> 8, b.length & 255, ...b]; };

function broker({ user } = {}) {
  const b = { topics: new Set(), acks: [], pipes: [], publish(topic, text, qos = 0) { const body = [...field(topic), ...(qos ? [0, 9] : []), ...new TextEncoder().encode(text)]; const n = body.length; b.back(new Uint8Array([0x30 | (qos << 1), ...(n > 127 ? [(n & 127) | 128, n >> 7] : [n]), ...body])); } };
  const reader = new PacketReader();
  b.accept = (bytes, back) => {
    b.back = back;
    for (const p of reader.push(bytes)) {
      if (p.type === 1) back(new Uint8Array([0x20, 2, 0, user && !(p.body[7] & 128) ? 5 : 0]));
      if (p.type === 8) { for (let at = 2; at < p.body.length;) { const n = (p.body[at] << 8) | p.body[at + 1]; b.topics.add(new TextDecoder().decode(p.body.subarray(at + 2, at + 2 + n))); at += n + 3; } back(new Uint8Array([0x90, 3, p.body[0], p.body[1], 0])); }
      if (p.type === 10) { const n = (p.body[2] << 8) | p.body[3]; b.topics.delete(new TextDecoder().decode(p.body.subarray(4, 4 + n))); }
      if (p.type === 4) b.acks.push(p.body[1]);
    }
  };
  return b;
}

test('MQTT packets: the bytes of the standard', () => {
  assert.deepEqual([...connectPacket({ clientId: 'a', keepAlive: 60 })], [0x10, 13, 0, 4, 77, 81, 84, 84, 4, 2, 0, 60, 0, 1, 97]);
  assert.deepEqual([...connectPacket({ clientId: 'a', user: 'u', password: 'p' })].slice(9, 10), [0xc2]);
  assert.deepEqual([...subscribePacket(10, ['a/b'])], [0x82, 8, 0, 10, 0, 3, 97, 47, 98, 0]);
  assert.equal(connectPacket({ clientId: 'x'.repeat(200) })[1] & 128, 128);
  for (const [f, t, yes] of [['a/+/c', 'a/b/c', true], ['a/#', 'a/b/c', true], ['a/#', 'a', true], ['a/+', 'a/b/c', false], ['#', '$SYS/x', false], ['a', 'a/b', false]]) assert.equal(topicMatches(f, t), yes, `${f} ${t}`);
});

test('MQTT client: values in pieces, acknowledged, and a refusal with its reason', async () => {
  const b = broker(); const got = [];
  const client = new MqttClient({ onMessage: (topic, text) => got.push([topic, text]) });
  await client.connect(pipe(b.accept, 3)); client.subscribe(['line/+']);
  assert.ok(b.topics.has('line/+'));
  b.publish('line/1', '12.5'); b.publish('line/2', `{"motor":{"speed":7},"pad":"${'x'.repeat(200)}"}`, 1);
  await until(() => got.length === 2); await until(() => b.acks.length);
  assert.deepEqual(got[0], ['line/1', '12.5']); assert.equal(numberIn(got[1][1], 'motor.speed'), 7); assert.deepEqual(b.acks, [9]);
  client.end();
  await assert.rejects(new MqttClient({}).connect(pipe(broker({ user: 'x' }).accept)), /not authorized/);
});

test('addresses and the numbers inside messages', () => {
  assert.deepEqual(parseAddress('mqtt', 'broker.local'), { protocol: 'mqtt', host: 'broker.local', port: 1883, url: 'mqtt://broker.local', tls: false });
  assert.equal(parseAddress('opcua', 'opc.tcp://10.0.0.5:4841/server').port, 4841); assert.equal(parseAddress('opcua', '10.0.0.5').port, 4840);
  assert.equal(parseAddress('mqtt', 'wss://x.y/mqtt').protocol, 'wss');
  assert.deepEqual([parseAddress('mqtt', 'mqtts://x').port, parseAddress('mqtt', 'mqtts://x').tls, parseAddress('mqtt', 'ssl://x:99').port], [8883, true, 99]); assert.throws(() => parseAddress('mqtt', 'http://x'), /badAddress/); assert.throws(() => parseAddress('opcua', 'ws://x'), /badAddress/); assert.throws(() => parseAddress('mqtt', ''), /badAddress/);
  for (const [text, key, n] of [['12.5', '', 12.5], [' true ', '', 1], ['stopped', '', 0], ['{"value":3}', '', 3], ['{"a":[4,5]}', 'a.1', 5], ['[8,9]', '', 8], [6n > 5n, '', 1]]) assert.equal(numberIn(text, key), n, String(text));
  for (const text of ['', 'abc', '{broken', '{"a":1}']) assert.ok(Number.isNaN(numberIn(text)), text);
});

test('the link: tags are set, compared, scaled and followed while connected', async () => {
  const b = broker(); const seen = []; const states = [];
  const link = new LiveLink({ tcp: async () => pipe(b.accept), onValue: (tag, v) => seen.push([tag.target, v]), onChange: () => states.push(link.status) });
  const tag = (address, more = {}) => ({ address, field: '', use: 'set', target: address, factor: 1, ...more });
  link.start(normalizeLive({ kind: 'mqtt', url: 'mqtt://plant', tags: [tag('a'), tag('b', { factor: 0.01 })] }));
  await until(() => link.status === 'on' && b.topics.size === 2);
  b.publish('a', '5'); b.publish('b', '80'); b.publish('a', 'oops');
  await until(() => link.valueOf(tag('a'))?.count === 2);
  assert.deepEqual(seen, [['a', 5], ['b', 0.8]]); assert.equal(link.valueOf(tag('a')).problem, 'live.noNumber');
  link.retag([tag('b'), tag('c')]); await until(() => b.topics.has('c')); assert.ok(!b.topics.has('a'));
  link.client.pipe.onClose(null); assert.equal(link.status, 'waiting'); link.stop(); assert.equal(link.status, 'off');
  const web = new LiveLink({}); web.start(normalizeLive({ url: 'mqtt://plant' })); await until(() => web.status === 'off'); assert.equal(web.error, 'live.desktopOnly');
});

// ── OPC UA: a server that knows two values
function opcServer({ policy = null } = {}) {
  const s = { reads: 0, closed: false }; let seq = 0; let rest = new Uint8Array(0);
  const head = (w, id, status = 0) => w.date().u32(id).u32(status).u8(0).u32(0).node('i=0').u8(0);
  const frame = (kind, body) => { const w = new Writer().raw(new TextEncoder().encode(`${kind}F`)).u32(body.length + 8).raw(body); return w.done(); };
  const reply = (id, type, fill, status = 0) => { const w = new Writer().u32(7).u32(1).u32(++seq).u32(id).node(`i=${type}`); head(w, id, status); fill?.(w); return frame('MSG', w.done()); };
  s.accept = (bytes, back) => {
    const all = new Uint8Array(rest.length + bytes.length); all.set(rest); all.set(bytes, rest.length); let at = 0;
    while (all.length - at >= 8) {
      const size = new DataView(all.buffer, at + 4, 4).getUint32(0, true); if (all.length - at < size) break;
      const kind = new TextDecoder().decode(all.subarray(at, at + 3)); const r = new Reader(all.slice(at + 8, at + size)); at += size;
      if (kind === 'HEL') { back(frame('ACK', new Writer().u32(0).u32(65536).u32(65536).u32(0).u32(0).done())); continue; }
      r.u32();
      if (kind === 'OPN') { r.str(); r.bytes(); r.bytes(); r.u32(); const id = r.u32(); const w = new Writer().u32(7).str('p').bytes(null).bytes(null).u32(++seq).u32(id).node('i=449'); head(w, id).u32(0).u32(7).u32(1).date().u32(3600000).bytes(null); back(frame('OPN', w.done())); continue; }
      r.u32(); r.u32(); const id = r.u32(); const type = r.node(); r.node(); r.date(); r.u32(); r.u32(); r.str(); r.u32(); r.node(); r.u8();
      if (type === 'i=461') back(reply(id, 464, (w) => w.node('ns=1;i=5').node('ns=1;i=6').f64(60000).bytes(null).bytes(null).u32(1).str('opc.tcp://x').str('a').str('b').u8(0).u32(0).str(null).str(null).u32(0).bytes(null).u32(1).str(null).u32(2).str('anon').u32(0).str(null).str(null).str(null).str('name').u32(1).str(null).str(null).str(policy).str(null).u8(0)));
      if (type === 'i=467') { r.str(); r.bytes(); r.u32(); r.u32(); s.identity = r.node(); back(reply(id, 470)); }
      if (type === 'i=631') { s.reads += 1; r.f64(); r.u32(); const n = r.u32(); const ids = Array.from({ length: n }, () => { const node = r.node(); r.u32(); r.str(); r.u16(); r.str(); return node; });
        back(reply(id, 634, (w) => { w.u32(n); for (const q of ids) { if (q === 'ns=2;s=Speed') w.u8(5).u8(11).f64(41.5).date(1700000000000); else if (q === 'ns=2;i=70000') w.u8(1).u8(0x80 | 6).u32(2).u32(3).u32(4); else w.u8(2).u32(0x80340000); } })); }
      if (type === 'i=473') s.closed = true;
    }
    rest = all.slice(at);
  };
  return s;
}

test('OPC UA node ids and numbers survive writing and reading', () => {
  for (const id of ['i=85', 'ns=1;i=3000', 'ns=2;i=70000', 'ns=3;s=Line 1.속도', 'ns=1;g=09087e75-8e5e-499b-954f-f2a9603db28a', 'ns=1;b=AQID']) assert.equal(new Reader(new Writer().node(id).done()).node(), id);
  for (const bad of ['x', 'ns=2', 'i=1.5', 'g=12']) assert.throws(() => new Writer().node(bad), /not a node id/);
  const r = new Reader(new Writer().f64(-2.5).date(1700000000000).str('é').str(null).done());
  assert.equal(r.f64(), -2.5); assert.equal(r.date(), 1700000000000); assert.equal(r.str(), 'é'); assert.equal(r.str(), null);
  assert.equal(statusText(0x80340000), 'the node does not exist'); assert.equal(statusText(0x81230000), '0x81230000');
});

test('OPC UA client: session, values, wrong ids, a user name, a refused password', async () => {
  const s = opcServer(); const client = new OpcUaClient({ url: 'opc.tcp://x' });
  await client.connect(pipe(s.accept, 7)); assert.equal(s.identity, 'i=321');
  const got = await client.read(['ns=2;s=Speed', 'nonsense', 'ns=2;i=70000', 'ns=2;s=None']);
  assert.deepEqual(got[0], { value: 41.5, status: 0, at: 1700000000000 }); assert.equal(got[1].status, 0x80330000); assert.deepEqual(got[2].value, [3, 4]); assert.equal(got[3].status, 0x80340000);
  client.end(); assert.ok(s.closed);
  const named = opcServer(); const c2 = new OpcUaClient({ url: 'opc.tcp://x', user: 'u', password: 'p' }); await c2.connect(pipe(named.accept)); assert.equal(named.identity, 'i=324'); c2.end();
  await assert.rejects(new OpcUaClient({ url: 'opc.tcp://x', user: 'u' }).connect(pipe(opcServer({ policy: 'http://opcfoundation.org/UA/SecurityPolicy#Basic256Sha256' }).accept)), /live.notTrusted/);
  // Not an OPC UA server at all.
  await assert.rejects(new OpcUaClient({ url: 'opc.tcp://x' }).connect(pipe((bytes, back) => back(new TextEncoder().encode('HTTP/1.1 400 Bad Request\r\n')))), /not an OPC UA server/);
});

// ── the same, secured: the server unwraps and wraps what the plain one above says
const [ours, theirs, stranger] = await Promise.all([sec.createIdentity(), sec.createIdentity('urn:plant'), sec.createIdentity('urn:stranger')]);
const POLICY = 'http://opcfoundation.org/UA/SecurityPolicy#';
/** `offers`: policies on the list; `spoil(kind, bytes)` may damage an answer; `keys`: whose private key signs. */
function securedServer(policyUri, mode, { offers = [policyUri], spoil = (k, b) => b, keys = theirs } = {}) {
  const s = { opened: 0, seen: [], password: null }; const policy = sec.POLICIES.get(policyUri); const cert = theirs.der; let seq = 50; let rest = new Uint8Array(0); let line = Promise.resolve(); const channels = new Map(); let client; let nonce;
  const head = (w, id) => w.date().u32(id).u32(0).u8(0).u32(0).node('i=0').u8(0);
  const list = (w) => { w.u32(offers.length); for (const uri of offers) w.str('opc.tcp://x').str('a').str('b').u8(0).u32(0).str(null).str(null).u32(0).bytes(cert).u32(mode).str(uri).u32(2).str('anon').u32(0).str(null).str(null).str(null).str('name').u32(1).str(null).str(null).str(null).str(null).u8(0); return w; };
  s.accept = (bytes, back) => {
    const all = sec.concat(rest, bytes); let at = 0;
    while (all.length - at >= 8) { const size = new DataView(all.buffer, at + 4, 4).getUint32(0, true); if (all.length - at < size) break; const p = all.slice(at, at + size); at += size; line = line.then(() => handle(p, back)); }
    rest = all.slice(at);
  };
  async function handle(p, back) {
    const kind = new TextDecoder().decode(p.subarray(0, 3)); const r = new Reader(p); r.at = 8; s.seen.push(p);
    if (kind === 'HEL') { back(new Writer().raw(new TextEncoder().encode('ACKF')).u32(28).u32(0).u32(65536).u32(65536).u32(0).u32(0).done()); return; }
    r.u32();
    if (kind === 'OPN') {
      const uri = r.str(); const own = r.bytes()?.slice(); r.bytes(); s.plain = uri === sec.POLICY_NONE;
      const q = new Reader(s.plain ? p.subarray(r.at) : await sec.unsealOpen(policy, theirs, client = sec.readCertificate(own), p, r.at - 8)); q.u32(); const id = q.u32(); q.node(); q.node(); q.date(); q.u32(); q.u32(); q.str(); q.u32(); q.node(); q.u8(); q.u32(); q.u32(); q.u32(); const from = q.bytes()?.slice(); const token = ++s.opened; const mine = sec.randomBytes(32);
      const body = head(new Writer().u32(++seq).u32(id).node('i=449'), id).u32(0).u32(7).u32(token).date().u32(3600000).bytes(s.plain ? null : mine).done();
      if (s.plain) { const h = new Writer().u32(7).str(uri).bytes(null).bytes(null).done(); back(new Writer().raw(new TextEncoder().encode('OPNF')).u32(8 + h.length + body.length).raw(h).raw(body).done()); return; }
      channels.set(token, { receive: await sec.directionKeys(policy, mine, from, 'receive'), send: await sec.directionKeys(policy, from, mine, 'send') });
      back(spoil('OPN', await sec.sealOpen(policy, keys, client, new Writer().u32(7).str(uri).bytes(cert).bytes(await sec.thumbprint(client.der)).done(), body))); return;
    }
    const token = r.u32(); const q = new Reader(s.plain ? p.subarray(r.at) : await sec.unseal(mode, channels.get(token).receive, p, 8)); q.u32(); const id = q.u32(); const type = q.node(); q.node(); q.date(); q.u32(); q.u32(); q.str(); q.u32(); q.node(); q.u8();
    const w = new Writer().u32(++seq).u32(id);
    if (type === 'i=428') list(head(w.node('i=431'), id));
    else if (type === 'i=461') { q.str(); q.str(); q.localized(); q.u32(); q.str(); q.str(); q.u32(); q.str(); q.str(); q.str(); const n = q.bytes(); const c = q.bytes(); nonce = sec.randomBytes(32); list(head(w.node('i=464'), id).node('ns=1;i=5').node('ns=1;i=6').f64(60000).bytes(nonce).bytes(cert)).u32(0).str(policy.sign.uri).bytes(await sec.rsaSign(policy, keys, sec.concat(c, n))).u32(0); }
    else if (type === 'i=467') { q.str(); s.proven = await sec.rsaVerify(policy, client, q.bytes(), sec.concat(cert, nonce)); q.u32(); q.u32(); q.node(); q.u8(); s.token = q.bytes().slice(); head(w.node('i=470'), id); }
    else if (type === 'i=631') { q.f64(); q.u32(); const n = q.u32(); head(w.node('i=634'), id).u32(n); for (let i = 0; i < n; i++) w.u8(1).u8(11).f64(7.5); } else return;
    const h = new Writer().u32(7).u32(s.plain ? 1 : token).done(); const body = w.done();
    back(s.plain ? new Writer().raw(new TextEncoder().encode('MSGF')).u32(8 + h.length + body.length).raw(h).raw(body).done() : spoil('MSG', await sec.seal('MSG', mode, channels.get(token).send, h, body)));
  }
  return s;
}

test('certificates and key material: the known numbers, and what a certificate says', async () => {
  const hex = (t) => Uint8Array.from(t.match(/../g), (x) => parseInt(x, 16));
  // The published test vector of P_SHA256.
  const seed = sec.concat(new TextEncoder().encode('test label'), hex('a0ba9f936cda311827a6f796ffd5198c'));
  assert.deepEqual(await sec.derive(hex('9bbe436ba940f017b17652849a71db35'), seed, 32), hex('e3f229ba727be17b8d122620557cd453c2aab21d07c3d495329b52d4e61edb5a'));
  const c = sec.readCertificate(ours.der); assert.equal(c.subject, 'MyProductionFlow'); assert.equal(c.size, 256); assert.ok(c.until > Date.now() + 9 * 365 * 86400000 && c.from < Date.now());
  assert.equal(sec.readCertificate(sec.concat(ours.der, theirs.der)).der.length, ours.der.length);
  assert.match(await sec.fingerprint(ours.der), /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/); assert.ok(new TextDecoder('latin1').decode(ours.der).includes(ours.uri));
  for (const n of [0, 1, 40, ours.der.length - 1]) assert.throws(() => sec.readCertificate(ours.der.slice(0, n)));
  for (const key of Object.values(ours.keys)) assert.equal(key.extractable, false);
});

test('OPC UA signed and encrypted: every policy, new keys, and nothing readable on the wire', async () => {
  for (const [policy] of sec.POLICIES) for (const security of ['sign', 'encrypt']) {
    const s = securedServer(policy, sec.MODES[security]); const c = new OpcUaClient({ url: 'opc.tcp://x', security, policy, identity: ours, server: theirs.der, user: 'op', password: 'geheim-1' });
    await c.connect(pipe(s.accept, 700)); assert.ok(s.proven); const wire = new TextDecoder('latin1').decode(sec.concat(...s.seen)); assert.equal(wire.includes('MyProductionFlow'), true);
    assert.ok(!wire.includes('geheim-1')); assert.equal(new TextDecoder('latin1').decode(sec.concat(...s.seen.slice(2))).includes('name'), security === 'sign');
    assert.equal((await c.read(['ns=2;s=A']))[0].value, 7.5); await c.openChannel(1); assert.equal(s.opened, 2); assert.equal((await c.read(['ns=2;s=A', 'ns=2;s=B']))[1].value, 7.5); c.end();
  }
});

test('OPC UA secured: damaged answers, a false server and a weaker offer end the connection', async () => {
  const policy = `${POLICY}Basic256Sha256`; const client = () => new OpcUaClient({ url: 'opc.tcp://x', security: 'encrypt', policy, identity: ours, server: theirs.der });
  const flip = (at) => (k, b) => { const out = b.slice(); out[out.length - at] ^= 1; return out; };
  for (const spoil of [flip(1), flip(200), (k, b) => (k === 'MSG' ? flip(20)(k, b) : b), (k, b) => (k === 'MSG' ? b.slice(0, 40).fill(40, 4, 5).fill(0, 5, 8) : b)]) await assert.rejects(client().connect(pipe(securedServer(policy, 3, { spoil }).accept)), /live.badSignature/);
  await assert.rejects(client().connect(pipe(securedServer(policy, 3, { keys: stranger }).accept)), /live.badSignature/);
  await assert.rejects(client().connect(pipe(securedServer(policy, 3, { offers: [policy, `${POLICY}Aes256_Sha256_RsaPss`] }).accept)), /live.badSignature/);
  // The same answer twice.
  let last = null; await assert.rejects(client().connect(pipe(securedServer(policy, 3, { spoil: (k, b) => { const out = last ?? b; if (k === 'MSG') last = b; return out; } }).accept)), /live.badSignature|no answer/);
  await assert.rejects(new OpcUaClient({ url: 'opc.tcp://x', security: 'sign', policy: `${POLICY}Basic128Rsa15`, identity: ours, server: theirs.der }).connect(pipe(() => {})), /live.noSecurity/);
});

test('certificates of the link: asked once, remembered, refused, and TLS with an accepted one', async () => {
  const policy = `${POLICY}Aes256_Sha256_RsaPss`; const print = await sec.fingerprint(theirs.der); const tag = { address: 'ns=2;s=A', field: '', factor: 1, use: 'show', target: '' }; const asked = []; const pins = {};
  const make = (answer) => { const s = securedServer(policy, 3); return new LiveLink({ tcp: async () => pipe(s.accept), identity: async () => ours, pinOf: (k) => pins[k], trust: async (q) => { asked.push(q); if (answer) pins[q.server] = q.fingerprint; return answer; } }); };
  const config = normalizeLive({ kind: 'opcua', url: 'opc.tcp://plant', security: 'encrypt', interval: 0.1, tags: [tag] });
  const no = make(false); no.start(config); await until(() => no.status === 'off'); assert.equal(no.error, 'live.notTrusted');
  const yes = make(true); yes.start(config); await until(() => yes.valueOf(tag)?.value === 7.5); yes.stop(); assert.equal(asked[1].fingerprint, print); assert.equal(asked[1].server, 'plant:4840');
  const again = make(false); again.start(config); await until(() => again.valueOf(tag)?.value === 7.5); again.stop(); assert.equal(asked.length, 2);
  const none = make(true); none.start({ ...config, security: 'sign' }); await until(() => none.status === 'off'); assert.equal(none.error, 'live.noSecurity');
  const b = broker(); const opened = []; const text = btoa(String.fromCharCode(...theirs.der));
  const tls = new LiveLink({ tcp: async (h, p, o) => { opened.push([p, o.tls, o.pin]); if (o.pin !== print) throw `cert:${text}`; return pipe(b.accept); }, trust: async () => true });
  tls.start(normalizeLive({ url: 'mqtts://plant' })); await until(() => tls.status === 'on'); tls.stop(); assert.deepEqual(opened, [[8883, true, null], [8883, true, print]]);
});

test('OPC UA over the link: polled again and again until it is stopped', async () => {
  const s = opcServer(); const link = new LiveLink({ tcp: async () => pipe(s.accept) }); const tag = { address: 'ns=2;s=Speed', field: '', factor: 2, use: 'compare', target: '' };
  link.start(normalizeLive({ kind: 'opcua', url: 'opc.tcp://x', interval: 0.1, tags: [tag] }));
  await until(() => s.reads >= 2); assert.equal(link.valueOf(tag).value, 83); link.stop(); const n = s.reads; await wait(250); assert.equal(s.reads, n);
});

test('a live value changes the running model: times, parameters, counts', () => {
  const m = createModel('t'); m.settings.duration = 200;
  const add = (type, name, x, props = {}) => { const b = makeBlock(m, type, x, 0, { name, props }); m.blocks.push(b); return b; };
  const C = (value) => ({ type: 'constant', value });
  const s = add('source', 'S', 0, { interarrival: C(1) }); const q = add('queue', 'Q', 5); const p = add('process', 'P', 10, { time: C(10) }); const e = add('sink', 'E', 20); add('parameter', 'Rate', 0, { value: 3 });
  for (const [a, b] of [[s, q], [q, p], [p, e]]) addLink(m, { block: a.id, port: 0 }, { block: b.id, port: 0 });
  const sim = new Simulation(m); sim.runUntil(100); const before = sim.results().kpi.completed;
  assert.ok(sim.setInput('P.time', 2)); assert.ok(sim.setInput('Rate', 9)); assert.ok(!sim.setInput('P.nothing', 1)); assert.ok(!sim.setInput('Nobody.time', 1));
  sim.runUntil(200); const after = sim.results().kpi.completed - before;
  assert.ok(before <= 10 && after >= 44, `${before} then ${after}`);
  assert.deepEqual(m.blocks.find((b) => b.name === 'P').props.time, C(10)); // the design itself stays
});

test('the live link and the floor plan are saved with the model; a password never is', () => {
  const m = createModel('t');
  m.live = normalizeLive({ kind: 'opcua', url: 'opc.tcp://x', user: 'u', password: 'secret', tags: [{ address: 'i=85', use: 'weird', factor: 'x' }] });
  assert.deepEqual(m.live.tags[0], { address: 'i=85', field: '', use: 'show', target: '', factor: 1 }); assert.equal(m.live.security, 'none');
  assert.equal(normalizeLive({ security: 'encrypt' }).security, 'encrypt'); assert.equal(normalizeLive({ security: 'weak' }).security, 'none');
  m.underlay = addUnderlay('hall.dxf', { lines: [[0, 0, 10, 0], [10, 0, 10, 4]], texts: [{ x: 1, y: 1, h: 0.5, rot: 0, text: 'Hall' }], width: 10, height: 4 }, { x: 2, y: 3, rot: 90, scale: 2 });
  const text = serializeModel(m); assert.ok(!text.includes('secret'));
  const back = parseModel(text); const model = back.model ?? back;
  assert.deepEqual(model.live, m.live); assert.deepEqual(underlayDrawing(model.underlay).lines, [[0, 0, 10, 0], [10, 0, 10, 4]]);
  const b = underlayBounds(model.underlay); for (const [k, v] of Object.entries({ x0: -6, y0: 3, x1: 2, y1: 23 })) assert.ok(Math.abs(b[k] - v) < 1e-9, `${k} ${b[k]}`);
});
