//! The live stream: RTSP, with JPEG pictures over RTP (RFC 2435), over UDP or inside the connection.
use crate::Camera;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// What RTP needs of a JPEG: its type (0: 4:2:2, 1: 4:2:0), size in blocks of 8, tables and data.
pub struct Parts<'a> { kind: u8, w: u8, h: u8, tables: Vec<u8>, data: &'a [u8] }
pub fn parts(j: &[u8]) -> Option<Parts<'_>> {
    let (mut i, mut kind, mut w, mut h, mut tables) = (2, None, 0, 0, vec![]);
    while i + 4 <= j.len() {
        let (mark, n) = (j[i + 1], u16::from_be_bytes([j[i + 2], j[i + 3]]) as usize);
        let b = j.get(i + 4..i + 2 + n)?;
        match mark {
            0xdb => { let mut t = b; while t.len() >= 65 { tables.extend(&t[1..65]); t = &t[65..] } }
            0xc0 => {
                h = (u16::from_be_bytes([b[1], b[2]]) / 8) as u8;
                w = (u16::from_be_bytes([b[3], b[4]]) / 8) as u8;
                kind = match b.get(7)? { 0x21 => Some(0), 0x22 => Some(1), _ => None };
            }
            0xda => { let end = if j.ends_with(&[0xff, 0xd9]) { j.len() - 2 } else { j.len() }; return Some(Parts { kind: kind?, w, h, tables, data: j.get(i + 2 + n..end)? }) }
            _ => {}
        }
        i += 2 + n;
    }
    None
}
/// One picture as RTP packets.
pub fn packets(p: &Parts, seq: &mut u16, time: u32, id: u32) -> Vec<Vec<u8>> {
    let (mut out, mut at) = (vec![], 0);
    while at < p.data.len() {
        let mut b = vec![0x80, 26];
        b.extend(seq.to_be_bytes());
        b.extend(time.to_be_bytes());
        b.extend(id.to_be_bytes());
        b.extend((at as u32).to_be_bytes());
        b.extend([p.kind, 255, p.w, p.h]);
        if at == 0 { b.extend([0, 0]); b.extend((p.tables.len() as u16).to_be_bytes()); b.extend(&p.tables) }
        let n = (1400 - b.len()).min(p.data.len() - at);
        b.extend(&p.data[at..at + n]);
        at += n;
        if at == p.data.len() { b[1] |= 0x80 }
        *seq = seq.wrapping_add(1);
        out.push(b);
    }
    out
}

enum Way { Inside(u8), Udp(UdpSocket) }

fn serve(stream: TcpStream, cam: Arc<Camera>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(90)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let out = Arc::new(Mutex::new(stream.try_clone()?));
    let (peer, own) = (stream.peer_addr()?.ip(), stream.local_addr()?);
    let nonce = net::hex(&net::random::<16>());
    let session = net::hex(&net::random::<8>());
    let mut way = None;
    let playing = Arc::new(AtomicBool::new(false));
    struct End(Arc<AtomicBool>);
    impl Drop for End { fn drop(&mut self) { self.0.store(false, Ordering::SeqCst) } }
    let _end = End(playing.clone());
    loop {
        // "$" begins a packet inside the connection (reports of the viewer): not needed.
        if reader.fill_buf()?.first() == Some(&b'$') {
            let mut h = [0u8; 4];
            reader.read_exact(&mut h)?;
            std::io::copy(&mut reader.by_ref().take(u16::from_be_bytes([h[2], h[3]]).into()), &mut std::io::sink())?;
            continue;
        }
        let mut lines = vec![];
        loop {
            let mut l = String::new();
            if reader.by_ref().take(8192).read_line(&mut l)? == 0 || lines.len() > 60 { return Ok(()) }
            if l.trim().is_empty() { break }
            lines.push(l.trim().to_string());
        }
        let Some(first) = lines.first().cloned() else { continue };
        let head: HashMap<String, String> = lines[1..].iter().filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
        let g = |k: &str| head.get(k).map_or("", String::as_str);
        let method = first.split(' ').next().unwrap_or("");
        let say = |code: &str, more: &str, body: &str| -> std::io::Result<()> {
            let n = if body.is_empty() { String::new() } else { format!("Content-Length: {}\r\n", body.len()) };
            out.lock().unwrap_or_else(|e| e.into_inner()).write_all(format!("RTSP/1.0 {code}\r\nCSeq: {}\r\n{more}{n}\r\n{body}", g("cseq")).as_bytes())
        };
        if method != "OPTIONS" && !net::digest::check(g("authorization"), "camera", &nonce, &cam.user, &cam.password, method) {
            say("401 Unauthorized", &format!("WWW-Authenticate: {}\r\n", net::digest::challenge("camera", &nonce)), "")?;
            continue;
        }
        match method {
            "OPTIONS" => say("200 OK", "Public: OPTIONS, DESCRIBE, SETUP, PLAY, PAUSE, TEARDOWN, GET_PARAMETER\r\n", "")?,
            "DESCRIBE" => say("200 OK", &format!("Content-Type: application/sdp\r\nContent-Base: rtsp://{own}/live/\r\n"), &format!("v=0\r\no=- 1 1 IN IP4 {}\r\ns=MyOfficeStation Camera\r\nc=IN IP4 0.0.0.0\r\nt=0 0\r\na=control:*\r\nm=video 0 RTP/AVP 26\r\na=rtpmap:26 JPEG/90000\r\na=control:track1\r\n", own.ip()))?,
            "SETUP" => {
                let t = g("transport");
                let pair = |k: &str| t.split(';').find_map(|p| p.trim().strip_prefix(k)).and_then(|v| v.split('-').next()?.parse::<u16>().ok());
                if t.contains("TCP") {
                    let c = pair("interleaved=").unwrap_or(0) as u8;
                    way = Some(Way::Inside(c));
                    say("200 OK", &format!("Transport: RTP/AVP/TCP;unicast;interleaved={c}-{}\r\nSession: {session};timeout=60\r\n", c + 1), "")?;
                } else if let Some(port) = pair("client_port=").filter(|_| !t.contains("multicast")) {
                    let s = UdpSocket::bind((own.ip(), 0))?;
                    s.connect((peer, port))?;
                    let mine = s.local_addr()?.port();
                    way = Some(Way::Udp(s));
                    say("200 OK", &format!("Transport: RTP/AVP;unicast;client_port={port}-{};server_port={mine}-{}\r\nSession: {session};timeout=60\r\n", port + 1, mine + 1), "")?;
                } else { say("461 Unsupported Transport", "", "")? }
            }
            "PLAY" => {
                let Some(w) = way.take() else { say("455 Method Not Valid in This State", "", "")?; continue };
                say("200 OK", &format!("Session: {session}\r\nRange: npt=now-\r\n"), "")?;
                playing.store(true, Ordering::SeqCst);
                let (cam, out, playing) = (cam.clone(), out.clone(), playing.clone());
                std::thread::spawn(move || {
                    let (start, id) = (Instant::now(), u32::from_be_bytes(net::random::<4>()));
                    let (mut seq, mut last) = (u16::from_be_bytes(net::random::<2>()), 0);
                    while playing.load(Ordering::SeqCst) {
                        let Ok((n, j)) = cam.source.next(last) else { break };
                        last = n;
                        cam.seen(&peer.to_string(), "RTSP");
                        let Some(p) = parts(&j) else { break };
                        for b in packets(&p, &mut seq, (start.elapsed().as_millis() as u64 * 90) as u32, id) {
                            let sent = match &w {
                                Way::Inside(c) => { let mut f = vec![b'$', *c]; f.extend((b.len() as u16).to_be_bytes()); f.extend(&b); out.lock().unwrap_or_else(|e| e.into_inner()).write_all(&f) }
                                Way::Udp(s) => s.send(&b).map(|_| ()),
                            };
                            if sent.is_err() && matches!(w, Way::Inside(_)) { return }
                        }
                    }
                });
            }
            "TEARDOWN" => { say("200 OK", "", "")?; return Ok(()) }
            "GET_PARAMETER" | "PAUSE" => say("200 OK", &format!("Session: {session}\r\n"), "")?,
            _ => say("405 Method Not Allowed", "", "")?,
        }
    }
}

/// Ends once `stop` is set and somebody connects.
pub fn start(host: &str, port: u16, cam: Arc<Camera>, stop: Arc<AtomicBool>) -> std::io::Result<u16> {
    let l = TcpListener::bind((host, port))?;
    let port = l.local_addr()?.port();
    std::thread::spawn(move || for s in l.incoming() { if stop.load(Ordering::SeqCst) { break } let Ok(s) = s else { continue }; let cam = cam.clone(); std::thread::spawn(move || serve(s, cam)); });
    Ok(port)
}
