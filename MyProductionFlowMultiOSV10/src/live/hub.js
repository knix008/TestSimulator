// The live link of a model: connects to an MQTT broker or an OPC UA server, keeps the
// newest value of every tag and hands it to the model — it either sets something in the
// running model or stands next to the model's own number (the digital twin).
import { MqttClient, topicMatches } from './mqtt.js';
import { OpcUaClient, statusText } from './opcua.js';
import { chooseEndpoint, fingerprint, ownIdentity, POLICY_NONE, readCertificate } from './security.js';

export const LIVE_USES = ['set', 'compare', 'show'];
/** OPC UA messages: plain, signed, or signed and encrypted. */
export const LIVE_SECURITY = ['none', 'sign', 'encrypt'];
export const defaultLive = () => ({ kind: 'mqtt', url: 'ws://localhost:9001', user: '', security: 'none', interval: 1, tags: [] });
export const newTag = (model) => ({ address: '', field: '', use: 'show', target: model?.blocks?.[0] ? '' : '', factor: 1 });

/** Repairs the live link read from a model file. */
export function normalizeLive(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const base = defaultLive();
  return {
    kind: raw.kind === 'opcua' ? 'opcua' : 'mqtt', url: String(raw.url ?? base.url), user: String(raw.user ?? ''), security: LIVE_SECURITY.includes(raw.security) ? raw.security : 'none', interval: Math.max(0.1, Number(raw.interval) || 1),
    tags: (Array.isArray(raw.tags) ? raw.tags : []).filter((x) => x && typeof x === 'object').map((x) => ({ address: String(x.address ?? ''), field: String(x.field ?? ''), use: LIVE_USES.includes(x.use) ? x.use : 'show', target: String(x.target ?? ''), factor: Number.isFinite(Number(x.factor)) ? Number(x.factor) : 1 })),
  };
}

/** { protocol, host, port, url, tls } of an address; throws a key of a message when it cannot be used. */
export function parseAddress(kind, address) {
  let u; const s = String(address).trim();
  try { u = new URL(/^[a-z][\w.+-]*:\/\//i.test(s) ? s : `${kind === 'opcua' ? 'opc.tcp' : 'mqtt'}://${s}`); } catch { throw new Error('live.badAddress'); }
  // The browser's URL knows no host for unknown schemes everywhere: read it from the text.
  const m = /^([a-z][\w.+-]*):\/\/(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/i.exec(u.href); const protocol = m?.[1].toLowerCase();
  const usable = kind === 'opcua' ? ['opc.tcp'] : ['mqtt', 'tcp', 'mqtts', 'ssl', 'ws', 'wss'];
  if (!m || !usable.includes(protocol)) throw new Error('live.badAddress');
  return { protocol, host: m[2].replace(/^\[|\]$/g, ''), port: Number(m[3] ?? { 'opc.tcp': 4840, mqtt: 1883, tcp: 1883, mqtts: 8883, ssl: 8883 }[protocol] ?? 0), url: u.href, tls: protocol === 'mqtts' || protocol === 'ssl' };
}

/** The number in a message: plain ("12.5", "true"), or a field of JSON ("motor.speed", "values.0"). */
export function numberIn(payload, field = '') {
  let v = payload;
  if (typeof v === 'string') { const s = v.trim(); if (field || /^[[{"]/.test(s)) { try { v = JSON.parse(s); } catch { return NaN; } } else v = s; }
  for (const key of String(field).split('.').filter(Boolean)) v = v?.[key];
  if (Array.isArray(v)) v = v[0];
  if (v && typeof v === 'object' && !field) v = v.value;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') { if (/^(true|on|running)$/i.test(v)) return 1; if (/^(false|off|stopped)$/i.test(v)) return 0; return v.trim() === '' ? NaN : Number(v); }
  return typeof v === 'number' ? v : NaN;
}

/** A WebSocket as a byte pipe. */
export function socketPipe(url, protocols) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, protocols); ws.binaryType = 'arraybuffer';
    const pipe = { send: (b) => { if (ws.readyState === 1) ws.send(b); }, close: () => ws.close(), onData: null, onClose: null };
    const timer = setTimeout(() => { ws.close(); reject(new Error('live.unreachable')); }, 8000);
    ws.onopen = () => { clearTimeout(timer); resolve(pipe); };
    ws.onmessage = (event) => pipe.onData?.(new Uint8Array(event.data));
    ws.onclose = () => { clearTimeout(timer); reject(new Error('live.unreachable')); pipe.onClose?.(null); };
  });
}

export class LiveLink {
  /**
   * `tcp(host, port, { tls, pin })` opens a TCP pipe (desktop app); null in the browser. `trust({ server, fingerprint,
   * subject, until })` says whether the user accepts a certificate; `pinOf(server)` is the one accepted before.
   */
  constructor({ tcp = null, onChange = null, onValue = null, trust = async () => false, pinOf = () => null, identity = ownIdentity } = {}) { Object.assign(this, { tcp, onChange, onValue, trust, pinOf, identity }); this.status = 'off'; this.error = ''; this.values = new Map(); this.found = []; }
  get on() { return this.status !== 'off'; }
  /** What the tag shows now: { value, at, count } or null. */
  valueOf(tag) { return this.values.get(`${tag.address}|${tag.field}`) ?? null; }

  start(config, password = '') { this.stop(); this.config = config; this.password = password; this.values.clear(); this.found = []; this.error = ''; this.run = {}; this.open(this.run); }
  stop() { this.run = null; clearTimeout(this.timer); const c = this.client; this.client = null; c?.end(); this.set('off'); }
  set(status, error = '') { this.status = status; if (error || status === 'on') this.error = error; this.onChange?.(); }

  async open(run) {
    const { config } = this; this.set('connecting');
    const lost = (error) => { if (this.run !== run) return; this.client = null; this.set('waiting', error?.message ?? 'live.unreachable'); clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.run === run) this.open(run); }, 3000); };
    try {
      const a = parseAddress(config.kind, config.url); const web = a.protocol === 'ws' || a.protocol === 'wss';
      if (!web && !this.tcp) { this.run = null; this.set('off', 'live.desktopOnly'); return; }
      const secured = config.kind === 'opcua' && (config.security !== 'none' || config.user) ? await this.agree(run, a) : {};
      if (this.run !== run) return;
      const pipe = web ? await socketPipe(a.url, ['mqtt']) : await this.pipe(run, a);
      if (this.run !== run) { pipe.close(); return; }
      if (config.kind === 'mqtt') {
        const client = new MqttClient({ user: config.user, password: this.password, onMessage: (topic, body) => this.message(topic, body), onClose: lost });
        this.client = client; await client.connect(pipe); if (this.run !== run) return;
        this.topics = []; this.set('on'); this.retag();
      } else {
        const client = new OpcUaClient({ url: a.url, user: config.user, password: this.password, ...secured, onClose: lost });
        this.client = client; await client.connect(pipe); if (this.run !== run) return;
        this.set('on'); this.poll(run, client);
      }
    } catch (error) { if (this.run !== run) return; if (/^live\.(badAddress|no)/.test(error.message)) { this.run = null; this.set('off', error.message); } else lost(error); }
  }
  /** Is this certificate the one the user accepted, or does the user accept it now? */
  async accepted(run, a, cert) {
    const c = readCertificate(cert); const print = await fingerprint(c.der); const server = `${a.host}:${a.port}`;
    if (this.pinOf(server) !== print && !await this.trust({ server, fingerprint: print, subject: c.subject, until: c.until })) throw new Error('live.notTrusted');
    return print;
  }
  async pipe(run, a) {
    const pin = a.tls ? this.pinOf(`${a.host}:${a.port}`) : null;
    try { return await this.tcp(a.host, a.port, { tls: a.tls, pin }); } catch (error) {
      const text = String(error?.message ?? error); if (!text.startsWith('cert:')) throw error;
      const print = await this.accepted(run, a, Uint8Array.from(atob(text.slice(5)), (c) => c.charCodeAt(0)));
      return this.tcp(a.host, a.port, { tls: true, pin: print });
    }
  }
  /** What an OPC UA server offers, and the certificate both sides will use. */
  async agree(run, a) {
    const { security, user } = this.config;
    const offers = await new OpcUaClient({ url: a.url }).endpoints(await this.pipe(run, a));
    const best = chooseEndpoint(offers, security);
    if (!best) throw new Error('live.noSecurity');
    const secret = best.tokens.some((x) => x.type === 1 && x.policy && x.policy !== POLICY_NONE);
    if (security === 'none' && !(user && secret && best.cert?.length)) return {};
    await this.accepted(run, a, best.cert);
    return { security, policy: best.policy, server: best.cert, identity: security === 'none' ? null : await this.identity() };
  }
  /** Follows a change of the tag list while connected. */
  retag(tags = this.config?.tags ?? []) {
    if (this.config) this.config = { ...this.config, tags };
    if (!(this.client instanceof MqttClient) || this.status !== 'on') return;
    const want = [...new Set(tags.map((x) => x.address).filter(Boolean))];
    this.client.unsubscribe(this.topics.filter((x) => !want.includes(x))); this.client.subscribe(want.filter((x) => !this.topics.includes(x))); this.topics = want;
  }
  store(tag, value, at, problem = '') {
    const key = `${tag.address}|${tag.field}`; const old = this.values.get(key); const v = Number.isFinite(value) ? value * (tag.factor ?? 1) : null;
    this.values.set(key, { value: v, at, count: (old?.count ?? 0) + 1, problem: problem || (v == null ? 'live.noNumber' : '') });
    if (v != null) this.onValue?.(tag, v);
  }
  message(topic, body) {
    if (this.searching && this.found.length < 500 && !this.found.some((f) => f.id === topic)) this.found.push({ id: topic, name: body.slice(0, 40) });
    for (const tag of this.config.tags) if (tag.address && topicMatches(tag.address, topic)) this.store(tag, numberIn(body, tag.field), Date.now());
    this.onChange?.('value');
  }
  async poll(run, client) {
    while (this.run === run && this.client === client && !client.ended) {
      const tags = this.config.tags.filter((x) => x.address); const ids = [...new Set(tags.map((x) => x.address))];
      if (ids.length) {
        let got; try { got = await client.read(ids); } catch (error) { client.end(error); return; }
        if (this.run !== run) return;
        for (const tag of tags) { const r = got[ids.indexOf(tag.address)]; const bad = r.status & 0x80000000; this.store(tag, bad ? NaN : numberIn(r.value, tag.field), r.at || Date.now(), bad ? statusText(r.status) : ''); }
        this.onChange?.('value');
      }
      await new Promise((resolve) => setTimeout(resolve, Math.max(100, this.config.interval * 1000)));
    }
  }
  /** Lists what the server offers: variables, or the topics heard in a few seconds. */
  async search(seconds = 4) {
    if (this.status !== 'on') return [];
    if (this.client instanceof OpcUaClient) this.found = await this.client.browse();
    else { const client = this.client; this.found = []; this.searching = true; client.subscribe(['#']); await new Promise((resolve) => setTimeout(resolve, seconds * 1000)); this.searching = false; if (!this.topics.includes('#')) client.unsubscribe(['#']); this.found.sort((a, b) => a.id.localeCompare(b.id)); }
    this.onChange?.();
    return this.found;
  }
}
