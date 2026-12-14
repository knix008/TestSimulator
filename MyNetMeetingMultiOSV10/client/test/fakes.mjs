// Stand-ins for what the meeting server talks to outside itself, for features.e2e.mjs: an AI service
// (chat completions), a streaming service that takes RTMP, and a SIP phone that calls the server.
// Each one records what it saw, so a test can check what the server sent.
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { createSocket } from 'node:dgram';
import { inflateRawSync } from 'node:zlib';
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';

// ───────────────────────── AI service

/** Answers POST /v1/chat/completions: a translation request gets "[<language>] <text>", anything else
 *  a short Markdown summary that quotes the first line of the material. */
export function fakeAi(port) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    const raw = [];
    req.on('data', (d) => { body += d; raw.push(d); });
    req.on('end', () => {
      // Speech to text: a multipart form with the sound file; the answer says what came.
      if (req.method === 'POST' && req.url.endsWith('/audio/transcriptions')) {
        const all = Buffer.concat(raw);
        const text = all.toString('latin1');
        const field = (n) => new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)`).exec(text)?.[1] ?? '';
        const file = /name="file"; filename="([^"]+)"\r\nContent-Type: ([^\r]+)\r\n\r\n/.exec(text);
        const size = file ? all.length - (file.index + file[0].length) : 0;
        seen.push({ path: req.url, model: field('model'), language: field('language'), file: file?.[1], mime: file?.[2], size });
        const reply = JSON.stringify({ text: file && size > 1000 ? `heard ${file[2]} speech (${field('language')})` : '' });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(reply) }).end(reply);
        return;
      }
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
 *  ACK, RTP both ways (a 440 Hz tone while `talking`), RFC 4733 keys, BYE. With `video`, a room
 *  system: H.264 offered too; `sendFrame(annexB)` sends a frame, `videoIn` counts what comes. */
export async function sipPhone(serverPort, user, { name = 'Desk phone', video = false } = {}) {
  const sip = createSocket('udp4');
  const rtp = createSocket('udp4');
  const vrtp = createSocket('udp4');
  await new Promise((r) => sip.bind(0, '127.0.0.1', r));
  await new Promise((r) => rtp.bind(0, '127.0.0.1', r));
  await new Promise((r) => vrtp.bind(0, '127.0.0.1', r));
  const sipPort = sip.address().port;
  const rtpPort = rtp.address().port;
  const callId = `${randomBytes(8).toString('hex')}@127.0.0.1`;
  const fromTag = randomBytes(4).toString('hex');
  const phone = { responses: [], requests: [], rtpIn: 0, loudIn: 0, remote: null, toHeader: '', talking: false, byeFromServer: false, videoRemote: null, videoIn: { packets: 0, frames: 0, types: new Set() }, pliIn: 0 };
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
      if (header('CSeq').endsWith('BYE')) phone.byeAnswered = true;
      if (code === 200 && header('CSeq').endsWith('INVITE')) {
        phone.toHeader = header('To') || header('t');
        const body = text.split('\r\n\r\n')[1] ?? '';
        const port = Number(/m=audio (\d+)/.exec(body)?.[1] ?? 0);
        const ip = /c=IN IP4 (\S+)/.exec(body)?.[1] ?? '127.0.0.1';
        phone.remote = { port, ip };
        const vport = Number(/m=video (\d+)/.exec(body)?.[1] ?? 0);
        if (video && vport) phone.videoRemote = { port: vport, ip };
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
  vrtp.on('message', (m) => {
    if (m.length >= 8 && m[1] === 206) { phone.pliIn += 1; return; }
    if (m.length < 13 || (m[1] & 0x7f) !== 98) return;
    phone.videoIn.packets += 1;
    const nal = m[12];
    phone.videoIn.types.add((nal & 0x1f) === 28 ? m[13] & 0x1f : nal & 0x1f);
    if (m[1] & 0x80) phone.videoIn.frames += 1;
  });
  const videoSdp = video ? `m=video ${vrtp.address().port} RTP/AVP 98\r\na=rtpmap:98 H264/90000\r\na=fmtp:98 profile-level-id=42e01f;packetization-mode=1\r\na=rtcp-mux\r\na=sendrecv\r\n` : '';
  const sdp = `v=0\r\no=phone 1 1 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio ${rtpPort} RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\na=fmtp:101 0-15\r\na=ptime:20\r\na=sendrecv\r\n${videoSdp}`;
  // Sent again (as a phone does, RFC 3261 timer A: 0.5 s, doubling) until the server answers at all.
  const inviteVia = via();
  const invite = `INVITE ${target} SIP/2.0\r\nVia: ${inviteVia}\r\nMax-Forwards: 70\r\nFrom: "${name}" <sip:0101234567@127.0.0.1>;tag=${fromTag}\r\nTo: <${target}>\r\nCall-ID: ${callId}\r\nCSeq: 1 INVITE\r\nContact: <sip:phone@127.0.0.1:${sipPort}>\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(sdp)}\r\n\r\n${sdp}`;
  sendSip(invite);
  let resend = 0;
  const again = () => { if (phone.responses.length || resend >= 6) return; resend += 1; sendSip(invite); inviteTimer = setTimeout(again, 500 * 2 ** Math.min(resend, 3)); };
  let inviteTimer = setTimeout(again, 500);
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
  /** One H.264 frame (Annex B) as RTP: small units whole, large ones as FU-A. */
  let vseq = 1;
  let vts = 0;
  const vssrc = randomBytes(4).readUInt32BE(0);
  phone.sendFrame = (annexb) => {
    if (!phone.videoRemote) return;
    const units = [];
    let start = -1;
    for (let i = 0; i + 2 < annexb.length; i += 1) {
      if (annexb[i] === 0 && annexb[i + 1] === 0 && annexb[i + 2] === 1) {
        if (start >= 0) units.push(annexb.subarray(start, annexb[i - 1] === 0 ? i - 1 : i));
        start = i + 3;
        i += 2;
      }
    }
    if (start >= 0) units.push(annexb.subarray(start));
    const payloads = [];
    for (const u of units) {
      if (u.length <= 1200) { payloads.push(Buffer.from(u)); continue; }
      for (let o = 1; o < u.length; o += 1198) {
        const fu = (u[0] & 0x1f) | (o === 1 ? 0x80 : 0) | (o + 1198 >= u.length ? 0x40 : 0);
        payloads.push(Buffer.concat([Buffer.from([(u[0] & 0xe0) | 28, fu]), Buffer.from(u.subarray(o, o + 1198))]));
      }
    }
    payloads.forEach((p, i) => {
      const h = Buffer.alloc(12);
      h[0] = 0x80; h[1] = 98 | (i === payloads.length - 1 ? 0x80 : 0);
      h.writeUInt16BE(vseq & 0xffff, 2); h.writeUInt32BE(vts >>> 0, 4); h.writeUInt32BE(vssrc, 8);
      vseq += 1;
      vrtp.send(Buffer.concat([h, p]), phone.videoRemote.port, phone.videoRemote.ip);
    });
    vts += 6000;
  };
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
  // Sent again every half second until the server answers (a BYE is a UDP request, as a real phone does).
  let byeTimer = null;
  phone.hangUp = () => {
    const bye = `BYE ${target} SIP/2.0\r\nVia: ${via()}\r\nMax-Forwards: 70\r\nFrom: "${name}" <sip:0101234567@127.0.0.1>;tag=${fromTag}\r\nTo: ${phone.toHeader}\r\nCall-ID: ${callId}\r\nCSeq: 2 BYE\r\nContent-Length: 0\r\n\r\n`;
    phone.byeAnswered = false;
    let tries = 0;
    const send = () => {
      if (phone.byeAnswered || tries++ >= 6) return;
      try { sendSip(bye); } catch { return; }
      byeTimer = setTimeout(send, 500);
    };
    send();
  };
  phone.close = () => { clearInterval(timer); clearTimeout(inviteTimer); clearTimeout(byeTimer); sip.close(); rtp.close(); vrtp.close(); };
  return phone;
}

/**
 * A phone that is called (the server's dial-out): rings (180), then answers (200 with G.711) after
 * `ringMs`, or answers `busy` (486). Counts the meeting's sound it hears; `hangUp()` sends BYE.
 */
export async function sipCallee({ ringMs = 300, busy = false } = {}) {
  const sip = createSocket('udp4');
  const rtp = createSocket('udp4');
  await new Promise((r) => sip.bind(0, '127.0.0.1', r));
  await new Promise((r) => rtp.bind(0, '127.0.0.1', r));
  const phone = { port: sip.address().port, invites: 0, acks: 0, rtpIn: 0, remote: null, server: null, invite: null, toTag: randomBytes(4).toString('hex'), byeFromServer: false };
  const reply = (req, code, reason, body = '') => {
    const h = (k) => new RegExp(`^${k}:\\s*(.*)$`, 'im').exec(req)?.[1]?.trim() ?? '';
    const vias = [...req.matchAll(/^Via:\s*(.*)$/gim)].map((m) => `Via: ${m[1].trim()}\r\n`).join('');
    const to = code > 100 && !h('To').includes(';tag=') ? `${h('To')};tag=${phone.toTag}` : h('To');
    const text = `SIP/2.0 ${code} ${reason}\r\n${vias}From: ${h('From')}\r\nTo: ${to}\r\nCall-ID: ${h('Call-ID')}\r\nCSeq: ${h('CSeq')}\r\nContact: <sip:callee@127.0.0.1:${phone.port}>\r\n${body ? `Content-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}` : 'Content-Length: 0\r\n\r\n'}`;
    sip.send(Buffer.from(text), phone.server.port, phone.server.address);
  };
  sip.on('message', (m, from) => {
    const text = m.toString();
    const method = text.split(' ')[0];
    phone.server = from;
    if (method === 'SIP/2.0') {
      if (/^CSeq:\s*\d+\s+BYE/im.test(text) && / 200 /.test(text.split('\r\n')[0])) phone.byeAnswered = true;
      return;
    }
    if (method === 'INVITE') {
      phone.invites += 1;
      if (phone.invite) return; // a retransmission
      phone.invite = text;
      reply(text, 100, 'Trying');
      if (busy) { reply(text, 486, 'Busy Here'); return; }
      reply(text, 180, 'Ringing');
      const body = text.split('\r\n\r\n')[1] ?? '';
      phone.remote = { port: Number(/m=audio (\d+)/.exec(body)?.[1] ?? 0), ip: /c=IN IP4 (\S+)/.exec(body)?.[1] ?? '127.0.0.1' };
      const sdp = `v=0\r\no=callee 1 1 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio ${rtp.address().port} RTP/AVP 0 101\r\na=rtpmap:0 PCMU/8000\r\na=rtpmap:101 telephone-event/8000\r\na=sendrecv\r\n`;
      setTimeout(() => reply(text, 200, 'OK', sdp), ringMs);
    } else if (method === 'ACK') {
      phone.acks += 1;
    } else if (method === 'BYE' || method === 'CANCEL') {
      phone.byeFromServer = true;
      reply(text, 200, 'OK');
    }
  });
  rtp.on('message', (m) => { if (m.length >= 12 && (m[1] & 0x7f) === 0) phone.rtpIn += 1; });
  // Quiet sound back every 20 ms once answered (the server's line wants to hear the phone).
  let seq = 1;
  let ts = 0;
  const timer = setInterval(() => {
    if (!phone.remote || !phone.acks) return;
    const h = Buffer.alloc(12);
    h[0] = 0x80; h[1] = 0; h.writeUInt16BE(seq++ & 0xffff, 2); h.writeUInt32BE(ts >>> 0, 4); h.writeUInt32BE(0x1234, 8);
    ts += 160;
    rtp.send(Buffer.concat([h, Buffer.alloc(160, 0xff)]), phone.remote.port, phone.remote.ip);
  }, 20);
  phone.hangUp = () => {
    const h = (k) => new RegExp(`^${k}:\\s*(.*)$`, 'im').exec(phone.invite)?.[1]?.trim() ?? '';
    const text = `BYE sip:meet@${phone.server.address}:${phone.server.port} SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:${phone.port};branch=z9hG4bK${randomBytes(4).toString('hex')}\r\nMax-Forwards: 70\r\nFrom: ${h('To')};tag=${phone.toTag}\r\nTo: ${h('From')}\r\nCall-ID: ${h('Call-ID')}\r\nCSeq: 2 BYE\r\nContent-Length: 0\r\n\r\n`;
    // Sent again every half second until the server answers (a BYE is a UDP request, as a real phone does).
    phone.byeAnswered = false;
    let tries = 0;
    const send = () => {
      if (phone.byeAnswered || tries++ >= 6) return;
      try { sip.send(Buffer.from(text), phone.server.port, phone.server.address); } catch { return; }
      byeTimer = setTimeout(send, 500);
    };
    send();
  };
  let byeTimer = null;
  phone.close = () => { clearInterval(timer); clearTimeout(byeTimer); sip.close(); rtp.close(); };
  return phone;
}

/**
 * An OpenID Connect provider for tests: discovery, an authorize page that signs `user` in at once
 * (back to the redirect URI with a code), and a token endpoint that checks the PKCE verifier and the
 * client secret and hands out an ID token (unsigned: the server takes it straight from here).
 */
export async function fakeIdp({ clientId = 'meet', secret = 'idp-secret', user = { sub: 'u-7', name: 'Sun Park', email: 'sun@corp.example' } } = {}) {
  const codes = new Map();
  const idp = { issuer: '', authorizations: 0, tokens: 0, refused: 0 };
  // The provider signs its ID tokens (RS256) with a key it publishes at jwks_uri.
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'idp-1', use: 'sig', alg: 'RS256' };
  const server = createServer((req, res) => {
    const url = new URL(req.url, idp.issuer);
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/.well-known/openid-configuration') return json(200, { issuer: idp.issuer, authorization_endpoint: `${idp.issuer}/authorize`, token_endpoint: `${idp.issuer}/token`, jwks_uri: `${idp.issuer}/jwks` });
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
    if (url.pathname === '/authorize') {
      idp.authorizations += 1;
      const q = url.searchParams;
      if (q.get('client_id') !== clientId || q.get('code_challenge_method') !== 'S256') return json(400, { error: 'invalid_request' });
      const code = randomBytes(8).toString('hex');
      codes.set(code, { nonce: q.get('nonce'), challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
      res.writeHead(302, { Location: `${q.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(q.get('state'))}` });
      return res.end();
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const c = codes.get(form.get('code'));
        const ok = c && form.get('client_secret') === secret && form.get('redirect_uri') === c.redirect
          && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === c.challenge;
        if (!ok) { idp.refused += 1; return json(400, { error: 'invalid_grant' }); }
        codes.delete(form.get('code'));
        idp.tokens += 1;
        const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
        const claims = { iss: idp.issuer, aud: clientId, exp: Math.floor(Date.now() / 1000) + 300, nonce: c.nonce, ...user };
        const input = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'idp-1' })}.${b64(claims)}`;
        const sig = createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url');
        json(200, { access_token: 'at', token_type: 'Bearer', id_token: `${input}.${sig}` });
      });
      return undefined;
    }
    return json(404, { error: 'not_found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  idp.issuer = `http://127.0.0.1:${server.address().port}`;
  idp.close = () => server.close();
  return idp;
}

/** A CalDAV calendar (one collection, signed in as `user`:`password`), kept in memory: what the
 *  meeting server writes, and what a calendar program would change. */
export async function fakeCalDav({ user = 'ann', password = 'pw' } = {}) {
  const objects = new Map();
  const cal = { url: '', objects, requests: [] };
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ok = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      cal.requests.push(req.method);
      const send = (status, text = '') => { res.writeHead(status, { 'Content-Type': 'application/xml; charset=utf-8' }); res.end(text); };
      if (req.headers.authorization !== ok) return send(401);
      const path = new URL(req.url, 'http://x').pathname;
      const ms = (inner) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}</d:multistatus>`;
      switch (req.method) {
        case 'PROPFIND': return send(207, ms(`<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
        case 'PUT': objects.set(path, body); return send(201);
        case 'DELETE': return send(objects.delete(path) ? 204 : 404);
        case 'REPORT': return send(207, ms([...objects].map(([href, data]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${esc(data)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join('')));
        default: return send(405);
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cal.url = `http://127.0.0.1:${server.address().port}/cal/${user}/`;
  cal.close = () => new Promise((r) => server.close(r));
  return cal;
}

// ───────────────────────── SAML 2.0 identity provider

/** DER: one element (tag, contents). */
function der(tag, ...parts) {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  const n = body.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
}

/** A self-signed X.509 certificate (PEM) for an EC P-256 key pair. */
function selfSigned(privateKey, publicKey, cn) {
  const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'));
  const ecdsaSha256 = der(0x30, oid('2a8648ce3d040302'));
  const name = der(0x30, der(0x31, der(0x30, oid('550403'), der(0x0c, cn))));
  const time = (d) => der(0x17, d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z');
  const now = Date.now();
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([0x01, ...randomBytes(8)])),
    ecdsaSha256, name,
    der(0x30, time(new Date(now - 86400000)), time(new Date(now + 86400000 * 30))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }));
  const sig = createSign('SHA256').update(tbs).sign(privateKey);
  const cert = der(0x30, tbs, ecdsaSha256, der(0x03, Buffer.from([0]), sig));
  return `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * A SAML 2.0 identity provider for tests (HTTP-Redirect in, HTTP-POST out). Its sign-in page reads
 * the AuthnRequest, signs `user` in at once and posts a response with a signed assertion back to the
 * ACS by an auto-submitting form, the way a browser goes back. The XML is written in its canonical
 * form (exclusive C14N) so the digest is that of the text sent. `idp.tamper = true` changes the
 * name after signing; `idp.cert` is the certificate the meeting server checks with.
 */
export async function fakeSamlIdp({ user = { email: 'Lee@Corp.example', name: 'Lee Min' } } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const idp = { url: '', entity: '', cert: selfSigned(privateKey, publicKey, 'idp.test'), requests: 0, tamper: false, last: null };
  const P = 'urn:oasis:names:tc:SAML:2.0:protocol';
  const A = 'urn:oasis:names:tc:SAML:2.0:assertion';
  const DS = 'http://www.w3.org/2000/09/xmldsig#';
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const server = createServer((req, res) => {
    const url = new URL(req.url, idp.url);
    if (url.pathname !== '/sso') { res.writeHead(404); res.end(); return; }
    idp.requests += 1;
    const request = inflateRawSync(Buffer.from(url.searchParams.get('SAMLRequest') ?? '', 'base64')).toString('utf8');
    const attr = (n) => request.match(new RegExp(`\\s${n}="([^"]*)"`))?.[1] ?? '';
    const id = attr('ID');
    const acs = attr('AssertionConsumerServiceURL').replace(/&amp;/g, '&');
    const audience = request.match(/<saml:Issuer>([^<]*)<\/saml:Issuer>/)?.[1] ?? '';
    idp.last = { id, acs, audience };
    const now = Date.now();
    const [before, after] = [iso(now - 60000), iso(now + 300000)];
    const issuer = `<saml:Issuer>${esc(idp.entity)}</saml:Issuer>`;
    const rest = `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${esc(user.email)}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${esc(id)}" NotOnOrAfter="${after}" Recipient="${esc(acs)}"></saml:SubjectConfirmationData></saml:SubjectConfirmation></saml:Subject>`
      + `<saml:Conditions NotBefore="${before}" NotOnOrAfter="${after}"><saml:AudienceRestriction><saml:Audience>${esc(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`
      + `<saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>${esc(user.name)}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
    const open = `<saml:Assertion xmlns:saml="${A}" ID="_a${randomBytes(8).toString('hex')}" IssueInstant="${before}" Version="2.0">`;
    const aid = open.match(/ID="([^"]+)"/)[1];
    const digest = createHash('sha256').update(open + issuer + rest).digest('base64');
    const info = `<ds:SignedInfo xmlns:ds="${DS}"><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"></ds:SignatureMethod><ds:Reference URI="#${aid}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;
    const value = createSign('SHA256').update(info).sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
    const signature = `<ds:Signature xmlns:ds="${DS}">${info}<ds:SignatureValue>${value}</ds:SignatureValue></ds:Signature>`;
    let assertion = open + issuer + signature + rest;
    if (idp.tamper) assertion = assertion.replace(esc(user.name), 'Somebody Else');
    const response = `<samlp:Response xmlns:samlp="${P}" xmlns:saml="${A}" Destination="${esc(acs)}" ID="_r${randomBytes(8).toString('hex')}" InResponseTo="${esc(id)}" IssueInstant="${before}" Version="2.0">${issuer}<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"></samlp:StatusCode></samlp:Status>${assertion}</samlp:Response>`;
    const form = `<!DOCTYPE html><html><body><form method="post" action="${esc(acs)}"><input type="hidden" name="SAMLResponse" value="${Buffer.from(response).toString('base64')}"><input type="hidden" name="RelayState" value="${esc(url.searchParams.get('RelayState') ?? '')}"></form><script>document.forms[0].submit()</script></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(form);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  idp.url = `http://127.0.0.1:${server.address().port}/sso`;
  idp.entity = `http://127.0.0.1:${server.address().port}/idp`;
  idp.close = () => server.close();
  return idp;
}
