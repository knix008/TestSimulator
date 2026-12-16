//! The connection to a meeting server (see PROTOCOL.md): TLS with the server's certificate pinned by
//! its fingerprint (trusted the first time, checked after), then a WebSocket at /ws. Messages from the
//! server go to the page as they come; the page's messages go out in order. A dropped connection is
//! made again with growing pauses until the page closes it. Chat files go over HTTP(S) on the same port.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::wait::Waiting;

pub const DEFAULT_PORT: u16 = 47800;

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// Where to connect: host, port and whether over TLS. Accepts `host`, `host:port`, `[v6]:port`,
/// `https://host:port/…`, `wss://…`, and `http://` / `ws://` for a server without TLS.
#[derive(Clone, Debug, PartialEq)]
pub struct Address {
    pub host: String,
    pub port: u16,
    pub tls: bool,
}

pub fn parse_address(input: &str) -> Option<Address> {
    let text = input.trim();
    let (tls, rest) = if let Some(r) = text.strip_prefix("https://").or_else(|| text.strip_prefix("wss://")) {
        (true, r)
    } else if let Some(r) = text.strip_prefix("http://").or_else(|| text.strip_prefix("ws://")) {
        (false, r)
    } else {
        (true, text)
    };
    let hostport = rest.split(['/', '#', '?']).next().unwrap_or("");
    if hostport.is_empty() {
        return None;
    }
    let (host, port) = if let Some(v6) = hostport.strip_prefix('[') {
        let (h, after) = v6.split_once(']')?;
        (h.to_string(), after.strip_prefix(':').map(|p| p.parse().ok()).unwrap_or(Some(DEFAULT_PORT))?)
    } else if hostport.matches(':').count() == 1 {
        let (h, p) = hostport.split_once(':')?;
        (h.to_string(), p.parse().ok()?)
    } else {
        (hostport.to_string(), DEFAULT_PORT)
    };
    if host.is_empty() || host.contains(char::is_whitespace) || port == 0 {
        return None;
    }
    Some(Address { host, port, tls })
}

pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

/// Accepts the server's certificate when its fingerprint is the pinned one (or none is pinned yet);
/// the signatures of the handshake are still checked.
#[derive(Debug)]
struct Pinned {
    expected: String,
    seen: Arc<Mutex<String>>,
    provider: Arc<rustls::crypto::CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, rustls::Error> {
        let fp = fingerprint(end_entity.as_ref());
        *self.seen.lock().unwrap() = fp.clone();
        if !self.expected.is_empty() && !self.expected.eq_ignore_ascii_case(&fp) {
            return Err(rustls::Error::General("tls.fingerprint".into()));
        }
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    // The ring provider (no post-quantum key exchange): small, and what the server speaks.
    #[allow(deprecated)]
    Arc::new(rustls::crypto::ring::default_provider())
}

fn is_timeout(e: &io::Error) -> bool {
    matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted)
}

/// A TCP (and TLS) connection to the server. Returns the stream and the certificate's fingerprint.
pub fn open(addr: &Address, pinned: &str, read_timeout: Duration) -> Result<(Box<dyn Stream>, String), String> {
    let target = (addr.host.as_str(), addr.port).to_socket_addrs().map_err(|_| "net.badHost".to_string())?.next().ok_or("net.badHost")?;
    let tcp = TcpStream::connect_timeout(&target, Duration::from_secs(6)).map_err(|e| if e.kind() == ErrorKind::TimedOut { "net.timeout".to_string() } else { "net.refused".to_string() })?;
    tcp.set_nodelay(true).ok();
    tcp.set_write_timeout(Some(Duration::from_secs(30))).ok();
    if !addr.tls {
        tcp.set_read_timeout(Some(read_timeout)).ok();
        return Ok((Box::new(Waiting(tcp)), String::new()));
    }
    tcp.set_read_timeout(Some(Duration::from_secs(10))).ok();
    let seen = Arc::new(Mutex::new(String::new()));
    let provider = provider();
    let config = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned { expected: pinned.to_string(), seen: seen.clone(), provider }))
        .with_no_client_auth();
    let name = ServerName::try_from(addr.host.clone()).unwrap_or_else(|_| ServerName::try_from("localhost").unwrap().to_owned());
    let mut conn = rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    let mut tcp = Waiting(tcp);
    while conn.is_handshaking() {
        if let Err(e) = conn.complete_io(&mut tcp) {
            let fp = seen.lock().unwrap().clone();
            return Err(if e.to_string().contains("tls.fingerprint") { format!("tls.fingerprint:{fp}") } else { "tls.failed".into() });
        }
    }
    tcp.0.set_read_timeout(Some(read_timeout)).ok();
    let fp = seen.lock().unwrap().clone();
    Ok((Box::new(rustls::StreamOwned::new(conn, tcp)), fp))
}

// ───────── WebSocket, client side

fn masked_frame(opcode: u8, data: &[u8]) -> Vec<u8> {
    let key: [u8; 4] = rand::random();
    let mut out = Vec::with_capacity(data.len() + 14);
    out.push(0x80 | opcode);
    if data.len() < 126 {
        out.push(0x80 | data.len() as u8);
    } else if data.len() <= 0xffff {
        out.push(0x80 | 126);
        out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    } else {
        out.push(0x80 | 127);
        out.extend_from_slice(&(data.len() as u64).to_be_bytes());
    }
    out.extend_from_slice(&key);
    out.extend(data.iter().enumerate().map(|(i, b)| b ^ key[i % 4]));
    out
}

#[derive(Debug, PartialEq)]
pub enum Frame {
    Text(String),
    Ping(Vec<u8>),
    Close,
}

/// Whole server frames (unmasked) out of `buf`; fragments are joined in `partial`.
pub fn parse_frames(buf: &mut Vec<u8>, partial: &mut Vec<u8>) -> Vec<Frame> {
    let mut out = Vec::new();
    loop {
        if buf.len() < 2 {
            return out;
        }
        let fin = buf[0] & 0x80 != 0;
        let opcode = buf[0] & 0x0f;
        let mut len = (buf[1] & 0x7f) as usize;
        let mut at = 2;
        if len == 126 {
            if buf.len() < 4 {
                return out;
            }
            len = u16::from_be_bytes([buf[2], buf[3]]) as usize;
            at = 4;
        } else if len == 127 {
            if buf.len() < 10 {
                return out;
            }
            len = u64::from_be_bytes(buf[2..10].try_into().unwrap()) as usize;
            at = 10;
        }
        if buf.len() < at + len {
            return out;
        }
        let data: Vec<u8> = buf.drain(..at + len).skip(at).collect();
        match opcode {
            0x0 | 0x1 => {
                partial.extend_from_slice(&data);
                if fin {
                    out.push(Frame::Text(String::from_utf8_lossy(partial).into_owned()));
                    partial.clear();
                }
            }
            0x8 => out.push(Frame::Close),
            0x9 => out.push(Frame::Ping(data)),
            _ => {}
        }
    }
}

fn send_all(stream: &mut Box<dyn Stream>, data: &[u8]) -> io::Result<()> {
    let mut rest = data;
    let deadline = Instant::now() + Duration::from_secs(30);
    while !rest.is_empty() {
        match stream.write(rest) {
            Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "closed")),
            Ok(n) => rest = &rest[n..],
            Err(e) if is_timeout(&e) && Instant::now() < deadline => continue,
            Err(e) => return Err(e),
        }
    }
    stream.flush()
}

fn upgrade(stream: &mut Box<dyn Stream>, addr: &Address) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let key = base64::engine::general_purpose::STANDARD.encode(rand::random::<[u8; 16]>());
    let req = format!("GET /ws HTTP/1.1\r\nHost: {}:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: MyNetMeetingClient\r\n\r\n", addr.host, addr.port);
    send_all(stream, req.as_bytes()).map_err(|_| "net.closed".to_string())?;
    let mut buf = Vec::new();
    let end = Instant::now() + Duration::from_secs(8);
    let mut chunk = [0u8; 4096];
    loop {
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..p]).to_string();
            if !head.starts_with("HTTP/1.1 101") {
                return Err("net.notMeetingServer".into());
            }
            let accept = {
                use sha1::{Digest, Sha1};
                let mut h = Sha1::new();
                h.update(key.as_bytes());
                h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
                base64::engine::general_purpose::STANDARD.encode(h.finalize())
            };
            if !head.contains(&accept) {
                return Err("net.notMeetingServer".into());
            }
            return Ok(buf[p + 4..].to_vec());
        }
        if Instant::now() > end {
            return Err("net.timeout".into());
        }
        match stream.read(&mut chunk) {
            Ok(0) => return Err("net.closed".into()),
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
            Err(e) if is_timeout(&e) => {}
            Err(_) => return Err("net.closed".into()),
        }
    }
}

pub enum Out {
    Text(String),
    Close,
}

/// The open connection: messages to send, and the switch that ends it.
pub struct Link {
    pub tx: Sender<Out>,
    pub stop: Arc<AtomicBool>,
    pub address: Address,
    pub fingerprint: Arc<Mutex<String>>,
}

/// Connects and keeps the connection up in a thread of its own. `emit` gets every message (text,
/// as the server sent it) and the connection's own news: `{"t":"_net","state":…}` with state
/// "open" (fingerprint), "retry" (seconds, error) and "closed" (error).
pub fn connect(address: Address, pinned: String, emit: Arc<dyn Fn(String) + Send + Sync>) -> Link {
    let (tx, rx) = channel::<Out>();
    let stop = Arc::new(AtomicBool::new(false));
    let fingerprint = Arc::new(Mutex::new(pinned));
    let link = Link { tx, stop: stop.clone(), address: address.clone(), fingerprint: fingerprint.clone() };
    std::thread::spawn(move || run(address, fingerprint, rx, stop, emit));
    link
}

fn net_event(state: &str, extra: serde_json::Value) -> String {
    let mut v = serde_json::json!({ "t": "_net", "state": state });
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        o.extend(e.clone());
    }
    v.to_string()
}

fn run(address: Address, fingerprint: Arc<Mutex<String>>, rx: Receiver<Out>, stop: Arc<AtomicBool>, emit: Arc<dyn Fn(String) + Send + Sync>) {
    let mut attempt = 0u32;
    let mut ever_open = false;
    while !stop.load(Ordering::Relaxed) {
        let pinned = fingerprint.lock().unwrap().clone();
        let result = open(&address, &pinned, Duration::from_millis(10)).and_then(|(mut s, fp)| upgrade(&mut s, &address).map(|rest| (s, fp, rest)));
        match result {
            Ok((stream, fp, rest)) => {
                if !fp.is_empty() {
                    *fingerprint.lock().unwrap() = fp.clone();
                }
                attempt = 0;
                ever_open = true;
                emit(net_event("open", serde_json::json!({ "fingerprint": fp, "host": address.host, "port": address.port, "tls": address.tls })));
                let why = pump(stream, rest, &rx, &stop, &emit);
                if stop.load(Ordering::Relaxed) || why == "closedByPage" {
                    break;
                }
                emit(net_event("retry", serde_json::json!({ "seconds": 1, "error": why })));
            }
            Err(e) => {
                // A different certificate, or a server never reached: the page decides.
                if e.starts_with("tls.fingerprint") || (!ever_open && attempt >= 1) {
                    emit(net_event("closed", serde_json::json!({ "error": e })));
                    return;
                }
                let seconds = [1u64, 2, 3, 5, 8, 10][attempt.min(5) as usize];
                emit(net_event("retry", serde_json::json!({ "seconds": seconds, "error": e })));
                let until = Instant::now() + Duration::from_secs(seconds);
                while Instant::now() < until && !stop.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(100));
                    // Messages written while away are dropped: the page sends hello and join again.
                    while rx.try_recv().is_ok() {}
                }
            }
        }
        attempt += 1;
    }
    emit(net_event("closed", serde_json::json!({})));
}

/// Moves messages both ways until the connection breaks or the page closes it. Returns why it ended.
fn pump(mut stream: Box<dyn Stream>, mut buf: Vec<u8>, rx: &Receiver<Out>, stop: &AtomicBool, emit: &Arc<dyn Fn(String) + Send + Sync>) -> String {
    let mut partial = Vec::new();
    let mut chunk = vec![0u8; 65536];
    let mut last_heard = Instant::now();
    let mut last_ping = Instant::now();
    loop {
        if stop.load(Ordering::Relaxed) {
            let _ = send_all(&mut stream, &masked_frame(0x8, &[]));
            return "closedByPage".into();
        }
        for frame in parse_frames(&mut buf, &mut partial) {
            match frame {
                Frame::Text(t) => emit(t),
                Frame::Ping(p) => {
                    if send_all(&mut stream, &masked_frame(0xA, &p)).is_err() {
                        return "net.closed".into();
                    }
                }
                Frame::Close => return "net.closed".into(),
            }
        }
        let mut out = Vec::new();
        for item in rx.try_iter() {
            match item {
                Out::Text(t) => out.extend(masked_frame(0x1, t.as_bytes())),
                Out::Close => {
                    out.extend(masked_frame(0x8, &[]));
                    let _ = send_all(&mut stream, &out);
                    return "closedByPage".into();
                }
            }
        }
        if !out.is_empty() && send_all(&mut stream, &out).is_err() {
            return "net.closed".into();
        }
        if last_ping.elapsed() > Duration::from_secs(15) {
            last_ping = Instant::now();
            if send_all(&mut stream, &masked_frame(0x1, br#"{"t":"ping"}"#)).is_err() {
                return "net.closed".into();
            }
        }
        if last_heard.elapsed() > Duration::from_secs(45) {
            return "net.timeout".into();
        }
        match stream.read(&mut chunk) {
            Ok(0) => return "net.closed".into(),
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                last_heard = Instant::now();
            }
            Err(e) if is_timeout(&e) => {}
            Err(_) => return "net.closed".into(),
        }
    }
}

// ───────── HTTP: chat files

pub struct Response {
    pub status: u16,
    pub head: String,
}

fn read_head(stream: &mut Box<dyn Stream>) -> Result<(Response, Vec<u8>), String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16384];
    let end = Instant::now() + Duration::from_secs(30);
    loop {
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..p]).to_string();
            let status = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
            return Ok((Response { status, head }, buf[p + 4..].to_vec()));
        }
        if Instant::now() > end {
            return Err("net.timeout".into());
        }
        match stream.read(&mut chunk) {
            Ok(0) => return Err("net.closed".into()),
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
            Err(e) if is_timeout(&e) => {}
            Err(_) => return Err("net.closed".into()),
        }
    }
}

fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case(name)).map(|(_, v)| v.trim()))
}

fn url_encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Sends a file to the server (POST /files) and returns the server's JSON answer. `progress(done, total)`.
/// `channel`: a team channel the file is for (0: the meeting's chat).
#[allow(clippy::too_many_arguments)]
pub fn upload(addr: &Address, pinned: &str, token: &str, channel: u64, name: &str, data: impl Read, total: u64, progress: &dyn Fn(u64, u64)) -> Result<serde_json::Value, String> {
    post(addr, pinned, "/files", &format!("X-Meet-Token: {token}\r\nX-Team-Channel: {channel}\r\nX-File-Name: {}\r\n", url_encode(name)), data, total, progress)
}

/// A clip (POST /clips); returns what the server keeps of it.
pub fn upload_clip(addr: &Address, pinned: &str, token: &str, title: &str, data: impl Read, total: u64, progress: &dyn Fn(u64, u64)) -> Result<serde_json::Value, String> {
    post(addr, pinned, &format!("/clips?title={}", url_encode(title)), &format!("X-Meet-Token: {token}\r\n"), data, total, progress)
}

/// POSTs `data` to a path with some headers of its own; the answer is JSON.
fn post(addr: &Address, pinned: &str, path: &str, headers: &str, mut data: impl Read, total: u64, progress: &dyn Fn(u64, u64)) -> Result<serde_json::Value, String> {
    let (mut stream, _) = open(addr, pinned, Duration::from_secs(30))?;
    let head = format!("POST {path} HTTP/1.1\r\nHost: {}\r\n{headers}Content-Length: {total}\r\nConnection: close\r\n\r\n", addr.host);
    send_all(&mut stream, head.as_bytes()).map_err(|_| "net.closed".to_string())?;
    let mut chunk = vec![0u8; 64 * 1024];
    let mut done = 0u64;
    let mut last = Instant::now();
    while done < total {
        let n = data.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("files.readFailed".into());
        }
        send_all(&mut stream, &chunk[..n]).map_err(|_| "net.closed".to_string())?;
        done += n as u64;
        if last.elapsed() > Duration::from_millis(150) || done == total {
            last = Instant::now();
            progress(done, total);
        }
    }
    let (resp, mut body) = read_head(&mut stream)?;
    let len: usize = header(&resp.head, "content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut chunk = [0u8; 8192];
    while body.len() < len {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
            Err(e) if is_timeout(&e) => {}
            Err(_) => break,
        }
    }
    let v: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "files.badAnswer".to_string())?;
    if resp.status != 200 {
        return Err(v.get("error").and_then(|e| e.as_str()).unwrap_or("files.failed").to_string());
    }
    Ok(v)
}

/// Fetches a chat file (GET /files/<id>) into `out`. `progress(done, total)`.
pub fn download(addr: &Address, pinned: &str, token: &str, id: &str, out: &mut dyn Write, progress: &dyn Fn(u64, u64)) -> Result<u64, String> {
    let id: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    fetch(addr, pinned, &format!("/files/{id}?token={token}"), out, progress)
}

/// One piece of a recording the server keeps or streams (POST /media/<sid>).
pub fn post_media(addr: &Address, pinned: &str, token: &str, sid: &str, data: &[u8]) -> Result<(), String> {
    let (mut stream, _) = open(addr, pinned, Duration::from_secs(30))?;
    let sid: String = sid.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let head = format!("POST /media/{sid} HTTP/1.1\r\nHost: {}\r\nX-Meet-Token: {token}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", addr.host, data.len());
    send_all(&mut stream, head.as_bytes()).and_then(|_| send_all(&mut stream, data)).map_err(|_| "net.closed".to_string())?;
    let (resp, _) = read_head(&mut stream)?;
    if resp.status != 200 {
        return Err(if resp.status == 403 { "media.gone".into() } else { format!("http.{}", resp.status) });
    }
    Ok(())
}

/// GETs a path of the server (a chat file, a cloud recording) into `out`. `progress(done, total)`.
pub fn fetch(addr: &Address, pinned: &str, path: &str, out: &mut dyn Write, progress: &dyn Fn(u64, u64)) -> Result<u64, String> {
    let (mut stream, _) = open(addr, pinned, Duration::from_secs(30))?;
    let path: String = path.chars().filter(|c| c.is_ascii_graphic()).collect();
    let head = format!("GET {path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n", addr.host);
    send_all(&mut stream, head.as_bytes()).map_err(|_| "net.closed".to_string())?;
    let (resp, first) = read_head(&mut stream)?;
    if resp.status != 200 {
        return Err(if resp.status == 403 { "files.forbidden".into() } else { "files.gone".into() });
    }
    let total: u64 = header(&resp.head, "content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    out.write_all(&first).map_err(|e| e.to_string())?;
    let mut done = first.len() as u64;
    let mut chunk = vec![0u8; 64 * 1024];
    let mut last = Instant::now();
    while done < total {
        match stream.read(&mut chunk) {
            Ok(0) => return Err("net.closed".into()),
            Ok(n) => {
                out.write_all(&chunk[..n]).map_err(|e| e.to_string())?;
                done += n as u64;
                if last.elapsed() > Duration::from_millis(150) {
                    last = Instant::now();
                    progress(done, total);
                }
            }
            Err(e) if is_timeout(&e) => {}
            Err(_) => return Err("net.closed".into()),
        }
    }
    progress(done, total);
    Ok(done)
}

// ───────── LAN discovery

/// Asks the local networks for meeting servers (UDP broadcast `MYMEET?` to 47801) and collects the
/// answers for `wait`. Each: the server's JSON plus "host" (the address it answered from).
pub fn discover(wait: Duration) -> Vec<serde_json::Value> {
    let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") else { return Vec::new() };
    let _ = sock.set_broadcast(true);
    let _ = sock.set_read_timeout(Some(Duration::from_millis(100)));
    for target in ["255.255.255.255:47801", "127.0.0.1:47801"] {
        let _ = sock.send_to(b"MYMEET?", target);
    }
    let mut found: Vec<serde_json::Value> = Vec::new();
    let end = Instant::now() + wait;
    let mut buf = [0u8; 2048];
    while Instant::now() < end {
        if let Ok((n, from)) = crate::wait::recv_from(&sock, &mut buf) {
            if let Ok(mut v) = serde_json::from_slice::<serde_json::Value>(&buf[..n]) {
                if v.get("t").and_then(|t| t.as_str()) != Some("here") {
                    continue;
                }
                v["host"] = serde_json::Value::String(from.ip().to_string());
                let key = (v["fingerprint"].clone(), v["port"].clone());
                // The same server heard twice (loopback and the network): the network address wins.
                if let Some(old) = found.iter_mut().find(|o| (o["fingerprint"].clone(), o["port"].clone()) == key) {
                    if old["host"] == "127.0.0.1" {
                        *old = v;
                    }
                } else {
                    found.push(v);
                }
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        assert_eq!(parse_address("meet.example"), Some(Address { host: "meet.example".into(), port: DEFAULT_PORT, tls: true }));
        assert_eq!(parse_address(" 192.168.0.5:9000 "), Some(Address { host: "192.168.0.5".into(), port: 9000, tls: true }));
        assert_eq!(parse_address("https://h:1234/#123-4567-890"), Some(Address { host: "h".into(), port: 1234, tls: true }));
        assert_eq!(parse_address("ws://h"), Some(Address { host: "h".into(), port: DEFAULT_PORT, tls: false }));
        assert_eq!(parse_address("[fe80::1]:5"), Some(Address { host: "fe80::1".into(), port: 5, tls: true }));
        assert_eq!(parse_address(""), None);
        assert_eq!(parse_address("h:0"), None);
        assert_eq!(parse_address("h:x"), None);
    }

    #[test]
    fn frames_both_ways() {
        let f = masked_frame(1, b"hello");
        assert_eq!(f[0], 0x81);
        assert_eq!(f[1], 0x80 | 5);
        let key = [f[2], f[3], f[4], f[5]];
        let text: Vec<u8> = f[6..].iter().enumerate().map(|(i, b)| b ^ key[i % 4]).collect();
        assert_eq!(text, b"hello");
        let mut buf = vec![0x01, 2, b'a', b'b', 0x80, 1, b'c', 0x89, 0, 0x81];
        let mut partial = Vec::new();
        let got = parse_frames(&mut buf, &mut partial);
        assert_eq!(got, vec![Frame::Text("abc".into()), Frame::Ping(vec![])]);
        assert_eq!(buf, vec![0x81], "half a frame waits");
    }
}
