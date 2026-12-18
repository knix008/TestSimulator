//! The co-editing session server: one TCP port that serves the web build to browsers that join and
//! the session itself as a WebSocket at `/collab`.
//!
//! It listens only from `Session::start` to `Session::stop`, only on the address it was given, and
//! lets nobody in without the session code (the host's own page uses the owner token instead). Five
//! wrong codes from one address shut it out for a minute.
//!
//! The server keeps the authoritative copy: the snapshot the session started from (or was last reset
//! to) and every change since, in the order the server gave them. A person who joins late gets the
//! snapshot and the changes and so ends where everyone is. The server does not need to understand the
//! changes; each editor's page applies them in the server's order.
//!
//! Messages are JSON text frames with a `t` field:
//!   → hello { code | token, name, color, web }   ← welcome { you, doc, snapshot, ops, seq, peers, chat } | denied { reason }
//!   → op { op, ref }                              ← op { seq, from, op, ref }            (to everyone, the sender too)
//!   → presence { sel }                            ← presence { from, sel }               (to the others)
//!   → chat { text }                               ← chat { from, name, color, text, at } (to everyone)
//!   → snapshot { snapshot, seq }   (owner)        the changes up to seq are folded into the snapshot
//!   → reset { snapshot }                          ← reset { snapshot, seq, from }        (to everyone)
//!   → end (owner)                                 ← end                                  (the session is over)
//!   → ping                                        ← pong
//!                                                 ← peers { peers }                      (someone came or went)

use serde_json::{json, Value};
use std::collections::hash_map::RandomState;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tungstenite::{Message, WebSocket};

/// The web build's files by path ("index.html", "src/app.js"): bytes and MIME type.
pub type StaticFiles = Arc<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

pub struct Config {
    pub bind: IpAddr,
    /// 0: any free port.
    pub port: u16,
    pub code: String,
    /// The editor: word, sheet, slide or pdf.
    pub kind: String,
    /// The document's name.
    pub name: String,
    pub snapshot: Value,
    /// Served to browsers that join (None: only the WebSocket).
    pub files: Option<StaticFiles>,
}

const COLORS: [&str; 10] = ["#e5484d", "#3e63dd", "#30a46c", "#f76b15", "#8e4ec6", "#0d74ce", "#d6409f", "#12a594", "#ab6400", "#5b5bd6"];
const MAX_CHAT: usize = 200;
const MAX_FAILURES: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(60);

struct Peer {
    name: String,
    color: String,
    owner: bool,
    web: bool,
    presence: Value,
    tx: Sender<String>,
}

struct State {
    kind: String,
    name: String,
    snapshot: Value,
    ops: Vec<Value>,
    seq: u64,
    peers: BTreeMap<u32, Peer>,
    next_peer: u32,
    chat: VecDeque<Value>,
    failures: HashMap<IpAddr, (u32, Instant)>,
}

impl State {
    fn peers_json(&self) -> Value {
        Value::Array(self.peers.iter().map(|(id, p)| json!({ "id": id, "name": p.name, "color": p.color, "owner": p.owner, "web": p.web, "presence": p.presence })).collect())
    }

    fn broadcast(&self, message: &Value, except: Option<u32>) {
        let text = message.to_string();
        for (id, peer) in &self.peers {
            if Some(*id) != except {
                let _ = peer.tx.send(text.clone());
            }
        }
    }
}

struct Shared {
    code: String,
    token: String,
    stop: AtomicBool,
    state: Mutex<State>,
    files: Option<StaticFiles>,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }
}

pub struct Session {
    addr: SocketAddr,
    shared: Arc<Shared>,
    accept: Option<JoinHandle<()>>,
}

/// A random hex string (the owner token): the standard library's randomly seeded hasher.
pub fn random_hex(bytes: usize) -> String {
    let mut out = String::new();
    while out.len() < bytes * 2 {
        let mut h = RandomState::new().build_hasher();
        h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out.truncate(bytes * 2);
    out
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Compares two codes in the same time whatever they hold.
fn same(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= usize::from(a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0));
    }
    diff == 0
}

impl Session {
    pub fn start(config: Config) -> std::io::Result<Session> {
        if config.code.trim().len() < 4 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "the session code must have at least 4 characters"));
        }
        let listener = TcpListener::bind((config.bind, config.port))?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let shared = Arc::new(Shared {
            code: config.code.trim().to_string(),
            token: random_hex(16),
            stop: AtomicBool::new(false),
            state: Mutex::new(State { kind: config.kind, name: config.name, snapshot: config.snapshot, ops: Vec::new(), seq: 0, peers: BTreeMap::new(), next_peer: 1, chat: VecDeque::new(), failures: HashMap::new() }),
            files: config.files,
        });
        let accepting = Arc::clone(&shared);
        let accept = std::thread::Builder::new().name("collab-accept".into()).spawn(move || {
            while !accepting.stop.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, peer)) => {
                        let shared = Arc::clone(&accepting);
                        let _ = std::thread::Builder::new().name("collab-peer".into()).spawn(move || handle(stream, peer, &shared));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(25)),
                    Err(_) => std::thread::sleep(Duration::from_millis(100)),
                }
            }
            // The listener is dropped here: the port is closed.
        })?;
        Ok(Session { addr, shared, accept: Some(accept) })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn port(&self) -> u16 {
        self.addr.port()
    }

    /// The token the host's own page joins with (it makes that page the owner).
    pub fn owner_token(&self) -> &str {
        &self.shared.token
    }

    pub fn is_running(&self) -> bool {
        !self.shared.stop.load(Ordering::Relaxed)
    }

    /// Who is in the session, and how far it is.
    pub fn info(&self) -> Value {
        let state = self.shared.lock();
        json!({ "kind": state.kind, "name": state.name, "seq": state.seq, "ops": state.ops.len(), "peers": state.peers_json(), "port": self.addr.port(), "running": self.is_running() })
    }

    /// Ends the session: everyone is told, the port is closed.
    pub fn stop(mut self) {
        self.halt();
    }

    fn halt(&mut self) {
        if self.shared.stop.swap(true, Ordering::Relaxed) {
            return;
        }
        self.shared.lock().broadcast(&json!({ "t": "end" }), None);
        if let Some(handle) = self.accept.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.halt();
    }
}

fn handle(stream: TcpStream, peer: SocketAddr, shared: &Arc<Shared>) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    // The request head, without taking it (a WebSocket handshake reads it itself).
    let mut buf = vec![0u8; 8192];
    let mut n = 0;
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end {
        match stream.peek(&mut buf) {
            Ok(0) => return,
            Ok(k) => {
                n = k;
                if buf[..k].windows(4).any(|w| w == b"\r\n\r\n") || k == buf.len() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(_) => return,
        }
    }
    let head = String::from_utf8_lossy(&buf[..n]).into_owned();
    let lower = head.to_ascii_lowercase();
    let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
    if lower.contains("upgrade: websocket") && path.starts_with("/collab") {
        websocket(stream, peer, shared);
    } else {
        http(stream, &head, &path, shared);
    }
}

fn http(mut stream: TcpStream, head: &str, path: &str, shared: &Shared) {
    // Take the request head off the socket.
    let length = head.find("\r\n\r\n").map(|i| i + 4).unwrap_or(head.len());
    let mut sink = vec![0u8; length];
    let _ = stream.read_exact(&mut sink);
    let method = head.split_whitespace().next().unwrap_or("");
    let respond = |stream: &mut TcpStream, status: &str, kind: &str, body: &[u8]| {
        let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
        let _ = stream.write_all(header.as_bytes());
        if method != "HEAD" {
            let _ = stream.write_all(body);
        }
        let _ = stream.flush();
        let _ = stream.shutdown(std::net::Shutdown::Write);
        let mut rest = [0u8; 512];
        let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
        while matches!(stream.read(&mut rest), Ok(k) if k > 0) {}
    };
    if method != "GET" && method != "HEAD" {
        respond(&mut stream, "405 Method Not Allowed", "text/plain", b"only GET");
        return;
    }
    let clean = path.split(['?', '#']).next().unwrap_or("/").trim_start_matches('/');
    if clean.split('/').any(|part| part == ".." || part.contains('\\')) {
        respond(&mut stream, "400 Bad Request", "text/plain", b"bad path");
        return;
    }
    let file = if clean.is_empty() { "index.html" } else { clean };
    match shared.files.as_ref().and_then(|files| files(file)) {
        Some((bytes, mime)) => respond(&mut stream, "200 OK", &mime, &bytes),
        None => respond(&mut stream, "404 Not Found", "text/plain", b"not found"),
    }
}

fn denied(ws: &mut WebSocket<TcpStream>, reason: &str) {
    let _ = ws.send(Message::text(json!({ "t": "denied", "reason": reason }).to_string()));
    let _ = ws.close(None);
    let _ = ws.flush();
}

fn websocket(stream: TcpStream, addr: SocketAddr, shared: &Arc<Shared>) {
    let Ok(mut ws) = tungstenite::accept(stream) else { return };
    let _ = ws.get_mut().set_read_timeout(Some(Duration::from_secs(10)));
    // The first message must be hello, with the code (or the owner token).
    let hello: Value = match ws.read() {
        Ok(Message::Text(text)) => serde_json::from_str(text.as_str()).unwrap_or(Value::Null),
        _ => return,
    };
    if hello["t"] != "hello" {
        denied(&mut ws, "hello");
        return;
    }
    let ip = addr.ip();
    {
        let mut state = shared.lock();
        if let Some((count, since)) = state.failures.get(&ip).copied() {
            if count >= MAX_FAILURES && since.elapsed() < LOCKOUT {
                drop(state);
                denied(&mut ws, "locked");
                return;
            }
            if since.elapsed() >= LOCKOUT {
                state.failures.remove(&ip);
            }
        }
    }
    let token = hello["token"].as_str().unwrap_or("");
    let owner = !token.is_empty() && same(token, &shared.token);
    if !owner && !same(hello["code"].as_str().unwrap_or("").trim(), &shared.code) {
        let mut state = shared.lock();
        let entry = state.failures.entry(ip).or_insert((0, Instant::now()));
        entry.0 += 1;
        entry.1 = Instant::now();
        drop(state);
        denied(&mut ws, "code");
        return;
    }
    let (tx, rx) = mpsc::channel::<String>();
    let id;
    {
        let mut state = shared.lock();
        state.failures.remove(&ip);
        id = state.next_peer;
        state.next_peer += 1;
        let name: String = hello["name"].as_str().unwrap_or("").trim().chars().take(40).collect();
        let color = hello["color"].as_str().filter(|c| c.len() == 7 && c.starts_with('#')).map(String::from).unwrap_or_else(|| COLORS[(id as usize - 1) % COLORS.len()].to_string());
        let peer = Peer { name: if name.is_empty() { format!("#{id}") } else { name }, color, owner, web: hello["web"].as_bool().unwrap_or(false), presence: Value::Null, tx };
        let you = json!({ "id": id, "name": peer.name, "color": peer.color, "owner": owner });
        state.peers.insert(id, peer);
        let welcome = json!({
            "t": "welcome", "you": you, "doc": { "kind": state.kind, "name": state.name },
            "snapshot": state.snapshot, "ops": state.ops, "seq": state.seq, "peers": state.peers_json(), "chat": state.chat,
        });
        if ws.send(Message::text(welcome.to_string())).is_err() {
            state.peers.remove(&id);
            return;
        }
        state.broadcast(&json!({ "t": "peers", "peers": state.peers_json() }), Some(id));
    }
    serve(&mut ws, id, owner, rx, shared);
    let mut state = shared.lock();
    state.peers.remove(&id);
    state.broadcast(&json!({ "t": "peers", "peers": state.peers_json() }), None);
}

fn serve(ws: &mut WebSocket<TcpStream>, id: u32, owner: bool, rx: Receiver<String>, shared: &Arc<Shared>) {
    let _ = ws.get_mut().set_read_timeout(Some(Duration::from_millis(15)));
    let mut last_heard = Instant::now();
    loop {
        if shared.stop.load(Ordering::Relaxed) {
            let _ = ws.send(Message::text(json!({ "t": "end" }).to_string()));
            let _ = ws.close(None);
            let _ = ws.flush();
            return;
        }
        while let Ok(text) = rx.try_recv() {
            if ws.send(Message::text(text)).is_err() {
                return;
            }
        }
        match ws.read() {
            Ok(Message::Text(text)) => {
                last_heard = Instant::now();
                let Ok(message) = serde_json::from_str::<Value>(text.as_str()) else { continue };
                if !on_message(ws, id, owner, message, shared) {
                    return;
                }
            }
            Ok(Message::Close(_)) => {
                let _ = ws.flush();
                return;
            }
            Ok(_) => last_heard = Instant::now(),
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                // A page that went away without closing: dropped after two minutes of silence (pages ping every 20 s).
                if last_heard.elapsed() > Duration::from_secs(120) {
                    return;
                }
                let _ = ws.flush();
            }
            Err(_) => return,
        }
    }
}

/// One message from peer `id`; false ends the connection.
fn on_message(ws: &mut WebSocket<TcpStream>, id: u32, owner: bool, message: Value, shared: &Arc<Shared>) -> bool {
    let mut state = shared.lock();
    match message["t"].as_str().unwrap_or("") {
        "op" => {
            state.seq += 1;
            let entry = json!({ "t": "op", "seq": state.seq, "from": id, "op": message["op"], "ref": message["ref"] });
            state.ops.push(entry.clone());
            state.broadcast(&entry, None);
        }
        "presence" => {
            if let Some(peer) = state.peers.get_mut(&id) {
                peer.presence = message["sel"].clone();
            }
            state.broadcast(&json!({ "t": "presence", "from": id, "sel": message["sel"] }), Some(id));
        }
        "chat" => {
            let text: String = message["text"].as_str().unwrap_or("").trim().chars().take(2000).collect();
            if text.is_empty() {
                return true;
            }
            let (name, color) = state.peers.get(&id).map(|p| (p.name.clone(), p.color.clone())).unwrap_or_default();
            let entry = json!({ "t": "chat", "from": id, "name": name, "color": color, "text": text, "at": now_ms() });
            state.chat.push_back(entry.clone());
            while state.chat.len() > MAX_CHAT {
                state.chat.pop_front();
            }
            state.broadcast(&entry, None);
        }
        "snapshot" if owner => {
            let upto = message["seq"].as_u64().unwrap_or(0);
            state.snapshot = message["snapshot"].clone();
            state.ops.retain(|op| op["seq"].as_u64().unwrap_or(0) > upto);
        }
        "reset" => {
            state.seq += 1;
            state.snapshot = message["snapshot"].clone();
            state.ops.clear();
            let entry = json!({ "t": "reset", "seq": state.seq, "from": id, "snapshot": state.snapshot });
            state.broadcast(&entry, None);
        }
        "rename" if owner => {
            if let Some(name) = message["name"].as_str() {
                state.name = name.chars().take(200).collect();
            }
        }
        "end" if owner => {
            drop(state);
            shared.stop.store(true, Ordering::Relaxed);
            shared.lock().broadcast(&json!({ "t": "end" }), None);
            return true;
        }
        "ping" => {
            drop(state);
            return ws.send(Message::text(json!({ "t": "pong" }).to_string())).is_ok();
        }
        "bye" => return false,
        _ => {}
    }
    true
}
