//! One viewer connection, from the version exchange to the end: security, asking the local user,
//! sharing rules, then the message loop — input, clipboard, chat, file transfer, and screen updates
//! (only what changed, in the client's best encoding, with the pointer shape and desktop size).

use crate::acl::{self, Decision};
use crate::config::{Config, Permissions};
use crate::encode::cursor::CursorShape;
use crate::encode::{self, EncoderState};
use crate::events::{now_ms, Event};
use crate::filexfer::FileTransfer;
use crate::frame::{changed_rects, colour_map_entries, Frame, Translator};
use crate::platform::{self, keysym};
use crate::proto::*;
use crate::security::{self, AuthError};
use crate::server::{ClientHandle, ClientInfo, Cmd, Hub, Shared};
use crate::transport::Conn;
use serde_json::json;
use std::io::{Read, Write};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const T: Duration = Duration::from_secs(30);
const EXT_CLIP_CAPS: u32 = 1 << 24;
const EXT_CLIP_REQUEST: u32 = 1 << 25;
const EXT_CLIP_PEEK: u32 = 1 << 26;
const EXT_CLIP_NOTIFY: u32 = 1 << 27;
const EXT_CLIP_PROVIDE: u32 = 1 << 28;
const EXT_CLIP_TEXT: u32 = 1;
const CLIP_MAX: usize = 20 * 1024 * 1024;
const FENCE_REQUEST: u32 = 1 << 31;

pub struct Origin {
    pub via: String,
    pub port: u16,
    pub part: Option<(u32, u32, u32, u32)>,
    pub reverse: bool,
    pub force_view_only: bool,
}

pub fn run(shared: Arc<Shared>, conn: Conn, origin: Origin) {
    let id = shared.next_client_id();
    let (tx, rx) = channel();
    let info = Arc::new(Mutex::new(ClientInfo {
        id,
        address: conn.peer.to_string(),
        via: origin.via.clone(),
        port: origin.port,
        state: "handshake".into(),
        connected_at: now_ms(),
        websocket: conn.websocket,
        ..Default::default()
    }));
    shared.clients.lock().unwrap().insert(id, ClientHandle { info: info.clone(), tx });
    shared.emit_clients();
    let address = conn.peer.to_string();
    let mut session = Session::new(shared.clone(), conn, id, info.clone(), rx, origin);
    let outcome = session.start().and_then(|_| session.main_loop());
    let was_active = info.lock().unwrap().state == "active";
    if session.sent_input {
        shared.input.lock().unwrap().release_all();
    }
    shared.clients.lock().unwrap().remove(&id);
    let reason = match &outcome {
        Ok(r) => r.clone(),
        Err(e) => e.clone(),
    };
    if was_active {
        let i = info.lock().unwrap().clone();
        shared.events.info("log.disconnected", json!({ "address": address, "user": i.user, "reason": reason }), format!("Client {address} disconnected: {reason}"));
    } else if !reason.is_empty() {
        shared.events.log(crate::events::Level::Debug, "", serde_json::Value::Null, format!("Connection from {address} ended during the handshake: {reason}"));
    }
    shared.emit_clients();
    shared.sessions_changed(was_active);
}

#[derive(Default, Clone, Copy)]
struct Request {
    region: Rect,
    incremental: bool,
}

struct Session {
    shared: Arc<Shared>,
    conn: Conn,
    id: u64,
    info: Arc<Mutex<ClientInfo>>,
    rx: Receiver<Cmd>,
    origin: Origin,
    minor: u8,
    hub: Option<Arc<Hub>>,
    hub_generation: u64,
    tr: Translator,
    pf: PixelFormat,
    enc: EncoderState,
    encodings: Vec<i32>,
    preferred: i32,
    rich_cursor: bool,
    x_cursor: bool,
    pointer_pos: bool,
    desktop_size: bool,
    ext_desktop_size: bool,
    last_rect: bool,
    qemu_keys: bool,
    fence: bool,
    continuous_supported: bool,
    ext_clipboard: bool,
    client_clip_caps: u32,
    pending: Option<Request>,
    continuous: Option<Rect>,
    send_ext_size: Option<(u16, u16)>,
    send_qemu_ack: bool,
    /// The viewer listed ENC_MYVNC_EXT: tell it what it may use (once).
    send_myvnc_ext: bool,
    myvnc_ext: bool,
    send_colour_map: bool,
    last_frame: Option<Frame>,
    fb_w: u16,
    fb_h: u16,
    cursor_id: u64,
    cursor_shape: Option<CursorShape>,
    cursor_sent: bool,
    last_pointer: (i32, i32),
    remote_pointer_at: Instant,
    last_update: Instant,
    perms: Permissions,
    base_perms: Permissions,
    admin_view_only: bool,
    tight: bool,
    ft: FileTransfer,
    last_input: Instant,
    pub sent_input: bool,
    frames: Vec<Instant>,
    updates: u64,
    clip_pending: Option<String>,
    /// Text announced to the viewer (extended clipboard) and handed over when it asks.
    clip_offer: Option<String>,
    chat_open: bool,
    last_stats: Instant,
}

impl Session {
    fn new(shared: Arc<Shared>, conn: Conn, id: u64, info: Arc<Mutex<ClientInfo>>, rx: Receiver<Cmd>, origin: Origin) -> Session {
        let cfg = shared.cfg();
        let pf = PixelFormat::rgb888();
        Session {
            ft: FileTransfer::new(&cfg.file_root),
            shared,
            conn,
            id,
            info,
            rx,
            origin,
            minor: 8,
            hub: None,
            hub_generation: 0,
            tr: Translator::new(pf),
            pf,
            enc: EncoderState { compress_level: cfg.default_compress, quality: if cfg.jpeg { Some(cfg.default_quality) } else { None }, allow_jpeg: cfg.jpeg, ..Default::default() },
            encodings: Vec::new(),
            preferred: ENC_RAW,
            rich_cursor: false,
            x_cursor: false,
            pointer_pos: false,
            desktop_size: false,
            ext_desktop_size: false,
            last_rect: false,
            qemu_keys: false,
            fence: false,
            continuous_supported: false,
            ext_clipboard: false,
            client_clip_caps: 0,
            pending: None,
            continuous: None,
            send_ext_size: None,
            send_qemu_ack: false,
            send_myvnc_ext: false,
            myvnc_ext: false,
            send_colour_map: false,
            last_frame: None,
            fb_w: 0,
            fb_h: 0,
            cursor_id: 0,
            cursor_shape: None,
            cursor_sent: false,
            last_pointer: (-1, -1),
            remote_pointer_at: Instant::now() - Duration::from_secs(10),
            last_update: Instant::now() - Duration::from_secs(1),
            perms: Permissions::view_only(),
            base_perms: Permissions::view_only(),
            admin_view_only: false,
            tight: false,
            last_input: Instant::now(),
            sent_input: false,
            frames: Vec::new(),
            updates: 0,
            clip_pending: None,
            clip_offer: None,
            chat_open: false,
            last_stats: Instant::now(),
        }
    }

    fn cfg(&self) -> Config {
        self.shared.cfg()
    }

    fn set_info(&self, f: impl FnOnce(&mut ClientInfo)) {
        f(&mut self.info.lock().unwrap());
    }

    /// Before anything else: gives the viewer a reason it will show (RFB 3.7+), or just closes.
    fn refuse(&mut self, reason: &str) -> Result<(), String> {
        if self.minor >= 7 {
            let mut out = vec![0u8];
            out.u32(reason.len() as u32);
            out.extend_from_slice(reason.as_bytes());
            let _ = self.conn.send(&out);
        } else {
            let mut out = Vec::new();
            out.u32(0);
            out.u32(reason.len() as u32);
            out.extend_from_slice(reason.as_bytes());
            let _ = self.conn.send(&out);
        }
        Err(reason.to_string())
    }

    /// Version, security, the local user's answer, sharing, ClientInit and ServerInit.
    fn start(&mut self) -> Result<(), String> {
        let cfg = self.cfg();
        let ip = self.conn.peer.ip();
        let e = |e: std::io::Error| e.to_string();
        self.conn.send(VERSION_38).map_err(e)?;
        let v = self.conn.read_n(12, T).map_err(e)?;
        let text = String::from_utf8_lossy(&v).to_string();
        if !text.starts_with("RFB ") {
            return Err(format!("not a VNC viewer ({})", text.trim()));
        }
        let minor: u32 = text.get(8..11).and_then(|s| s.parse().ok()).unwrap_or(3);
        let major: u32 = text.get(4..7).and_then(|s| s.parse().ok()).unwrap_or(3);
        self.minor = if major > 3 || minor >= 8 { 8 } else if minor == 7 { 7 } else { 3 };
        self.set_info(|i| i.protocol = format!("3.{}", self.minor));

        // Who may come in at all.
        let blocked = cfg.blacklist && self.shared.blocklist.lock().unwrap().is_blocked(ip);
        if blocked {
            self.shared.events.warn("log.blocked", json!({ "address": ip.to_string() }), format!("Refused {ip}: too many failed logins"));
            return self.refuse("Too many failed logins; try again later");
        }
        let decision = if self.origin.reverse { Decision::Allow } else { acl::decide(&cfg.access_rules, &cfg.default_action, ip) };
        if decision == Decision::Deny {
            self.shared.events.warn("log.denied", json!({ "address": ip.to_string() }), format!("Refused {ip}: access rules"));
            return self.refuse("Access denied by the server's rules");
        }
        if !self.shared.running.load(Ordering::Relaxed) && !self.origin.reverse {
            return self.refuse("The server is stopped");
        }

        // A viewer on this computer while no login is set up: in without a password (local_no_password).
        let local_open = cfg.local_no_password && ip.is_loopback() && cfg.auth != "none" && !cfg.has_login() && !self.origin.reverse;
        let login_cfg = if local_open {
            self.shared.events.info("log.localNoPassword", json!({ "address": ip.to_string() }), format!("{ip} is on this computer and no password is set: no login asked"));
            Config { auth: "none".into(), ..cfg.clone() }
        } else {
            cfg.clone()
        };
        let (auth, needs_result) = match security::negotiate(&mut self.conn, self.minor, &login_cfg, &self.shared.identity) {
            Ok(r) => r,
            Err(AuthError::Failed(why)) => {
                let now_blocked = cfg.blacklist && self.shared.blocklist.lock().unwrap().failed(ip, cfg.blacklist_threshold, cfg.blacklist_seconds);
                self.shared.events.warn("log.authFailed", json!({ "address": ip.to_string(), "reason": why }), format!("Login from {ip} failed: {why}"));
                if now_blocked {
                    self.shared.events.warn("log.nowBlocked", json!({ "address": ip.to_string(), "seconds": cfg.blacklist_seconds }), format!("{ip} is blocked for {} s", cfg.blacklist_seconds));
                }
                return Err(why);
            }
            Err(AuthError::Refused(why)) => {
                self.shared.events.warn("log.refused", json!({ "address": ip.to_string(), "reason": why }), format!("Refused {ip}: {why}"));
                return Err(why);
            }
            Err(AuthError::Io(err)) => return Err(err.to_string()),
        };
        self.shared.blocklist.lock().unwrap().succeeded(ip);
        self.tight = auth.tight;
        let mut base = auth.permissions.clone();
        if self.origin.force_view_only {
            base.keyboard = false;
            base.pointer = false;
        }
        self.set_info(|i| {
            i.user = auth.user.clone();
            i.method = auth.method.clone();
            i.encrypted = self.conn.encrypted;
        });

        // Ask the local user.
        let must_ask = !self.origin.reverse && ((cfg.query_connect && !base.skip_query) || decision == Decision::Query);
        if must_ask {
            self.set_info(|i| i.state = "waiting".into());
            self.shared.emit_clients();
            self.shared.events.info("log.asking", json!({ "address": ip.to_string(), "user": auth.user }), format!("Asking the local user about {ip}"));
            let (accept, view_only) = self.shared.ask(self.id, &self.conn.peer.to_string(), &auth.user);
            if !accept {
                if needs_result {
                    let _ = security::send_result(&mut self.conn, self.minor, Some("The connection was rejected by the local user"));
                }
                self.shared.events.info("log.rejected", json!({ "address": ip.to_string() }), format!("The local user rejected {ip}"));
                return Err("rejected by the local user".into());
            }
            if view_only {
                base.keyboard = false;
                base.pointer = false;
            }
        }
        if needs_result {
            security::send_result(&mut self.conn, self.minor, None).map_err(e)?;
        }
        self.base_perms = base;
        self.refresh_permissions();

        // ClientInit: share the desktop with others?
        let flag = self.conn.read_u8(T).map_err(e)? != 0;
        let shared_flag = match cfg.share_mode.as_str() {
            "always" => true,
            "never" => false,
            _ => flag,
        };
        let others: Vec<u64> = self.shared.clients.lock().unwrap().iter().filter(|(cid, c)| **cid != self.id && c.info.lock().unwrap().state == "active").map(|(cid, _)| *cid).collect();
        if !shared_flag && !others.is_empty() {
            if cfg.nonshared == "refuseNew" {
                return Err("another viewer is connected and the desktop is not shared".into());
            }
            for other in &others {
                self.shared.send(*other, Cmd::Disconnect("a viewer asked for the desktop alone".into()));
            }
        }
        if !shared_flag || others.is_empty() {
            // fine
        }
        if cfg.max_clients > 0 && others.len() as u32 >= cfg.max_clients && shared_flag {
            return Err("the server has as many viewers as it allows".into());
        }

        // ServerInit.
        let hub = self.shared.hub(self.origin.part);
        self.hub_generation = self.shared.hub_generation.load(Ordering::Relaxed);
        let frame = hub.frame(Duration::from_millis(0)).ok_or("the screen cannot be captured")?;
        self.hub = Some(hub);
        self.fb_w = frame.width.min(65535) as u16;
        self.fb_h = frame.height.min(65535) as u16;
        let name = if cfg.desktop_name.trim().is_empty() {
            let host = crate::system::host_name();
            let user = crate::system::user_name();
            if user.is_empty() { host } else { format!("{user}@{host}") }
        } else {
            cfg.desktop_name.clone()
        };
        let mut out = Vec::new();
        out.u16(self.fb_w);
        out.u16(self.fb_h);
        PixelFormat::rgb888().write(&mut out);
        out.u32(name.len() as u32);
        out.extend_from_slice(name.as_bytes());
        if self.tight {
            out.extend_from_slice(&security::tight_interaction_caps(self.perms.file_transfer));
        }
        self.conn.send(&out).map_err(e)?;
        self.set_info(|i| {
            i.state = "active".into();
            i.shared = shared_flag;
            i.width = self.fb_w as u32;
            i.height = self.fb_h as u32;
            i.connected_at = now_ms();
        });
        let i = self.info.lock().unwrap().clone();
        self.shared.events.info(
            "log.connected",
            json!({ "address": i.address, "user": i.user, "method": i.method, "viewOnly": i.view_only }),
            format!("Client {} connected ({}{}{})", i.address, i.method, if i.user.is_empty() { String::new() } else { format!(", {}", i.user) }, if i.view_only { ", view only" } else { "" }),
        );
        if cfg.notify_connect {
            self.shared.events.emit(Event::Notify { key: "notify.connected".into(), args: json!({ "address": i.address, "user": i.user }) });
        }
        self.shared.emit_clients();
        self.shared.sessions_changed(false);
        Ok(())
    }

    fn refresh_permissions(&mut self) {
        let cfg = self.cfg();
        let b = &self.base_perms;
        let input_ok = !cfg.view_only && !self.admin_view_only;
        self.perms = Permissions {
            view: b.view,
            keyboard: b.keyboard && cfg.allow_keyboard && input_ok,
            pointer: b.pointer && cfg.allow_pointer && input_ok,
            clipboard: b.clipboard,
            file_transfer: b.file_transfer && cfg.file_transfer,
            chat: b.chat && cfg.chat,
            skip_query: b.skip_query,
        };
        let perms = self.perms.clone();
        self.set_info(|i| {
            i.view_only = !perms.keyboard && !perms.pointer;
            i.permissions = perms;
        });
    }

    fn main_loop(&mut self) -> Result<String, String> {
        loop {
            // Orders from the server.
            while let Ok(cmd) = self.rx.try_recv() {
                match cmd {
                    Cmd::Disconnect(reason) => return Ok(reason),
                    Cmd::Chat(text) => self.send_chat(&text)?,
                    Cmd::ChatOpen => self.send_chat_control(0xffff_ffff)?,
                    Cmd::ChatClose => self.send_chat_control(0xffff_fffe)?,
                    Cmd::Clipboard(text) => {
                        if self.perms.clipboard && self.cfg().clipboard_to_client {
                            self.clip_pending = Some(text);
                        }
                    }
                    Cmd::SetViewOnly(v) => {
                        self.admin_view_only = v;
                        self.refresh_permissions();
                        self.shared.emit_clients();
                    }
                    Cmd::Refresh => {
                        self.refresh_permissions();
                        self.shared.emit_clients();
                    }
                }
            }
            // The viewer's messages.
            match self.conn.fill() {
                Ok(_) => {}
                Err(e) => return Ok(if e.kind() == std::io::ErrorKind::UnexpectedEof { "closed by the viewer".into() } else { e.to_string() }),
            }
            while let Some(len) = self.message_length()? {
                let msg = self.conn.take(len);
                self.handle(&msg)?;
            }
            if let Some(text) = self.clip_pending.take() {
                self.send_clipboard(&text).map_err(|e| e.to_string())?;
            }
            self.pump_download()?;
            // The screen.
            let cfg = self.cfg();
            let min_gap = Duration::from_millis((1000 / cfg.max_fps.max(1)) as u64);
            if (self.pending.is_some() || self.continuous.is_some()) && self.last_update.elapsed() >= min_gap {
                self.update(&cfg)?;
            }
            if cfg.idle_seconds > 0 && self.last_input.elapsed() > Duration::from_secs(cfg.idle_seconds as u64) {
                return Ok(format!("idle for {} s", cfg.idle_seconds));
            }
            if self.last_stats.elapsed() > Duration::from_millis(1000) {
                self.last_stats = Instant::now();
                let cutoff = Instant::now() - Duration::from_secs(2);
                self.frames.retain(|t| *t > cutoff);
                let fps = self.frames.len() as f32 / 2.0;
                let (bi, bo, ups) = (self.conn.bytes_in, self.conn.bytes_out, self.updates);
                self.set_info(|i| {
                    i.bytes_in = bi;
                    i.bytes_out = bo;
                    i.fps = fps;
                    i.updates = ups;
                });
            }
        }
    }

    /// The length of the next whole message in the buffer, if it is all there.
    fn message_length(&self) -> Result<Option<usize>, String> {
        let b = &self.conn.buf;
        if b.is_empty() {
            return Ok(None);
        }
        let need = |n: usize| if b.len() >= n { Some(n) } else { None };
        let len = match b[0] {
            C_SET_PIXEL_FORMAT => need(20),
            C_SET_ENCODINGS => {
                if b.len() < 4 {
                    None
                } else {
                    need(4 + 4 * be16(&b[2..]) as usize)
                }
            }
            C_FB_UPDATE_REQUEST => need(10),
            C_KEY_EVENT => need(8),
            C_POINTER_EVENT => need(6),
            C_CLIENT_CUT_TEXT => {
                if b.len() < 8 {
                    None
                } else {
                    let n = be32(&b[4..]) as i32;
                    let body = n.unsigned_abs() as usize;
                    if body > CLIP_MAX + 1024 {
                        return Err("clipboard text too long".into());
                    }
                    need(8 + body)
                }
            }
            C_TEXT_CHAT => {
                if b.len() < 8 {
                    None
                } else {
                    let n = be32(&b[4..]);
                    if n >= 0xffff_fffd {
                        need(8)
                    } else if n > 65536 {
                        return Err("chat message too long".into());
                    } else {
                        need(8 + n as usize)
                    }
                }
            }
            C_FILE_LIST_REQUEST | C_FILE_DOWNLOAD_CANCEL | C_FILE_UPLOAD_FAILED | C_FILE_CREATE_DIR | C_FILE_DELETE => {
                if b.len() < 4 {
                    None
                } else {
                    need(4 + be16(&b[2..]) as usize)
                }
            }
            C_FILE_DOWNLOAD_REQUEST | C_FILE_UPLOAD_REQUEST => {
                if b.len() < 8 {
                    None
                } else {
                    need(8 + be16(&b[2..]) as usize)
                }
            }
            C_FILE_UPLOAD_DATA => {
                if b.len() < 6 {
                    None
                } else {
                    let real = be16(&b[2..]);
                    let comp = be16(&b[4..]) as usize;
                    need(6 + comp + if real == 0 && comp == 0 { 4 } else { 0 })
                }
            }
            C_FILE_RENAME => {
                if b.len() < 8 {
                    None
                } else {
                    need(8 + be16(&b[2..]) as usize + be16(&b[4..]) as usize)
                }
            }
            C_ENABLE_CONTINUOUS_UPDATES => need(10),
            C_FENCE => {
                if b.len() < 9 {
                    None
                } else {
                    need(9 + b[8] as usize)
                }
            }
            C_SET_DESKTOP_SIZE => {
                if b.len() < 8 {
                    None
                } else {
                    need(8 + 16 * b[6] as usize)
                }
            }
            C_QEMU => {
                if b.len() < 2 {
                    None
                } else if b[1] == 0 {
                    need(12)
                } else {
                    return Err(format!("unknown QEMU message {}", b[1]));
                }
            }
            other => return Err(format!("unknown message type {other}")),
        };
        Ok(len)
    }

    fn handle(&mut self, m: &[u8]) -> Result<(), String> {
        let io = |e: std::io::Error| e.to_string();
        match m[0] {
            C_SET_PIXEL_FORMAT => {
                let pf = PixelFormat::parse(&m[4..20]);
                if !pf.is_valid() {
                    return Err("the viewer asked for a pixel format the server cannot make".into());
                }
                self.pf = pf;
                self.tr = Translator::new(pf);
                self.send_colour_map = !pf.true_color;
                self.last_frame = None;
            }
            C_SET_ENCODINGS => {
                let n = be16(&m[2..]) as usize;
                let list: Vec<i32> = (0..n).map(|i| be32(&m[4 + i * 4..]) as i32).collect();
                self.set_encodings(list).map_err(io)?;
            }
            C_FB_UPDATE_REQUEST => {
                let r = Rect::new(be16(&m[2..]), be16(&m[4..]), be16(&m[6..]), be16(&m[8..]));
                let incremental = m[1] != 0;
                self.pending = Some(match self.pending {
                    Some(p) => Request { region: p.region.union(&r), incremental: p.incremental && incremental },
                    None => Request { region: r, incremental },
                });
                if !incremental {
                    // A full refresh: forget what the viewer has.
                    self.last_frame = None;
                }
            }
            C_KEY_EVENT => {
                self.last_input = Instant::now();
                let keysym = be32(&m[4..]);
                self.key(keysym, None, m[1] != 0);
            }
            C_QEMU => {
                self.last_input = Instant::now();
                let down = be16(&m[2..]) != 0;
                self.key(be32(&m[4..]), Some(be32(&m[8..])), down);
            }
            C_POINTER_EVENT => {
                self.last_input = Instant::now();
                self.pointer(m[1], be16(&m[2..]), be16(&m[4..]));
            }
            C_CLIENT_CUT_TEXT => {
                let n = be32(&m[4..]) as i32;
                let body = &m[8..];
                if n < 0 {
                    self.ext_clipboard_message(body).map_err(io)?;
                } else {
                    self.clipboard_from_client(latin1_to_string(body));
                }
            }
            C_TEXT_CHAT => {
                let n = be32(&m[4..]);
                let name = self.info.lock().unwrap().address.clone();
                if !self.perms.chat {
                    return Ok(());
                }
                match n {
                    0xffff_ffff => {
                        self.chat_open = true;
                        self.set_info(|i| i.chat_open = true);
                        self.shared.events.emit(Event::ChatState { client: self.id, open: true });
                        self.shared.emit_clients();
                    }
                    0xffff_fffe | 0xffff_fffd => {
                        self.chat_open = false;
                        self.set_info(|i| i.chat_open = false);
                        self.shared.events.emit(Event::ChatState { client: self.id, open: false });
                        self.shared.emit_clients();
                    }
                    _ => {
                        let text = String::from_utf8_lossy(&m[8..]).trim_end_matches('\0').to_string();
                        self.shared.events.emit(Event::Chat { client: self.id, name, text, incoming: true, at: now_ms() });
                    }
                }
            }
            C_ENABLE_CONTINUOUS_UPDATES => {
                if m[1] != 0 {
                    self.continuous = Some(Rect::new(be16(&m[2..]), be16(&m[4..]), be16(&m[6..]), be16(&m[8..])));
                } else {
                    self.continuous = None;
                    self.conn.send(&[S_END_OF_CONTINUOUS_UPDATES]).map_err(io)?;
                }
            }
            C_FENCE => {
                let flags = be32(&m[4..]);
                if flags & FENCE_REQUEST != 0 {
                    let mut out = vec![S_FENCE, 0, 0, 0];
                    out.u32(flags & 0b111);
                    out.push(m[8]);
                    out.extend_from_slice(&m[9..]);
                    self.conn.send(&out).map_err(io)?;
                }
            }
            C_SET_DESKTOP_SIZE => {
                // The server's screen size is the computer's: say no, politely.
                if self.ext_desktop_size {
                    self.send_desktop_size_reply(1, 1).map_err(io)?;
                }
            }
            C_FILE_LIST_REQUEST | C_FILE_DOWNLOAD_REQUEST | C_FILE_UPLOAD_REQUEST | C_FILE_UPLOAD_DATA | C_FILE_DOWNLOAD_CANCEL | C_FILE_UPLOAD_FAILED | C_FILE_CREATE_DIR | C_FILE_RENAME | C_FILE_DELETE => {
                self.file_message(m).map_err(io)?;
            }
            _ => {}
        }
        Ok(())
    }

    fn set_encodings(&mut self, list: Vec<i32>) -> std::io::Result<()> {
        let cfg = self.cfg();
        let had_cu = self.continuous_supported;
        let had_fence = self.fence;
        let had_ext = self.ext_desktop_size;
        let had_qemu = self.qemu_keys;
        let had_clip = self.ext_clipboard;
        self.encodings = list.clone();
        self.preferred = list
            .iter()
            .copied()
            .find(|e| ENCODINGS.iter().any(|(code, name)| code == e && *e != ENC_COPYRECT && cfg.encoding_enabled(name)))
            .unwrap_or(ENC_RAW);
        self.rich_cursor = cfg.cursor_shape && list.contains(&ENC_RICH_CURSOR);
        self.x_cursor = cfg.cursor_shape && !self.rich_cursor && list.contains(&ENC_X_CURSOR);
        self.pointer_pos = list.contains(&ENC_POINTER_POS);
        self.desktop_size = list.contains(&ENC_DESKTOP_SIZE);
        self.ext_desktop_size = list.contains(&ENC_EXT_DESKTOP_SIZE);
        self.last_rect = list.contains(&ENC_LAST_RECT);
        self.qemu_keys = cfg.raw_keyboard && list.contains(&ENC_QEMU_EXT_KEY);
        self.fence = list.contains(&ENC_FENCE);
        self.continuous_supported = list.contains(&ENC_CONTINUOUS_UPDATES);
        self.ext_clipboard = list.contains(&ENC_EXT_CLIPBOARD);
        let mut quality = None;
        for e in &list {
            match *e {
                ENC_COMPRESS_LEVEL_0..=ENC_COMPRESS_LEVEL_9 => self.enc.compress_level = (*e - ENC_COMPRESS_LEVEL_0) as u8,
                ENC_QUALITY_LEVEL_0..=ENC_QUALITY_LEVEL_9 => quality = Some((*e - ENC_QUALITY_LEVEL_0) as u8),
                _ => {}
            }
        }
        // JPEG only when the viewer asked for a quality level (Tight's rule) and the server allows it.
        self.enc.quality = if cfg.jpeg { quality } else { None };
        self.enc.allow_jpeg = cfg.jpeg;
        self.cursor_sent = false;
        self.cursor_id = 0;
        if self.ext_desktop_size && !had_ext {
            self.send_ext_size = Some((0, 0));
        }
        if self.qemu_keys && !had_qemu {
            self.send_qemu_ack = true;
        }
        let had_myvnc = self.myvnc_ext;
        self.myvnc_ext = list.contains(&ENC_MYVNC_EXT);
        if self.myvnc_ext && !had_myvnc {
            self.send_myvnc_ext = true;
        }
        if self.continuous_supported && !had_cu {
            self.conn.send(&[S_END_OF_CONTINUOUS_UPDATES])?;
        }
        if self.fence && !had_fence {
            let mut out = vec![S_FENCE, 0, 0, 0];
            out.u32(FENCE_REQUEST);
            out.push(0);
            self.conn.send(&out)?;
        }
        if self.ext_clipboard && !had_clip {
            // Our capabilities: text, and every action.
            let mut body = Vec::new();
            body.u32(EXT_CLIP_CAPS | EXT_CLIP_REQUEST | EXT_CLIP_PEEK | EXT_CLIP_NOTIFY | EXT_CLIP_PROVIDE | EXT_CLIP_TEXT);
            body.u32(CLIP_MAX as u32);
            self.send_ext_clip(&body)?;
        }
        let names: Vec<String> = list.iter().map(|e| encoding_name(*e)).collect();
        let preferred = encoding_name(self.preferred);
        self.set_info(|i| {
            i.encoding = preferred;
            i.encodings = names;
        });
        self.shared.emit_clients();
        Ok(())
    }

    // ───────────────────────── input

    fn input_allowed(&self) -> bool {
        let cfg = self.cfg();
        if cfg.block_remote_on_local && cfg.capture != "test" {
            if let Some(idle) = platform::local_idle_ms() {
                if idle < cfg.local_inactivity_seconds as u64 * 1000 {
                    return false;
                }
            }
        }
        true
    }

    fn key(&mut self, keysym: u32, scancode: Option<u32>, down: bool) {
        if !self.perms.keyboard || !self.input_allowed() {
            return;
        }
        self.sent_input = true;
        let mut input = self.shared.input.lock().unwrap();
        match scancode {
            Some(code) if code != 0 => input.scancode(keysym, code, down),
            _ => input.key(keysym, down),
        }
        let _ = keysym::is_modifier(keysym);
    }

    fn pointer(&mut self, buttons: u8, x: u16, y: u16) {
        if !self.perms.pointer || !self.input_allowed() {
            return;
        }
        let Some(hub) = self.hub.clone() else { return };
        self.sent_input = true;
        let (dx, dy) = hub.to_desktop(x.min(self.fb_w.saturating_sub(1)), y.min(self.fb_h.saturating_sub(1)));
        self.shared.input.lock().unwrap().pointer(dx, dy, buttons);
        self.remote_pointer_at = Instant::now();
        self.last_pointer = (x as i32, y as i32);
    }

    // ───────────────────────── clipboard

    fn clipboard_from_client(&mut self, text: String) {
        let cfg = self.cfg();
        if !self.perms.clipboard || !cfg.clipboard_from_client {
            return;
        }
        let local = crate::clipboard::from_wire(&text);
        *self.shared.clip_last_remote.lock().unwrap() = local.clone();
        crate::clipboard::set(cfg.capture == "test", &local);
        self.shared.events.log(crate::events::Level::Debug, "", serde_json::Value::Null, format!("Clipboard from {}: {} characters", self.conn.peer, text.chars().count()));
        // Other viewers get it too.
        for (cid, c) in self.shared.clients.lock().unwrap().iter() {
            if *cid != self.id {
                let _ = c.tx.send(Cmd::Clipboard(text.clone()));
            }
        }
    }

    fn send_ext_clip(&mut self, body: &[u8]) -> std::io::Result<()> {
        let mut out = vec![S_SERVER_CUT_TEXT, 0, 0, 0];
        out.i32(-(body.len() as i32));
        out.extend_from_slice(body);
        self.conn.send(&out)
    }

    fn send_clipboard(&mut self, text: &str) -> std::io::Result<()> {
        if self.ext_clipboard && self.client_clip_caps & EXT_CLIP_TEXT != 0 {
            if self.client_clip_caps & EXT_CLIP_NOTIFY != 0 || self.client_clip_caps & EXT_CLIP_REQUEST != 0 {
                // Tell the viewer there is text; it asks for it when it wants it.
                self.clip_offer = Some(text.to_string());
                let mut body = Vec::new();
                body.u32(EXT_CLIP_NOTIFY | EXT_CLIP_TEXT);
                return self.send_ext_clip(&body);
            }
            return self.provide_text(text);
        }
        let latin = string_to_latin1(text);
        let mut out = vec![S_SERVER_CUT_TEXT, 0, 0, 0];
        out.u32(latin.len() as u32);
        out.extend_from_slice(&latin);
        self.conn.send(&out)
    }

    fn provide_text(&mut self, text: &str) -> std::io::Result<()> {
        let crlf = text.replace("\r\n", "\n").replace('\n', "\r\n");
        let mut data = crlf.into_bytes();
        data.push(0);
        let mut plain = Vec::new();
        plain.u32(data.len() as u32);
        plain.extend_from_slice(&data);
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        z.write_all(&plain)?;
        let compressed = z.finish()?;
        let mut body = Vec::new();
        body.u32(EXT_CLIP_PROVIDE | EXT_CLIP_TEXT);
        body.extend_from_slice(&compressed);
        self.send_ext_clip(&body)
    }

    fn ext_clipboard_message(&mut self, body: &[u8]) -> std::io::Result<()> {
        if body.len() < 4 {
            return Ok(());
        }
        let flags = be32(body);
        if flags & EXT_CLIP_CAPS != 0 {
            self.client_clip_caps = flags;
            return Ok(());
        }
        if flags & EXT_CLIP_REQUEST != 0 && flags & EXT_CLIP_TEXT != 0 {
            if let Some(text) = self.clip_offer.clone() {
                return self.provide_text(&text);
            }
        }
        if flags & EXT_CLIP_PEEK != 0 {
            let mut reply = Vec::new();
            reply.u32(EXT_CLIP_NOTIFY | if self.clip_offer.is_some() { EXT_CLIP_TEXT } else { 0 });
            return self.send_ext_clip(&reply);
        }
        if flags & EXT_CLIP_NOTIFY != 0 && flags & EXT_CLIP_TEXT != 0 && self.perms.clipboard && self.cfg().clipboard_from_client {
            let mut req = Vec::new();
            req.u32(EXT_CLIP_REQUEST | EXT_CLIP_TEXT);
            return self.send_ext_clip(&req);
        }
        if flags & EXT_CLIP_PROVIDE != 0 && flags & EXT_CLIP_TEXT != 0 {
            let mut z = flate2::read::ZlibDecoder::new(&body[4..]);
            let mut plain = Vec::new();
            z.by_ref().take(CLIP_MAX as u64 + 8).read_to_end(&mut plain)?;
            if plain.len() >= 4 {
                let n = (be32(&plain) as usize).min(plain.len() - 4);
                let text = String::from_utf8_lossy(&plain[4..4 + n]).trim_end_matches('\0').replace("\r\n", "\n");
                self.clipboard_from_client(text);
            }
        }
        Ok(())
    }

    // ───────────────────────── chat

    fn send_chat_control(&mut self, code: u32) -> Result<(), String> {
        let mut out = vec![S_TEXT_CHAT, 0, 0, 0];
        out.u32(code);
        self.chat_open = code == 0xffff_ffff;
        self.conn.send(&out).map_err(|e| e.to_string())
    }

    fn send_chat(&mut self, text: &str) -> Result<(), String> {
        if !self.perms.chat {
            return Ok(());
        }
        if !self.chat_open {
            self.send_chat_control(0xffff_ffff)?;
        }
        let mut out = vec![S_TEXT_CHAT, 0, 0, 0];
        out.u32(text.len() as u32);
        out.extend_from_slice(text.as_bytes());
        self.conn.send(&out).map_err(|e| e.to_string())?;
        let name = self.info.lock().unwrap().address.clone();
        self.shared.events.emit(Event::Chat { client: self.id, name, text: text.to_string(), incoming: false, at: now_ms() });
        Ok(())
    }

    // ───────────────────────── file transfer

    fn ft_text(m: &[u8], at: usize, len: usize) -> String {
        String::from_utf8_lossy(&m[at..at + len]).into_owned()
    }

    fn ft_fail(&mut self, kind: u8, reason: &str) -> std::io::Result<()> {
        let mut out = vec![kind, 0];
        out.u16(reason.len() as u16);
        out.extend_from_slice(reason.as_bytes());
        self.conn.send(&out)
    }

    fn ft_result(&mut self, ok: Result<(), String>) -> std::io::Result<()> {
        let msg = ok.as_ref().err().cloned().unwrap_or_default();
        let mut out = vec![S_FILE_ACTION_RESULT, ok.is_ok() as u8];
        out.u16(msg.len() as u16);
        out.extend_from_slice(msg.as_bytes());
        self.conn.send(&out)
    }

    fn transfer_event(&self, name: &str, upload: bool, done: u64, total: u64, finished: bool, error: &str) {
        self.shared.events.emit(Event::Transfer { client: self.id, name: name.to_string(), upload, done, total, finished, error: error.to_string() });
    }

    fn file_message(&mut self, m: &[u8]) -> std::io::Result<()> {
        let cfg = self.cfg();
        if !self.perms.file_transfer {
            return match m[0] {
                C_FILE_DOWNLOAD_REQUEST => self.ft_fail(S_FILE_DOWNLOAD_FAILED, "File transfer is not allowed"),
                C_FILE_UPLOAD_REQUEST => self.ft_fail(S_FILE_UPLOAD_CANCEL, "File transfer is not allowed"),
                C_FILE_LIST_REQUEST => {
                    let mut out = vec![S_FILE_LIST_DATA, 0x80];
                    out.u16(0);
                    out.u16(0);
                    out.u16(0);
                    self.conn.send(&out)
                }
                _ => Ok(()),
            };
        }
        match m[0] {
            C_FILE_LIST_REQUEST => {
                let flags = m[1];
                let path = Self::ft_text(m, 4, be16(&m[2..]) as usize);
                let result = self.ft.list(&path, flags & 0x10 != 0);
                let mut out = vec![S_FILE_LIST_DATA];
                match result {
                    Ok(entries) => {
                        let entries: Vec<_> = entries.into_iter().take(65535).collect();
                        let mut names = Vec::new();
                        for e in &entries {
                            names.extend_from_slice(e.name.as_bytes());
                            names.push(0);
                        }
                        out.push(flags & 0x10);
                        out.u16(entries.len() as u16);
                        out.u16(names.len().min(65535) as u16);
                        out.u16(names.len().min(65535) as u16);
                        for e in &entries {
                            out.u32(e.size.map(|s| s.min(0xffff_fffe) as u32).unwrap_or(0xffff_ffff));
                            out.u32(e.modified);
                        }
                        names.truncate(65535);
                        out.extend_from_slice(&names);
                    }
                    Err(_) => {
                        out.push(0x80);
                        out.u16(0);
                        out.u16(0);
                        out.u16(0);
                    }
                }
                self.conn.send(&out)
            }
            C_FILE_DOWNLOAD_REQUEST => {
                let path = Self::ft_text(m, 8, be16(&m[2..]) as usize);
                let position = be32(&m[4..]) as u64;
                if !cfg.file_download {
                    return self.ft_fail(S_FILE_DOWNLOAD_FAILED, "Downloading files is not allowed");
                }
                match self.ft.start_download(&path, position) {
                    Ok(()) => {
                        let d = self.ft.download.as_ref().unwrap();
                        let (name, total) = (d.name.clone(), d.total);
                        self.set_info(|i| i.transfer = format!("↓ {name}"));
                        self.shared.events.info("log.download", json!({ "address": self.conn.peer.to_string(), "file": path }), format!("{} downloads {path}", self.conn.peer));
                        self.transfer_event(&name, false, position, total, false, "");
                        Ok(())
                    }
                    Err(e) => self.ft_fail(S_FILE_DOWNLOAD_FAILED, &e),
                }
            }
            C_FILE_UPLOAD_REQUEST => {
                let path = Self::ft_text(m, 8, be16(&m[2..]) as usize);
                let position = be32(&m[4..]) as u64;
                if !cfg.file_upload {
                    return self.ft_fail(S_FILE_UPLOAD_CANCEL, "Uploading files is not allowed");
                }
                match self.ft.start_upload(&path, position) {
                    Ok(()) => {
                        self.set_info(|i| i.transfer = format!("↑ {path}"));
                        self.shared.events.info("log.upload", json!({ "address": self.conn.peer.to_string(), "file": path }), format!("{} uploads {path}", self.conn.peer));
                        Ok(())
                    }
                    Err(e) => self.ft_fail(S_FILE_UPLOAD_CANCEL, &e),
                }
            }
            C_FILE_UPLOAD_DATA => {
                let level = m[1];
                let real = be16(&m[2..]) as usize;
                let comp = be16(&m[4..]) as usize;
                if real == 0 && comp == 0 {
                    let mtime = be32(&m[6..]);
                    if let Some(u) = self.ft.finish_upload(mtime) {
                        self.set_info(|i| i.transfer.clear());
                        self.transfer_event(&u.name, true, u.done, u.done, true, "");
                    }
                    return Ok(());
                }
                let data = &m[6..6 + comp];
                let plain = if level > 0 && comp != real {
                    let mut out = Vec::with_capacity(real);
                    flate2::read::ZlibDecoder::new(data).take(real as u64).read_to_end(&mut out)?;
                    out
                } else {
                    data.to_vec()
                };
                if let Err(e) = self.ft.write_chunk(&plain) {
                    self.ft.abort_upload();
                    return self.ft_fail(S_FILE_UPLOAD_CANCEL, &e);
                }
                if let Some(u) = &self.ft.upload {
                    let (name, done) = (u.name.clone(), u.done);
                    self.transfer_event(&name, true, done, 0, false, "");
                }
                Ok(())
            }
            C_FILE_DOWNLOAD_CANCEL => {
                if let Some(d) = self.ft.download.take() {
                    self.transfer_event(&d.name, false, d.done, d.total, true, "cancelled");
                }
                self.set_info(|i| i.transfer.clear());
                Ok(())
            }
            C_FILE_UPLOAD_FAILED => {
                let name = self.ft.upload.as_ref().map(|u| u.name.clone()).unwrap_or_default();
                self.ft.abort_upload();
                self.set_info(|i| i.transfer.clear());
                self.transfer_event(&name, true, 0, 0, true, "failed");
                Ok(())
            }
            C_FILE_CREATE_DIR => {
                let path = Self::ft_text(m, 4, be16(&m[2..]) as usize);
                let r = if cfg.file_upload { self.ft.create_dir(&path) } else { Err("Changing files is not allowed".into()) };
                self.ft_result(r)
            }
            C_FILE_RENAME => {
                let a = be16(&m[2..]) as usize;
                let b = be16(&m[4..]) as usize;
                let from = Self::ft_text(m, 8, a);
                let to = Self::ft_text(m, 8 + a, b);
                let r = if cfg.file_upload { self.ft.rename(&from, &to) } else { Err("Changing files is not allowed".into()) };
                self.ft_result(r)
            }
            C_FILE_DELETE => {
                let path = Self::ft_text(m, 4, be16(&m[2..]) as usize);
                let r = if cfg.file_upload { self.ft.delete(&path) } else { Err("Changing files is not allowed".into()) };
                if r.is_ok() {
                    self.shared.events.info("log.delete", json!({ "address": self.conn.peer.to_string(), "file": path }), format!("{} deleted {path}", self.conn.peer));
                }
                self.ft_result(r)
            }
            _ => Ok(()),
        }
    }

    /// Sends a few pieces of a running download each turn, so the screen keeps updating.
    fn pump_download(&mut self) -> Result<(), String> {
        if self.ft.download.is_none() {
            return Ok(());
        }
        for _ in 0..8 {
            let chunk = match self.ft.next_chunk() {
                Ok(c) => c,
                Err(e) => {
                    self.ft.download = None;
                    return self.ft_fail(S_FILE_DOWNLOAD_FAILED, &e).map_err(|e| e.to_string());
                }
            };
            let mut out = vec![S_FILE_DOWNLOAD_DATA, 0];
            if chunk.is_empty() {
                let mtime = self.ft.download_mtime();
                out.u16(0);
                out.u16(0);
                out.u32(mtime);
                self.conn.send(&out).map_err(|e| e.to_string())?;
                if let Some(d) = self.ft.download.take() {
                    self.transfer_event(&d.name, false, d.done, d.total, true, "");
                }
                self.set_info(|i| i.transfer.clear());
                return Ok(());
            }
            out.u16(chunk.len() as u16);
            out.u16(chunk.len() as u16);
            out.extend_from_slice(&chunk);
            self.conn.send(&out).map_err(|e| e.to_string())?;
        }
        if let Some(d) = &self.ft.download {
            if d.done % (256 * 1024) < (8 * crate::filexfer::CHUNK) as u64 {
                let (name, done, total) = (d.name.clone(), d.done, d.total);
                self.transfer_event(&name, false, done, total, false, "");
            }
        }
        Ok(())
    }

    // ───────────────────────── screen updates

    fn send_desktop_size_reply(&mut self, reason: u16, status: u16) -> std::io::Result<()> {
        let mut out = vec![S_FB_UPDATE, 0];
        out.u16(1);
        self.ext_size_rect(&mut out, reason, status);
        self.conn.send(&out)
    }

    fn ext_size_rect(&self, out: &mut Vec<u8>, reason: u16, status: u16) {
        out.rect_header(Rect::new(reason, status, self.fb_w, self.fb_h), ENC_EXT_DESKTOP_SIZE);
        out.extend_from_slice(&[1, 0, 0, 0]);
        out.u32(0);
        out.u16(0);
        out.u16(0);
        out.u16(self.fb_w);
        out.u16(self.fb_h);
        out.u32(0);
    }

    fn update(&mut self, cfg: &Config) -> Result<(), String> {
        let io = |e: std::io::Error| e.to_string();
        // The display setting changed: pick up the new screen.
        if self.shared.hub_generation.load(Ordering::Relaxed) != self.hub_generation {
            self.hub = Some(self.shared.hub(self.origin.part));
            self.hub_generation = self.shared.hub_generation.load(Ordering::Relaxed);
            self.last_frame = None;
        }
        let Some(hub) = self.hub.clone() else { return Ok(()) };
        let Some(captured) = hub.frame(Duration::from_millis(cfg.poll_ms as u64)) else { return Ok(()) };
        let mut rects_out = Vec::new();
        let mut count: u32 = 0;
        if self.send_colour_map {
            self.send_colour_map = false;
            self.conn.send(&colour_map_entries()).map_err(io)?;
        }

        // A new screen size.
        let (w, h) = (captured.width.min(65535) as u16, captured.height.min(65535) as u16);
        let mut resized = false;
        if (w, h) != (self.fb_w, self.fb_h) && (self.desktop_size || self.ext_desktop_size) {
            self.fb_w = w;
            self.fb_h = h;
            self.last_frame = None;
            resized = true;
            if self.ext_desktop_size {
                self.ext_size_rect(&mut rects_out, 0, 0);
            } else {
                rects_out.rect_header(Rect::new(0, 0, w, h), ENC_DESKTOP_SIZE);
            }
            count += 1;
            self.send_ext_size = None;
            self.set_info(|i| {
                i.width = w as u32;
                i.height = h as u32;
            });
        }
        if let Some((reason, status)) = self.send_ext_size.take() {
            self.ext_size_rect(&mut rects_out, reason, status);
            count += 1;
        }
        if self.send_qemu_ack {
            self.send_qemu_ack = false;
            rects_out.rect_header(Rect::new(0, 0, 0, 0), ENC_QEMU_EXT_KEY);
            count += 1;
        }
        if self.send_myvnc_ext {
            self.send_myvnc_ext = false;
            let cfg = self.cfg();
            let files = self.perms.file_transfer && cfg.file_transfer;
            let flags = files as u16 | ((files && cfg.file_upload) as u16) << 1 | ((self.perms.chat && cfg.chat) as u16) << 2;
            rects_out.rect_header(Rect::new(flags, 0, 0, 0), ENC_MYVNC_EXT);
            count += 1;
        }

        // The picture as the viewer gets it: its size, with the pointer drawn in when it cannot draw one.
        let mut frame = if (captured.width, captured.height) == (self.fb_w as u32, self.fb_h as u32) {
            (*captured).clone()
        } else {
            let mut f = Frame::new(self.fb_w as u32, self.fb_h as u32);
            let r = Rect::new(0, 0, self.fb_w.min(w), self.fb_h.min(h));
            for y in 0..r.h as u32 {
                let src = captured.row(0, y, r.w as u32);
                let start = y as usize * f.stride();
                f.data[start..start + src.len()].copy_from_slice(src);
            }
            f
        };

        // The pointer: its shape, and where the local user moved it.
        let test = hub.test;
        if let Some((cid, shape)) = platform::cursor_shape(test, self.cursor_id) {
            self.cursor_id = cid;
            self.cursor_shape = Some(shape);
            self.cursor_sent = false;
        }
        let pos = platform::cursor_position(test).map(|(x, y)| hub.from_desktop(x, y));
        let wants_cursor = self.rich_cursor || self.x_cursor;
        if wants_cursor && !self.cursor_sent {
            if let Some(shape) = &self.cursor_shape {
                if self.rich_cursor {
                    shape.rich(&self.tr, &mut rects_out);
                } else {
                    shape.xcursor(&mut rects_out);
                }
                count += 1;
                self.cursor_sent = true;
            }
        }
        if !wants_cursor && cfg.draw_cursor {
            if let (Some(shape), Some((px, py))) = (&self.cursor_shape, pos) {
                shape.draw(&mut frame, px, py);
            }
        }
        if self.pointer_pos {
            if let Some((px, py)) = pos {
                // Only when the local user moved it, not when this viewer did.
                if (px, py) != self.last_pointer && self.remote_pointer_at.elapsed() > Duration::from_millis(300) && px >= 0 && py >= 0 && px < self.fb_w as i32 && py < self.fb_h as i32 {
                    rects_out.rect_header(Rect::new(px as u16, py as u16, 0, 0), ENC_POINTER_POS);
                    count += 1;
                    self.last_pointer = (px, py);
                }
            }
        }

        let request = self.pending.unwrap_or(Request { region: self.continuous.unwrap_or_default(), incremental: true });
        let mut region = request.region;
        if let Some(c) = self.continuous {
            region = region.union(&c);
        }
        if resized {
            region = frame.bounds();
        }
        let region = region.intersect(&frame.bounds());
        let changed = match (&self.last_frame, request.incremental && !resized) {
            (Some(last), true) => changed_rects(last, &frame, region, 32),
            _ => {
                if region.is_empty() {
                    Vec::new()
                } else {
                    vec![region]
                }
            }
        };
        if changed.is_empty() && count == 0 {
            // Nothing new: an incremental request waits (the viewer is not answered).
            if !request.incremental && self.pending.is_some() {
                self.pending = None;
                let mut out = vec![S_FB_UPDATE, 0];
                out.u16(0);
                self.conn.send(&out).map_err(io)?;
            }
            return Ok(());
        }
        for r in &changed {
            count += encode::encode(self.preferred, &frame, *r, &self.tr, &mut self.enc, &mut rects_out);
        }
        let mut out = Vec::with_capacity(rects_out.len() + 16);
        out.push(S_FB_UPDATE);
        out.push(0);
        if count > 65534 {
            out.u16(0xffff);
            out.extend_from_slice(&rects_out);
            out.rect_header(Rect::default(), ENC_LAST_RECT);
        } else {
            out.u16(count as u16);
            out.extend_from_slice(&rects_out);
        }
        self.conn.send(&out).map_err(io)?;
        if !changed.is_empty() || self.last_frame.is_none() {
            self.last_frame = Some(frame);
        }
        self.pending = None;
        self.last_update = Instant::now();
        self.updates += 1;
        if !changed.is_empty() {
            self.frames.push(Instant::now());
        }
        Ok(())
    }
}
