//! The X server inside the app: its settings file, start and stop, the programs connected and the log.
//! `call` is every command the page can give (lib.rs `x_api`).

use crate::system;
use myx_core::{Config, Handle, Log};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};

/// Display numbers offered; the port is 6000 + the number.
pub const MAX_DISPLAY: u16 = 99;
const KEPT_LOGS: usize = 2000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Allowed {
    pub address: String,
    pub enabled: bool,
    pub note: String,
}

impl Default for Allowed {
    fn default() -> Self {
        Allowed { address: String::new(), enabled: true, note: String::new() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub start_listening: bool,
    pub display: u16,
    /// When the display's port is taken, the next free one is used.
    pub next_free: bool,
    /// Programs on other computers may connect (the port is open on every network).
    pub remote: bool,
    pub access_control: bool,
    pub allow: Vec<Allowed>,
    /// Every program must show the key (MIT-MAGIC-COOKIE-1).
    pub cookie_on: bool,
    pub cookie: String,
    /// New windows come to the front and take the keyboard.
    pub activate: bool,
    /// What is copied here can be pasted in X programs, and the other way round.
    pub clipboard: bool,
    /// Text that is only selected in an X program counts as copied.
    pub clipboard_selected: bool,
    /// The input method of this computer writes into X windows.
    pub ime: bool,
    /// X programs and the frames of their windows take the colours of the theme.
    pub themed: bool,
    pub log_errors: bool,
    /// The browser access (access.rs): an X server of its own, shown in a browser.
    pub web: bool,
    pub web_port: u16,
    /// Other computers reach it too; needs the password.
    pub web_everyone: bool,
    /// Salt and hash, never the password itself.
    pub web_password: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            start_listening: true,
            display: 0,
            next_free: true,
            remote: false,
            access_control: true,
            allow: Vec::new(),
            cookie_on: false,
            cookie: String::new(),
            activate: true,
            clipboard: true,
            clipboard_selected: false,
            ime: true,
            themed: true,
            log_errors: false,
            web: false,
            web_port: 8460,
            web_everyone: false,
            web_password: String::new(),
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Settings {
        let text = std::fs::read_to_string(path).unwrap_or_default();
        let mut s: Settings = serde_json::from_str(&text).unwrap_or_default();
        if s.check().is_err() {
            s = Settings::default();
        }
        s
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        // Written aside and moved, so a crash never leaves half a file.
        let aside = path.with_extension("json.new");
        std::fs::write(&aside, serde_json::to_string_pretty(self).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&aside, path).map_err(|e| e.to_string())
    }

    /// Puts the values right, or names what is wrong.
    fn check(&mut self) -> Result<(), String> {
        self.display = self.display.min(MAX_DISPLAY);
        for a in &mut self.allow {
            a.address = a.address.trim().to_string();
            if a.address.parse::<IpAddr>().is_err() {
                return Err("badAddress".into());
            }
        }
        self.cookie = self.cookie.trim().to_lowercase();
        if self.cookie_on && self.cookie.is_empty() {
            self.cookie = new_cookie();
        }
        if !self.cookie.is_empty() && unhex(&self.cookie).is_none_or(|b| b.len() != 16) {
            return Err("badCookie".into());
        }
        if self.web && self.web_everyone && self.web_password.is_empty() {
            return Err("webNoPassword".into());
        }
        if self.web_port < 1024 {
            return Err("badWebPort".into());
        }
        Ok(())
    }

    fn core(&self, display: u16) -> Config {
        Config {
            display,
            remote: self.remote,
            access_control: self.access_control,
            allow: self.allow.iter().filter(|a| a.enabled).filter_map(|a| a.address.parse().ok()).collect(),
            cookie: if self.cookie_on { unhex(&self.cookie) } else { None },
            desktop: None,
            clipboard: self.clipboard_mode(),
        }
    }

    /// 0 off, 1 what is copied, 2 also what is only selected. The tests leave the user's clipboard alone.
    pub fn clipboard_mode(&self) -> u8 {
        if self.clipboard { 1 + self.clipboard_selected as u8 } else { 0 }
    }

    pub fn window_options(&self) -> myx_native::Options {
        myx_native::Options { activate: self.activate, clipboard: self.clipboard && !system::quiet(), ime: self.ime, full: false, full_label: "" }
    }

    /// Whether going from `self` to `other` needs the server to start again.
    fn needs_restart(&self, other: &Settings) -> bool {
        self.display != other.display || self.remote != other.remote || self.activate != other.activate || self.clipboard != other.clipboard || self.ime != other.ime
    }
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.is_ascii() || s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

/// 16 random bytes in hexadecimal.
pub fn new_cookie() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("the system's random numbers");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Clone, Debug, Serialize)]
pub struct LogEntry {
    pub id: u64,
    pub at: u64,
    pub level: &'static str,
    /// The page's text for it (src/i18n), filled with `args`; `text` is the same in English.
    pub key: &'static str,
    pub args: Value,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Log(LogEntry),
    Status { status: Value },
    Clients { clients: Value },
    Search { search: Value },
    Sessions { sessions: Value },
    Desks { desks: Value },
}

/// Where the X windows of a server appear.
#[derive(Clone)]
pub enum Show {
    /// Nowhere (the tests).
    Nothing,
    /// As windows of this system, made by myx-native.
    Native,
    /// On the pages of a browser, or in windows of the system that each hold such a page (xwin.rs).
    Stage(Arc<myx_web::Stage>),
}

struct Running {
    handle: Handle,
    display: u16,
    used: Settings,
    started_at: u64,
}

#[derive(Default)]
struct Logs {
    next: u64,
    list: std::collections::VecDeque<LogEntry>,
}

pub struct Engine {
    path: PathBuf,
    settings: Mutex<Settings>,
    running: Mutex<Option<Running>>,
    /// Start, stop and restart happen one after the other.
    turn: Mutex<()>,
    error: Mutex<String>,
    /// The colours of the theme, once the page has told them, and whether it is that of the system.
    colours: Mutex<Option<(myx_apps::Palette, bool)>>,
    logs: Mutex<Logs>,
    events: Mutex<Sender<Event>>,
    show: Show,
    pub reach: crate::reach::Reach,
    /// Only in the program with the window: the page's files and the browser access made with them.
    pub files: Mutex<Option<crate::access::Files>>,
    pub(crate) served: Mutex<Option<crate::access::Served>>,
    pub(crate) web_error: Mutex<String>,
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Engine {
    pub fn new(path: PathBuf, show: Show) -> (Arc<Engine>, Receiver<Event>) {
        let (tx, rx) = channel();
        let engine = Engine {
            settings: Mutex::new(Settings::load(&path)),
            reach: crate::reach::Reach::new(path.parent().map(Path::to_path_buf).unwrap_or_default()),
            path,
            running: Mutex::new(None),
            turn: Mutex::new(()),
            error: Mutex::new(String::new()),
            colours: Default::default(),
            logs: Mutex::new(Logs { next: 1, list: Default::default() }),
            events: Mutex::new(tx),
            show,
            files: Default::default(),
            served: Default::default(),
            web_error: Default::default(),
        };
        (Arc::new(engine), rx)
    }

    /// The folder of the settings.
    pub(crate) fn dir(&self) -> PathBuf {
        self.path.parent().map(Path::to_path_buf).unwrap_or_default()
    }

    /// Makes the windows' side for an X server; `size` for a whole desktop.
    pub(crate) fn hoster(&self, options: myx_native::Options, size: Option<(i32, i32)>) -> impl FnOnce(Handle) -> Box<dyn myx_core::host::Host> + Send + 'static {
        let show = self.show.clone();
        move |h| match show {
            Show::Native => myx_native::host(h, options),
            Show::Stage(s) => s.host(h, size),
            Show::Nothing => {
                let (w, high) = size.unwrap_or((1280, 800));
                Box::new(myx_core::host::Headless::new(w, high))
            }
        }
    }

    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }

    pub fn is_running(&self) -> bool {
        lock(&self.running).is_some()
    }

    /// The display's number while running.
    pub fn display(&self) -> Option<u16> {
        lock(&self.running).as_ref().map(|r| r.display)
    }

    fn handle(&self) -> Option<Handle> {
        lock(&self.running).as_ref().map(|r| r.handle.clone())
    }

    /// The key programs must show now.
    pub fn cookie(&self) -> Option<Vec<u8>> {
        let s = self.settings();
        if s.cookie_on { unhex(&s.cookie) } else { None }
    }

    pub(crate) fn send(&self, e: Event) {
        let _ = lock(&self.events).send(e);
    }

    pub fn log(&self, level: &'static str, key: &'static str, args: Value, text: String) {
        let entry = {
            let mut logs = lock(&self.logs);
            let entry = LogEntry { id: logs.next, at: now_ms(), level, key, args, text };
            logs.next += 1;
            logs.list.push_back(entry.clone());
            if logs.list.len() > KEPT_LOGS {
                logs.list.pop_front();
            }
            entry
        };
        self.send(Event::Log(entry));
    }

    /// What the server reports. It comes from the server's own thread: nothing here may wait for that thread.
    fn heard(self: &Arc<Self>, l: Log) {
        match l {
            Log::Started(_) | Log::Stopped | Log::DesktopClosed => return,
            Log::Connected { id, addr } => self.log("info", "log.connected", json!({ "id": id, "address": addr }), format!("Program {id} connected from {addr}")),
            Log::Refused { addr, reason } => self.log("warn", "log.refused", json!({ "address": addr, "reason": reason }), format!("Refused a program from {addr}: {reason}")),
            Log::Closed { id, name } => self.log("info", "log.closed", json!({ "id": id, "name": name }), format!("Program {id} ({name}) is gone")),
            Log::Error { id, code, major, minor, value } => {
                if lock(&self.settings).log_errors {
                    let (name, value) = (error_name(code), format!("{value:#x}"));
                    self.log("debug", "log.xerror", json!({ "id": id, "name": name, "major": major, "minor": minor, "value": value }), format!("Program {id}: {name}, request {major}.{minor}, value {value}"));
                }
                return;
            }
        }
        let me = self.clone();
        std::thread::spawn(move || me.send_clients());
    }

    fn send_clients(&self) {
        self.send(Event::Clients { clients: self.clients() });
    }

    fn send_status(&self) {
        self.send(Event::Status { status: self.status() });
    }

    pub fn clients(&self) -> Value {
        let Some(h) = self.handle() else { return json!([]) };
        let now = now_ms();
        h.clients()
            .into_iter()
            .map(|c| json!({ "id": c.id, "name": c.name, "address": c.addr, "windows": c.windows, "requests": c.requests, "connectedAt": now.saturating_sub(c.seconds as u64 * 1000) }))
            .collect()
    }

    pub fn status(&self) -> Value {
        let settings = self.settings();
        let running = lock(&self.running);
        let r = running.as_ref();
        json!({
            "running": r.is_some(),
            "display": r.map(|r| r.display).unwrap_or(settings.display),
            "port": 6000 + r.map(|r| r.display).unwrap_or(settings.display),
            "startedAt": r.map(|r| r.started_at),
            "remote": r.map(|r| r.used.remote).unwrap_or(settings.remote),
            "restartNeeded": r.is_some_and(|r| r.used.needs_restart(&settings)),
            "error": *lock(&self.error),
            "host": system::host_name(),
            "user": system::user_name(),
            "os": system::os_name(),
            "addresses": system::addresses(),
            "autostart": system::autostart_enabled(),
            "web": self.web_status(),
        })
    }

    pub fn start(self: &Arc<Self>) -> Result<(), String> {
        let _turn = lock(&self.turn);
        let result = self.start_now();
        *lock(&self.error) = result.clone().err().unwrap_or_default();
        if let Err(e) = &result {
            self.log("error", "log.startFailed", json!({ "error": e }), format!("The server could not start: {e}"));
        }
        self.send_status();
        result
    }

    fn start_now(self: &Arc<Self>) -> Result<(), String> {
        if self.is_running() {
            return Ok(());
        }
        let s = self.settings();
        let last = if s.next_free { (s.display + 20).min(MAX_DISPLAY) } else { s.display };
        for display in s.display..=last {
            let me = Arc::downgrade(self);
            let logger: myx_core::Logger = Arc::new(move |l| {
                if let Some(e) = me.upgrade() {
                    e.heard(l);
                }
            });
            let made = myx_core::start(s.core(display), logger, self.hoster(s.window_options(), None));
            match made {
                Ok(handle) => {
                    let port = handle.port;
                    self.dress(&handle, display);
                    *lock(&self.running) = Some(Running { handle, display, used: s.clone(), started_at: now_ms() });
                    if display != s.display {
                        self.log("warn", "log.otherDisplay", json!({ "wanted": s.display, "display": display }), format!("Display {} is in use by another program: display {display} is used", s.display));
                    }
                    self.log("info", "log.started", json!({ "display": display, "port": port }), format!("The server is running: display {display}, port {port}"));
                    return Ok(());
                }
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse || e.kind() == std::io::ErrorKind::PermissionDenied => continue,
                Err(e) => return Err(e.to_string()),
            }
        }
        Err("displayInUse".into())
    }

    /// Gives a server, the frames of its windows and the programs on it the colours of the theme.
    pub(crate) fn dress(&self, h: &Handle, display: u16) {
        let p = lock(&self.colours).filter(|_| self.settings().themed);
        h.set_look(p.map(|(p, system)| myx_core::host::Look { dark: p.dark, system, bg: p.bg, surface: p.surface, text: p.text, border: p.border, accent: p.accent }));
        myx_apps::set_theme(display, p.map(|p| p.0).unwrap_or_default());
    }
    fn dress_all(&self) {
        let main = lock(&self.running).as_ref().map(|r| (r.handle.clone(), r.display));
        let desks = self.desk_handles();
        main.into_iter().chain(desks).for_each(|(h, d)| self.dress(&h, d));
    }
    /// The page's theme: colours as `#rrggbb`.
    fn set_theme(&self, args: &Value) -> Result<(), String> {
        let c = |k: &str| args[k].as_str().and_then(|s| s.strip_prefix('#')).filter(|s| s.len() == 6).and_then(|s| u32::from_str_radix(s, 16).ok()).ok_or(format!("no colour {k}"));
        let p = myx_apps::Palette {
            dark: args["dark"].as_bool().unwrap_or(false),
            bg: c("bg")?,
            surface: c("surface")?,
            text: c("text")?,
            muted: c("muted")?,
            border: c("border")?,
            accent: c("accent")?,
            accent_text: c("accentText")?,
            hover: c("hover")?,
        };
        *lock(&self.colours) = Some((p, args["system"].as_bool().unwrap_or(false)));
        self.dress_all();
        Ok(())
    }

    pub fn stop(&self) {
        let _turn = lock(&self.turn);
        let Some(r) = lock(&self.running).take() else { return };
        r.handle.stop();
        self.log("info", "log.stopped", json!({}), "The server is stopped".into());
        self.send_status();
        self.send_clients();
    }

    /// New settings: kept in the file, and used at once where the running server can.
    /// What only a new start can change waits for it (`restartNeeded`), unless nobody is connected.
    fn set_settings(self: &Arc<Self>, mut next: Settings) -> Result<Settings, String> {
        next.check()?;
        next.save(&self.path)?;
        *lock(&self.settings) = next.clone();
        let running = lock(&self.running).as_ref().map(|r| (r.handle.clone(), r.display, r.used.clone()));
        if let Some((handle, display, used)) = running {
            handle.set_access(Config { remote: used.remote, ..next.core(display) });
            self.dress_all();
            if used.needs_restart(&next) && handle.clients().is_empty() {
                self.stop();
                self.start()?;
            }
        }
        self.follow_web();
        self.log("info", "log.settingsSaved", json!({}), "The settings are saved".into());
        self.send_status();
        Ok(next)
    }

    pub fn call(self: &Arc<Self>, command: &str, args: Value) -> Result<Value, String> {
        if let Some(r) = self.reach_call(command, &args) {
            return r;
        }
        if let Some(r) = self.desk_call(command, &args) {
            return r;
        }
        if let Some(r) = self.web_call(command, &args) {
            return r;
        }
        match command {
            "status" => {}
            "start" => self.start()?,
            "stop" => self.stop(),
            "restart" => {
                self.stop();
                self.start()?;
            }
            "getConfig" => return Ok(json!(self.settings())),
            "defaults" => return Ok(json!(Settings::default())),
            "setConfig" => {
                let next: Settings = serde_json::from_value(args["config"].clone()).map_err(|e| e.to_string())?;
                return Ok(json!(self.set_settings(next)?));
            }
            "setTheme" => return self.set_theme(&args).map(|_| Value::Null),
            "newCookie" => return Ok(json!(new_cookie())),
            "validAddress" => return Ok(json!(args["address"].as_str().is_some_and(|a| a.trim().parse::<IpAddr>().is_ok()))),
            "clients" => return Ok(self.clients()),
            "disconnect" => {
                let id = args["id"].as_u64().ok_or("no id")? as u32;
                if let Some(h) = self.handle() {
                    h.kill(id);
                }
                return Ok(Value::Null);
            }
            "disconnectAll" => {
                if let Some(h) = self.handle() {
                    h.clients().iter().for_each(|c| h.kill(c.id));
                }
                return Ok(Value::Null);
            }
            "logs" => {
                let after = args["after"].as_u64().unwrap_or(0);
                return Ok(json!(lock(&self.logs).list.iter().filter(|e| e.id > after).collect::<Vec<_>>()));
            }
            "clearLogs" => {
                lock(&self.logs).list.clear();
                return Ok(Value::Null);
            }
            "setAutostart" => {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                system::set_autostart(args["enabled"].as_bool().unwrap_or(false), &exe.to_string_lossy())?;
                return Ok(json!(system::autostart_enabled()));
            }
            other => return Err(format!("unknown command {other}")),
        }
        Ok(self.status())
    }
}

/// The protocol's names of its errors.
fn error_name(code: u8) -> String {
    const NAMES: [&str; 17] = ["Request", "Value", "Window", "Pixmap", "Atom", "Cursor", "Font", "Match", "Drawable", "Access", "Alloc", "Colormap", "GContext", "IDChoice", "Name", "Length", "Implementation"];
    NAMES.get((code as usize).wrapping_sub(1)).map(|n| format!("Bad{n}")).unwrap_or_else(|| format!("error {code}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    fn engine(name: &str, display: u16) -> (Arc<Engine>, Receiver<Event>, PathBuf) {
        let dir = std::env::temp_dir().join(format!("myx-engine-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("config.json");
        Settings { display, next_free: false, ..Default::default() }.save(&path).unwrap();
        let (e, rx) = Engine::new(path, Show::Nothing);
        (e, rx, dir)
    }

    /// Opens a connection the way a program does; the server's first answer byte (1 = let in).
    fn connect(display: u16, cookie: &[u8]) -> (TcpStream, u8) {
        let mut s = TcpStream::connect(("127.0.0.1", 6000 + display)).unwrap();
        s.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
        let name: &[u8] = if cookie.is_empty() { b"" } else { b"MIT-MAGIC-COOKIE-1" };
        let mut b = vec![b'l', 0, 11, 0, 0, 0];
        b.extend((name.len() as u16).to_le_bytes());
        b.extend((cookie.len() as u16).to_le_bytes());
        b.extend([0, 0]);
        b.extend(name);
        b.resize(b.len().div_ceil(4) * 4, 0);
        b.extend(cookie);
        b.resize(b.len().div_ceil(4) * 4, 0);
        s.write_all(&b).unwrap();
        let mut first = [0u8; 8];
        s.read_exact(&mut first).unwrap();
        (s, first[0])
    }

    #[test]
    fn starts_lists_disconnects_and_starts_again() {
        let (e, rx, dir) = engine("life", 71);
        for round in 0..2 {
            e.call("start", Value::Null).unwrap();
            assert_eq!(e.status()["running"], true, "round {round}");
            let (s, ok) = connect(71, b"");
            assert_eq!(ok, 1);
            let list = e.clients();
            assert_eq!(list.as_array().unwrap().len(), 1);
            e.call("disconnect", json!({ "id": list[0]["id"] })).unwrap();
            // The server closes the connection: reading ends.
            let mut rest = Vec::new();
            let _ = (&s).read_to_end(&mut rest);
            for _ in 0..50 {
                if e.clients().as_array().unwrap().is_empty() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            assert_eq!(e.clients(), json!([]));
            e.call("stop", Value::Null).unwrap();
            assert!(!e.is_running());
            assert!(TcpStream::connect_timeout(&([127, 0, 0, 1], 6071).into(), std::time::Duration::from_millis(300)).is_err(), "the port is closed");
        }
        let keys: Vec<_> = rx.try_iter().filter_map(|e| if let Event::Log(l) = e { Some(l.key) } else { None }).collect();
        for k in ["log.started", "log.connected", "log.closed", "log.stopped"] {
            assert!(keys.contains(&k), "{k} in {keys:?}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_taken_display_is_refused_or_the_next_one_is_used() {
        let (a, _ra, d1) = engine("taken-a", 73);
        let (b, _rb, d2) = engine("taken-b", 73);
        a.start().unwrap();
        assert_eq!(b.start().unwrap_err(), "displayInUse");
        assert_eq!(b.status()["error"], "displayInUse");
        let s = Settings { next_free: true, ..b.settings() };
        b.call("setConfig", json!({ "config": s })).unwrap();
        b.start().unwrap();
        assert_eq!(b.display(), Some(74));
        a.stop();
        b.stop();
        let _ = (std::fs::remove_dir_all(d1), std::fs::remove_dir_all(d2));
    }

    #[test]
    fn the_key_counts_at_once_and_settings_are_kept() {
        let (e, _rx, dir) = engine("key", 76);
        e.start().unwrap();
        let (held, ok) = connect(76, b"");
        assert_eq!(ok, 1);
        let saved: Settings = serde_json::from_value(e.call("setConfig", json!({ "config": Settings { cookie_on: true, ..e.settings() } })).unwrap()).unwrap();
        assert_eq!(saved.cookie.len(), 32, "a key is made");
        assert_eq!(connect(76, b"").1, 0, "without the key");
        assert_eq!(connect(76, &[1; 16]).1, 0, "a wrong key");
        assert_eq!(connect(76, &unhex(&saved.cookie).unwrap()).1, 1);
        // Another display waits while a program is connected, and is used after a restart.
        e.call("setConfig", json!({ "config": Settings { display: 77, ..saved.clone() } })).unwrap();
        assert_eq!((e.status()["restartNeeded"].clone(), e.display()), (json!(true), Some(76)));
        drop(held);
        e.call("restart", Value::Null).unwrap();
        assert_eq!((e.status()["restartNeeded"].clone(), e.display()), (json!(false), Some(77)));
        e.stop();
        assert_eq!(Settings::load(&dir.join("config.json")).display, 77);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn bad_settings_are_refused_and_a_broken_file_gives_the_defaults() {
        let (e, _rx, dir) = engine("bad", 78);
        let before = e.settings();
        let allow = |address: &str| json!({ "config": { "allow": [{ "address": address }] } });
        assert_eq!(e.call("setConfig", allow("not an address")).unwrap_err(), "badAddress");
        assert_eq!(e.call("setConfig", json!({ "config": { "cookie": "12" } })).unwrap_err(), "badCookie");
        assert_eq!(e.settings(), before, "nothing changed");
        assert!(e.call("setConfig", allow(" 192.168.0.7 ")).is_ok());
        assert_eq!(e.settings().allow[0].address, "192.168.0.7");
        std::fs::write(dir.join("config.json"), "{ nonsense").unwrap();
        assert_eq!(Settings::load(&dir.join("config.json")), Settings::default());
        assert_ne!(new_cookie(), new_cookie());
        let _ = std::fs::remove_dir_all(dir);
    }
}
