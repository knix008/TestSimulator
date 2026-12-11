//! One connection to a server: its thread reads the server's messages and keeps the screen; the
//! window's thread sends keys, pointer, clipboard, chat and file requests through the outbox.

use crate::decode::{CursorShape, Decoders, Outcome, Screen};
use crate::files::{Entry, FileState, Files};
use crate::framebuffer::Framebuffer;
use crate::handshake::{self, Ask, Failure};
use crate::knownhosts::{Check, KnownHosts};
use crate::options::Options;
use crate::pixels::{ColorLevel, Pixels};
use crate::proto::*;
use crate::transport::{set_polling, Outbox, Stream, Tcp, Wire};
use crate::util::now_ms;
use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{self, BufReader, Read};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Our own extension: the server says it takes file transfer and chat messages outside Tight
/// security. Its answer rectangle carries what is allowed in x (1 files, 2 changes, 4 chat).
pub const ENC_MYVNC_EXT: i32 = 0x4D59_5645;

const EXT_CLIP_TEXT: u32 = 1;
const EXT_CLIP_CAPS: u32 = 1 << 24;
const EXT_CLIP_REQUEST: u32 = 1 << 25;
const EXT_CLIP_PEEK: u32 = 1 << 26;
const EXT_CLIP_NOTIFY: u32 = 1 << 27;
const EXT_CLIP_PROVIDE: u32 = 1 << 28;
const FENCE_REQUEST: u32 = 1 << 31;
const CLIP_MAX: usize = 16 * 1024 * 1024;

/// What the session tells the window.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "type")]
pub enum Event {
    /// connecting, securing, authenticating, connected
    Stage { stage: String },
    Connected { info: Value },
    Resize { width: u16, height: u16 },
    /// Something on the screen changed: take it with `take_update`.
    Update,
    Cursor { width: u16, height: u16, hot_x: u16, hot_y: u16, rgba: String },
    PointerPos { x: u16, y: u16 },
    Bell,
    Clipboard { text: String },
    Name { name: String },
    Chat { text: String, incoming: bool, at: u64 },
    ChatState { open: bool },
    /// The server took or refused a screen size this viewer asked for.
    ResizeResult { ok: bool, status: u16 },
    Transfer { id: u32, name: String, upload: bool, done: u64, total: u64, finished: bool, error: String },
    Log { level: String, key: String, text: String },
    Closed { code: String, detail: String },
}

/// What the session asks of the window (and hears back).
pub trait Host: Send + Sync + 'static {
    fn event(&self, session: u32, event: Event);
    /// Blocks until the person answers. None = cancelled.
    fn credentials(&self, session: u32, need_user: bool) -> Option<(String, String)>;
    /// Blocks until the person decides whether to trust this server identity.
    fn identity(&self, session: u32, kind: &str, fingerprint: &str, check: &Check) -> bool;
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub host: String,
    pub port: u16,
    pub name: String,
    pub protocol: String,
    pub security: String,
    pub encrypted: bool,
    pub width: u16,
    pub height: u16,
    pub server_format: String,
    pub format: String,
    pub files: bool,
    pub file_changes: bool,
    pub chat: bool,
    pub ext_clipboard: bool,
    pub qemu_keys: bool,
    pub ext_desktop_size: bool,
    pub continuous: bool,
    pub fence: bool,
    pub screens: Vec<Screen>,
    pub reverse: bool,
    pub connected_at: u64,
}

pub struct Session {
    pub id: u32,
    host: Arc<dyn Host>,
    opts: Mutex<Options>,
    pub outbox: Arc<Outbox>,
    fb: Arc<Mutex<Framebuffer>>,
    info: Mutex<Info>,
    notified: AtomicBool,
    closed: AtomicBool,
    user_closed: AtomicBool,
    tcp: Mutex<Option<Tcp>>,
    known: Arc<KnownHosts>,
    pub files: Files,
    stats: Mutex<Stats>,
    bytes_in: Mutex<Option<Arc<AtomicU64>>>,
    chat_open: AtomicBool,
    buttons: Mutex<(u16, u16, u8)>,
    cursor: Mutex<Option<CursorShape>>,
    /// Keys held down here (keysym), let go when the window loses the keyboard or the session ends.
    held: Mutex<Vec<u32>>,
}

#[derive(Default)]
struct Stats {
    updates: u64,
    rects: u64,
    frames_window: Vec<Instant>,
    counts: std::collections::BTreeMap<i32, u64>,
    last_encoding: i32,
    last_update_ms: f64,
    auto: crate::autoquality::AutoQuality,
}

struct Asker<'a> {
    s: &'a Session,
}

impl Ask for Asker<'_> {
    fn credentials(&self, need_user: bool, _need_password: bool) -> Option<(String, String)> {
        self.s.host.credentials(self.s.id, need_user)
    }
    fn identity(&self, kind: &str, fingerprint: &str, check: &Check) -> bool {
        self.s.host.identity(self.s.id, kind, fingerprint, check)
    }
    fn known(&self, kind: &str, fingerprint: &str) -> Check {
        let o = self.s.opts.lock().unwrap();
        self.s.known.check(&o.host, o.port, kind, fingerprint)
    }
    fn remember(&self, kind: &str, fingerprint: &str) {
        let o = self.s.opts.lock().unwrap().clone();
        self.s.known.remember(&o.host, o.port, kind, fingerprint);
    }
    fn stage(&self, stage: &str) {
        self.s.host.event(self.s.id, Event::Stage { stage: stage.into() });
    }
}

fn format_text(pf: &PixelFormat) -> String {
    if !pf.true_color {
        return format!("{} bpp, colour map", pf.bpp);
    }
    format!("{} bpp, depth {}, {} endian, RGB max {}/{}/{}", pf.bpp, pf.depth, if pf.big_endian { "big" } else { "little" }, pf.red_max, pf.green_max, pf.blue_max)
}

impl Session {
    fn new(id: u32, opts: Options, host: Arc<dyn Host>, known: Arc<KnownHosts>, reverse: bool) -> Arc<Session> {
        let info = Info { host: opts.host.clone(), port: opts.port, reverse, ..Default::default() };
        Arc::new(Session {
            id,
            host,
            opts: Mutex::new(opts),
            outbox: Outbox::new(),
            fb: Arc::new(Mutex::new(Framebuffer::new(0, 0))),
            info: Mutex::new(info),
            notified: AtomicBool::new(false),
            closed: AtomicBool::new(false),
            user_closed: AtomicBool::new(false),
            tcp: Mutex::new(None),
            known,
            files: Files::default(),
            stats: Mutex::new(Stats::default()),
            bytes_in: Mutex::new(None),
            chat_open: AtomicBool::new(false),
            buttons: Mutex::new((0, 0, 0)),
            cursor: Mutex::new(None),
            held: Mutex::new(Vec::new()),
        })
    }

    /// Connects to `opts.host:opts.port` (through the repeater when one is set) on a new thread.
    pub fn connect(id: u32, opts: Options, host: Arc<dyn Host>, known: Arc<KnownHosts>) -> Arc<Session> {
        let s = Session::new(id, opts, host, known, false);
        let me = s.clone();
        std::thread::Builder::new().name(format!("vnc-session-{id}")).spawn(move || me.run(None)).expect("thread");
        s
    }

    /// A server that connected to this viewer (listening mode).
    pub fn accept(id: u32, tcp: TcpStream, mut opts: Options, host: Arc<dyn Host>, known: Arc<KnownHosts>) -> Arc<Session> {
        if let Ok(peer) = tcp.peer_addr() {
            opts.host = peer.ip().to_string();
            opts.port = peer.port();
        }
        let s = Session::new(id, opts, host, known, true);
        let me = s.clone();
        std::thread::Builder::new().name(format!("vnc-session-{id}")).spawn(move || me.run(Some(tcp))).expect("thread");
        s
    }

    pub fn options(&self) -> Options {
        self.opts.lock().unwrap().clone()
    }

    fn emit(&self, e: Event) {
        self.host.event(self.id, e);
    }

    fn log(&self, level: &str, key: &str, text: impl Into<String>) {
        self.emit(Event::Log { level: level.into(), key: key.into(), text: text.into() });
    }

    fn dial(&self) -> Result<TcpStream, Failure> {
        let o = self.options();
        let (host, port, via_repeater) = if o.repeater.trim().is_empty() {
            (o.host.clone(), o.port, false)
        } else {
            let (h, p) = crate::options::parse_address(&o.repeater, 5901).ok_or_else(|| Failure::new("address", o.repeater.clone()))?;
            (h, p, true)
        };
        let addrs: Vec<_> = (host.as_str(), port).to_socket_addrs().map_err(|e| Failure::new("resolve", e.to_string()))?.collect();
        if addrs.is_empty() {
            return Err(Failure::new("resolve", host));
        }
        let timeout = Duration::from_secs(o.timeout.clamp(3, 120) as u64);
        let mut last = String::new();
        for a in addrs {
            match TcpStream::connect_timeout(&a, timeout) {
                Ok(t) => {
                    let _ = t.set_nodelay(true);
                    if via_repeater {
                        // The repeater wants 250 bytes: "ID:1234" or the server's "host:port".
                        let id = if o.repeater_id.trim().is_empty() { format!("{}:{}", o.host, o.port) } else { o.repeater_id.trim().to_string() };
                        let mut msg = id.into_bytes();
                        msg.resize(250, 0);
                        use std::io::Write;
                        (&t).write_all(&msg).map_err(|e| Failure::new("connect", e.to_string()))?;
                    }
                    return Ok(t);
                }
                Err(e) => last = e.to_string(),
            }
        }
        Err(Failure::new("connect", last))
    }

    fn run(self: Arc<Self>, accepted: Option<TcpStream>) {
        let result = self.clone().run_inner(accepted);
        self.closed.store(true, Ordering::Relaxed);
        self.outbox.close();
        self.files.fail_all("closed");
        let (code, detail) = match result {
            Ok(()) => ("closedByUser".to_string(), String::new()),
            Err(_) if self.user_closed.load(Ordering::Relaxed) => ("closedByUser".to_string(), String::new()),
            Err(f) => (f.code.to_string(), f.detail),
        };
        self.emit(Event::Closed { code, detail });
    }

    fn run_inner(self: Arc<Self>, accepted: Option<TcpStream>) -> Result<(), Failure> {
        self.emit(Event::Stage { stage: "connecting".into() });
        let tcp = match accepted {
            Some(t) => t,
            None => self.dial()?,
        };
        let tcp = Tcp(Arc::new(tcp));
        *self.tcp.lock().unwrap() = Some(tcp.clone());
        if self.user_closed.load(Ordering::Relaxed) {
            return Ok(());
        }
        let opts = self.options();
        let stream: Box<dyn Stream> = Box::new(tcp.clone());
        let (stream, init) = handshake::run(stream, &tcp.0, &opts, &Asker { s: &self })?;
        set_polling(&tcp.0);

        let mut wire = Wire::new(stream, self.outbox.clone());
        *self.bytes_in.lock().unwrap() = Some(wire.bytes_in.clone());
        let received = wire.bytes_in.clone();
        let tight_files = init.tight_server_msgs.contains(&(S_FILE_LIST_DATA as i32)) && init.tight_client_msgs.contains(&(C_FILE_LIST_REQUEST as i32));
        let tight_changes = init.tight_client_msgs.contains(&(C_FILE_CREATE_DIR as i32));
        {
            let mut i = self.info.lock().unwrap();
            i.name = init.name.clone();
            i.protocol = format!("3.{}", init.minor);
            i.security = init.security.clone();
            i.encrypted = init.encrypted;
            i.width = init.width;
            i.height = init.height;
            i.server_format = format_text(&init.format);
            i.files = tight_files;
            i.file_changes = tight_files && tight_changes;
            i.chat = init.tight;
            i.connected_at = now_ms();
        }
        self.fb.lock().unwrap().resize(init.width, init.height);
        let pf = opts.color.format();
        let mut px = Pixels::new(pf);
        self.info.lock().unwrap().format = format_text(&pf);
        let mut out = vec![C_SET_PIXEL_FORMAT, 0, 0, 0];
        pf.write(&mut out);
        self.outbox.send(&out);
        self.send_encodings(&opts);
        self.request(false);
        self.emit(Event::Resize { width: init.width, height: init.height });
        self.emit(Event::Connected { info: self.info_json() });
        self.log("info", "log.connected", format!("{} ({}, {})", init.name, init.security, self.info.lock().unwrap().protocol));

        let mut rd = BufReader::with_capacity(256 * 1024, wire.by_ref());
        let mut dec = Decoders::default();
        let mut continuous = false;
        let mut cu_supported = false;
        loop {
            let t = read_u8(&mut rd)?;
            match t {
                S_FB_UPDATE => {
                    let started = Instant::now();
                    let bytes_before = received.load(Ordering::Relaxed);
                    let head = read_vec(&mut rd, 3)?;
                    let n = be16(&head[1..]);
                    let mut i = 0u32;
                    while n == 0xffff || i < n as u32 {
                        i += 1;
                        let h = read_vec(&mut rd, 12)?;
                        let r = Rect::new(be16(&h), be16(&h[2..]), be16(&h[4..]), be16(&h[6..]));
                        let enc = be32(&h[8..]) as i32;
                        if enc == ENC_MYVNC_EXT {
                            let mut info = self.info.lock().unwrap();
                            info.files = r.x & 1 != 0;
                            info.file_changes = r.x & 3 == 3;
                            info.chat = r.x & 4 != 0;
                            drop(info);
                            self.emit(Event::Connected { info: self.info_json() });
                            continue;
                        }
                        match dec.rect(&mut rd, enc, r, &px, &self.fb)? {
                            Outcome::Pixels | Outcome::Ignored => {}
                            Outcome::LastRect => break,
                            Outcome::Resize { width, height } => self.resized(width, height, &mut continuous),
                            Outcome::ExtResize { width, height, reason, status, screens } => {
                                if reason == 1 {
                                    self.emit(Event::ResizeResult { ok: status == 0, status });
                                }
                                self.info.lock().unwrap().ext_desktop_size = true;
                                self.info.lock().unwrap().screens = screens;
                                if status == 0 {
                                    self.resized(width, height, &mut continuous);
                                }
                            }
                            Outcome::Cursor(c) => {
                                let rgba = base64::engine::general_purpose::STANDARD.encode(&c.rgba);
                                self.emit(Event::Cursor { width: c.width, height: c.height, hot_x: c.hot_x, hot_y: c.hot_y, rgba });
                                *self.cursor.lock().unwrap() = Some(c);
                            }
                            Outcome::PointerPos { x, y } => self.emit(Event::PointerPos { x, y }),
                            Outcome::Name(name) => {
                                self.info.lock().unwrap().name = name.clone();
                                self.emit(Event::Name { name });
                            }
                            Outcome::QemuKeys => self.info.lock().unwrap().qemu_keys = true,
                        }
                    }
                    {
                        let mut st = self.stats.lock().unwrap();
                        st.updates += 1;
                        st.rects += i as u64;
                        let now = Instant::now();
                        st.frames_window.push(now);
                        st.frames_window.retain(|t| now.duration_since(*t) < Duration::from_secs(2));
                        st.counts = dec.counts.clone();
                        st.last_encoding = dec.last_encoding;
                        st.last_update_ms = started.elapsed().as_secs_f64() * 1000.0;
                    }
                    if self.options().auto_quality {
                        let bytes = received.load(Ordering::Relaxed).saturating_sub(bytes_before);
                        let level = self.stats.lock().unwrap().auto.sample(bytes, started.elapsed(), Instant::now());
                        if let Some((quality, compress)) = level {
                            self.apply_auto_quality(quality, compress);
                        }
                    }
                    self.notify_update();
                    if !continuous {
                        self.request(true);
                    }
                }
                S_SET_COLOUR_MAP => {
                    let head = read_vec(&mut rd, 5)?;
                    let first = be16(&head[1..]) as usize;
                    let n = be16(&head[3..]) as usize;
                    let data = read_vec(&mut rd, n * 6)?;
                    let colours: Vec<[u16; 3]> = data.chunks_exact(6).map(|c| [be16(c), be16(&c[2..]), be16(&c[4..])]).collect();
                    px.set_colours(first, &colours);
                }
                S_BELL => self.emit(Event::Bell),
                S_SERVER_CUT_TEXT => {
                    let head = read_vec(&mut rd, 7)?;
                    let n = be32(&head[3..]) as i32;
                    let len = n.unsigned_abs() as usize;
                    if len > CLIP_MAX {
                        return Err(Failure::new("protocol", "clipboard text too long"));
                    }
                    let body = read_vec(&mut rd, len)?;
                    if n < 0 {
                        self.server_ext_clipboard(&body);
                    } else if self.options().clipboard {
                        self.emit(Event::Clipboard { text: latin1_to_string(&body).replace("\r\n", "\n") });
                    }
                }
                S_TEXT_CHAT => {
                    let head = read_vec(&mut rd, 7)?;
                    let n = be32(&head[3..]);
                    match n {
                        0xffff_ffff => {
                            self.chat_open.store(true, Ordering::Relaxed);
                            self.info.lock().unwrap().chat = true;
                            self.emit(Event::ChatState { open: true });
                        }
                        0xffff_fffe | 0xffff_fffd => {
                            self.chat_open.store(false, Ordering::Relaxed);
                            self.emit(Event::ChatState { open: false });
                        }
                        n if n as usize > 65536 => return Err(Failure::new("protocol", "chat message too long")),
                        n => {
                            let text = String::from_utf8_lossy(&read_vec(&mut rd, n as usize)?).trim_end_matches('\0').to_string();
                            self.emit(Event::Chat { text, incoming: true, at: now_ms() });
                        }
                    }
                }
                S_FILE_LIST_DATA | S_FILE_DOWNLOAD_DATA | S_FILE_UPLOAD_CANCEL | S_FILE_DOWNLOAD_FAILED | S_FILE_ACTION_RESULT => {
                    self.file_message(t, &mut rd)?;
                }
                S_END_OF_CONTINUOUS_UPDATES => {
                    let first = !cu_supported;
                    cu_supported = true;
                    self.info.lock().unwrap().continuous = true;
                    if first && self.options().continuous {
                        continuous = true;
                        self.enable_continuous(true);
                    } else {
                        continuous = false;
                        self.request(true);
                    }
                }
                S_FENCE => {
                    let head = read_vec(&mut rd, 8)?;
                    let flags = be32(&head[3..]);
                    let len = head[7] as usize;
                    let payload = read_vec(&mut rd, len.min(64))?;
                    self.info.lock().unwrap().fence = true;
                    if flags & FENCE_REQUEST != 0 {
                        let mut out = vec![C_FENCE, 0, 0, 0];
                        out.u32(flags & 0b111);
                        out.push(payload.len() as u8);
                        out.extend_from_slice(&payload);
                        self.outbox.send(&out);
                    }
                }
                other => return Err(Failure::new("protocol", format!("unknown message {other} from the server"))),
            }
        }
    }

    fn resized(&self, width: u16, height: u16, continuous: &mut bool) {
        {
            let mut fb = self.fb.lock().unwrap();
            if (fb.width, fb.height) == (width, height) {
                return;
            }
            fb.resize(width, height);
        }
        {
            let mut i = self.info.lock().unwrap();
            i.width = width;
            i.height = height;
        }
        self.emit(Event::Resize { width, height });
        self.log("info", "log.resized", format!("{width}×{height}"));
        if *continuous {
            self.enable_continuous(true);
        }
    }

    fn notify_update(&self) {
        if !self.notified.swap(true, Ordering::AcqRel) {
            self.emit(Event::Update);
        }
    }

    fn enable_continuous(&self, on: bool) {
        let (w, h) = {
            let fb = self.fb.lock().unwrap();
            (fb.width, fb.height)
        };
        let mut out = vec![C_ENABLE_CONTINUOUS_UPDATES, on as u8];
        out.u16(0);
        out.u16(0);
        out.u16(w);
        out.u16(h);
        self.outbox.send(&out);
    }

    fn request(&self, incremental: bool) {
        let (w, h) = {
            let fb = self.fb.lock().unwrap();
            (fb.width, fb.height)
        };
        let mut out = vec![C_FB_UPDATE_REQUEST, incremental as u8];
        out.u16(0);
        out.u16(0);
        out.u16(w);
        out.u16(h);
        self.outbox.send(&out);
    }

    fn send_encodings(&self, o: &Options) {
        let mut list: Vec<i32> = Vec::new();
        for name in &o.encodings {
            if let Some((code, _)) = ENCODINGS.iter().find(|(_, n)| n.eq_ignore_ascii_case(name)) {
                if *code != ENC_COPYRECT && !list.contains(code) {
                    list.push(*code);
                }
            }
        }
        if list.is_empty() {
            list.push(ENC_RAW);
        }
        // CopyRect first: it is the cheapest of all when it applies.
        list.insert(0, ENC_COPYRECT);
        if !list.contains(&ENC_RAW) {
            list.push(ENC_RAW);
        }
        if o.jpeg && o.color == ColorLevel::Full {
            list.push(ENC_QUALITY_LEVEL_0 + o.quality.min(9) as i32);
        }
        list.push(ENC_COMPRESS_LEVEL_0 + o.compress.min(9) as i32);
        if o.cursor_shape {
            list.extend([ENC_RICH_CURSOR, ENC_X_CURSOR, ENC_POINTER_POS]);
        }
        list.extend([ENC_DESKTOP_SIZE, ENC_EXT_DESKTOP_SIZE, ENC_DESKTOP_NAME, ENC_LAST_RECT, ENC_FENCE, ENC_MYVNC_EXT]);
        if o.continuous {
            list.push(ENC_CONTINUOUS_UPDATES);
        }
        if o.clipboard {
            list.push(ENC_EXT_CLIPBOARD);
        }
        if o.raw_keyboard {
            list.push(ENC_QEMU_EXT_KEY);
        }
        let mut out = vec![C_SET_ENCODINGS, 0];
        out.u16(list.len() as u16);
        for e in list {
            out.i32(e);
        }
        self.outbox.send(&out);
    }

    // ───────────────────────── what the window asks

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
    }

    pub fn close(&self) {
        self.user_closed.store(true, Ordering::Relaxed);
        self.release_keys();
        // Let the last messages (key releases) go out before the connection is cut.
        let until = Instant::now() + Duration::from_millis(300);
        while self.outbox.pending() > 0 && Instant::now() < until && !self.is_closed() {
            std::thread::sleep(Duration::from_millis(5));
        }
        self.outbox.close();
        if let Some(t) = self.tcp.lock().unwrap().as_ref() {
            let _ = t.0.shutdown(std::net::Shutdown::Both);
        }
    }

    pub fn info_json(&self) -> Value {
        let info = self.info.lock().unwrap().clone();
        let mut v = serde_json::to_value(&info).unwrap_or(Value::Null);
        let o = self.options();
        v["viewOnly"] = json!(o.view_only);
        v["id"] = json!(self.id);
        v
    }

    pub fn stats_json(&self) -> Value {
        let st = self.stats.lock().unwrap();
        let fps = st.frames_window.len() as f64 / 2.0;
        let counts: serde_json::Map<String, Value> = st.counts.iter().map(|(k, v)| (encoding_name(*k), json!(v))).collect();
        let bytes_in = self.bytes_in.lock().unwrap().as_ref().map(|b| b.load(Ordering::Relaxed)).unwrap_or(0);
        json!({
            "updates": st.updates,
            "rects": st.rects,
            "fps": fps,
            "encoding": encoding_name(st.last_encoding),
            "counts": counts,
            "bytesIn": bytes_in,
            "bytesOut": self.outbox.bytes_out.load(Ordering::Relaxed),
            "decodeMs": st.last_update_ms,
            "autoRate": st.auto.rate(),
            "autoLevel": st.auto.level().map(|(q, c)| json!({ "quality": q, "compress": c })),
        })
    }

    /// Automatic quality chose another level: the server gets the new quality and zlib level.
    fn apply_auto_quality(&self, quality: u8, compress: u8) {
        let o = {
            let mut o = self.opts.lock().unwrap();
            if !o.auto_quality || (o.quality == quality && o.compress == compress) {
                return;
            }
            o.quality = quality;
            o.compress = compress;
            o.clone()
        };
        self.send_encodings(&o);
        self.log("info", "log.autoQuality", format!("quality {quality}, compression {compress}"));
    }

    /// The changed parts of the screen (see Framebuffer::take_update); empty when none.
    pub fn take_update(&self) -> Vec<u8> {
        self.notified.store(false, Ordering::Release);
        self.fb.lock().unwrap().take_update()
    }

    /// Draw everything again (a new window).
    pub fn redraw(&self) {
        self.fb.lock().unwrap().mark_all();
        self.notify_update();
    }

    /// A copy of the whole screen: width, height, RGBA.
    pub fn screen(&self) -> (u16, u16, Vec<u8>) {
        let fb = self.fb.lock().unwrap();
        (fb.width, fb.height, fb.data.clone())
    }

    pub fn info(&self) -> Info {
        self.info.lock().unwrap().clone()
    }

    pub fn size(&self) -> (u16, u16) {
        let fb = self.fb.lock().unwrap();
        (fb.width, fb.height)
    }

    pub fn cursor(&self) -> Option<CursorShape> {
        self.cursor.lock().unwrap().clone()
    }

    /// Asks for the whole screen again.
    pub fn refresh(&self) {
        self.request(false);
    }

    fn may_control(&self) -> bool {
        !self.options().view_only && !self.is_closed()
    }

    /// A key: its keysym, and its position (XT scan code) for servers that take positions.
    pub fn key(&self, keysym: u32, scancode: u32, down: bool) {
        if !self.may_control() {
            return;
        }
        {
            let mut held = self.held.lock().unwrap();
            if down {
                if !held.contains(&keysym) {
                    held.push(keysym);
                }
            } else {
                held.retain(|k| *k != keysym);
            }
        }
        self.send_key(keysym, scancode, down);
    }

    fn send_key(&self, keysym: u32, scancode: u32, down: bool) {
        let qemu = self.info.lock().unwrap().qemu_keys && self.options().raw_keyboard && scancode != 0;
        if qemu {
            let mut out = vec![C_QEMU, 0];
            out.u16(down as u16);
            out.u32(keysym);
            out.u32(scancode);
            self.outbox.send(&out);
        } else {
            let mut out = vec![C_KEY_EVENT, down as u8, 0, 0];
            out.u32(keysym);
            self.outbox.send(&out);
        }
    }

    /// Lets go of every key held (the window lost the keyboard).
    pub fn release_keys(&self) {
        let held: Vec<u32> = std::mem::take(&mut *self.held.lock().unwrap());
        for k in held.into_iter().rev() {
            self.send_key(k, 0, false);
        }
    }

    /// Presses the keys in order and lets go in reverse (Ctrl+Alt+Del and the like).
    pub fn send_keys(&self, keysyms: &[u32]) {
        if !self.may_control() {
            return;
        }
        for k in keysyms {
            self.send_key(*k, 0, true);
        }
        for k in keysyms.iter().rev() {
            self.send_key(*k, 0, false);
        }
    }

    /// The pointer at (x, y) with the buttons in `mask` (1 left, 2 middle, 4 right, 8/16 wheel up/down,
    /// 32/64 wheel left/right).
    pub fn pointer(&self, x: u16, y: u16, mask: u8) {
        if !self.may_control() {
            return;
        }
        *self.buttons.lock().unwrap() = (x, y, mask);
        let mut out = vec![C_POINTER_EVENT, mask];
        out.u16(x);
        out.u16(y);
        self.outbox.send(&out);
    }

    /// Wheel steps: each is a press and a release of the wheel button.
    pub fn wheel(&self, x: u16, y: u16, dx: i32, dy: i32) {
        let base = self.buttons.lock().unwrap().2 & 0x07;
        let step = |bit: u8, n: i32| {
            for _ in 0..n.unsigned_abs().min(20) {
                self.pointer(x, y, base | bit);
                self.pointer(x, y, base);
            }
        };
        if dy != 0 {
            step(if dy < 0 { 8 } else { 16 }, dy);
        }
        if dx != 0 {
            step(if dx < 0 { 32 } else { 64 }, dx);
        }
    }

    /// This computer's clipboard to the server.
    pub fn clipboard(&self, text: &str) {
        if !self.may_control() || !self.options().clipboard {
            return;
        }
        let text = text.replace("\r\n", "\n").replace('\n', "\r\n");
        if self.info.lock().unwrap().ext_clipboard {
            let mut plain = Vec::new();
            plain.extend_from_slice(&((text.len() + 1) as u32).to_be_bytes());
            plain.extend_from_slice(text.as_bytes());
            plain.push(0);
            let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            use std::io::Write;
            let _ = z.write_all(&plain);
            let packed = z.finish().unwrap_or_default();
            self.ext_clip(EXT_CLIP_PROVIDE | EXT_CLIP_TEXT, &packed);
        } else {
            let latin = string_to_latin1(&text.replace("\r\n", "\n"));
            let mut out = vec![C_CLIENT_CUT_TEXT, 0, 0, 0];
            out.u32(latin.len() as u32);
            out.extend_from_slice(&latin);
            self.outbox.send(&out);
        }
    }

    fn ext_clip(&self, flags: u32, rest: &[u8]) {
        let mut out = vec![C_CLIENT_CUT_TEXT, 0, 0, 0];
        out.i32(-((4 + rest.len()) as i32));
        out.u32(flags);
        out.extend_from_slice(rest);
        self.outbox.send(&out);
    }

    fn server_ext_clipboard(&self, body: &[u8]) {
        if body.len() < 4 {
            return;
        }
        let flags = be32(body);
        if flags & EXT_CLIP_CAPS != 0 {
            self.info.lock().unwrap().ext_clipboard = true;
            // Text only, up to 16 MiB; every action.
            self.ext_clip(EXT_CLIP_CAPS | EXT_CLIP_REQUEST | EXT_CLIP_PEEK | EXT_CLIP_NOTIFY | EXT_CLIP_PROVIDE | EXT_CLIP_TEXT, &(CLIP_MAX as u32).to_be_bytes());
        } else if flags & EXT_CLIP_NOTIFY != 0 {
            if flags & EXT_CLIP_TEXT != 0 && self.options().clipboard {
                self.ext_clip(EXT_CLIP_REQUEST | EXT_CLIP_TEXT, &[]);
            }
        } else if flags & EXT_CLIP_PROVIDE != 0 && flags & EXT_CLIP_TEXT != 0 {
            let mut plain = Vec::new();
            let mut z = flate2::read::ZlibDecoder::new(&body[4..]).take(CLIP_MAX as u64 + 8);
            if z.read_to_end(&mut plain).is_err() && plain.len() < 4 {
                return;
            }
            if plain.len() < 4 {
                return;
            }
            let n = (be32(&plain) as usize).min(plain.len() - 4);
            let text = String::from_utf8_lossy(&plain[4..4 + n]).trim_end_matches('\0').replace("\r\n", "\n");
            if self.options().clipboard {
                self.emit(Event::Clipboard { text });
            }
        }
    }

    pub fn chat(&self, text: &str) {
        if self.is_closed() {
            return;
        }
        if !self.chat_open.swap(true, Ordering::Relaxed) {
            let mut out = vec![C_TEXT_CHAT, 0, 0, 0];
            out.u32(0xffff_ffff);
            self.outbox.send(&out);
        }
        let mut out = vec![C_TEXT_CHAT, 0, 0, 0];
        out.u32(text.len() as u32);
        out.extend_from_slice(text.as_bytes());
        self.outbox.send(&out);
        self.emit(Event::Chat { text: text.into(), incoming: false, at: now_ms() });
    }

    pub fn chat_close(&self) {
        if self.chat_open.swap(false, Ordering::Relaxed) {
            let mut out = vec![C_TEXT_CHAT, 0, 0, 0];
            out.u32(0xffff_fffe);
            self.outbox.send(&out);
        }
    }

    /// New options during the session: encodings, quality, view-only, clipboard. The colour depth
    /// needs a new connection (the window reconnects for it).
    pub fn set_options(&self, mut o: Options) {
        let before = self.options();
        o.host = before.host.clone();
        o.port = before.port;
        o.color = before.color;
        if o.auto_quality {
            // The measured level stays until the next measurement changes it.
            o.quality = before.quality;
            o.compress = before.compress;
        }
        *self.opts.lock().unwrap() = o.clone();
        if o.encodings != before.encodings || o.jpeg != before.jpeg || o.quality != before.quality || o.compress != before.compress || o.cursor_shape != before.cursor_shape || o.clipboard != before.clipboard {
            self.send_encodings(&o);
            if o.cursor_shape != before.cursor_shape {
                self.refresh();
            }
        }
        if o.view_only && !before.view_only {
            self.release_keys();
        }
    }

    /// Asks the server to change its screen size (ExtendedDesktopSize).
    pub fn resize_remote(&self, width: u16, height: u16) -> bool {
        let screens = self.info.lock().unwrap().screens.clone();
        if !self.info.lock().unwrap().ext_desktop_size || width == 0 || height == 0 {
            return false;
        }
        let id = screens.first().map(|s| s.id).unwrap_or(0);
        let mut out = vec![C_SET_DESKTOP_SIZE, 0];
        out.u16(width);
        out.u16(height);
        out.push(1);
        out.push(0);
        out.u32(id);
        out.u16(0);
        out.u16(0);
        out.u16(width);
        out.u16(height);
        out.u32(0);
        self.outbox.send(&out);
        true
    }

    /// The whole screen as PNG.
    pub fn screenshot_png(&self) -> Vec<u8> {
        let fb = self.fb.lock().unwrap();
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, fb.width as u32, fb.height as u32);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            if let Ok(mut w) = enc.write_header() {
                let _ = w.write_image_data(&fb.data);
            }
        }
        out
    }

    /// A small JPEG of the screen (the address book keeps one per server).
    pub fn thumbnail_jpeg(&self, max_w: u16) -> Option<Vec<u8>> {
        let (w, h, rgb) = self.fb.lock().unwrap().thumbnail(max_w);
        if w == 0 {
            return None;
        }
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, 70).encode(&rgb, w, h, jpeg_encoder::ColorType::Rgb).ok()?;
        Some(out)
    }

    // ───────────────────────── file transfer

    fn file_message(&self, t: u8, rd: &mut impl Read) -> Result<(), Failure> {
        match t {
            S_FILE_LIST_DATA => {
                let head = read_vec(rd, 7)?;
                let flags = head[0];
                let count = be16(&head[1..]) as usize;
                let names_len = be16(&head[3..]) as usize;
                let info = read_vec(rd, count * 8)?;
                let names = read_vec(rd, names_len)?;
                let names: Vec<String> = names.split(|b| *b == 0).map(|n| String::from_utf8_lossy(n).into_owned()).collect();
                let result = if flags & 0x80 != 0 {
                    Err("listFailed".to_string())
                } else {
                    Ok((0..count)
                        .map(|i| {
                            let size = be32(&info[i * 8..]);
                            Entry { name: names.get(i).cloned().unwrap_or_default(), folder: size == 0xffff_ffff, size: if size == 0xffff_ffff { 0 } else { size as u64 }, modified: be32(&info[i * 8 + 4..]) as u64 }
                        })
                        .collect())
                };
                self.files.list_done(result);
            }
            S_FILE_DOWNLOAD_DATA => {
                let head = read_vec(rd, 5)?;
                let level = head[0];
                let real = be16(&head[1..]) as usize;
                let comp = be16(&head[3..]) as usize;
                if real == 0 && comp == 0 {
                    let mtime = be32(&read_vec(rd, 4)?);
                    self.files.download_end(mtime);
                    return Ok(());
                }
                let data = read_vec(rd, comp)?;
                let plain = if level > 0 && comp != real {
                    let mut out = Vec::with_capacity(real);
                    flate2::read::ZlibDecoder::new(&data[..]).take(real as u64).read_to_end(&mut out)?;
                    out
                } else {
                    data
                };
                self.files.download_data(&plain);
            }
            _ => {
                let head = read_vec(rd, 3)?;
                let flag = head[0];
                let text = String::from_utf8_lossy(&read_vec(rd, be16(&head[1..]) as usize)?).into_owned();
                match t {
                    S_FILE_UPLOAD_CANCEL => self.files.upload_refused(if text.is_empty() { "uploadFailed".into() } else { text }),
                    S_FILE_DOWNLOAD_FAILED => self.files.download_failed(if text.is_empty() { "downloadFailed".into() } else { text }),
                    _ => self.files.action_done(if flag != 0 { Ok(()) } else { Err(if text.is_empty() { "actionFailed".into() } else { text }) }),
                }
            }
        }
        Ok(())
    }

    pub fn files_available(&self) -> bool {
        self.info.lock().unwrap().files && !self.is_closed()
    }

    /// A transfer's progress or end, for the window (`files.rs` makes the event).
    pub(crate) fn transfer_event(&self, event: Event) {
        self.emit(event);
    }

    pub(crate) fn file_state(&self) -> &Mutex<FileState> {
        &self.files.state
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.outbox.close();
    }
}

/// Lets an io::Error through `?` in functions that return Failure.
impl From<Failure> for io::Error {
    fn from(f: Failure) -> io::Error {
        io::Error::other(format!("{}: {}", f.code, f.detail))
    }
}
