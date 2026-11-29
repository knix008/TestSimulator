// MQTT 3.1 (protocol level 3, "MQIsdp"), 3.1.1 (level 4) and 5.0 (level 5): packet codec + client.
//
//   encodePacket(packet, version) → Uint8Array        decodePacket(bytes, version) → packet
//   new MqttParser(version).push(chunk) → packet[]    (streaming; CONNECT sets the parser's version)
//   new MqttClient(opts).connect(transports)          (TCP/TLS socket or WebSocket subprotocol "mqtt")
//
// Packet objects (field names follow the mqtt-packet npm module so logs look familiar):
//   connect     { cmd, protocolVersion, protocolId, clientId, clean, keepalive, username?, password?, will?, properties? }
//               will = { topic, payload, qos, retain, properties? }
//   connack     { cmd, sessionPresent, returnCode (3/4) | reasonCode (5), properties? }
//   publish     { cmd, topic, payload: Uint8Array, qos, retain, dup, messageId?, properties? }
//   puback|pubrec|pubrel|pubcomp { cmd, messageId, reasonCode?, properties? }
//   subscribe   { cmd, messageId, subscriptions: [{ topic, qos, nl?, rap?, rh? }], properties? }
//   suback      { cmd, messageId, granted: number[], properties? }
//   unsubscribe { cmd, messageId, unsubscriptions: string[], properties? }
//   unsuback    { cmd, messageId, granted?: number[] (5), properties? }
//   pingreq | pingresp { cmd }
//   disconnect  { cmd, reasonCode?, properties? }      auth { cmd, reasonCode, properties? } (5 only)
// v5 properties use camelCase names (PROPERTIES below); userProperties = { key: value | value[] }.

import { Emitter, concat, fromUtf8, toBytes, utf8 } from './bytes.js';

export const PACKET_TYPES = ['reserved', 'connect', 'connack', 'publish', 'puback', 'pubrec', 'pubrel', 'pubcomp', 'subscribe', 'suback', 'unsubscribe', 'unsuback', 'pingreq', 'pingresp', 'disconnect', 'auth'];
const TYPE_CODE = Object.fromEntries(PACKET_TYPES.map((n, i) => [n, i]));

/** v5 property id → [name, kind]; kinds: byte, u16, u32, varint, string, binary, pair */
export const PROPERTIES = {
  0x01: ['payloadFormatIndicator', 'byte'], 0x02: ['messageExpiryInterval', 'u32'], 0x03: ['contentType', 'string'],
  0x08: ['responseTopic', 'string'], 0x09: ['correlationData', 'binary'], 0x0b: ['subscriptionIdentifier', 'varint'],
  0x11: ['sessionExpiryInterval', 'u32'], 0x12: ['assignedClientIdentifier', 'string'], 0x13: ['serverKeepAlive', 'u16'],
  0x15: ['authenticationMethod', 'string'], 0x16: ['authenticationData', 'binary'], 0x17: ['requestProblemInformation', 'byte'],
  0x18: ['willDelayInterval', 'u32'], 0x19: ['requestResponseInformation', 'byte'], 0x1a: ['responseInformation', 'string'],
  0x1c: ['serverReference', 'string'], 0x1f: ['reasonString', 'string'], 0x21: ['receiveMaximum', 'u16'],
  0x22: ['topicAliasMaximum', 'u16'], 0x23: ['topicAlias', 'u16'], 0x24: ['maximumQoS', 'byte'], 0x25: ['retainAvailable', 'byte'],
  0x26: ['userProperties', 'pair'], 0x27: ['maximumPacketSize', 'u32'], 0x28: ['wildcardSubscriptionAvailable', 'byte'],
  0x29: ['subscriptionIdentifiersAvailable', 'byte'], 0x2a: ['sharedSubscriptionAvailable', 'byte'],
};
const PROPERTY_ID = Object.fromEntries(Object.entries(PROPERTIES).map(([id, [name, kind]]) => [name, [Number(id), kind]]));

/** v5 reason codes (MQTT 5.0 §2.4). */
export const REASON_CODES = {
  0x00: 'Success', 0x01: 'Granted QoS 1', 0x02: 'Granted QoS 2', 0x04: 'Disconnect with Will Message', 0x10: 'No matching subscribers',
  0x11: 'No subscription existed', 0x18: 'Continue authentication', 0x19: 'Re-authenticate', 0x80: 'Unspecified error',
  0x81: 'Malformed Packet', 0x82: 'Protocol Error', 0x83: 'Implementation specific error', 0x84: 'Unsupported Protocol Version',
  0x85: 'Client Identifier not valid', 0x86: 'Bad User Name or Password', 0x87: 'Not authorized', 0x88: 'Server unavailable',
  0x89: 'Server busy', 0x8a: 'Banned', 0x8b: 'Server shutting down', 0x8c: 'Bad authentication method', 0x8d: 'Keep Alive timeout',
  0x8e: 'Session taken over', 0x8f: 'Topic Filter invalid', 0x90: 'Topic Name invalid', 0x91: 'Packet Identifier in use',
  0x92: 'Packet Identifier not found', 0x93: 'Receive Maximum exceeded', 0x94: 'Topic Alias invalid', 0x95: 'Packet too large',
  0x96: 'Message rate too high', 0x97: 'Quota exceeded', 0x98: 'Administrative action', 0x99: 'Payload format invalid',
  0x9a: 'Retain not supported', 0x9b: 'QoS not supported', 0x9c: 'Use another server', 0x9d: 'Server moved',
  0x9e: 'Shared Subscriptions not supported', 0x9f: 'Connection rate exceeded', 0xa0: 'Maximum connect time',
  0xa1: 'Subscription Identifiers not supported', 0xa2: 'Wildcard Subscriptions not supported',
};
/** MQTT 3.1 / 3.1.1 CONNACK return codes. */
export const CONNACK_CODES_V3 = {
  0: 'Connection Accepted', 1: 'Connection Refused, unacceptable protocol version', 2: 'Connection Refused, identifier rejected',
  3: 'Connection Refused, Server unavailable', 4: 'Connection Refused, bad user name or password', 5: 'Connection Refused, not authorized',
};

/** Human name of a reason / return code. */
export function reasonName(code, { version = 5, cmd } = {}) {
  if (version < 5 && cmd === 'connack') return CONNACK_CODES_V3[code] ?? `Unknown (${code})`;
  if (version < 5 && cmd === 'suback') return code === 0x80 ? 'Failure' : `Granted QoS ${code}`;
  if (code === 0 && cmd === 'suback') return 'Granted QoS 0';
  return REASON_CODES[code] ?? `Unknown (0x${Number(code).toString(16)})`;
}

// ───────────────────────── writer / reader

class Writer {
  constructor() { this.parts = []; }
  byte(v) { this.parts.push(Uint8Array.of(v & 0xff)); return this; }
  u16(v) { this.parts.push(Uint8Array.of((v >> 8) & 0xff, v & 0xff)); return this; }
  u32(v) { this.parts.push(Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff)); return this; }
  varint(v) { this.parts.push(encodeVarint(v)); return this; }
  binary(v) { const b = toBytes(v); if (b.length > 0xffff) throw new Error('MQTT string/binary longer than 65535 bytes'); this.u16(b.length); this.parts.push(b); return this; }
  string(v) { return this.binary(utf8(v)); }
  raw(b) { this.parts.push(toBytes(b)); return this; }
  bytes() { return concat(this.parts); }
}

/** Variable Byte Integer (1–4 bytes, max 268 435 455). */
export function encodeVarint(value) {
  let v = Number(value);
  if (!Number.isInteger(v) || v < 0 || v > 268435455) throw new RangeError(`variable byte integer out of range: ${value}`);
  const out = [];
  do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); } while (v > 0);
  return Uint8Array.from(out);
}
/** @returns {{ value: number, length: number } | null} null = needs more bytes */
export function decodeVarint(bytes, offset = 0) {
  let value = 0, mult = 1;
  for (let i = 0; i < 4; i++) {
    if (offset + i >= bytes.length) return null;
    const b = bytes[offset + i];
    value += (b & 0x7f) * mult;
    if (!(b & 0x80)) return { value, length: i + 1 };
    mult *= 128;
  }
  throw new Error('Malformed variable byte integer');
}

class Reader {
  constructor(bytes) { this.b = bytes; this.p = 0; }
  get left() { return this.b.length - this.p; }
  need(n) { if (this.p + n > this.b.length) throw new Error('Malformed Packet: truncated'); }
  byte() { this.need(1); return this.b[this.p++]; }
  u16() { this.need(2); const v = (this.b[this.p] << 8) | this.b[this.p + 1]; this.p += 2; return v; }
  u32() { this.need(4); const v = ((this.b[this.p] << 24) >>> 0) + (this.b[this.p + 1] << 16) + (this.b[this.p + 2] << 8) + this.b[this.p + 3]; this.p += 4; return v; }
  varint() { const r = decodeVarint(this.b, this.p); if (!r) throw new Error('Malformed Packet: truncated varint'); this.p += r.length; return r.value; }
  binary() { const n = this.u16(); this.need(n); const v = this.b.slice(this.p, this.p + n); this.p += n; return v; }
  string() { return fromUtf8(this.binary()); }
  rest() { const v = this.b.slice(this.p); this.p = this.b.length; return v; }
}

function encodeProperties(props = {}) {
  const w = new Writer();
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue;
    const def = PROPERTY_ID[name];
    if (!def) throw new Error(`unknown MQTT 5 property: ${name}`);
    const [id, kind] = def;
    if (kind === 'pair') {
      const pairs = Array.isArray(value) ? value : Object.entries(value).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]));
      for (const [k, v] of pairs) w.byte(id).string(k).string(String(v));
      continue;
    }
    for (const v of kind === 'varint' && Array.isArray(value) ? value : [value]) {
      w.byte(id);
      if (kind === 'byte') w.byte(typeof v === 'boolean' ? Number(v) : v);
      else if (kind === 'u16') w.u16(v);
      else if (kind === 'u32') w.u32(v);
      else if (kind === 'varint') w.varint(v);
      else if (kind === 'string') w.string(v);
      else if (kind === 'binary') w.binary(v);
    }
  }
  const body = w.bytes();
  return concat(encodeVarint(body.length), body);
}

function decodeProperties(r) {
  const len = r.varint();
  const end = r.p + len;
  if (end > r.b.length) throw new Error('Malformed Packet: properties');
  const props = {};
  while (r.p < end) {
    const id = r.varint();
    const def = PROPERTIES[id];
    if (!def) throw new Error(`Malformed Packet: unknown property 0x${id.toString(16)}`);
    const [name, kind] = def;
    let v;
    if (kind === 'pair') {
      const k = r.string(); const val = r.string();
      props.userProperties ??= {};
      const cur = props.userProperties[k];
      props.userProperties[k] = cur === undefined ? val : Array.isArray(cur) ? [...cur, val] : [cur, val];
      continue;
    }
    if (kind === 'byte') v = r.byte(); else if (kind === 'u16') v = r.u16(); else if (kind === 'u32') v = r.u32();
    else if (kind === 'varint') v = r.varint(); else if (kind === 'string') v = r.string(); else v = r.binary();
    if (name === 'subscriptionIdentifier' && props[name] !== undefined) props[name] = [].concat(props[name], v);
    else props[name] = v;
  }
  return props;
}
const hasProps = (p) => p && Object.keys(p).length > 0;

// ───────────────────────── encode

/**
 * @param {object} packet
 * @param {3|4|5} [version] protocol level (CONNECT uses packet.protocolVersion)
 * @returns {Uint8Array} the whole packet with fixed header
 */
export function encodePacket(packet, version = 4) {
  const cmd = packet.cmd;
  const type = TYPE_CODE[cmd];
  if (!type) throw new Error(`unknown MQTT packet type: ${cmd}`);
  const v5 = (cmd === 'connect' ? (packet.protocolVersion ?? version) : version) === 5;
  let flags = 0;
  const w = new Writer();
  switch (cmd) {
    case 'connect': {
      const level = packet.protocolVersion ?? version;
      w.string(packet.protocolId ?? (level === 3 ? 'MQIsdp' : 'MQTT')).byte(level);
      const will = packet.will;
      let f = 0;
      if (packet.username != null) f |= 0x80;
      if (packet.password != null) f |= 0x40;
      if (will) f |= 0x04 | ((will.qos ?? 0) << 3) | (will.retain ? 0x20 : 0);
      if (packet.clean !== false) f |= 0x02;
      w.byte(f).u16(packet.keepalive ?? 60);
      if (v5) w.raw(encodeProperties(packet.properties));
      w.string(packet.clientId ?? '');
      if (will) {
        if (v5) w.raw(encodeProperties(will.properties));
        w.string(will.topic).binary(toBytes(will.payload ?? ''));
      }
      if (packet.username != null) w.string(packet.username);
      if (packet.password != null) w.binary(toBytes(packet.password));
      break;
    }
    case 'connack':
      w.byte(packet.sessionPresent ? 1 : 0).byte(v5 ? (packet.reasonCode ?? 0) : (packet.returnCode ?? 0));
      if (v5) w.raw(encodeProperties(packet.properties));
      break;
    case 'publish': {
      const qos = packet.qos ?? 0;
      flags = (packet.dup ? 8 : 0) | (qos << 1) | (packet.retain ? 1 : 0);
      w.string(packet.topic ?? '');
      if (qos > 0) w.u16(packet.messageId);
      if (v5) w.raw(encodeProperties(packet.properties));
      w.raw(toBytes(packet.payload ?? ''));
      break;
    }
    case 'puback': case 'pubrec': case 'pubrel': case 'pubcomp':
      if (cmd === 'pubrel') flags = 2;
      w.u16(packet.messageId);
      if (v5 && (packet.reasonCode || hasProps(packet.properties))) {
        w.byte(packet.reasonCode ?? 0);
        if (hasProps(packet.properties)) w.raw(encodeProperties(packet.properties));
      }
      break;
    case 'subscribe':
      flags = 2;
      w.u16(packet.messageId);
      if (v5) w.raw(encodeProperties(packet.properties));
      for (const s of packet.subscriptions ?? []) {
        let o = (s.qos ?? 0) & 3;
        if (v5) o |= (s.nl ? 4 : 0) | (s.rap ? 8 : 0) | (((s.rh ?? 0) & 3) << 4);
        w.string(s.topic).byte(o);
      }
      break;
    case 'suback':
      w.u16(packet.messageId);
      if (v5) w.raw(encodeProperties(packet.properties));
      for (const g of packet.granted ?? []) w.byte(g);
      break;
    case 'unsubscribe':
      flags = 2;
      w.u16(packet.messageId);
      if (v5) w.raw(encodeProperties(packet.properties));
      for (const t of packet.unsubscriptions ?? []) w.string(t);
      break;
    case 'unsuback':
      w.u16(packet.messageId);
      if (v5) { w.raw(encodeProperties(packet.properties)); for (const g of packet.granted ?? []) w.byte(g); }
      break;
    case 'pingreq': case 'pingresp':
      break;
    case 'disconnect': case 'auth':
      if (cmd === 'auth' && !v5) throw new Error('AUTH exists only in MQTT 5');
      if (v5 && (cmd === 'auth' || packet.reasonCode || hasProps(packet.properties))) {
        w.byte(packet.reasonCode ?? 0);
        if (hasProps(packet.properties)) w.raw(encodeProperties(packet.properties));
      }
      break;
    default: throw new Error(`cannot encode ${cmd}`);
  }
  const body = w.bytes();
  return concat(Uint8Array.of((type << 4) | flags), encodeVarint(body.length), body);
}

// ───────────────────────── decode

/**
 * Decode one complete packet (fixed header included).
 * @param {Uint8Array} bytes
 * @param {3|4|5} [version]
 */
export function decodePacket(bytes, version = 4) {
  const b = toBytes(bytes);
  const len = decodeVarint(b, 1);
  if (!len) throw new Error('Malformed Packet: truncated header');
  const start = 1 + len.length;
  if (b.length < start + len.value) throw new Error('Malformed Packet: truncated');
  return decodeBody(b[0], b.subarray(start, start + len.value), version);
}

function decodeBody(first, body, version) {
  const type = first >> 4;
  const flags = first & 0x0f;
  const cmd = PACKET_TYPES[type];
  if (!type) throw new Error('Malformed Packet: reserved type 0');
  const r = new Reader(body);
  const v5 = version === 5;
  const p = { cmd };
  switch (cmd) {
    case 'connect': {
      p.protocolId = r.string();
      p.protocolVersion = r.byte();
      if (p.protocolVersion >= 128) { p.protocolVersion -= 128; p.bridgeMode = true; }
      if (![3, 4, 5].includes(p.protocolVersion)) throw new Error(`Unsupported protocol version ${p.protocolVersion}`);
      const f = r.byte();
      p.clean = Boolean(f & 0x02);
      p.keepalive = r.u16();
      const cv5 = p.protocolVersion === 5;
      if (cv5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      p.clientId = r.string();
      if (f & 0x04) {
        const will = { qos: (f >> 3) & 3, retain: Boolean(f & 0x20) };
        if (cv5) { const props = decodeProperties(r); if (hasProps(props)) will.properties = props; }
        will.topic = r.string();
        will.payload = r.binary();
        p.will = will;
      }
      if (f & 0x80) p.username = r.string();
      if (f & 0x40) p.password = r.binary();
      break;
    }
    case 'connack':
      p.sessionPresent = Boolean(r.byte() & 1);
      if (v5) { p.reasonCode = r.byte(); if (r.left) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; } }
      else p.returnCode = r.byte();
      break;
    case 'publish':
      p.dup = Boolean(flags & 8); p.qos = (flags >> 1) & 3; p.retain = Boolean(flags & 1);
      if (p.qos === 3) throw new Error('Malformed Packet: QoS 3');
      p.topic = r.string();
      if (p.qos > 0) p.messageId = r.u16();
      if (v5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      p.payload = r.rest();
      break;
    case 'puback': case 'pubrec': case 'pubrel': case 'pubcomp':
      p.messageId = r.u16();
      if (v5) {
        p.reasonCode = r.left ? r.byte() : 0;
        if (r.left) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      }
      break;
    case 'subscribe':
      p.messageId = r.u16();
      if (v5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      p.subscriptions = [];
      while (r.left) {
        const topic = r.string(); const o = r.byte();
        const s = { topic, qos: o & 3 };
        if (v5) { s.nl = Boolean(o & 4); s.rap = Boolean(o & 8); s.rh = (o >> 4) & 3; }
        p.subscriptions.push(s);
      }
      break;
    case 'suback':
      p.messageId = r.u16();
      if (v5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      p.granted = Array.from(r.rest());
      break;
    case 'unsubscribe':
      p.messageId = r.u16();
      if (v5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      p.unsubscriptions = [];
      while (r.left) p.unsubscriptions.push(r.string());
      break;
    case 'unsuback':
      p.messageId = r.u16();
      if (v5) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; p.granted = Array.from(r.rest()); }
      break;
    case 'pingreq': case 'pingresp':
      break;
    case 'disconnect': case 'auth':
      if (v5) {
        p.reasonCode = r.left ? r.byte() : 0;
        if (r.left) { const props = decodeProperties(r); if (hasProps(props)) p.properties = props; }
      }
      break;
    default: throw new Error(`Malformed Packet: type ${type}`);
  }
  return p;
}

/** Streaming parser: feed bytes, get whole packets. A decoded CONNECT switches the parser to its version. */
export class MqttParser {
  constructor(version = 4) { this.version = version; this.buf = new Uint8Array(0); }
  /** @returns {object[]} complete packets, each with `raw` (the bytes) */
  push(chunk) {
    this.buf = this.buf.length ? concat(this.buf, chunk) : toBytes(chunk).slice();
    const out = [];
    for (;;) {
      if (this.buf.length < 2) break;
      const len = decodeVarint(this.buf, 1);
      if (!len) break;
      const total = 1 + len.length + len.value;
      if (this.buf.length < total) break;
      const raw = this.buf.slice(0, total);
      this.buf = this.buf.slice(total);
      const p = decodeBody(raw[0], raw.subarray(1 + len.length), this.version);
      if (p.cmd === 'connect') this.version = p.protocolVersion;
      Object.defineProperty(p, 'raw', { value: raw, enumerable: false });
      out.push(p);
    }
    return out;
  }
}

/** Does `topic` match subscription `filter` (+ and # wildcards, $-topics not matched by leading wildcards)? */
export function topicMatches(filter, topic) {
  if (filter.startsWith('$share/')) filter = filter.split('/').slice(2).join('/');
  const f = filter.split('/'), t = topic.split('/');
  if ((f[0] === '#' || f[0] === '+') && topic.startsWith('$')) return false;
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return i === f.length - 1;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

// ───────────────────────── client

/** @param {string} url mqtt://, mqtts://, tcp://, ssl://, ws://, wss:// */
export function parseMqttUrl(url) {
  const text = /^[a-z]+:\/\//i.test(url) ? url : `mqtt://${url}`;
  const u = new URL(text);
  const scheme = u.protocol.replace(':', '').toLowerCase();
  const ws = scheme === 'ws' || scheme === 'wss';
  const tls = ['mqtts', 'ssl', 'tls', 'wss'].includes(scheme);
  const port = u.port ? Number(u.port) : ws ? (tls ? 443 : 80) : (tls ? 8883 : 1883);
  return {
    scheme, ws, tls, host: u.hostname.replace(/^\[|\]$/g, ''), port,
    wsUrl: ws ? `${scheme}://${u.host}${u.pathname && u.pathname !== '/' ? u.pathname : '/mqtt'}${u.search}` : null,
    username: u.username ? decodeURIComponent(u.username) : undefined, password: u.password ? decodeURIComponent(u.password) : undefined,
  };
}

/**
 * MQTT client.
 * Events: 'connect' (connack), 'message' ({ topic, payload: Uint8Array, text, qos, retain, dup, properties, packet }),
 * 'packet' ({ dir: 'in'|'out', packet, at, size }), 'close' ({ reason }), 'error' (Error), 'disconnect' (server DISCONNECT, v5).
 */
export class MqttClient extends Emitter {
  /**
   * @param {object} opts
   * @param {string} opts.url
   * @param {3|4|5} [opts.version=4]
   * @param {string} [opts.clientId]
   * @param {boolean} [opts.clean=true]
   * @param {number} [opts.keepalive=60] seconds (0 = off)
   * @param {string} [opts.username]
   * @param {string|Uint8Array} [opts.password]
   * @param {{ topic, payload, qos?, retain?, properties? }} [opts.will]
   * @param {object} [opts.properties] v5 CONNECT properties (sessionExpiryInterval, receiveMaximum, userProperties, …)
   * @param {number} [opts.connectTimeoutMs=10000]
   * @param {number} [opts.ackTimeoutMs=30000] PUBACK/SUBACK/… wait
   * @param {object} [opts.headers] WebSocket handshake headers;  @param {object} [opts.options] transport options (TLS, proxy)
   */
  constructor(opts = {}) {
    super();
    this.opts = { version: 4, clean: true, keepalive: 60, connectTimeoutMs: 10000, ackTimeoutMs: 30000, ...opts };
    this.version = Number(this.opts.version) || 4;
    this.clientId = this.opts.clientId ?? `mypm_${Math.random().toString(16).slice(2, 10)}`;
    this.connected = false;
    this.connack = null;
    this._nextId = 1;
    this._pending = new Map();   // messageId → { kind, resolve, reject, timer, packet }
    this._inQos2 = new Set();    // received QoS 2 ids awaiting PUBREL
    this._aliases = new Map();   // inbound topic alias → topic
    this._parser = new MqttParser(this.version);
    this._conn = null;
    this._lastOut = 0; this._lastIn = 0; this._pingSentAt = 0; this._timer = null;
  }

  /**
   * Open the transport and send CONNECT; resolves with the CONNACK (rejects when refused).
   * @param {import('./transports.js').Transports} transports  ws for ws(s)://, socket for mqtt(s)://
   */
  async connect(transports) {
    const target = parseMqttUrl(this.opts.url);
    const o = this.opts;
    if (target.ws) {
      if (!transports?.ws) throw new Error('EINVAL: no WebSocket transport');
      const conn = await transports.ws.connect(target.wsUrl, { headers: o.headers, protocols: [o.wsProtocol ?? (this.version === 3 ? 'mqttv3.1' : 'mqtt')], options: o.options });
      this._conn = { write: (b) => conn.send('binary', b), close: () => conn.close(1000, ''), raw: conn };
      conn.on('binary', (b) => this._onData(b));
      conn.on('text', (t) => this._onData(utf8(t)));
      conn.on('close', (e) => this._onClose(`WebSocket closed (${e?.code ?? ''}${e?.reason ? ' ' + e.reason : ''})`));
      conn.on('error', (e) => this.emit('error', e));
    } else {
      if (!transports?.socket) throw new Error('EINVAL: raw TCP sockets are only available in the desktop app (use ws:// in the browser)');
      const conn = await transports.socket.open({ host: target.host, port: target.port, tls: target.tls, options: o.options });
      this._conn = { write: (b) => conn.write(b), close: () => conn.close(), raw: conn };
      conn.on('data', (b) => this._onData(b));
      conn.on('close', () => this._onClose('connection closed'));
      conn.on('error', (e) => this.emit('error', e));
    }
    this._closed = false;
    const packet = {
      cmd: 'connect', protocolVersion: this.version, clientId: this.clientId, clean: o.clean !== false, keepalive: o.keepalive ?? 60,
      username: o.username ?? target.username, password: o.password ?? target.password,
      will: o.will && o.will.topic ? { ...o.will, qos: Number(o.will.qos ?? 0), retain: Boolean(o.will.retain), payload: o.will.payload ?? '' } : undefined,
      properties: this.version === 5 ? o.properties : undefined,
    };
    if (packet.username == null || packet.username === '') { delete packet.username; if (this.version < 5) delete packet.password; }
    if (packet.password == null || packet.password === '') delete packet.password;
    if (!packet.will) delete packet.will;
    if (!packet.properties) delete packet.properties;
    const connack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('ETIMEDOUT: no CONNACK')); this.end(true); }, o.connectTimeoutMs);
      this._connectWait = { resolve: (p) => { clearTimeout(timer); resolve(p); }, reject: (e) => { clearTimeout(timer); reject(e); } };
    });
    await this._send(packet);
    return connack;
  }

  async _send(packet) {
    if (!this._conn) throw new Error('not connected');
    const bytes = encodePacket(packet, this.version);
    this._lastOut = Date.now();
    this.emit('packet', { dir: 'out', packet, at: this._lastOut, size: bytes.length });
    await this._conn.write(bytes);
  }

  _onData(chunk) {
    let packets;
    try { packets = this._parser.push(chunk); } catch (err) { this.emit('error', err); this.end(true); return; }
    for (const p of packets) {
      this._lastIn = Date.now();
      this.emit('packet', { dir: 'in', packet: p, at: this._lastIn, size: p.raw?.length ?? 0 });
      try { this._handle(p); } catch (err) { this.emit('error', err); }
    }
  }

  _handle(p) {
    switch (p.cmd) {
      case 'connack': {
        const code = this.version === 5 ? p.reasonCode : p.returnCode;
        this.connack = p;
        if (code !== 0) {
          const err = new Error(`MQTT connection refused: ${reasonName(code, { version: this.version, cmd: 'connack' })}`);
          err.code = code; err.packet = p;
          this._connectWait?.reject(err); this._connectWait = null;
          this.end(true);
          return;
        }
        this.connected = true;
        if (p.properties?.assignedClientIdentifier) this.clientId = p.properties.assignedClientIdentifier;
        if (p.properties?.serverKeepAlive !== undefined) this.opts.keepalive = p.properties.serverKeepAlive;
        this._startKeepalive();
        this._connectWait?.resolve(p); this._connectWait = null;
        this.emit('connect', p);
        break;
      }
      case 'publish': {
        let topic = p.topic;
        const alias = p.properties?.topicAlias;
        if (alias !== undefined) {
          if (topic) this._aliases.set(alias, topic);
          else topic = this._aliases.get(alias) ?? '';
        }
        const deliver = () => this.emit('message', { topic, payload: p.payload, get text() { return fromUtf8(p.payload); }, qos: p.qos, retain: p.retain, dup: p.dup, properties: p.properties, packet: p });
        if (p.qos === 0) deliver();
        else if (p.qos === 1) { deliver(); this._send({ cmd: 'puback', messageId: p.messageId }).catch(() => {}); }
        else {
          if (!this._inQos2.has(p.messageId)) { this._inQos2.add(p.messageId); deliver(); }
          this._send({ cmd: 'pubrec', messageId: p.messageId }).catch(() => {});
        }
        break;
      }
      case 'pubrel':
        this._inQos2.delete(p.messageId);
        this._send({ cmd: 'pubcomp', messageId: p.messageId }).catch(() => {});
        break;
      case 'puback': case 'pubcomp': case 'suback': case 'unsuback': {
        const w = this._pending.get(p.messageId);
        if (!w) break;
        if (p.cmd === 'puback' && p.reasonCode >= 0x80) { this._settle(p.messageId, null, rcError(p)); break; }
        this._settle(p.messageId, p);
        break;
      }
      case 'pubrec': {
        const w = this._pending.get(p.messageId);
        if (!w) { this._send({ cmd: 'pubrel', messageId: p.messageId, reasonCode: this.version === 5 ? 0x92 : undefined }).catch(() => {}); break; }
        if (p.reasonCode >= 0x80) { this._settle(p.messageId, null, rcError(p)); break; }
        w.pubrec = p;
        this._send({ cmd: 'pubrel', messageId: p.messageId }).catch((e) => this._settle(p.messageId, null, e));
        break;
      }
      case 'pingresp':
        this._pingSentAt = 0;
        break;
      case 'disconnect':
        this.emit('disconnect', p);
        this.end(true);
        break;
      case 'auth':
        this.emit('auth', p);
        break;
      default: break;
    }
  }

  _settle(id, packet, err) {
    const w = this._pending.get(id);
    if (!w) return;
    this._pending.delete(id);
    clearTimeout(w.timer);
    if (err) w.reject(err); else w.resolve(packet);
  }

  _allocId() {
    for (let i = 0; i < 65535; i++) {
      const id = this._nextId;
      this._nextId = this._nextId >= 65535 ? 1 : this._nextId + 1;
      if (!this._pending.has(id)) return id;
    }
    throw new Error('no free packet identifier');
  }

  _await(id, kind) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this._settle(id, null, new Error(`ETIMEDOUT: no ${kind} for packet ${id}`)), this.opts.ackTimeoutMs);
      this._pending.set(id, { kind, resolve, reject, timer });
    });
  }

  _startKeepalive() {
    clearInterval(this._timer);
    const ka = Number(this.opts.keepalive) || 0;
    if (!ka) return;
    const period = ka * 1000;
    this._timer = setInterval(() => {
      const now = Date.now();
      if (this._pingSentAt && now - this._pingSentAt > Math.max(period / 2, 1000) + period / 2) {
        this.emit('error', new Error('ETIMEDOUT: keep alive timeout (no PINGRESP)'));
        this.end(true);
        return;
      }
      if (!this._pingSentAt && now - this._lastOut >= period - 50) { this._pingSentAt = now; this._send({ cmd: 'pingreq' }).catch(() => {}); }
    }, Math.min(1000, Math.max(100, period / 4)));
    this._timer.unref?.();
  }

  /** Send a PINGREQ now. */
  ping() { this._pingSentAt = Date.now(); return this._send({ cmd: 'pingreq' }); }

  /**
   * @param {string} topic
   * @param {string|Uint8Array} payload
   * @param {{ qos?: 0|1|2, retain?: boolean, dup?: boolean, properties?: object }} [opts]
   * @returns {Promise<object|null>} QoS 0: null when written; 1: the PUBACK; 2: the PUBCOMP (after PUBREC/PUBREL)
   */
  async publish(topic, payload, { qos = 0, retain = false, dup = false, properties } = {}) {
    qos = Number(qos) || 0;
    const packet = { cmd: 'publish', topic, payload: toBytes(payload), qos, retain: Boolean(retain), dup, properties: this.version === 5 ? properties : undefined };
    if (qos === 0) { await this._send(packet); return null; }
    packet.messageId = this._allocId();
    const done = this._await(packet.messageId, qos === 1 ? 'PUBACK' : 'PUBCOMP');
    await this._send(packet);
    return done;
  }

  /**
   * @param {string|string[]|{ topic, qos?, nl?, rap?, rh? }[]} topics
   * @param {{ qos?: number, properties?: object }} [opts]
   * @returns {Promise<{ granted: number[], packet }>} rejects when every topic failed
   */
  async subscribe(topics, { qos = 0, properties } = {}) {
    const subscriptions = [].concat(topics).map((t) => (typeof t === 'string' ? { topic: t, qos } : { qos, ...t }));
    const messageId = this._allocId();
    const done = this._await(messageId, 'SUBACK');
    await this._send({ cmd: 'subscribe', messageId, subscriptions, properties: this.version === 5 ? properties : undefined });
    const p = await done;
    if (p.granted.length && p.granted.every((g) => g >= 0x80)) {
      const err = new Error(`subscription refused: ${reasonName(p.granted[0], { version: this.version, cmd: 'suback' })}`);
      err.packet = p; throw err;
    }
    return { granted: p.granted, packet: p };
  }

  /** @returns {Promise<{ granted: number[], packet }>} */
  async unsubscribe(topics, { properties } = {}) {
    const messageId = this._allocId();
    const done = this._await(messageId, 'UNSUBACK');
    await this._send({ cmd: 'unsubscribe', messageId, unsubscriptions: [].concat(topics), properties: this.version === 5 ? properties : undefined });
    const p = await done;
    return { granted: p.granted ?? [], packet: p };
  }

  /** v5 enhanced authentication */
  auth(reasonCode, properties) { return this._send({ cmd: 'auth', reasonCode, properties }); }

  /**
   * Clean DISCONNECT then close. v5: reasonCode 0x04 = "disconnect with will message".
   */
  async disconnect({ reasonCode = 0, properties } = {}) {
    if (this._conn && this.connected) {
      try { await this._send({ cmd: 'disconnect', reasonCode: this.version === 5 ? reasonCode : undefined, properties: this.version === 5 ? properties : undefined }); } catch { /* closing anyway */ }
    }
    await this.end(true);
  }

  /** Close the transport (force = without DISCONNECT, e.g. to make the broker publish the will). */
  async end(force = false) {
    if (!force && this.connected && this._conn) return this.disconnect();
    clearInterval(this._timer);
    const conn = this._conn;
    if (conn && !this._closing) {
      this._closing = true;
      try { await conn.close(); } catch { /* ignore */ }
    }
  }

  _onClose(reason) {
    if (this._closed) return;
    this._closed = true;
    clearInterval(this._timer);
    this.connected = false;
    this._connectWait?.reject(new Error(`ECONNRESET: ${reason} before CONNACK`)); this._connectWait = null;
    for (const id of [...this._pending.keys()]) this._settle(id, null, new Error(`ECONNRESET: ${reason}`));
    this._conn = null;
    this._closing = false;
    this.emit('close', { reason });
  }
}

function rcError(p) {
  const err = new Error(`${p.cmd.toUpperCase()} ${reasonName(p.reasonCode)} (0x${p.reasonCode.toString(16)})`);
  err.code = p.reasonCode; err.packet = p;
  return err;
}

/** Packet → short one-line summary for the UI log. */
export function describePacket(p) {
  const bits = [p.cmd.toUpperCase()];
  if (p.messageId !== undefined) bits.push(`#${p.messageId}`);
  if (p.cmd === 'publish') bits.push(`${p.topic} q${p.qos}${p.retain ? ' r' : ''}${p.dup ? ' dup' : ''} ${p.payload?.length ?? 0}B`);
  if (p.cmd === 'connect') bits.push(`v${p.protocolVersion} id=${p.clientId}${p.clean ? ' clean' : ''} ka=${p.keepalive}${p.will ? ` will=${p.will.topic}` : ''}`);
  if (p.cmd === 'connack') bits.push(`${p.sessionPresent ? 'session ' : ''}rc=${p.reasonCode ?? p.returnCode}`);
  if (p.cmd === 'subscribe') bits.push(p.subscriptions.map((s) => `${s.topic}:q${s.qos}`).join(', '));
  if (p.cmd === 'unsubscribe') bits.push(p.unsubscriptions.join(', '));
  if (p.granted) bits.push(`[${p.granted.join(', ')}]`);
  if (p.reasonCode && !['connack'].includes(p.cmd)) bits.push(`rc=0x${p.reasonCode.toString(16)}`);
  return bits.join(' ');
}
