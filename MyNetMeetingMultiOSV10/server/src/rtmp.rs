//! Live streaming to a streaming service: the meeting's recording (H.264 video and Opus sound in
//! Matroska, from the host's window) goes out as RTMP: handshake, connect, createStream, publish, then
//! FLV video (H.264) and audio (Opus, as the enhanced RTMP format names it) messages.

use crate::outnet::{self, Stream};
use crate::webm::Track;
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

pub enum Packet {
    Tracks(Vec<Track>),
    Frame { track: u64, ms: i64, key: bool, data: Vec<u8> },
}

const CHUNK: usize = 4096;

// ───────── AMF0

#[derive(Clone, Debug, PartialEq)]
pub enum Amf {
    Num(f64),
    Bool(bool),
    Str(String),
    Obj(Vec<(String, Amf)>),
    Null,
    Arr(Vec<(String, Amf)>),
    StrictArr(Vec<Amf>),
}

pub fn amf_write(out: &mut Vec<u8>, v: &Amf) {
    let key = |out: &mut Vec<u8>, k: &str| {
        out.extend_from_slice(&(k.len() as u16).to_be_bytes());
        out.extend_from_slice(k.as_bytes());
    };
    match v {
        Amf::Num(n) => {
            out.push(0);
            out.extend_from_slice(&n.to_be_bytes());
        }
        Amf::Bool(b) => out.extend_from_slice(&[1, u8::from(*b)]),
        Amf::Str(s) => {
            out.push(2);
            key(out, s);
        }
        Amf::Obj(fields) | Amf::Arr(fields) => {
            if let Amf::Arr(_) = v {
                out.push(8);
                out.extend_from_slice(&(fields.len() as u32).to_be_bytes());
            } else {
                out.push(3);
            }
            for (k, x) in fields {
                key(out, k);
                amf_write(out, x);
            }
            out.extend_from_slice(&[0, 0, 9]);
        }
        Amf::Null => out.push(5),
        Amf::StrictArr(items) => {
            out.push(10);
            out.extend_from_slice(&(items.len() as u32).to_be_bytes());
            for x in items {
                amf_write(out, x);
            }
        }
    }
}

/// Reads AMF0 values until the data ends (or a type this does not know).
pub fn amf_read(mut d: &[u8]) -> Vec<Amf> {
    fn one(d: &mut &[u8]) -> Option<Amf> {
        let take = |d: &mut &[u8], n: usize| -> Option<Vec<u8>> {
            if d.len() < n {
                return None;
            }
            let (a, b) = d.split_at(n);
            *d = b;
            Some(a.to_vec())
        };
        let string = |d: &mut &[u8]| -> Option<String> {
            let l = take(d, 2)?;
            let n = u16::from_be_bytes([l[0], l[1]]) as usize;
            Some(String::from_utf8_lossy(&take(d, n)?).into_owned())
        };
        let fields = |d: &mut &[u8]| -> Option<Vec<(String, Amf)>> {
            let mut out = Vec::new();
            loop {
                let k = string(d)?;
                if k.is_empty() && d.first() == Some(&9) {
                    *d = &d[1..];
                    return Some(out);
                }
                out.push((k, one(d)?));
            }
        };
        let t = take(d, 1)?[0];
        match t {
            0 => Some(Amf::Num(f64::from_be_bytes(take(d, 8)?.try_into().ok()?))),
            1 => Some(Amf::Bool(take(d, 1)?[0] != 0)),
            2 => Some(Amf::Str(string(d)?)),
            3 => Some(Amf::Obj(fields(d)?)),
            5 | 6 => Some(Amf::Null),
            8 => {
                take(d, 4)?;
                Some(Amf::Arr(fields(d)?))
            }
            _ => None,
        }
    }
    let mut out = Vec::new();
    while !d.is_empty() {
        match one(&mut d) {
            Some(v) => out.push(v),
            None => break,
        }
    }
    out
}

fn field<'a>(v: &'a Amf, name: &str) -> Option<&'a Amf> {
    match v {
        Amf::Obj(f) | Amf::Arr(f) => f.iter().find(|(k, _)| k == name).map(|(_, x)| x),
        _ => None,
    }
}

// ───────── chunks

pub struct Message {
    pub kind: u8,
    pub stream: u32,
    pub time: u32,
    pub data: Vec<u8>,
}

/// One message as chunks (a full header on the first, one byte on the rest).
pub fn chunks(csid: u8, m: &Message, size: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(m.data.len() + 32);
    let ext = m.time >= 0xFF_FFFF;
    out.push(csid & 0x3F);
    let t = if ext { 0xFF_FFFF } else { m.time };
    out.extend_from_slice(&t.to_be_bytes()[1..]);
    out.extend_from_slice(&(m.data.len() as u32).to_be_bytes()[1..]);
    out.push(m.kind);
    out.extend_from_slice(&m.stream.to_le_bytes());
    if ext {
        out.extend_from_slice(&m.time.to_be_bytes());
    }
    for (i, part) in m.data.chunks(size).enumerate() {
        if i > 0 {
            out.push(0xC0 | (csid & 0x3F));
            if ext {
                out.extend_from_slice(&m.time.to_be_bytes());
            }
        }
        out.extend_from_slice(part);
    }
    out
}

/// Reads chunks into whole messages (the other side's chunk size can change).
#[derive(Default)]
pub struct Reader {
    pub buf: Vec<u8>,
    pub size: usize,
    heads: HashMap<u32, Head>,
}

/// What a chunk stream's last header said, and the message it is in the middle of.
#[derive(Clone, Default)]
struct Head {
    time: u32,
    len: usize,
    kind: u8,
    stream: u32,
    /// The last full header had an extended timestamp: so do the chunks that follow it.
    ext: bool,
    partial: Vec<u8>,
}

impl Reader {
    pub fn new() -> Reader {
        Reader { size: 128, ..Default::default() }
    }

    pub fn message(&mut self) -> Option<Message> {
        loop {
            let b = &self.buf;
            let first = *b.first()?;
            let fmt = first >> 6;
            let (csid, mut i) = match first & 0x3F {
                0 => (64 + u32::from(*b.get(1)?), 2),
                1 => (64 + u32::from(*b.get(1)?) + 256 * u32::from(*b.get(2)?), 3),
                c => (u32::from(c), 1),
            };
            let hl = [11, 7, 3, 0][fmt as usize];
            if b.len() < i + hl {
                return None;
            }
            let prev = self.heads.get(&csid).cloned().unwrap_or_default();
            let Head { mut time, mut len, mut kind, mut stream, mut ext, partial } = prev;
            let u24 = |x: &[u8]| (u32::from(x[0]) << 16) | (u32::from(x[1]) << 8) | u32::from(x[2]);
            let mut raw_time = 0;
            if fmt <= 2 {
                raw_time = u24(&b[i..]);
            }
            if fmt <= 1 {
                len = u24(&b[i + 3..]) as usize;
                kind = b[i + 6];
            }
            if fmt == 0 {
                stream = u32::from_le_bytes([b[i + 7], b[i + 8], b[i + 9], b[i + 10]]);
            }
            i += hl;
            if fmt <= 2 {
                ext = raw_time == 0xFF_FFFF;
            }
            if ext {
                if b.len() < i + 4 {
                    return None;
                }
                let full = u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
                if fmt <= 2 {
                    raw_time = full;
                }
                i += 4;
            }
            if fmt == 0 {
                time = raw_time;
            } else if fmt <= 2 && partial.is_empty() {
                time = time.wrapping_add(raw_time);
            }
            let want = (len - partial.len().min(len)).min(self.size);
            if b.len() < i + want {
                return None;
            }
            let mut data = partial;
            data.extend_from_slice(&b[i..i + want]);
            self.buf.drain(..i + want);
            if data.len() >= len {
                self.heads.insert(csid, Head { time, len, kind, stream, ext, partial: Vec::new() });
                let m = Message { kind, stream, time, data };
                if m.kind == 1 && m.data.len() >= 4 {
                    self.size = (u32::from_be_bytes([m.data[0], m.data[1], m.data[2], m.data[3]]) & 0x7FFF_FFFF).max(1) as usize;
                }
                return Some(m);
            }
            self.heads.insert(csid, Head { time, len, kind, stream, ext, partial: data });
        }
    }
}

// ───────── FLV payloads

/// Annex B (start codes) → length-prefixed NAL units; data already length-prefixed is kept.
pub fn to_avcc(data: &[u8]) -> Vec<u8> {
    let annexb = data.starts_with(&[0, 0, 0, 1]) || data.starts_with(&[0, 0, 1]);
    if !annexb {
        return data.to_vec();
    }
    let mut out = Vec::with_capacity(data.len() + 16);
    for nal in nal_units(data) {
        out.extend_from_slice(&(nal.len() as u32).to_be_bytes());
        out.extend_from_slice(nal);
    }
    out
}

fn nal_units(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= data.len() {
        if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
            starts.push(i + 3);
            i += 3;
        } else {
            i += 1;
        }
    }
    let mut out = Vec::new();
    for (k, &s) in starts.iter().enumerate() {
        let mut e = starts.get(k + 1).map(|n| n - 3).unwrap_or(data.len());
        while e > s && data[e - 1] == 0 {
            e -= 1;
        }
        out.push(&data[s..e]);
    }
    out
}

/// The NAL units of length-prefixed data.
fn avcc_units(data: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 4 <= data.len() {
        let n = u32::from_be_bytes([data[i], data[i + 1], data[i + 2], data[i + 3]]) as usize;
        if i + 4 + n > data.len() {
            break;
        }
        out.push(&data[i + 4..i + 4 + n]);
        i += 4 + n;
    }
    out
}

/// An AVCDecoderConfigurationRecord from the SPS and PPS of a key frame.
pub fn avc_config(frame: &[u8]) -> Option<Vec<u8>> {
    let avcc = to_avcc(frame);
    let units = avcc_units(&avcc);
    let sps = units.iter().find(|u| u.first().map(|b| b & 0x1F) == Some(7))?;
    let pps = units.iter().find(|u| u.first().map(|b| b & 0x1F) == Some(8))?;
    if sps.len() < 4 {
        return None;
    }
    let mut c = vec![1, sps[1], sps[2], sps[3], 0xFF, 0xE1];
    c.extend_from_slice(&(sps.len() as u16).to_be_bytes());
    c.extend_from_slice(sps);
    c.push(1);
    c.extend_from_slice(&(pps.len() as u16).to_be_bytes());
    c.extend_from_slice(pps);
    Some(c)
}

pub fn video_tag(key: bool, sequence: bool, body: &[u8]) -> Vec<u8> {
    let mut v = vec![if key { 0x17 } else { 0x27 }, u8::from(!sequence), 0, 0, 0];
    v.extend_from_slice(body);
    v
}

/// Enhanced RTMP audio: ExHeader (9), the packet type, the codec's FourCC.
pub fn opus_tag(sequence: bool, body: &[u8]) -> Vec<u8> {
    let mut v = vec![0x90 | u8::from(!sequence)];
    v.extend_from_slice(b"Opus");
    v.extend_from_slice(body);
    v
}

// ───────── the publisher

pub struct Status {
    pub state: &'static str,
    pub error: String,
    pub bytes: u64,
}

struct Conn {
    s: Box<dyn Stream>,
    reader: Reader,
    sent: u64,
}

impl Conn {
    fn send(&mut self, csid: u8, m: &Message) -> io::Result<()> {
        let data = chunks(csid, m, CHUNK);
        self.sent += data.len() as u64;
        self.s.write_all(&data)
    }

    fn command(&mut self, stream: u32, values: &[Amf]) -> io::Result<()> {
        let mut data = Vec::new();
        for v in values {
            amf_write(&mut data, v);
        }
        self.send(if stream == 0 { 3 } else { 8 }, &Message { kind: 20, stream, time: 0, data })?;
        self.s.flush()
    }

    /// Reads what the server sends; returns the commands (AMF values) among it.
    fn poll(&mut self, wait: Duration) -> io::Result<Vec<Vec<Amf>>> {
        let end = Instant::now() + wait;
        let mut out = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            while let Some(m) = self.reader.message() {
                match m.kind {
                    20 => out.push(amf_read(&m.data)),
                    // A ping request (user control 6) gets its pong (7).
                    4 if m.data.len() >= 6 && m.data[1] == 6 => {
                        let mut d = vec![0, 7];
                        d.extend_from_slice(&m.data[2..6]);
                        self.send(2, &Message { kind: 4, stream: 0, time: 0, data: d })?;
                    }
                    _ => {}
                }
            }
            if !out.is_empty() || Instant::now() >= end {
                return Ok(out);
            }
            match self.s.read(&mut chunk) {
                Ok(0) => return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "rtmp.closed")),
                Ok(n) => self.reader.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
                Err(e) => return Err(e),
            }
        }
    }

    /// Waits for the answer to transaction `txn` (_result or _error).
    fn answer(&mut self, txn: f64, wait: Duration) -> Result<Vec<Amf>, String> {
        let end = Instant::now() + wait;
        while Instant::now() < end {
            for cmd in self.poll(Duration::from_millis(200)).map_err(|e| format!("rtmp.closed: {e}"))? {
                if cmd.get(1) == Some(&Amf::Num(txn)) {
                    return match cmd.first() {
                        Some(Amf::Str(s)) if s == "_result" => Ok(cmd),
                        _ => Err(format!("rtmp.refused: {}", describe(&cmd))),
                    };
                }
            }
        }
        Err("rtmp.timeout".into())
    }
}

fn describe(cmd: &[Amf]) -> String {
    cmd.iter().find_map(|v| field(v, "description").or_else(|| field(v, "code"))).and_then(|v| if let Amf::Str(s) = v { Some(s.clone()) } else { None }).unwrap_or_default()
}

/// The service's app and stream key: rtmp://host/app[/more] + key (or the key as the URL's last part).
pub fn split_target(url: &str, key: &str) -> Option<(outnet::Url, String, String, String)> {
    let u = outnet::parse_url(url).filter(|u| u.scheme == "rtmp" || u.scheme == "rtmps")?;
    let path = u.path.trim_start_matches('/').to_string();
    let (app, key) = if key.trim().is_empty() {
        let (a, k) = path.rsplit_once('/')?;
        (a.to_string(), k.to_string())
    } else {
        (path.trim_end_matches('/').to_string(), key.trim().to_string())
    };
    if app.is_empty() || key.is_empty() {
        return None;
    }
    let tc = format!("{}://{}:{}/{}", u.scheme, u.host, u.port, app);
    Some((u, app, key, tc))
}

/// Publishes until the packets stop; `report` tells how it goes.
pub fn publish(url: &str, key: &str, rx: Receiver<Packet>, report: &dyn Fn(Status)) {
    let r = run(url, key, &rx, report);
    match r {
        Ok(bytes) => report(Status { state: "ended", error: String::new(), bytes }),
        Err(e) => report(Status { state: "error", error: e, bytes: 0 }),
    }
}

fn run(url: &str, key: &str, rx: &Receiver<Packet>, report: &dyn Fn(Status)) -> Result<u64, String> {
    let (u, app, key, tc_url) = split_target(url, key).ok_or("rtmp.badUrl")?;
    report(Status { state: "connecting", error: String::new(), bytes: 0 });
    let s = outnet::open(&u.host, u.port, u.scheme == "rtmps", Duration::from_millis(50)).map_err(|e| format!("rtmp.connect: {e}"))?;
    let mut c = Conn { s, reader: Reader::new(), sent: 0 };
    // Handshake: C0 C1 → S0 S1 S2 → C2 (S1 back).
    let mut c1 = vec![0u8; 1536];
    for (i, b) in c1.iter_mut().enumerate().skip(8) {
        *b = (i * 7 + 13) as u8;
    }
    let mut hello = vec![3u8];
    hello.extend_from_slice(&c1);
    c.s.write_all(&hello).and_then(|_| c.s.flush()).map_err(|e| format!("rtmp.handshake: {e}"))?;
    let mut got = Vec::new();
    let end = Instant::now() + Duration::from_secs(10);
    let mut chunk = [0u8; 4096];
    while got.len() < 1 + 1536 * 2 {
        if Instant::now() > end {
            return Err("rtmp.handshake: timeout".into());
        }
        match c.s.read(&mut chunk) {
            Ok(0) => return Err("rtmp.handshake: closed".into()),
            Ok(n) => got.extend_from_slice(&chunk[..n]),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(e) => return Err(format!("rtmp.handshake: {e}")),
        }
    }
    c.s.write_all(&got[1..1537]).and_then(|_| c.s.flush()).map_err(|e| format!("rtmp.handshake: {e}"))?;
    c.reader.buf = got.split_off(1 + 1536 * 2);
    let e = |x: io::Error| format!("rtmp.closed: {x}");
    c.send(2, &Message { kind: 1, stream: 0, time: 0, data: (CHUNK as u32).to_be_bytes().to_vec() }).map_err(e)?;
    let s = |x: &str| Amf::Str(x.into());
    c.command(0, &[s("connect"), Amf::Num(1.0), Amf::Obj(vec![
        ("app".into(), s(&app)),
        ("type".into(), s("nonprivate")),
        ("flashVer".into(), s("FMLE/3.0 (compatible; MyNetMeetingServer)")),
        ("tcUrl".into(), s(&tc_url)),
        ("fourCcList".into(), Amf::StrictArr(vec![s("avc1"), s("Opus")])),
    ])]).map_err(e)?;
    c.answer(1.0, Duration::from_secs(10))?;
    c.command(0, &[s("releaseStream"), Amf::Num(2.0), Amf::Null, s(&key)]).map_err(e)?;
    c.command(0, &[s("FCPublish"), Amf::Num(3.0), Amf::Null, s(&key)]).map_err(e)?;
    c.command(0, &[s("createStream"), Amf::Num(4.0), Amf::Null]).map_err(e)?;
    let created = c.answer(4.0, Duration::from_secs(10))?;
    let stream = created.iter().rev().find_map(|v| if let Amf::Num(n) = v { Some(*n as u32) } else { None }).unwrap_or(1);
    c.command(stream, &[s("publish"), Amf::Num(5.0), Amf::Null, s(&key), s("live")]).map_err(e)?;
    // NetStream.Publish.Start (or a refusal, e.g. a wrong key).
    let end = Instant::now() + Duration::from_secs(10);
    'wait: loop {
        if Instant::now() > end {
            return Err("rtmp.timeout".into());
        }
        for cmd in c.poll(Duration::from_millis(200)).map_err(e)? {
            if cmd.first() == Some(&s("onStatus")) {
                let code = cmd.iter().find_map(|v| field(v, "code")).and_then(|v| if let Amf::Str(x) = v { Some(x.clone()) } else { None }).unwrap_or_default();
                if code == "NetStream.Publish.Start" {
                    break 'wait;
                }
                if code.contains("Failed") || code.contains("BadName") || code.contains("Rejected") || code.contains("Error") {
                    return Err(format!("rtmp.refused: {code}"));
                }
            }
        }
    }
    report(Status { state: "live", error: String::new(), bytes: c.sent });
    let mut tracks: Vec<Track> = Vec::new();
    let mut sent_video_head = false;
    let mut sent_audio_head = false;
    let mut first_ms: Option<i64> = None;
    let mut last_report = Instant::now();
    loop {
        let p = match rx.recv_timeout(Duration::from_millis(500)) {
            Ok(p) => p,
            Err(RecvTimeoutError::Timeout) => {
                c.poll(Duration::from_millis(1)).map_err(e)?;
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => break,
        };
        match p {
            Packet::Tracks(t) => {
                tracks = t;
                let v = tracks.iter().find(|t| t.video);
                let mut meta = vec![("duration".to_string(), Amf::Num(0.0))];
                if let Some(v) = v {
                    meta.push(("width".into(), Amf::Num(v.width as f64)));
                    meta.push(("height".into(), Amf::Num(v.height as f64)));
                    meta.push(("videocodecid".into(), Amf::Num(7.0)));
                }
                if tracks.iter().any(|t| !t.video) {
                    meta.push(("audiocodecid".into(), s("Opus")));
                }
                let mut data = Vec::new();
                for v in [s("@setDataFrame"), s("onMetaData"), Amf::Arr(meta)] {
                    amf_write(&mut data, &v);
                }
                c.send(4, &Message { kind: 18, stream, time: 0, data }).map_err(e)?;
            }
            Packet::Frame { track, ms, key, data } => {
                let Some(t) = tracks.iter().find(|t| t.number == track) else { continue };
                let base = *first_ms.get_or_insert(ms);
                let time = (ms - base).max(0) as u32;
                if t.video {
                    if !t.codec.contains("AVC") {
                        return Err("rtmp.videoCodec".into());
                    }
                    if !sent_video_head {
                        if !key {
                            continue;
                        }
                        let config = if t.private.len() > 6 { Some(t.private.clone()) } else { avc_config(&data) };
                        let Some(config) = config else { continue };
                        c.send(6, &Message { kind: 9, stream, time, data: video_tag(true, true, &config) }).map_err(e)?;
                        sent_video_head = true;
                    }
                    c.send(6, &Message { kind: 9, stream, time, data: video_tag(key, false, &to_avcc(&data)) }).map_err(e)?;
                } else if t.codec == "A_OPUS" {
                    if !sent_audio_head {
                        c.send(4, &Message { kind: 8, stream, time, data: opus_tag(true, &t.private) }).map_err(e)?;
                        sent_audio_head = true;
                    }
                    c.send(4, &Message { kind: 8, stream, time, data: opus_tag(false, &data) }).map_err(e)?;
                }
                if last_report.elapsed() > Duration::from_secs(2) {
                    last_report = Instant::now();
                    c.s.flush().map_err(e)?;
                    c.poll(Duration::from_millis(1)).map_err(e)?;
                    report(Status { state: "live", error: String::new(), bytes: c.sent });
                }
            }
        }
    }
    let _ = c.command(stream, &[s("FCUnpublish"), Amf::Num(6.0), Amf::Null, s(&key)]);
    let _ = c.command(0, &[s("deleteStream"), Amf::Num(7.0), Amf::Null, Amf::Num(f64::from(stream))]);
    Ok(c.sent)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amf_round_trip() {
        let values = vec![Amf::Str("connect".into()), Amf::Num(1.0), Amf::Obj(vec![("app".into(), Amf::Str("live".into())), ("ok".into(), Amf::Bool(true))]), Amf::Null, Amf::Arr(vec![("w".into(), Amf::Num(1280.0))])];
        let mut data = Vec::new();
        for v in &values {
            amf_write(&mut data, v);
        }
        assert_eq!(amf_read(&data), values);
    }

    #[test]
    fn chunks_read_back_with_any_chunk_size() {
        let big: Vec<u8> = (0..10_000u32).map(|i| i as u8).collect();
        let mut r = Reader::new();
        // The reader learns the chunk size from a Set Chunk Size message.
        r.buf.extend(chunks(2, &Message { kind: 1, stream: 0, time: 0, data: 4096u32.to_be_bytes().to_vec() }, 128));
        r.buf.extend(chunks(6, &Message { kind: 9, stream: 1, time: 0x0100_0000, data: big.clone() }, 4096));
        r.buf.extend(chunks(4, &Message { kind: 8, stream: 1, time: 40, data: vec![1, 2, 3] }, 4096));
        let a = r.message().unwrap();
        assert_eq!((a.kind, r.size), (1, 4096));
        let v = r.message().unwrap();
        assert_eq!((v.kind, v.stream, v.time, v.data.len()), (9, 1, 0x0100_0000, 10_000));
        assert_eq!(v.data, big);
        let s = r.message().unwrap();
        assert_eq!((s.kind, s.time, s.data), (8, 40, vec![1, 2, 3]));
        assert!(r.message().is_none());
    }

    #[test]
    fn h264_annex_b_and_config() {
        let frame = [0, 0, 0, 1, 0x67, 0x42, 0xC0, 0x1E, 0xAA, 0, 0, 0, 1, 0x68, 0xCE, 0x3C, 0x80, 0, 0, 1, 0x65, 0x88, 0x84];
        let avcc = to_avcc(&frame);
        assert_eq!(&avcc[..4], &[0, 0, 0, 5]);
        let config = avc_config(&frame).unwrap();
        assert_eq!(&config[..6], &[1, 0x42, 0xC0, 0x1E, 0xFF, 0xE1]);
        assert_eq!(video_tag(true, true, &config)[..2], [0x17, 0]);
        assert_eq!(&opus_tag(false, b"x")[..5], &[0x91, b'O', b'p', b'u', b's']);
    }

    #[test]
    fn targets() {
        let (u, app, key, tc) = split_target("rtmp://127.0.0.1:1936/live", "abc").unwrap();
        assert_eq!((u.port, app.as_str(), key.as_str(), tc.as_str()), (1936, "live", "abc", "rtmp://127.0.0.1:1936/live"));
        let (_, app, key, _) = split_target("rtmps://x.example/app/sub/KEY1", "").unwrap();
        assert_eq!((app.as_str(), key.as_str()), ("app/sub", "KEY1"));
        assert!(split_target("http://x/live", "k").is_none());
    }
}
