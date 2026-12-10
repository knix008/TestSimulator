//! The server: listening ports (RFB, extra ports, the web port), the clients, shared screens,
//! the input devices, the clipboard watcher, and what happens when clients come and go.

use crate::acl::Blocklist;
use crate::config::{Config, Permissions};
use crate::events::{now_ms, Event, EventBus, Level};
use crate::frame::Frame;
use crate::identity::Identity;
use crate::platform::{self, Input, Screen};
use crate::transport::Conn;
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// A screen several sessions share: one capture serves them all.
pub struct Hub {
    screen: Mutex<Screen>,
    pub origin: (f64, f64),
    pub scale: f64,
    pub test: bool,
    pub name: String,
    last: Mutex<Option<(Instant, Arc<Frame>)>>,
    pub error: Mutex<Option<String>>,
}

impl Hub {
    fn new(screen: Screen) -> Hub {
        Hub { origin: screen.origin, scale: screen.scale, test: screen.test, name: screen.name.clone(), screen: Mutex::new(screen), last: Mutex::new(None), error: Mutex::new(None) }
    }

    /// The newest picture, captured again when older than `max_age`.
    pub fn frame(&self, max_age: Duration) -> Option<Arc<Frame>> {
        let mut last = self.last.lock().unwrap();
        if let Some((t, f)) = &*last {
            if t.elapsed() < max_age {
                return Some(f.clone());
            }
        }
        let captured = self.screen.lock().unwrap().capturer.capture();
        match captured {
            Ok(f) => {
                let f = Arc::new(f);
                *last = Some((Instant::now(), f.clone()));
                *self.error.lock().unwrap() = None;
                Some(f)
            }
            Err(e) => {
                *self.error.lock().unwrap() = Some(e);
                last.as_ref().map(|(_, f)| f.clone())
            }
        }
    }

    pub fn to_desktop(&self, x: u16, y: u16) -> (f64, f64) {
        (self.origin.0 + x as f64 * self.scale, self.origin.1 + y as f64 * self.scale)
    }
    pub fn from_desktop(&self, x: f64, y: f64) -> (i32, i32) {
        (((x - self.origin.0) / self.scale).round() as i32, ((y - self.origin.1) / self.scale).round() as i32)
    }
}

/// Orders the server gives a session.
#[derive(Debug, Clone)]
pub enum Cmd {
    Disconnect(String),
    Chat(String),
    ChatOpen,
    ChatClose,
    Clipboard(String),
    SetViewOnly(bool),
    Refresh,
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    pub id: u64,
    pub address: String,
    /// "main", "extra", "reverse", "web".
    pub via: String,
    pub port: u16,
    pub user: String,
    pub method: String,
    pub encrypted: bool,
    pub websocket: bool,
    pub view_only: bool,
    pub permissions: Permissions,
    pub encoding: String,
    pub encodings: Vec<String>,
    pub protocol: String,
    pub connected_at: u64,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub fps: f32,
    pub updates: u64,
    pub width: u32,
    pub height: u32,
    pub shared: bool,
    /// "handshake", "waiting" (asking the local user), "active".
    pub state: String,
    pub chat_open: bool,
    pub transfer: String,
}

pub struct ClientHandle {
    pub info: Arc<Mutex<ClientInfo>>,
    pub tx: Sender<Cmd>,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bound {
    pub rfb: Vec<String>,
    pub http: Vec<String>,
    pub extra: Vec<String>,
    pub errors: Vec<String>,
    /// The first RFB and web ports really in use (0 when not listening).
    pub rfb_port: u16,
    pub http_port: u16,
}

pub struct Shared {
    pub config: RwLock<Config>,
    pub config_path: Option<PathBuf>,
    pub events: EventBus,
    pub identity: Identity,
    pub input: Mutex<Box<dyn Input>>,
    hubs: Mutex<HashMap<String, Arc<Hub>>>,
    pub hub_generation: AtomicU64,
    pub clients: Mutex<HashMap<u64, ClientHandle>>,
    next_id: AtomicU64,
    pub blocklist: Mutex<Blocklist>,
    queries: Mutex<HashMap<u64, Sender<(bool, bool)>>>,
    pub clip_last_remote: Mutex<String>,
    pub running: AtomicBool,
    pub started_at: Mutex<u64>,
    pub bound: Mutex<Bound>,
    /// Folder the web pages are served from (development); None = the pages built into the program.
    pub web_root: Option<PathBuf>,
    pub admin_tokens: Mutex<HashMap<String, Instant>>,
    stop: Mutex<Arc<AtomicBool>>,
    pub session_effects: Mutex<SessionEffects>,
    /// Remote input is held back until this time (the local user is busy).
    pub executable: Mutex<String>,
}

#[derive(Default)]
pub struct SessionEffects {
    pub wallpaper_hidden: bool,
    pub local_blocked: bool,
}

impl Shared {
    pub fn cfg(&self) -> Config {
        self.config.read().unwrap().clone()
    }

    pub fn test_mode(&self) -> bool {
        self.config.read().unwrap().capture == "test"
    }

    /// The shared screen for a part of the desktop (None = the whole configured display).
    pub fn hub(&self, part: Option<(u32, u32, u32, u32)>) -> Arc<Hub> {
        let key = format!("{part:?}");
        let mut hubs = self.hubs.lock().unwrap();
        if let Some(h) = hubs.get(&key) {
            return h.clone();
        }
        let cfg = self.cfg();
        let hub = Arc::new(Hub::new(platform::open_screen(&cfg, part)));
        if hub.test && cfg.capture != "test" {
            self.events.warn("log.noScreen", json!({}), "No desktop could be captured; showing the test picture instead");
        }
        hubs.insert(key, hub.clone());
        hub
    }

    pub fn next_client_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    pub fn client_list(&self) -> Vec<ClientInfo> {
        let mut list: Vec<ClientInfo> = self.clients.lock().unwrap().values().map(|c| c.info.lock().unwrap().clone()).collect();
        list.sort_by_key(|c| c.id);
        list
    }

    pub fn emit_clients(&self) {
        self.events.emit(Event::Clients { clients: serde_json::to_value(self.client_list()).unwrap_or_default() });
    }

    pub fn send(&self, id: u64, cmd: Cmd) -> bool {
        self.clients.lock().unwrap().get(&id).map(|c| c.tx.send(cmd).is_ok()).unwrap_or(false)
    }

    pub fn broadcast(&self, cmd: Cmd) {
        for c in self.clients.lock().unwrap().values() {
            let _ = c.tx.send(cmd.clone());
        }
    }

    /// Asks the local user about a connection: (accept, view only). Waits up to the configured time.
    pub fn ask(&self, id: u64, address: &str, user: &str) -> (bool, bool) {
        let cfg = self.cfg();
        let (tx, rx) = channel();
        self.queries.lock().unwrap().insert(id, tx);
        self.events.emit(Event::Query { id, address: address.to_string(), user: user.to_string(), seconds: cfg.query_seconds, view_only_button: cfg.query_view_only_button });
        let answer = rx.recv_timeout(Duration::from_secs(cfg.query_seconds as u64)).unwrap_or((cfg.query_default == "accept", false));
        self.queries.lock().unwrap().remove(&id);
        self.events.emit(Event::QueryDone { id });
        answer
    }

    pub fn answer(&self, id: u64, accept: bool, view_only: bool) -> bool {
        self.queries.lock().unwrap().get(&id).map(|tx| tx.send((accept, view_only)).is_ok()).unwrap_or(false)
    }

    pub fn active_count(&self) -> usize {
        self.clients.lock().unwrap().values().filter(|c| c.info.lock().unwrap().state == "active").count()
    }

    /// Wallpaper, local input blocking and the after-disconnect action, as clients come and go.
    pub fn sessions_changed(&self, last_left: bool) {
        let cfg = self.cfg();
        let test = cfg.capture == "test";
        let active = self.active_count();
        let mut fx = self.session_effects.lock().unwrap();
        if !test {
            let want_hidden = cfg.remove_wallpaper && active > 0;
            if want_hidden != fx.wallpaper_hidden {
                platform::hide_wallpaper(want_hidden);
                fx.wallpaper_hidden = want_hidden;
            }
            let want_block = cfg.block_local_input && active > 0;
            if want_block != fx.local_blocked {
                platform::block_local_input(want_block);
                fx.local_blocked = want_block;
            }
        }
        drop(fx);
        if last_left && active == 0 && !test {
            let result = match cfg.disconnect_action.as_str() {
                "lock" => Some(("lock", platform::lock_session())),
                "logoff" => Some(("logoff", platform::log_off())),
                _ => None,
            };
            if let Some((what, r)) = result {
                match r {
                    Ok(()) => self.events.info("log.disconnectAction", json!({ "action": what }), format!("Last client left: {what}")),
                    Err(e) => self.events.warn("log.disconnectActionFailed", json!({ "action": what, "error": e }), format!("Last client left: {what} failed: {e}")),
                }
            }
        }
    }

    pub fn new_admin_token(&self) -> String {
        let token = crate::config::new_salt();
        let mut tokens = self.admin_tokens.lock().unwrap();
        tokens.retain(|_, t| t.elapsed() < Duration::from_secs(12 * 3600));
        tokens.insert(token.clone(), Instant::now());
        token
    }

    pub fn check_admin_token(&self, token: &str) -> bool {
        let mut tokens = self.admin_tokens.lock().unwrap();
        match tokens.get_mut(token) {
            Some(t) if t.elapsed() < Duration::from_secs(12 * 3600) => {
                *t = Instant::now();
                true
            }
            _ => false,
        }
    }
}

pub struct Server {
    pub shared: Arc<Shared>,
}

fn bind(addr: SocketAddr) -> std::io::Result<TcpListener> {
    let domain = if addr.is_ipv6() { socket2::Domain::IPV6 } else { socket2::Domain::IPV4 };
    let socket = socket2::Socket::new(domain, socket2::Type::STREAM, Some(socket2::Protocol::TCP))?;
    if addr.is_ipv6() {
        socket.set_only_v6(true)?;
    }
    #[cfg(unix)]
    socket.set_reuse_address(true)?;
    socket.bind(&addr.into())?;
    socket.listen(64)?;
    let listener: TcpListener = socket.into();
    listener.set_nonblocking(true)?;
    Ok(listener)
}

/// The addresses to listen on for a port.
fn listen_addresses(cfg: &Config, port: u16) -> Vec<SocketAddr> {
    if !cfg.listen_address.trim().is_empty() {
        if let Ok(ip) = cfg.listen_address.trim().parse::<IpAddr>() {
            return vec![SocketAddr::new(ip, port)];
        }
    }
    let (v4, v6): (IpAddr, IpAddr) = if cfg.loopback_only { (Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()) } else { (Ipv4Addr::UNSPECIFIED.into(), Ipv6Addr::UNSPECIFIED.into()) };
    let mut list = vec![SocketAddr::new(v4, port)];
    if cfg.ipv6 {
        list.push(SocketAddr::new(v6, port));
    }
    list
}

#[derive(Clone, Copy, Debug)]
pub enum Via {
    Main,
    Extra(u16, (u32, u32, u32, u32)),
    Http,
}

impl Server {
    pub fn new(config_path: Option<PathBuf>, cfg: Config, identity: Identity, web_root: Option<PathBuf>) -> Arc<Server> {
        platform::init();
        let events = EventBus::default();
        events.set_level(Level::parse(&cfg.log_level));
        let input = platform::new_input(&cfg);
        let shared = Arc::new(Shared {
            config: RwLock::new(cfg),
            config_path,
            events,
            identity,
            input: Mutex::new(input),
            hubs: Mutex::new(HashMap::new()),
            hub_generation: AtomicU64::new(1),
            clients: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            blocklist: Mutex::new(Blocklist::default()),
            queries: Mutex::new(HashMap::new()),
            clip_last_remote: Mutex::new(String::new()),
            running: AtomicBool::new(false),
            started_at: Mutex::new(0),
            bound: Mutex::new(Bound::default()),
            web_root,
            admin_tokens: Mutex::new(HashMap::new()),
            stop: Mutex::new(Arc::new(AtomicBool::new(true))),
            session_effects: Mutex::new(SessionEffects::default()),
            executable: Mutex::new(std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()),
        });
        shared.apply_log_file();
        let server = Arc::new(Server { shared });
        server.start_clipboard_watch();
        server
    }

    pub fn is_running(&self) -> bool {
        self.shared.running.load(Ordering::Relaxed)
    }

    /// Opens the ports. Already running: nothing happens.
    pub fn start(&self) -> Result<Bound, String> {
        if self.is_running() {
            return Ok(self.shared.bound.lock().unwrap().clone());
        }
        let cfg = self.shared.cfg();
        let stop = Arc::new(AtomicBool::new(false));
        *self.shared.stop.lock().unwrap() = stop.clone();
        let mut bound = Bound::default();
        let mut listeners: Vec<(TcpListener, Via)> = Vec::new();
        let mut open = |port: u16, via: Via, list: &mut Vec<String>, errors: &mut Vec<String>| -> u16 {
            let mut first = 0;
            for addr in listen_addresses(&cfg, port) {
                match bind(addr) {
                    Ok(l) => {
                        let local = l.local_addr().map(|a| a.port()).unwrap_or(port);
                        if first == 0 {
                            first = local;
                        }
                        list.push(SocketAddr::new(addr.ip(), local).to_string());
                        listeners.push((l, via));
                    }
                    Err(e) => {
                        // A missing IPv6 stack is not worth a complaint.
                        if addr.is_ipv4() || cfg.listen_address.contains(':') {
                            errors.push(format!("{addr}: {e}"));
                        }
                    }
                }
            }
            first
        };
        let mut errors = Vec::new();
        let mut rfb = Vec::new();
        bound.rfb_port = open(cfg.port, Via::Main, &mut rfb, &mut errors);
        bound.rfb = rfb;
        for extra in cfg.extra_ports.iter().filter(|e| e.enabled && e.port != 0) {
            let mut list = Vec::new();
            open(extra.port, Via::Extra(extra.port, (extra.x, extra.y, extra.width.max(1), extra.height.max(1))), &mut list, &mut errors);
            bound.extra.extend(list);
        }
        if cfg.http_enabled {
            let mut list = Vec::new();
            bound.http_port = open(cfg.http_port, Via::Http, &mut list, &mut errors);
            bound.http = list;
        }
        bound.errors = errors.clone();
        if bound.rfb_port == 0 {
            let msg = errors.join("; ");
            self.shared.events.error("log.listenFailed", json!({ "error": msg }), format!("Could not listen: {msg}"));
            return Err(msg);
        }
        for e in &errors {
            self.shared.events.warn("log.listenPartly", json!({ "error": e }), format!("Not listening on {e}"));
        }
        for (listener, via) in listeners {
            let shared = self.shared.clone();
            let stop = stop.clone();
            std::thread::spawn(move || accept_loop(shared, listener, via, stop));
        }
        *self.shared.bound.lock().unwrap() = bound.clone();
        *self.shared.started_at.lock().unwrap() = now_ms();
        self.shared.running.store(true, Ordering::Relaxed);
        self.shared.events.info("log.started", json!({ "port": bound.rfb_port, "web": bound.http_port }), format!("Server started on port {} (web {})", bound.rfb_port, bound.http_port));
        self.emit_status();
        Ok(bound)
    }

    /// Closes the ports and disconnects every client.
    pub fn stop(&self) {
        self.shared.stop.lock().unwrap().store(true, Ordering::Relaxed);
        let was = self.shared.running.swap(false, Ordering::Relaxed);
        self.shared.broadcast(Cmd::Disconnect("the server stopped".into()));
        *self.shared.bound.lock().unwrap() = Bound::default();
        if was {
            self.shared.events.info("log.stopped", json!({}), "Server stopped");
        }
        self.emit_status();
    }

    pub fn restart(&self) -> Result<Bound, String> {
        self.stop();
        // Give the accept loops a moment to let go of the ports.
        std::thread::sleep(Duration::from_millis(120));
        self.start()
    }

    /// New settings: saved, and what they change takes effect (ports reopen when they changed).
    pub fn apply_config(&self, cfg: Config) -> Result<(), String> {
        let cfg = cfg.normalized();
        let old = self.shared.cfg();
        if let Some(path) = &self.shared.config_path {
            cfg.save(path).map_err(|e| e.to_string())?;
        }
        *self.shared.config.write().unwrap() = cfg.clone();
        self.shared.events.set_level(Level::parse(&cfg.log_level));
        self.shared.apply_log_file();
        if old.capture != cfg.capture {
            *self.shared.input.lock().unwrap() = platform::new_input(&cfg);
        }
        if old.display != cfg.display || old.region != cfg.region || old.capture != cfg.capture {
            self.shared.hubs.lock().unwrap().clear();
            self.shared.hub_generation.fetch_add(1, Ordering::Relaxed);
        }
        let network = |c: &Config| (c.port, c.http_port, c.http_enabled, c.loopback_only, c.ipv6, c.listen_address.clone(), c.extra_ports.clone());
        if self.is_running() && network(&old) != network(&cfg) {
            self.restart()?;
        }
        if old.view_only != cfg.view_only || old.allow_keyboard != cfg.allow_keyboard || old.allow_pointer != cfg.allow_pointer {
            self.shared.broadcast(Cmd::Refresh);
        }
        self.shared.events.info("log.settingsSaved", json!({}), "Settings saved");
        self.emit_status();
        Ok(())
    }

    pub fn emit_status(&self) {
        self.shared.events.emit(Event::Status { status: self.status() });
    }

    pub fn status(&self) -> serde_json::Value {
        let cfg = self.shared.cfg();
        let bound = self.shared.bound.lock().unwrap().clone();
        let running = self.is_running();
        let hub = if running { self.shared.hubs.lock().unwrap().values().next().cloned() } else { None };
        json!({
            "running": running,
            "version": VERSION,
            "startedAt": *self.shared.started_at.lock().unwrap(),
            "bound": bound,
            "host": crate::system::host_name(),
            "user": crate::system::user_name(),
            "os": crate::system::os_name(),
            "backend": if cfg.capture == "test" { "Test pattern" } else { platform::backend_name() },
            "addresses": crate::system::addresses(),
            "clients": self.shared.clients.lock().unwrap().len(),
            "certFingerprint": self.shared.identity.cert_fingerprint(),
            "rsaFingerprint": self.shared.identity.rsa_fingerprint(),
            "catchphrase": self.shared.identity.catchphrase(),
            "passwordSet": !cfg.password.is_empty(),
            "viewPasswordSet": !cfg.view_password.is_empty(),
            "adminPasswordSet": cfg.has_admin_password(),
            "auth": cfg.auth,
            "encryption": cfg.encryption,
            "securityTypes": crate::security::offered(&cfg),
            "screenError": hub.and_then(|h| h.error.lock().unwrap().clone()),
            "autostart": crate::system::autostart_enabled(),
        })
    }

    /// Connects out to a listening viewer (reverse connection), optionally through a repeater.
    pub fn connect_reverse(&self, host: &str, port: u16, view_only: bool) -> Result<(), String> {
        let target = if host.contains(':') && !host.starts_with('[') && host.parse::<Ipv6Addr>().is_ok() { format!("[{host}]:{port}") } else { format!("{host}:{port}") };
        let addr = std::net::ToSocketAddrs::to_socket_addrs(&target).map_err(|e| e.to_string())?.next().ok_or("unknown host")?;
        let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).map_err(|e| e.to_string())?;
        let mut conn = Conn::tcp(stream).map_err(|e| e.to_string())?;
        let repeater = self.shared.cfg().repeater;
        if !repeater.trim().is_empty() {
            // Repeater: "ID:<number>" padded to 250 bytes, then the normal protocol.
            let mut id = format!("ID:{}", repeater.trim()).into_bytes();
            id.resize(250, 0);
            conn.send(&id).map_err(|e| e.to_string())?;
        }
        self.shared.events.info("log.reverse", json!({ "target": target }), format!("Connecting to listening viewer {target}"));
        let shared = self.shared.clone();
        {
            let mut cfg = shared.config.write().unwrap();
            cfg.reverse_recent.retain(|r| r != &target);
            cfg.reverse_recent.insert(0, target.clone());
            cfg.reverse_recent.truncate(10);
            if let Some(path) = &shared.config_path {
                let _ = cfg.save(path);
            }
        }
        std::thread::spawn(move || crate::session::run(shared, conn, crate::session::Origin { via: "reverse".into(), port: port, part: None, reverse: true, force_view_only: view_only }));
        Ok(())
    }

    fn start_clipboard_watch(&self) {
        let shared = Arc::downgrade(&self.shared);
        std::thread::spawn(move || {
            let mut last_seen: Option<String> = None;
            loop {
                std::thread::sleep(Duration::from_millis(400));
                let Some(shared) = shared.upgrade() else { return };
                let cfg = shared.cfg();
                if !cfg.clipboard_to_client || shared.active_count() == 0 {
                    last_seen = None;
                    continue;
                }
                let Some(text) = crate::clipboard::get(cfg.capture == "test") else { continue };
                if last_seen.as_ref() == Some(&text) {
                    continue;
                }
                let first = last_seen.is_none();
                last_seen = Some(text.clone());
                if first || text.is_empty() || *shared.clip_last_remote.lock().unwrap() == text {
                    continue;
                }
                shared.broadcast(Cmd::Clipboard(crate::clipboard::to_wire(&text)));
            }
        });
    }
}

impl Shared {
    pub fn apply_log_file(&self) {
        let cfg = self.cfg();
        let path = if cfg.log_to_file { Some(if cfg.log_file.trim().is_empty() { crate::config::config_dir().join("server.log") } else { PathBuf::from(cfg.log_file.trim()) }) } else { None };
        self.events.set_file(path);
    }
}

fn accept_loop(shared: Arc<Shared>, listener: TcpListener, via: Via, stop: Arc<AtomicBool>) {
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    while !stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, addr)) => {
                let _ = stream.set_nonblocking(false);
                let shared = shared.clone();
                match via {
                    Via::Http => {
                        std::thread::spawn(move || crate::http::serve(shared, stream, addr));
                    }
                    Via::Main | Via::Extra(..) => {
                        let Ok(conn) = Conn::tcp(stream) else { continue };
                        let origin = match via {
                            Via::Extra(p, part) => crate::session::Origin { via: "extra".into(), port: p, part: Some(part), reverse: false, force_view_only: false },
                            _ => crate::session::Origin { via: "main".into(), port, part: None, reverse: false, force_view_only: false },
                        };
                        std::thread::spawn(move || crate::session::run(shared, conn, origin));
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}
