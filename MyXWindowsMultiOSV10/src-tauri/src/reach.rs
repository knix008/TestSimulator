//! What the user opens: MyXWindows' own X programs, and the programs of other systems found on the
//! network, named in the SSH settings, saved here, or running inside this computer (WSL).
use crate::engine::{lock, Engine, Event};
use crate::system;
use myx_apps::{Pipe, Server, Shell};
use myx_remote::{find, Auth, Notice, Refused, Ssh, Target, Wsl};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Programs looked for on a system that was connected: the page offers a button for each one there.
const KNOWN: &[&str] = &[
    "xterm", "xclock", "xeyes", "xcalc", "oclock", "xlogo", "xfontsel", "xev", "glxgears", "gnome-terminal", "konsole", "xfce4-terminal", "lxterminal", "gedit", "gnome-text-editor", "kate", "mousepad",
    "xed", "gvim", "emacs", "nautilus", "dolphin", "thunar", "pcmanfm", "firefox", "chromium", "google-chrome", "gimp", "inkscape", "libreoffice", "gnome-system-monitor", "gnome-calculator", "code", "virt-manager",
    "wireshark",
];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// A key file; empty for the usual ones.
    pub key: String,
    /// What opens right after connecting: nothing, "terminal" or a command.
    pub open: String,
}

pub enum Way {
    Ssh(Ssh),
    Wsl(Wsl),
}

pub struct Session {
    id: u32,
    pub name: String,
    pub way: Way,
    programs: Vec<String>,
    desktops: Vec<String>,
    started: Mutex<Vec<(u32, String)>>,
}

impl Session {
    fn closed(&self) -> bool {
        match &self.way {
            Way::Ssh(s) => s.is_closed(),
            Way::Wsl(w) => w.is_closed(),
        }
    }
}

#[derive(Default)]
struct Search {
    found: Vec<find::Found>,
    asked: usize,
    total: usize,
    running: Option<Arc<AtomicBool>>,
}

pub struct Reach {
    dir: PathBuf,
    rt: tokio::runtime::Runtime,
    sessions: Mutex<Vec<Arc<Session>>>,
    next: Mutex<u32>,
    search: Mutex<Search>,
    wsl: Mutex<Option<Vec<String>>>,
    pub desks: Mutex<Vec<Arc<crate::desk::Desk>>>,
}

pub fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().trim().to_string()
}

impl Reach {
    pub fn new(dir: PathBuf) -> Reach {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).thread_name("reach").enable_all().build().expect("the network's threads");
        Reach { dir, rt, sessions: Default::default(), next: Mutex::new(1), search: Default::default(), wsl: Default::default(), desks: Default::default() }
    }

    /// A number of its own for a session, a started command or a desktop.
    pub fn number(&self) -> u32 {
        let mut n = lock(&self.next);
        *n += 1;
        *n - 1
    }

    fn saved(&self) -> Vec<Saved> {
        std::fs::read_to_string(self.dir.join("systems.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }
    fn save(&self, list: &[Saved]) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let file = self.dir.join("systems.json");
        let aside = file.with_extension("json.new");
        std::fs::write(&aside, serde_json::to_string_pretty(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&aside, &file).map_err(|e| e.to_string())
    }

    fn sessions_json(&self) -> Value {
        let mut all = lock(&self.sessions);
        all.retain(|s| !s.closed());
        all.iter()
            .map(|s| {
                let (kind, host, user, port) = match &s.way {
                    Way::Ssh(c) => ("ssh", c.target.host.clone(), c.target.user.clone(), c.target.port),
                    Way::Wsl(w) => ("wsl", w.name.clone(), String::new(), 0),
                };
                json!({ "id": s.id, "name": s.name, "kind": kind, "host": host, "user": user, "port": port, "programs": s.programs, "desktops": s.desktops,
                    "started": lock(&s.started).iter().map(|(n, c)| json!({ "id": n, "command": c })).collect::<Vec<_>>() })
            })
            .collect()
    }

    fn search_json(&self) -> Value {
        let s = lock(&self.search);
        json!({
            "running": s.running.is_some(), "asked": s.asked, "total": s.total,
            "found": s.found.iter().map(|f| json!({ "ip": f.ip, "port": f.port, "name": f.name, "version": f.version })).collect::<Vec<_>>(),
        })
    }

    pub fn close_all(&self) {
        for s in std::mem::take(&mut *lock(&self.sessions)) {
            match &s.way {
                Way::Ssh(c) => c.close(),
                Way::Wsl(w) => w.close(),
            }
        }
    }
}

impl Engine {
    fn send_sessions(&self) {
        self.send(Event::Sessions { sessions: self.reach.sessions_json() });
    }

    fn server(self: &Arc<Self>) -> Result<Server, String> {
        self.start()?;
        let display = self.display().ok_or("stopped")?;
        Ok(Server { display, cookie: self.cookie() })
    }

    fn x_server(self: &Arc<Self>) -> myx_remote::XServer {
        let me = Arc::downgrade(self);
        Arc::new(move || {
            let e = me.upgrade()?;
            Some((6000 + e.display()?, e.cookie()))
        })
    }

    fn open_app(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let (id, korean) = (text(args, "id"), text(args, "language") != "en");
        let server = self.server()?;
        let done = if let Some(done) = myx_apps::open(&server, &id, korean) {
            done
        } else if id == "terminal" {
            let (program, shell_args): (String, Vec<String>) =
                if cfg!(windows) { ("powershell.exe".into(), vec!["-NoLogo".into()]) } else { (std::env::var("SHELL").unwrap_or("/bin/sh".into()), vec!["-l".into()]) };
            let env = vec![("DISPLAY".into(), format!("127.0.0.1:{}", server.display))];
            myx_apps::local(&Shell { program, args: shell_args, env })
                .and_then(|pipe| myx_apps::open_terminal(&server, pipe, &format!("{} - {}", if korean { "터미널" } else { "Terminal" }, system::host_name())))
        } else {
            return Err("unknownApp".into());
        };
        done.map_err(|e| e.to_string())?;
        Ok(Value::Null)
    }

    fn systems(&self, fresh: bool) -> Value {
        let wsl = {
            let mut w = lock(&self.reach.wsl);
            if fresh || w.is_none() {
                *w = Some(find::wsl());
            }
            w.clone().unwrap_or_default()
        };
        // A run with a folder of its own does not look into the user's SSH settings.
        let named = match dirs::home_dir() {
            Some(h) if !system::standalone() => find::ssh_config(&h.join(".ssh").join("config")),
            _ => vec![],
        };
        // Made-up addresses (the documents' pictures) come with a made-up network.
        let networks: Vec<Value> = if std::env::var_os("MYX_ADDRESSES").is_some() {
            vec![json!({ "range": "192.168.0.0/24", "interface": "lan" })]
        } else {
            find::networks().iter().map(|n| json!({ "range": n.cidr(), "interface": n.interface })).collect()
        };
        json!({
            "saved": self.reach.saved(),
            "named": named.iter().map(|n| json!({ "name": n.name, "host": n.host, "user": n.user, "port": n.port, "key": n.key })).collect::<Vec<_>>(),
            "wsl": if std::env::var_os("MYX_NO_WSL").is_some() { vec![] } else { wsl },
            "networks": networks,
            "user": system::user_name(),
        })
    }

    fn search(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let port = args["port"].as_u64().filter(|p| (1..65536).contains(p)).unwrap_or(22) as u16;
        let mut all: Vec<SocketAddr> = Vec::new();
        for r in args["ranges"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            all.extend(find::addresses(r).ok_or("badRange")?.into_iter().map(|a| SocketAddr::new(a.into(), port)));
        }
        if all.is_empty() || all.len() > 8192 {
            return Err("badRange".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut s = lock(&self.reach.search);
            if let Some(old) = s.running.take() {
                old.store(true, Ordering::Relaxed);
            }
            *s = Search { total: all.len(), running: Some(stop.clone()), ..Default::default() };
        }
        self.send(Event::Search { search: self.reach.search_json() });
        let (a, b, c) = (self.clone(), self.clone(), self.clone());
        let (mine, also, last) = (stop.clone(), stop.clone(), stop.clone());
        let count = all.len();
        self.reach.rt.spawn(async move {
            let found = move |f: find::Found| {
                if !mine.load(Ordering::Relaxed) {
                    let mut s = lock(&a.reach.search);
                    s.found.push(f);
                    s.found.sort_by_key(|f| (f.ip, f.port));
                    drop(s);
                    a.send(Event::Search { search: a.reach.search_json() });
                }
            };
            let asked = move |n: usize| {
                if also.load(Ordering::Relaxed) {
                    return;
                }
                lock(&b.reach.search).asked = n;
                if n % 16 == 0 || n == count {
                    b.send(Event::Search { search: b.reach.search_json() });
                }
            };
            find::search(all, stop, found, asked).await;
            if !last.load(Ordering::Relaxed) {
                let n = {
                    let mut s = lock(&c.reach.search);
                    s.running = None;
                    s.found.len()
                };
                c.log("info", "log.searched", json!({ "n": n, "total": count }), format!("Searched {count} addresses: {n} systems"));
                c.send(Event::Search { search: c.reach.search_json() });
            }
        });
        Ok(Value::Null)
    }

    fn stop_search(&self) {
        {
            let mut s = lock(&self.reach.search);
            if let Some(stop) = s.running.take() {
                stop.store(true, Ordering::Relaxed);
            }
        }
        self.send(Event::Search { search: self.reach.search_json() });
    }

    /// Answers `{id}` once connected, or `{refused, fingerprint?, detail?}`: the page asks the user and tries again.
    fn connect_system(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        self.server()?;
        let x = self.x_server();
        let wsl = text(args, "wsl");
        let (name, made) = if !wsl.is_empty() {
            if let Some(s) = lock(&self.reach.sessions).iter().find(|s| !s.closed() && matches!(&s.way, Way::Wsl(w) if w.name == wsl)) {
                return Ok(json!({ "id": s.id }));
            }
            (wsl.clone(), Wsl::connect(&wsl, x).map(Way::Wsl))
        } else {
            let target = Target { host: text(args, "host"), port: args["port"].as_u64().unwrap_or(22) as u16, user: text(args, "user") };
            if target.host.is_empty() || target.user.is_empty() || target.port == 0 {
                return Err("badTarget".into());
            }
            let some = |k: &str| args[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
            let auth = Auth { password: some("password"), key: some("key").map(Into::into), passphrase: some("passphrase"), usual: !system::standalone() };
            let mut known = vec![self.reach.dir.join("known_hosts")];
            if !system::standalone() {
                known.extend(dirs::home_dir().map(|h| h.join(".ssh").join("known_hosts")));
            }
            let name = some("name").unwrap_or_else(|| format!("{}@{}", target.user, target.host));
            (name, Ssh::connect(self.reach.rt.handle(), target, auth, some("accept"), known, x).map(Way::Ssh))
        };
        let way = match made {
            Ok(w) => w,
            Err(r) => {
                let (code, fingerprint, detail) = match r {
                    Refused::NewHost { fingerprint } => ("newHost", fingerprint, String::new()),
                    Refused::ChangedHost { fingerprint } => ("changedHost", fingerprint, String::new()),
                    Refused::NeedPassword => ("needPassword", String::new(), String::new()),
                    Refused::WrongPassword => ("wrongPassword", String::new(), String::new()),
                    Refused::NeedPassphrase => ("needPassphrase", String::new(), String::new()),
                    Refused::BadKey => ("badKey", String::new(), String::new()),
                    Refused::Unreachable(d) => ("unreachable", String::new(), d),
                    Refused::Failed(d) if d == "python3" => ("noPython", String::new(), d),
                    Refused::Failed(d) => ("failed", String::new(), d),
                };
                return Ok(json!({ "refused": code, "fingerprint": fingerprint, "detail": detail }));
            }
        };
        let all = [KNOWN, crate::desk::DESKTOPS].concat();
        let there = match &way {
            Way::Ssh(s) => s.has(&all),
            Way::Wsl(w) => w.has(&all),
        };
        let (desktops, programs) = there.into_iter().partition(|p| crate::desk::DESKTOPS.contains(&p.as_str()));
        let id = self.reach.number();
        self.log("info", "log.systemOpen", json!({ "name": name }), format!("Connected to {name}"));
        lock(&self.reach.sessions).push(Arc::new(Session { id, name, way, programs, desktops, started: Default::default() }));
        self.send_sessions();
        Ok(json!({ "id": id }))
    }

    pub fn session(&self, args: &Value) -> Result<Arc<Session>, String> {
        let id = args["id"].as_u64().unwrap_or(0) as u32;
        let s = lock(&self.reach.sessions).iter().find(|s| s.id == id).cloned();
        match s {
            Some(s) if !s.closed() => Ok(s),
            _ => {
                self.send_sessions();
                Err("systemGone".into())
            }
        }
    }

    /// Opens a terminal on a connected system, or runs a command there.
    fn open_on(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let s = self.session(args)?;
        let server = self.server()?;
        let what = text(args, "what");
        if what == "terminal" {
            let pipe = match &s.way {
                Way::Ssh(c) => {
                    let (read, write, resize) = c.shell((90, 28)).map_err(|e| format!("{e:?}"))?;
                    Ok(Pipe { read, write, resize })
                }
                Way::Wsl(w) => {
                    let (program, args) = w.shell();
                    myx_apps::local(&Shell { program, args, env: vec![] })
                }
            };
            pipe.and_then(|p| myx_apps::open_terminal(&server, p, &s.name)).map_err(|e| e.to_string())?;
            return Ok(Value::Null);
        }
        if what.is_empty() {
            return Err("noCommand".into());
        }
        let number = self.reach.number();
        lock(&s.started).push((number, what.clone()));
        self.log("info", "log.runs", json!({ "name": s.name, "command": what }), format!("{}: {what}", s.name));
        let (me, mine, command) = (self.clone(), Arc::downgrade(&s), what.clone());
        let name = s.name.clone();
        let tell = move |n: Notice| match n {
            Notice::Output(line) => me.log("debug", "log.said", json!({ "command": command, "text": line }), format!("{command}: {line}")),
            Notice::NoX => me.log("error", "log.noX", json!({ "name": name }), format!("{name} does not forward X11")),
            Notice::Ended(code) => {
                if let Some(s) = mine.upgrade() {
                    lock(&s.started).retain(|(n, _)| *n != number);
                }
                match code {
                    Some(0) => me.log("info", "log.ended", json!({ "command": command }), format!("{command} has ended")),
                    Some(127) => me.log("error", "log.notThere", json!({ "command": command, "name": name }), format!("{name} has no program {command}")),
                    c => me.log("warn", "log.endedBad", json!({ "command": command, "code": c.map_or("-".into(), |c| c.to_string()) }), format!("{command} ended with {}", c.map_or("no code".into(), |c| c.to_string()))),
                }
                me.send_sessions();
            }
        };
        match &s.way {
            Way::Ssh(c) => c.run(&what, tell),
            Way::Wsl(w) => w.run(&what, tell),
        }
        self.send_sessions();
        Ok(Value::Null)
    }

    /// The commands of this part; None when it is another's.
    pub fn reach_call(self: &Arc<Self>, command: &str, args: &Value) -> Option<Result<Value, String>> {
        Some(match command {
            "openApp" => self.open_app(args),
            "systems" => Ok(self.systems(args["fresh"].as_bool().unwrap_or(false))),
            "search" => self.search(args),
            "stopSearch" => {
                self.stop_search();
                Ok(Value::Null)
            }
            "searchState" => Ok(self.reach.search_json()),
            "sessions" => Ok(self.reach.sessions_json()),
            "connectSystem" => self.connect_system(args),
            "openOn" => self.open_on(args),
            "closeSystem" => self.session(args).map(|s| {
                match &s.way {
                    Way::Ssh(c) => c.close(),
                    Way::Wsl(w) => w.close(),
                }
                lock(&self.reach.sessions).retain(|x| x.id != s.id);
                self.log("info", "log.systemClosed", json!({ "name": s.name }), format!("Disconnected from {}", s.name));
                self.send_sessions();
                Value::Null
            }),
            "saveSystem" => (|| {
                let s: Saved = serde_json::from_value(args["system"].clone()).map_err(|e| e.to_string())?;
                if s.name.trim().is_empty() || s.host.trim().is_empty() || s.user.trim().is_empty() || s.port == 0 {
                    return Err("badTarget".into());
                }
                let mut list = self.reach.saved();
                let old = text(args, "replace");
                list.retain(|x| x.name != s.name && x.name != old);
                list.push(s);
                list.sort_by_key(|x| x.name.to_lowercase());
                self.reach.save(&list)?;
                Ok(json!(list))
            })(),
            "removeSystem" => {
                let mut list = self.reach.saved();
                list.retain(|x| x.name != text(args, "name"));
                self.reach.save(&list).map(|_| json!(list))
            }
            _ => return None,
        })
    }
}
