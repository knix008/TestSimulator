// A small MQTT 3.1 / 3.1.1 / 5.0 broker for the tests, over TCP and WebSocket (subprotocol "mqtt").
// It uses the independent `mqtt-packet` codec (not src/protocols/mqtt.js), so the client codec is checked against
// another implementation. Supports QoS 0/1/2 both ways, retained messages, wills (also v5 "disconnect with will"),
// wildcard subscriptions, v5 subscription options (noLocal, retainAsPublished, retainHandling), v5 user properties,
// inbound topic aliases, assigned client ids, persistent sessions (clean = false → sessionPresent), keep alive.
// Username "bad" is refused (bad user name or password).
import net from 'node:net';
import http from 'node:http';
import mqttPacket from 'mqtt-packet';
import { WebSocketServer } from 'ws';

const validFilter = (f) => f.length > 0 && f.split('/').every((part, i, all) => (part.includes('#') ? part === '#' && i === all.length - 1 : !part.includes('+') || part === '+'));
function matches(filter, topic) {
  const f = filter.split('/'), t = topic.split('/');
  if ((f[0] === '#' || f[0] === '+') && topic.startsWith('$')) return false;
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length || (f[i] !== '+' && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
}

export async function startMqttBroker({ host = '127.0.0.1' } = {}) {
  const clients = new Map();   // clientId → client
  const sessions = new Map();  // clientId → { subs } kept for clean = false
  const retained = new Map();  // topic → { payload, qos, properties }
  const sockets = new Set();
  const log = [];

  function attach(conn) {
    const parser = mqttPacket.parser({ protocolVersion: 4 });
    const c = { conn, id: null, version: 4, subs: new Map(), will: null, nextMid: 1, outbound: new Map(), inQos2: new Set(), aliases: new Map(), alive: true, timer: null, last: Date.now() };
    const send = (packet) => { if (!c.alive) return; try { conn.write(mqttPacket.generate(packet, { protocolVersion: c.version })); } catch (err) { log.push(`generate ${packet.cmd}: ${err.message}`); } };
    c.send = send;
    const close = (publishWill) => {
      if (!c.alive) return;
      c.alive = false;
      clearInterval(c.timer);
      if (c.id && clients.get(c.id) === c) clients.delete(c.id);
      if (publishWill && c.will) route({ topic: c.will.topic, payload: c.will.payload, qos: c.will.qos, retain: c.will.retain, properties: c.will.properties }, null);
      if (c.clean === false && c.id) sessions.set(c.id, { subs: c.subs });
      conn.close();
    };
    c.close = close;
    parser.on('packet', (p) => { c.last = Date.now(); try { handle(c, p); } catch (err) { log.push(`handle ${p.cmd}: ${err.stack}`); close(true); } });
    parser.on('error', (err) => { log.push(`parse: ${err.message}`); close(true); });
    conn.onData((buf) => parser.parse(buf));
    conn.onClose(() => close(true));
    c.parser = parser;
    return c;
  }

  function handle(c, p) {
    const v5 = c.version === 5;
    switch (p.cmd) {
      case 'connect': {
        c.version = p.protocolVersion; c.versionLocked = true; c.parser.settings.protocolVersion = p.protocolVersion;
        const v5c = c.version === 5;
        if (p.username === 'bad') { c.send(v5c ? { cmd: 'connack', reasonCode: 0x86, sessionPresent: false } : { cmd: 'connack', returnCode: 4, sessionPresent: false }); setTimeout(() => c.close(false), 20); return; }
        let id = p.clientId, assigned = false;
        if (!id) {
          if (!v5c && p.clean === false) { c.send({ cmd: 'connack', returnCode: 2, sessionPresent: false }); setTimeout(() => c.close(false), 20); return; }
          id = `auto-${Math.random().toString(16).slice(2, 10)}`; assigned = true;
        }
        const old = clients.get(id);
        if (old) { if (old.version === 5) old.send({ cmd: 'disconnect', reasonCode: 0x8e }); old.close(false); }
        c.id = id; c.clean = p.clean; c.keepalive = p.keepalive;
        c.will = p.will ? { ...p.will } : null;
        let sessionPresent = false;
        if (p.clean === false && sessions.has(id)) { c.subs = sessions.get(id).subs; sessionPresent = true; }
        if (p.clean) sessions.delete(id);
        clients.set(id, c);
        const connack = { cmd: 'connack', sessionPresent };
        if (v5c) {
          connack.reasonCode = 0;
          connack.properties = { topicAliasMaximum: 10, receiveMaximum: 100, retainAvailable: true, wildcardSubscriptionAvailable: true, userProperties: { broker: 'mypm-test' } };
          if (assigned) connack.properties.assignedClientIdentifier = id;
        } else connack.returnCode = 0;
        c.send(connack);
        if (p.keepalive) {
          c.timer = setInterval(() => { if (Date.now() - c.last > p.keepalive * 1500) c.close(true); }, 500);
          c.timer.unref();
        }
        break;
      }
      case 'publish': {
        let topic = p.topic;
        const alias = p.properties?.topicAlias;
        if (v5 && alias) { if (topic) c.aliases.set(alias, topic); else topic = c.aliases.get(alias); }
        if (!topic) { if (v5) c.send({ cmd: 'disconnect', reasonCode: 0x94 }); c.close(true); return; }
        const props = p.properties ? { ...p.properties } : undefined;
        if (props) delete props.topicAlias;
        const msg = { topic, payload: p.payload, qos: p.qos, retain: p.retain, properties: props };
        if (p.qos === 0) route(msg, c);
        else if (p.qos === 1) { route(msg, c); c.send({ cmd: 'puback', messageId: p.messageId, reasonCode: 0 }); }
        else { if (!c.inQos2.has(p.messageId)) { c.inQos2.add(p.messageId); route(msg, c); } c.send({ cmd: 'pubrec', messageId: p.messageId, reasonCode: 0 }); }
        break;
      }
      case 'pubrel': c.inQos2.delete(p.messageId); c.send({ cmd: 'pubcomp', messageId: p.messageId, reasonCode: 0 }); break;
      case 'puback': case 'pubcomp': c.outbound.delete(p.messageId); break;
      case 'pubrec': c.send({ cmd: 'pubrel', messageId: p.messageId, reasonCode: 0 }); break;
      case 'subscribe': {
        const granted = [];
        const toSend = [];
        for (const s of p.subscriptions) {
          if (!validFilter(s.topic)) { granted.push(v5 ? 0x8f : 0x80); continue; }
          const isNew = !c.subs.has(s.topic);
          const sub = { qos: Math.min(s.qos, 2), nl: Boolean(s.nl), rap: Boolean(s.rap), rh: s.rh ?? 0, id: p.properties?.subscriptionIdentifier };
          c.subs.set(s.topic, sub);
          granted.push(sub.qos);
          if (sub.rh === 0 || (sub.rh === 1 && isNew)) for (const [topic, r] of retained) if (matches(s.topic, topic)) toSend.push([topic, r, sub]);
        }
        c.send({ cmd: 'suback', messageId: p.messageId, granted, ...(v5 ? { properties: {} } : {}) });
        for (const [topic, r, sub] of toSend) deliver(c, { topic, payload: r.payload, qos: r.qos, retain: true, properties: r.properties }, sub, true);
        break;
      }
      case 'unsubscribe': {
        const granted = p.unsubscriptions.map((t) => (c.subs.delete(t) ? 0 : 0x11));
        c.send(v5 ? { cmd: 'unsuback', messageId: p.messageId, granted } : { cmd: 'unsuback', messageId: p.messageId });
        break;
      }
      case 'pingreq': c.send({ cmd: 'pingresp' }); break;
      case 'disconnect':
        if (!(v5 && p.reasonCode === 0x04)) c.will = null;
        c.close(true);
        break;
      default: break;
    }
  }

  function deliver(c, msg, sub, isRetained = false) {
    const qos = Math.min(msg.qos, sub.qos);
    const packet = { cmd: 'publish', topic: msg.topic, payload: msg.payload, qos, retain: isRetained ? true : sub.rap ? Boolean(msg.retain) : false, dup: false };
    if (c.version === 5) {
      const props = { ...(msg.properties ?? {}) };
      if (sub.id) props.subscriptionIdentifier = sub.id;
      if (Object.keys(props).length) packet.properties = props;
    }
    if (qos > 0) { packet.messageId = c.nextMid; c.nextMid = c.nextMid >= 65535 ? 1 : c.nextMid + 1; c.outbound.set(packet.messageId, packet); }
    c.send(packet);
  }

  function route(msg, from) {
    if (msg.retain) {
      if (!msg.payload || msg.payload.length === 0) retained.delete(msg.topic);
      else retained.set(msg.topic, { payload: msg.payload, qos: msg.qos, properties: msg.properties });
    }
    for (const c of clients.values()) {
      if (!c.alive) continue;
      let best = null;
      for (const [filter, sub] of c.subs) {
        if (!matches(filter, msg.topic)) continue;
        if (sub.nl && c === from) continue;
        if (!best || sub.qos > best.qos) best = sub;
      }
      if (best) deliver(c, msg, best);
    }
  }

  // ── TCP
  const tcp = net.createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.on('error', () => {});
    let onData = () => {}, onClose = () => {};
    s.on('data', (d) => onData(d));
    s.on('close', () => onClose());
    attach({ write: (b) => s.write(b), close: () => s.end(), onData: (fn) => { onData = fn; }, onClose: (fn) => { onClose = fn; } });
  });
  await new Promise((r) => tcp.listen(0, host, r));

  // ── WebSocket
  const httpServer = http.createServer((req, res) => { res.writeHead(426); res.end('MQTT over WebSocket only'); });
  httpServer.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  const wss = new WebSocketServer({ server: httpServer, handleProtocols: (protocols) => (protocols.has('mqtt') ? 'mqtt' : protocols.has('mqttv3.1') ? 'mqttv3.1' : false) });
  wss.on('connection', (sock) => {
    let onData = () => {}, onClose = () => {};
    sock.on('message', (d) => onData(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    sock.on('close', () => onClose());
    sock.on('error', () => {});
    attach({ write: (b) => sock.send(b), close: () => sock.close(), onData: (fn) => { onData = fn; }, onClose: (fn) => { onClose = fn; } });
  });
  await new Promise((r) => httpServer.listen(0, host, r));

  return {
    port: tcp.address().port,
    wsPort: httpServer.address().port,
    url: `mqtt://${host}:${tcp.address().port}`,
    wsUrl: `ws://${host}:${httpServer.address().port}`,
    log, retained, clients,
    async close() {
      for (const c of clients.values()) c.close(false);
      for (const ws of wss.clients) ws.terminate();
      for (const s of sockets) s.destroy();
      await new Promise((r) => wss.close(() => r()));
      await Promise.all([new Promise((r) => tcp.close(() => r())), new Promise((r) => httpServer.close(() => r()))]);
    },
  };
}
