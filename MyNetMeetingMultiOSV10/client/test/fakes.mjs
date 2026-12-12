// Stand-ins for what the meeting server talks to outside itself, for features.e2e.mjs: an AI service
// (chat completions), a streaming service that takes RTMP, and a SIP phone that calls the server.
// Each one records what it saw, so a test can check what the server sent.
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';

// ───────────────────────── AI service

/** Answers POST /v1/chat/completions: a translation request gets "[<language>] <text>", anything else
 *  a short Markdown summary that quotes the first line of the material. */
export function fakeAi(port) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let v = {};
      try { v = JSON.parse(body); } catch { /* answered below */ }
      const system = v.messages?.find((m) => m.role === 'system')?.content ?? '';
      const user = v.messages?.find((m) => m.role === 'user')?.content ?? '';
      seen.push({ path: req.url, model: v.model, system, user });
      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404).end(); return; }
      const lang = /into (\w+)/.exec(system)?.[1];
      const content = lang ? `[${lang}] ${user}` : `# Meeting summary\n\n### Key points\n- ${user.split('\n').find((l) => l.trim()) ?? ''}\n\n### Action items\n- [ ] Follow up (Host)`;
      const reply = JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(reply) }).end(reply);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ seen, close: () => new Promise((r) => server.close(r)) }));
  });
}

// ───────────────────────── RTMP

const amfWrite = (v) => {
  if (v === null) return Buffer.from([5]);
  if (typeof v === 'number') { const b = Buffer.alloc(9); b[0] = 0; b.writeDoubleBE(v, 1); return b; }
  if (typeof v === 'boolean') return Buffer.from([1, v ? 1 : 0]);
  if (typeof v === 'string') { const s = Buffer.from(v); const h = Buffer.alloc(3); h[0] = 2; h.writeUInt16BE(s.length, 1); return Buffer.concat([h, s]); }
  const parts = [Buffer.from([3])];
  for (const [k, x] of Object.entries(v)) { const kb = Buffer.from(k); const h = Buffer.alloc(2); h.writeUInt16BE(kb.length); parts.push(h, kb, amfWrite(x)); }
  parts.push(Buffer.from([0, 0, 9]));
  return Buffer.concat(parts);
};

function amfRead(b) {
  let i = 0;
  const str = () => { const n = b.readUInt16BE(i); i += 2; const s = b.toString('utf8', i, i + n); i += n; return s; };
  const props = () => { const o = {}; for (;;) { const k = str(); if (!k && b[i] === 9) { i += 1; return o; } o[k] = one(); } };
  const one = () => {
    const t = b[i]; i += 1;
    switch (t) {
      case 0: { const n = b.readDoubleBE(i); i += 8; return n; }
      case 1: { const x = b[i] !== 0; i += 1; return x; }
      case 2: return str();
      case 3: return props();
      case 5: case 6: return null;
      case 8: i += 4; return props();
      case 10: { const n = b.readUInt32BE(i); i += 4; return Array.from({ length: n }, one); }
      default: throw new Error(`amf type ${t}`);
    }
  };
  const out = [];
  while (i < b.length) out.push(one());
  return out;
}

/** One RTMP message as chunks (format 0, then format 3) of `size` bytes. */
function chunks(csid, type, stream, data, size = 128) {
  const head = Buffer.alloc(12);
  head[0] = csid;
  head.writeUIntBE(0, 1, 3);
  head.writeUIntBE(data.length, 4, 3);
  head[7] = type;
  head.writeUInt32LE(stream, 8);
  const parts = [head];
  for (let o = 0; o < data.length; o += size) {
    if (o) parts.push(Buffer.from([0xc0 | csid]));
    parts.push(data.subarray(o, o + size));
  }
  return Buffer.concat(parts);
}

/** A streaming service: takes the handshake, answers connect, createStream and publish, and keeps the
 *  commands, the stream key and the video and audio tags it receives. */
export function fakeRtmp() {
  const got = { commands: [], key: '', app: '', video: [], audio: [], meta: 0, bytes: 0, closed: false };
  const server = createTcpServer((sock) => {
    let buf = Buffer.alloc(0);
    let stage = 0;
    let size = 128;
    const heads = new Map();
    const send = (stream, values) => sock.write(chunks(3, 20, stream, Buffer.concat(values.map(amfWrite))));
    const onMessage = (type, stream, data) => {
      if (type === 1) { size = data.readUInt32BE(0) & 0x7fffffff; return; }
      if (type === 9) { got.video.push(data.subarray(0, 5)); got.bytes += data.length; return; }
      if (type === 8) { got.audio.push(data.subarray(0, 5)); got.bytes += data.length; return; }
      if (type === 18) { got.meta += 1; return; }
      if (type !== 20) return;
      const cmd = amfRead(data);
      got.commands.push(cmd[0]);
      if (cmd[0] === 'connect') {
        got.app = cmd[2]?.app ?? '';
        send(0, ['_result', 1, { fmsVer: 'FMS/3,0,1,123', capabilities: 31 }, { level: 'status', code: 'NetConnection.Connect.Success', description: 'ok' }]);
      } else if (cmd[0] === 'createStream') {
        send(0, ['_result', cmd[1], null, 1]);
      } else if (cmd[0] === 'publish') {
        got.key = cmd[3];
        send(stream, ['onStatus', 0, null, { level: 'status', code: 'NetStream.Publish.Start', description: 'publishing' }]);
      }
    };
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 1537) {
        // S0 S1 S2 (S2 = C1).
        sock.write(Buffer.concat([Buffer.from([3]), randomBytes(1536), buf.subarray(1, 1537)]));
        buf = buf.subarray(1537);
        stage = 1;
      }
      if (stage === 1 && buf.length >= 1536) { buf = buf.subarray(1536); stage = 2; }
      if (stage !== 2) return;
      for (;;) {
        if (buf.length < 1) return;
        const fmt = buf[0] >> 6;
        let csid = buf[0] & 0x3f;
        let i = 1;
        if (csid === 0) { if (buf.length < 2) return; csid = buf[1] + 64; i = 2; } else if (csid === 1) { if (buf.length < 3) return; csid = buf[1] + buf[2] * 256 + 64; i = 3; }
        const need = [11, 7, 3, 0][fmt];
        if (buf.length < i + need) return;
        const h = heads.get(csid) ?? { ts: 0, len: 0, type: 0, stream: 0, ext: false, parts: [], have: 0 };
        let ts = h.ts;
        if (fmt <= 2) ts = buf.readUIntBE(i, 3);
        if (fmt <= 1) { h.len = buf.readUIntBE(i + 3, 3); h.type = buf[i + 6]; }
        if (fmt === 0) h.stream = buf.readUInt32LE(i + 7);
        i += need;
        if (fmt <= 2) h.ext = ts === 0xffffff;
        if (h.ext) { if (buf.length < i + 4) return; i += 4; }
        const take = Math.min(size, h.len - h.have);
        if (buf.length < i + take) return;
        h.parts.push(buf.subarray(i, i + take));
        h.have += take;
        buf = buf.subarray(i + take);
        heads.set(csid, h);
        if (h.have >= h.len) {
          const data = Buffer.concat(h.parts);
          h.parts = []; h.have = 0;
          try { onMessage(h.type, h.stream, data); } catch { /* a message this stand-in does not know */ }
        }
      }
    });
    sock.on('close', () => { got.closed = true; });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, got, close: () => new Promise((r) => server.close(r)) })));
}

// ───────────────────────── a SIP phone

const ulaw = (sample) => {
  let v = Math.max(-32768, Math.min(32767, Math.round(sample))) >> 2;
  let mask = 0xff;
  if (v < 0) { v = -v; mask = 0x7f; }
  v = Math.min(v, 8159) + 33;
  const seg = [0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff].findIndex((e) => v <= e);
  return seg < 0 ? 0x7f ^ mask : ((seg << 4) | ((v >> (seg + 1)) & 0x0f)) ^ mask;
};

/** A phone on UDP that calls `sip:<user>@127.0.0.1:<port>`: INVITE with PCMU and keypad events,
 *  ACK, RTP both ways (a 440 Hz tone while `talking`), RFC 4733 keys, BYE. */
export async function sipPhone(serverPort, user, { name = 'Desk phone' } = {}) {
  const sip = createSocket('udp4');
  const rtp = createSocket('udp4');
  await new Promise((r) => sip.bind(0, '127.0.0.1', r));
  await new Promise((r) => rtp.bind(0, '127.0.0.1', r));
  const sipPort = sip.address().port;
  const rtpPort = rtp.address().port;
  const callId = `${randomBytes(8).toString('hex')}@127.0.0.1`;
  const fromTag = randomBytes(4).toString('hex');
  const phone = { responses: [], requests: [], rtpIn: 0, loudIn: 0, remote: null, toHeader: '', talking: false, byeFromServer: false };
  const target = `sip:${user}@127.0.0.1:${serverPort}`;
  const via = () => `SIP/2.0/UDP 127.0.0.1:${sipPort};branch=z9hG4bK${randomBytes(4).toString('hex')}`;
  const sendSip = (text) => sip.send(Buffer.from(text), serverPort, '127.0.0.1');
  sip.on('message', (m) => {
    const text = m.toString();
    const [first] = text.split('\r\n');
    const header = (k) => new RegExp(`^${k}:\\s*(.*)$`, 'im').exec(text)?.[1]?.trim() ?? '';
    if (first.startsWith('SIP/2.0')) {
      const code = Number(first.split(' ')[1]);
      phone.responses.push(code);
      if (code === 200 && header('CSeq').endsWith('INVITE')) {
        phone.toHeader = header('To') || header('t');
        const body = text.split('\r\n\r\n')[1] ?? '';
        const port = Number(/m=audio (\d+)/.exec(body)?.[1] ?? 0);
        const ip = /c=IN IP4 (\S+)/.exec(body)?.[1] ?? '127.0.0.1';
        phone.remote = { port, ip };
        sendSip(`ACK ${target} SIP/2.0\r\nVia: ${via()}\r\nMax-Forwards: 70\r\nFrom: "${name}" <sip:0101234567@127.0.0.1>;tag=${fromTag}\r\nTo: ${phone.toHeader}\r\nCall-ID: ${callId}\r\nCSeq: 1 ACK\r\nContent-Length: 0\r\n\r\n`);
      }
      return;
    }
    const method = first.split(' ')[0];
    phone.requests.push(method);
    if (method === 'BYE') {
      phone.byeFromServer = true;
      sendSip(`SIP/2.0 200 OK\r\nVia: ${header('Via')}\r\nFrom: ${header('From')}\r\nTo: ${header('To')}\r\nCall-ID: ${callId}\r\nCSeq: ${header('CSeq')}\r\nContent-Length: 0\r\n\r\n`);
    }
  });
  rtp.on('message', (m) => {
    if (m.length < 12 || (m[1] & 0x7f) !== 0) return;
    phone.rtpIn += 1;
    let peak = 0;
    for (let i = 12; i < m.length; i += 1) { const u = ~m[i] & 0xff; const mag = (((u & 0x0f) << 3) + 0x84) << ((u & 0x70) >> 4); peak = Math.max(peak, mag - 0x84); }
    if (peak > 500) phone.loudIn += 1;
  });
  const sdp = `v=0\r\no=phone 1 1 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio ${rtpPort} RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\na=fmtp:101 0-15\r\na=ptime:20\r\na=sendrecv\r\n`;
  sendSip(`INVITE ${target} SIP/2.0\r\nVia: ${via()}\r\nMax-Forwards: 70\r\nFrom: "${name}" <sip:0101234567@127.0.0.1>;tag=${fromTag}\r\nTo: <${target}>\r\nCall-ID: ${callId}\r\nCSeq: 1 INVITE\r\nContact: <sip:phone@127.0.0.1:${sipPort}>\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(sdp)}\r\n\r\n${sdp}`);
  // RTP every 20 ms: a tone while talking, quiet otherwise.
  let seq = 1;
  let ts = 1000;
  let phase = 0;
  const ssrc = randomBytes(4).readUInt32BE(0);
  const packet = (pt, payload, marker = false) => {
    const h = Buffer.alloc(12);
    h[0] = 0x80; h[1] = pt | (marker ? 0x80 : 0);
    h.writeUInt16BE(seq & 0xffff, 2); h.writeUInt32BE(ts >>> 0, 4); h.writeUInt32BE(ssrc, 8);
    seq += 1;
    return Buffer.concat([h, payload]);
  };
  const timer = setInterval(() => {
    if (!phone.remote) return;
    const pay = Buffer.alloc(160);
    for (let i = 0; i < 160; i += 1) { pay[i] = ulaw(phone.talking ? 9000 * Math.sin(phase) : 0); phase += (2 * Math.PI * 440) / 8000; }
    rtp.send(packet(0, pay), phone.remote.port, phone.remote.ip);
    ts += 160;
  }, 20);
  phone.answered = () => phone.remote !== null;
  /** Keys as RFC 4733 events: each one three packets, the last with the end bit. */
  phone.keys = async (keys) => {
    for (const k of keys) {
      const event = k === '*' ? 10 : k === '#' ? 11 : Number(k);
      const start = ts;
      for (let n = 0; n < 4; n += 1) {
        const end = n >= 2;
        const p = Buffer.from([event, (end ? 0x80 : 0) | 10, 0, 0]);
        p.writeUInt16BE(160 * (n + 1), 2);
        const save = ts;
        ts = start;
        rtp.send(packet(101, p, n === 0), phone.remote.port, phone.remote.ip);
        ts = save;
        await new Promise((r) => setTimeout(r, 20));
      }
      ts += 640;
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  phone.hangUp = () => {
    sendSip(`BYE ${target} SIP/2.0\r\nVia: ${via()}\r\nMax-Forwards: 70\r\nFrom: "${name}" <sip:0101234567@127.0.0.1>;tag=${fromTag}\r\nTo: ${phone.toHeader}\r\nCall-ID: ${callId}\r\nCSeq: 2 BYE\r\nContent-Length: 0\r\n\r\n`);
  };
  phone.close = () => { clearInterval(timer); sip.close(); rtp.close(); };
  return phone;
}
