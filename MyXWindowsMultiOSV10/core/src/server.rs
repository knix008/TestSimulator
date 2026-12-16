//! The server: its state, its one working thread, and the request table.
use crate::event::Ev;
use crate::ext::Ext;
use crate::font::{Font, Fonts};
use crate::host::{CursorDef, Host, HostCmd, HostEvent, Look, Monitor, Screen};
use crate::input::Input;
use crate::keys::Keymap;
use crate::net::{self, Link};
use crate::region::{Rect, Region};
use crate::surface::SurfRef;
use crate::wire::*;
use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::rc::Rc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const ROOT: u32 = 0x40;
pub const CMAP: u32 = 0x20;
pub const VIS24: u32 = 0x21;
pub const VIS32: u32 = 0x22;
pub const ID_BITS: u32 = 21;
/// The server's own window: it stands for the window manager and for this computer's clipboard.
pub const CHECK: u32 = 0x41;
pub const VENDOR: &str = "MyXWindows";

#[derive(Clone)]
pub struct Config {
    pub display: u16,
    /// Accept connections from other computers (all addresses), not only from this one.
    pub remote: bool,
    /// Only the computers in `allow` (and this one) may connect.
    pub access_control: bool,
    pub allow: Vec<IpAddr>,
    /// When set, every program must show this MIT-MAGIC-COOKIE-1.
    pub cookie: Option<Vec<u8>>,
    /// Everything in one window of this size and title: for a whole desktop with a window manager of its own.
    pub desktop: Option<(i32, i32, String)>,
    /// Copied things go between this computer and the programs; 2: text that is only selected goes too.
    pub clipboard: u8,
}

impl Default for Config {
    fn default() -> Self {
        Config { display: 0, remote: false, access_control: true, allow: vec![], cookie: None, desktop: None, clipboard: 0 }
    }
}

#[derive(Clone, Debug)]
pub struct ClientInfo {
    pub id: u32,
    pub name: String,
    pub addr: String,
    pub windows: usize,
    pub requests: u64,
    pub seconds: u64,
}

#[derive(Clone, Debug)]
pub enum Log {
    Started(u16),
    Stopped,
    Connected { id: u32, addr: String },
    Refused { addr: String, reason: String },
    Closed { id: u32, name: String },
    /// The user closed the window of the whole desktop.
    DesktopClosed,
    /// A request was answered with an error (code, request, minor request, value).
    Error { id: u32, code: u8, major: u8, minor: u16, value: u32 },
}
pub type Logger = Arc<dyn Fn(Log) + Send + Sync>;

pub(crate) enum Msg {
    Connect(Link, Box<net::Setup>),
    /// Whole requests of a client, one after the other.
    Data(u32, Vec<u8>),
    Gone(u32),
    Host(HostEvent),
    Clients(std::sync::mpsc::Sender<Vec<ClientInfo>>),
    Kill(u32),
    Access(Config),
    Look(Option<Look>),
    Stop,
}

/// A running server. Dropping it does not stop it: call `stop`.
#[derive(Clone)]
pub struct Handle {
    tx: SyncSender<Msg>,
    ear: Arc<net::Listeners>,
    thread: Arc<Mutex<Option<std::thread::JoinHandle<()>>>>,
    pub port: u16,
}

impl Handle {
    pub fn host_event(&self, e: HostEvent) {
        let _ = self.tx.send(Msg::Host(e));
    }
    pub fn clients(&self) -> Vec<ClientInfo> {
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = self.tx.send(Msg::Clients(tx));
        rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default()
    }
    pub fn kill(&self, id: u32) {
        let _ = self.tx.send(Msg::Kill(id));
    }
    /// New access rules; they count for connections made from now on.
    pub fn set_access(&self, c: Config) {
        let _ = self.tx.send(Msg::Access(c));
    }
    /// The colours of the theme, for frames and programs; None: they keep their own.
    pub fn set_look(&self, l: Option<Look>) {
        let _ = self.tx.send(Msg::Look(l));
    }
    /// Disconnects every program, closes the port and waits until all is done.
    pub fn stop(&self) {
        self.ear.close();
        let _ = self.tx.send(Msg::Stop);
        if let Some(t) = self.thread.lock().unwrap().take() {
            let _ = t.join();
        }
        self.ear.wait_closed();
    }
}

/// Starts a server. `make` gets the handle that the host reports its events to.
pub fn start(cfg: Config, log: Logger, make: impl FnOnce(Handle) -> Box<dyn Host>) -> std::io::Result<Handle> {
    let (tx, rx) = std::sync::mpsc::sync_channel(256);
    let ear = Arc::new(net::Listeners::open(&cfg)?);
    let handle = Handle { tx: tx.clone(), port: ear.port, ear: ear.clone(), thread: Default::default() };
    let host = make(handle.clone());
    let l = log.clone();
    let display = cfg.display;
    let thread = std::thread::Builder::new().name("x-server".into()).spawn(move || {
        Server::new(cfg, host, l).run(rx);
    })?;
    *handle.thread.lock().unwrap() = Some(thread);
    ear.listen(tx);
    log(Log::Started(display));
    Ok(handle)
}

// ---------------------------------------------------------------- resources

#[derive(Clone)]
pub enum Back {
    None,
    Parent,
    Pixel(u32),
    Pixmap(SurfRef),
}

pub struct Property {
    pub name: u32,
    pub typ: u32,
    pub format: u8,
    pub data: Vec<u8>,
}

#[derive(Clone)]
pub struct Passive {
    pub client: u32,
    pub key: bool,
    /// The button or key; 0 stands for any.
    pub detail: u8,
    pub mods: u16,
    pub grab: crate::input::Grab,
}

pub struct Window {
    pub parent: u32,
    /// From the bottom to the top.
    pub children: Vec<u32>,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub bw: i32,
    pub depth: u8,
    pub visual: u32,
    pub cmap: u32,
    pub input_only: bool,
    pub mapped: bool,
    pub popup: bool,
    pub back: Back,
    pub border: Back,
    pub bit_gravity: u8,
    pub win_gravity: u8,
    pub backing: (u8, u32, u32),
    pub save_under: bool,
    pub masks: Vec<(u32, u32)>,
    pub no_propagate: u32,
    pub cursor: Option<Rc<Cursor>>,
    pub props: Vec<Property>,
    pub grabs: Vec<Passive>,
    /// Shape of the outline and of the inside, relative to the inside.
    pub bounding: Option<Region>,
    pub clipping: Option<Region>,
    /// Where the window takes the pointer.
    pub touch: Option<Region>,
    pub shape_watch: Vec<u32>,
    /// Pixels of a top-level window that is shown.
    pub surface: Option<SurfRef>,
    pub placed: bool,
    // Calculated by `layout`: the inside's origin in the surface and what can be seen.
    pub ax: i32,
    pub ay: i32,
    pub seen: bool,
    pub clip: Rc<Region>,
    pub full: Rc<Region>,
    pub edge: Rc<Region>,
    pub visibility: u8,
}

pub struct Pixmap {
    pub s: SurfRef,
}

pub struct Cursor {
    pub def: Arc<CursorDef>,
    /// The masks, for recolouring: 0 nothing, 1 background, 2 foreground.
    pub plan: Vec<u8>,
}

#[derive(Clone)]
pub struct Gc {
    pub depth: u8,
    pub func: u8,
    pub planes: u32,
    pub fg: u32,
    pub bg: u32,
    pub width: i32,
    pub line: u8,
    pub cap: u8,
    pub join: u8,
    pub fill: u8,
    pub winding: bool,
    pub tile: Option<SurfRef>,
    pub stipple: Option<SurfRef>,
    pub tx: i32,
    pub ty: i32,
    pub font: Option<(u32, Rc<Font>)>,
    pub inferiors: bool,
    pub exposures: bool,
    pub cx: i32,
    pub cy: i32,
    pub clip: Option<Rc<Region>>,
    pub dash_at: u32,
    pub dashes: Vec<u8>,
    pub pie: bool,
}

pub struct Client {
    pub msb: bool,
    pub seq: u16,
    /// Replies and events that wait for the next flush.
    pub out: Vec<u8>,
    pub link: Link,
    pub local: bool,
    pub big: bool,
    pub requests: u64,
    pub since: Instant,
    pub close_mode: u8,
    pub saved: Vec<u32>,
    pub waiting: VecDeque<Vec<u8>>,
}

pub struct Server {
    pub cfg: Config,
    pub host: Box<dyn Host>,
    pub log: Logger,
    pub screen: Screen,
    pub start: Instant,
    pub clients: HashMap<u32, Client>,
    pub wins: HashMap<u32, Window>,
    pub pixmaps: HashMap<u32, Pixmap>,
    pub gcs: HashMap<u32, Rc<Gc>>,
    pub open_fonts: HashMap<u32, Rc<Font>>,
    pub cursors: HashMap<u32, Rc<Cursor>>,
    pub cmaps: HashMap<u32, u32>,
    pub fonts: Fonts,
    pub font_path: Vec<String>,
    pub atoms: Vec<String>,
    pub atom_ids: HashMap<String, u32>,
    /// Owner window, owning client and time of each selection.
    pub selections: HashMap<u32, (u32, u32, u32)>,
    pub looks: crate::look::Looks,
    pub colors: HashMap<String, (u8, u8, u8)>,
    pub input: Input,
    pub keymap: Keymap,
    pub dirty: HashMap<u32, Rect>,
    pub grabbed_by: Option<u32>,
    pub shown_cursor: usize,
    pub infos: HashMap<u32, crate::host::TopInfo>,
    pub saver: (u16, u16, u8, u8),
    /// Clients that left with their resources kept.
    pub kept: Vec<(u32, u8)>,
    pub ext: Ext,
    pub clip: crate::clip::Sharing,
    /// One window holds everything (see `Config::desktop`).
    pub rooted: bool,
    pub monitors: Vec<Monitor>,
    pub screen_time: u32,
    /// Keys lent to characters that no key has: the key and its symbol, the oldest first.
    pub lent: VecDeque<(u8, u32)>,
    /// What top-level windows are: 1 maximized, 2 full screen, 4 above the others.
    pub states: HashMap<u32, u8>,
    /// The host was asked to report the pointer everywhere.
    watching: bool,
    next: u32,
}

impl Server {
    fn new(cfg: Config, host: Box<dyn Host>, log: Logger) -> Self {
        let (atoms, atom_ids) = crate::misc::first_atoms();
        let rooted = cfg.desktop.is_some();
        let screen = match &cfg.desktop {
            Some((w, h, _)) => Screen { w: *w, h: *h, ..host.screen() },
            None => host.screen(),
        };
        let monitors = if rooted { vec![] } else { host.monitors() };
        let keymap = host.keymap().unwrap_or_else(Keymap::us);
        let mut s = Server {
            cfg,
            host,
            log,
            screen,
            start: Instant::now(),
            clients: HashMap::new(),
            wins: HashMap::new(),
            pixmaps: HashMap::new(),
            gcs: HashMap::new(),
            open_fonts: HashMap::new(),
            cursors: HashMap::new(),
            cmaps: HashMap::from([(CMAP, VIS24)]),
            fonts: Fonts::new(),
            font_path: vec!["built-ins".into()],
            atoms,
            atom_ids,
            selections: HashMap::new(),
            colors: crate::misc::color_names(),
            input: Input::default(),
            keymap,
            dirty: HashMap::new(),
            grabbed_by: None,
            shown_cursor: 0,
            infos: HashMap::new(),
            saver: (0, 0, 0, 0),
            kept: vec![],
            ext: Ext::default(),
            clip: Default::default(),
            looks: Default::default(),
            rooted,
            monitors,
            screen_time: 1,
            lent: VecDeque::new(),
            states: HashMap::new(),
            watching: false,
            next: 1,
        };
        s.make_root();
        s
    }

    pub fn now(&self) -> u32 {
        (self.start.elapsed().as_millis() as u32).max(1)
    }

    fn run(mut self, rx: Receiver<Msg>) {
        let mut flushed = Instant::now();
        loop {
            let msg = match rx.try_recv() {
                Ok(m) => m,
                Err(TryRecvError::Empty) => {
                    self.flush();
                    flushed = Instant::now();
                    if self.sync_needs_time() {
                        match rx.recv_timeout(Duration::from_millis(20)) {
                            Ok(m) => m,
                            Err(RecvTimeoutError::Timeout) => {
                                self.sync_tick();
                                continue;
                            }
                            Err(_) => break,
                        }
                    } else {
                        match rx.recv() {
                            Ok(m) => m,
                            Err(_) => break,
                        }
                    }
                }
                Err(_) => break,
            };
            match msg {
                Msg::Stop => break,
                Msg::Connect(link, setup) => self.connect(link, &setup),
                Msg::Data(id, data) => self.data(id, data),
                Msg::Gone(id) => self.close(id),
                Msg::Host(e) => self.host_event(e),
                Msg::Kill(id) => self.close(id),
                Msg::Access(c) => self.cfg = Config { display: self.cfg.display, remote: self.cfg.remote, desktop: self.cfg.desktop.clone(), ..c },
                Msg::Look(l) => self.set_look(l),
                Msg::Clients(tx) => {
                    let _ = tx.send(self.client_list());
                }
            }
            if flushed.elapsed() > Duration::from_millis(8) {
                self.flush();
                flushed = Instant::now();
            }
        }
        for id in self.clients.keys().copied().collect::<Vec<_>>() {
            self.close(id);
        }
        self.flush();
        self.host.send(HostCmd::Quit);
        (self.log)(Log::Stopped);
    }

    fn flush(&mut self) {
        let watch = !self.rooted && !self.xi_selecting(ROOT, 17).is_empty();
        if watch != self.watching {
            self.watching = watch;
            self.host.send(HostCmd::Watch(watch));
        }
        for (top, r) in std::mem::take(&mut self.dirty) {
            self.host.send(HostCmd::Damage(top, r));
        }
        let mut slow = vec![];
        for (id, c) in &mut self.clients {
            if !c.out.is_empty() && !c.link.write(std::mem::take(&mut c.out)) {
                slow.push(*id);
            }
        }
        slow.into_iter().for_each(|id| self.close(id));
    }

    // ------------------------------------------------------------ clients

    fn connect(&mut self, link: Link, setup: &net::Setup) {
        let refuse = if link.local && self.cfg.cookie.is_none() {
            None
        } else if let Some(c) = &self.cfg.cookie {
            (setup.auth_name != b"MIT-MAGIC-COOKIE-1" || !same_secret(&setup.auth_data, c)).then_some("Authorization required")
        } else if self.cfg.access_control && !self.cfg.allow.contains(&link.ip) {
            Some("This computer is not in the list of allowed hosts")
        } else {
            None
        };
        let id = (1..256).map(|i| (self.next + i - 2) % 255 + 1).find(|i| !self.clients.contains_key(i) && !self.kept.iter().any(|k| k.0 == *i));
        let (id, reason) = match (id, refuse) {
            (Some(id), None) => (id, None),
            (_, Some(r)) => (0, Some(r)),
            (None, _) => (0, Some("Maximum number of clients reached")),
        };
        if let Some(r) = reason {
            (self.log)(Log::Refused { addr: link.addr.clone(), reason: r.into() });
            link.refuse(r, setup.msb);
            return;
        }
        self.next = id % 255 + 1;
        let reply = self.setup_reply(id, setup.msb);
        (self.log)(Log::Connected { id, addr: link.addr.clone() });
        link.write(reply);
        link.accept(id);
        let local = link.local;
        let c = Client { msb: setup.msb, seq: 0, out: vec![], link, local, big: false, requests: 0, since: Instant::now(), close_mode: 0, saved: vec![], waiting: VecDeque::new() };
        self.clients.insert(id, c);
    }

    fn setup_reply(&self, id: u32, msb: bool) -> Vec<u8> {
        let mut r = Reply::raw(msb);
        r.u8(1).u8(0).u16(11).u16(0).u16(0);
        r.u32(12_101_000).u32(id << ID_BITS).u32((1 << ID_BITS) - 1).u32(256);
        r.u16(VENDOR.len() as u16).u16(65535).u8(1).u8(7);
        // Little-endian images, bit order and 32-bit scanlines.
        r.u8(0).u8(0).u8(32).u8(32).u8(crate::keys::MIN).u8(crate::keys::MAX).u32(0);
        r.bytes(VENDOR.as_bytes()).pad4();
        for (depth, bpp) in crate::gfx::FORMATS {
            r.u8(depth).u8(bpp).u8(32).zero(5);
        }
        let s = self.screen;
        let mm = |px: i32| (px * 254 + s.dpi * 5) / (s.dpi * 10);
        r.u32(ROOT).u32(CMAP).u32(0xffffff).u32(0).u32(self.wins[&ROOT].masks.iter().fold(0, |a, m| a | m.1));
        r.d16(s.w).d16(s.h).d16(mm(s.w)).d16(mm(s.h)).u16(1).u16(1).u32(VIS24).u8(0).u8(0).u8(24).u8(7);
        for depth in [24u8, 1, 4, 8, 15, 16, 32] {
            let vis = match depth {
                24 => Some(VIS24),
                32 => Some(VIS32),
                _ => None,
            };
            r.u8(depth).u8(0).u16(vis.is_some() as u16).u32(0);
            if let Some(v) = vis {
                r.u32(v).u8(4).u8(8).u16(256).u32(0xff0000).u32(0xff00).u32(0xff).u32(0);
            }
        }
        let len = ((r.b.len() - 8) / 4) as u16;
        r.b[6..8].copy_from_slice(&if msb { len.to_be_bytes() } else { len.to_le_bytes() });
        r.b
    }

    pub fn owner_of(id: u32) -> u32 {
        id >> ID_BITS
    }

    /// A program left: everything it made goes with it, unless it asked to keep it.
    pub fn close(&mut self, id: u32) {
        let Some(c) = self.clients.remove(&id) else { return };
        let name = self.client_name(id);
        c.link.close();
        if self.grabbed_by == Some(id) {
            self.ungrab_server();
        }
        self.input_client_gone(id);
        // Windows of others inside this one's windows return to the screen.
        for w in c.saved {
            self.rescue(w, id);
        }
        for w in self.wins.values_mut() {
            w.masks.retain(|m| m.0 != id);
            w.shape_watch.retain(|c| *c != id);
            w.grabs.retain(|g| g.client != id);
        }
        self.ext.client_gone(id);
        self.selections_gone(2, |s| s.1 == id);
        (self.log)(Log::Closed { id, name });
        if c.close_mode == 0 {
            self.free_all(id);
        } else {
            self.kept.push((id, c.close_mode));
        }
    }

    pub fn free_all(&mut self, id: u32) {
        let mine = |i: &u32| Self::owner_of(*i) == id;
        let mut wins: Vec<u32> = self.wins.keys().copied().filter(|w| mine(w)).collect();
        wins.sort();
        for w in wins {
            self.destroy(w);
        }
        self.pixmaps.retain(|i, _| !mine(i));
        self.gcs.retain(|i, _| !mine(i));
        self.open_fonts.retain(|i, _| !mine(i));
        self.cursors.retain(|i, _| !mine(i));
        self.cmaps.retain(|i, _| !mine(i));
        self.ext.forget(id);
        self.kept.retain(|k| k.0 != id);
    }

    /// The best name of a program: its window class, or the title of one of its windows.
    pub fn client_name(&self, id: u32) -> String {
        let text = |w: &Window, atom: u32| w.props.iter().find(|p| p.name == atom && p.format == 8).map(|p| String::from_utf8_lossy(&p.data).into_owned());
        let mut mine: Vec<_> = self.wins.iter().filter(|(i, _)| Self::owner_of(**i) == id).collect();
        mine.sort_by_key(|w| *w.0);
        mine.iter()
            .find_map(|(_, w)| text(w, 67).and_then(|t| t.split('\0').nth(1).map(String::from)))
            .or_else(|| mine.iter().find_map(|(_, w)| text(w, 39)))
            .filter(|s| !s.is_empty())
            .unwrap_or_default()
    }

    fn client_list(&self) -> Vec<ClientInfo> {
        let mut v: Vec<ClientInfo> = self
            .clients
            .iter()
            .map(|(id, c)| ClientInfo {
                id: *id,
                name: self.client_name(*id),
                addr: c.link.addr.clone(),
                windows: self.wins[&ROOT].children.iter().filter(|w| Self::owner_of(**w) == *id && self.wins[w].mapped).count(),
                requests: c.requests,
                seconds: c.since.elapsed().as_secs(),
            })
            .collect();
        v.sort_by_key(|c| c.id);
        v
    }

    // ------------------------------------------------------------ requests

    fn data(&mut self, id: u32, data: Vec<u8>) {
        if self.held(id) {
            if let Some(c) = self.clients.get_mut(&id) {
                c.waiting.push_back(data);
            }
            return;
        }
        let Some(c) = self.clients.get(&id) else { return };
        let msb = c.msb;
        let mut at = 0;
        while at + 4 <= data.len() {
            // Large requests (length 0) carry their length in the next word.
            let mut r = Rd::new(&data[at..], msb);
            let (op, arg) = (r.u8().unwrap(), r.u8().unwrap());
            let mut len = r.u16().unwrap() as usize * 4;
            let mut head = 4;
            if len == 0 {
                len = r.u32().unwrap_or(0) as usize * 4;
                head = 8;
            }
            if len < head || at + len > data.len() {
                break;
            }
            let body = &data[at + head..at + len];
            at += len;
            let Some(c) = self.clients.get_mut(&id) else { return };
            c.seq = c.seq.wrapping_add(1);
            c.requests += 1;
            // A mistake of ours in one request must not take the other programs down.
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.request(id, op, arg, &mut Rd::new(body, msb))));
            match done {
                Ok(Ok(())) => {}
                Ok(Err(e)) => self.error(id, e, op, if op >= 128 { arg as u16 } else { 0 }),
                Err(_) => {
                    self.error(id, XErr(BAD_IMPLEMENTATION, 0), op, arg as u16);
                    self.flush();
                    return self.close(id);
                }
            }
            // The program waits for a counter: the rest of its requests waits too.
            if self.ext.waiting.contains_key(&id) {
                if let Some(c) = self.clients.get_mut(&id).filter(|_| at < data.len()) {
                    c.waiting.push_front(data[at..].to_vec());
                }
                return;
            }
        }
    }

    fn error(&mut self, id: u32, e: XErr, major: u8, minor: u16) {
        (self.log)(Log::Error { id, code: e.0, major, minor, value: e.1 });
        let Some(c) = self.clients.get_mut(&id) else { return };
        let mut r = Reply::raw(c.msb);
        r.u8(0).u8(e.0).u16(c.seq).u32(e.1).u16(minor).u8(major).zero(21);
        c.out.extend(r.b);
    }

    pub fn reply(&mut self, id: u32, data: u8, fill: impl FnOnce(&mut Reply)) {
        let Some(c) = self.clients.get_mut(&id) else { return };
        let mut r = Reply::new(c.msb, data);
        fill(&mut r);
        c.out.extend(r.finish(c.seq));
    }

    /// A resource number that a client may give to something new.
    pub fn fresh(&self, c: u32, id: u32) -> XResult<u32> {
        let used = self.wins.contains_key(&id) || self.pixmaps.contains_key(&id) || self.gcs.contains_key(&id) || self.open_fonts.contains_key(&id) || self.cursors.contains_key(&id) || self.cmaps.contains_key(&id) || self.ext.has(id);
        if used || Self::owner_of(id) != c {
            return Err(XErr(BAD_IDCHOICE, id));
        }
        Ok(id)
    }

    pub fn ungrab_server(&mut self) {
        self.grabbed_by = None;
        for id in self.clients.keys().copied().collect::<Vec<_>>() {
            self.resume(id);
        }
    }
    /// Its requests have to wait: for another program that holds the server, or for a counter.
    fn held(&self, id: u32) -> bool {
        self.grabbed_by.is_some_and(|g| g != id) || self.ext.waiting.contains_key(&id)
    }
    pub fn resume(&mut self, id: u32) {
        while !self.held(id) {
            let Some(d) = self.clients.get_mut(&id).and_then(|c| c.waiting.pop_front()) else { break };
            self.data(id, d);
        }
    }

    fn request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        match op {
            1 => self.create_window(c, arg, r),
            2 => self.change_attributes(c, r),
            3 => self.get_attributes(c, r),
            4 => {
                let w = self.win_arg(r)?;
                if w != ROOT {
                    self.destroy(w);
                }
                Ok(())
            }
            5 => {
                let w = self.win_arg(r)?;
                for k in self.wins[&w].children.clone() {
                    self.destroy(k);
                }
                Ok(())
            }
            6 => self.change_save_set(c, arg, r),
            7 => self.reparent(c, r),
            8 => {
                let w = self.win_arg(r)?;
                self.map_request(c, w)
            }
            9 => {
                let w = self.win_arg(r)?;
                for k in self.wins[&w].children.iter().rev().copied().collect::<Vec<_>>() {
                    self.map_request(c, k)?;
                }
                Ok(())
            }
            10 => {
                let w = self.win_arg(r)?;
                self.unmap(w, false);
                Ok(())
            }
            11 => {
                let w = self.win_arg(r)?;
                for k in self.wins[&w].children.clone() {
                    self.unmap(k, false);
                }
                Ok(())
            }
            12 => self.configure_request(c, r),
            13 => self.circulate(c, arg, r),
            14 => self.get_geometry(c, r),
            15 => self.query_tree(c, r),
            16 => self.intern_atom(c, arg, r),
            17 => self.atom_name(c, r),
            18 => self.change_property(c, arg, r),
            19 => self.delete_property(r),
            20 => self.get_property(c, arg, r),
            21 => self.list_properties(c, r),
            22 => self.set_selection(c, r),
            23 => self.get_selection(c, r),
            24 => self.convert_selection(c, r),
            25 => self.send_event(c, arg, r),
            26 => self.grab_pointer(c, arg, r),
            27 => self.ungrab_device(c, false, r),
            28 => self.grab_button(c, arg, r),
            29 => self.ungrab_passive(c, false, arg, r),
            30 => self.change_grab(c, r),
            31 => self.grab_keyboard(c, arg, r),
            32 => self.ungrab_device(c, true, r),
            33 => self.grab_key(c, arg, r),
            34 => self.ungrab_passive(c, true, arg, r),
            35 => self.allow_events(c, arg, r),
            36 => {
                self.grabbed_by = Some(c);
                Ok(())
            }
            37 => {
                if self.grabbed_by == Some(c) {
                    self.ungrab_server();
                }
                Ok(())
            }
            38 => self.query_pointer(c, r),
            39 => {
                self.win_arg(r)?;
                self.reply(c, 0, |_| {});
                Ok(())
            }
            40 => self.translate(c, r),
            41 => self.warp(r),
            42 => self.set_focus(c, arg, r),
            43 => {
                let (f, v) = (self.input.focus, self.input.revert);
                self.reply(c, v, |r| {
                    r.u32(f);
                });
                Ok(())
            }
            44 => {
                let k = self.key_bits();
                self.reply(c, 0, |r| {
                    r.bytes(&k);
                });
                Ok(())
            }
            45..=52 => self.font_request(c, op, arg, r),
            53 => self.create_pixmap(c, arg, r),
            54 => {
                let id = r.u32()?;
                self.pixmaps.remove(&id).map(|_| ()).ok_or(XErr(BAD_PIXMAP, id))
            }
            55..=60 => self.gc_request(c, op, arg, r),
            61 => self.clear_area(arg, r),
            62 => self.copy_area(c, r),
            63 => self.copy_plane(c, r),
            64..=71 => self.draw_request(op, arg, r),
            72 => self.put_image(arg, r),
            73 => self.get_image(c, arg, r),
            74..=77 => self.text_request(op, arg, r),
            78..=92 => self.color_request(c, op, arg, r),
            93..=97 => self.cursor_request(c, op, arg, r),
            98 => self.query_extension(c, r),
            99 => self.list_extensions(c),
            100..=107 | 116..=119 => self.keyboard_request(c, op, arg, r),
            108..=115 => self.misc_request(c, op, arg, r),
            127 => Ok(()),
            128 => self.big_requests(c, arg),
            129 => self.xc_misc(c, arg, r),
            130 => self.shape_request(c, arg, r),
            131..=144 => self.ext_request(c, op, arg, r),
            _ => Err(XErr(BAD_REQUEST, 0)),
        }
    }

    pub fn win_arg(&self, r: &mut Rd) -> XResult<u32> {
        let w = r.u32()?;
        self.wins.contains_key(&w).then_some(w).ok_or(XErr(BAD_WINDOW, w))
    }

    /// Tells everybody that the keyboard or pointer mapping changed.
    pub fn mapping_changed(&mut self, what: u8, first: u8, count: u8) {
        if what == 1 {
            self.keyboard_map_changed(first, count);
        }
        let e = Ev::new(34, 0).u8(what).u8(first).u8(count);
        for c in self.clients.keys().copied().collect::<Vec<_>>() {
            self.send(c, &e);
        }
    }
}

/// Compares in a time that does not tell how much was right.
fn same_secret(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}
