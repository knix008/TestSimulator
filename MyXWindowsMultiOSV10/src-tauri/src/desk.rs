//! Whole desktops: each has an X server of its own whose root window is one window here. The desktop
//! environment runs on a connected system, or a display manager (XDMCP) brings its login screen.
use crate::engine::{lock, Engine, Event};
use crate::reach::{text, Way};
use myx_core::{Config, Handle, Log};
use myx_remote::xdmcp::{self, Trouble};
use myx_remote::{Notice, Wsl, XServer};
use serde_json::{json, Value};
use std::net::{SocketAddr, TcpListener, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Desktop environments and window managers looked for on a connected system, the complete ones first.
pub const DESKTOPS: &[&str] = &[
    "startxfce4", "startplasma-x11", "gnome-session", "mate-session", "cinnamon-session", "startlxqt", "startlxde", "enlightenment_start", "icewm-session", "openbox-session", "startfluxbox", "fluxbox", "i3", "awesome",
    "jwm", "fvwm3", "fvwm", "wmaker", "ctwm", "twm",
];

pub struct Desk {
    id: u32,
    name: String,
    kind: &'static str,
    command: String,
    display: u16,
    handle: Handle,
    stop: Arc<AtomicBool>,
    /// The way of its own into a Linux system inside this computer.
    wsl: Mutex<Option<Arc<Wsl>>>,
}

/// Runs a desktop in a session of its own, so that it does not meet one that is already running there.
fn script(command: &str) -> String {
    let quoted = command.replace('\'', r"'\''");
    let inside = format!(
        "export XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb; unset WAYLAND_DISPLAY; c='{quoted}'; if command -v dbus-run-session >/dev/null 2>&1; then exec dbus-run-session -- sh -c \"$c\"; else exec sh -c \"$c\"; fi"
    );
    format!("sh -c '{}'", inside.replace('\'', r"'\''"))
}

impl Engine {
    fn desks_json(&self) -> Value {
        lock(&self.reach.desks).iter().map(|d| json!({ "id": d.id, "name": d.name, "kind": d.kind, "command": d.command, "display": d.display, "programs": d.handle.clients().len() })).collect()
    }
    fn send_desks(&self) {
        self.send(Event::Desks { desks: self.desks_json() });
    }

    /// A display number for a desktop that nobody uses now.
    fn free_display(&self, remote: bool) -> Option<u16> {
        let from = self.display().unwrap_or(0) + 1;
        (from..100).find(|d| TcpListener::bind((if remote { "0.0.0.0" } else { "127.0.0.1" }, 6000 + d)).is_ok())
    }

    /// Opens the window with its server; it is in the list from here on.
    fn new_desk(self: &Arc<Self>, name: String, kind: &'static str, command: &str, display: u16, args: &Value, access: Config) -> Result<Arc<Desk>, String> {
        let size = |k: &str, low: i64, usual: i64| args[k].as_i64().unwrap_or(usual).clamp(low, 16384) as i32;
        let (w, h) = (size("width", 320, 1280), size("height", 240, 800));
        let korean = text(args, "language") != "en";
        let id = self.reach.number();
        let me = Arc::downgrade(self);
        let title = name.clone();
        let logger: myx_core::Logger = Arc::new(move |l| {
            let Some(e) = me.upgrade() else { return };
            match l {
                // The server's own thread says this: it cannot wait for itself.
                Log::DesktopClosed => drop(std::thread::spawn(move || e.close_desk(id))),
                Log::Connected { .. } | Log::Closed { .. } => drop(std::thread::spawn(move || e.send_desks())),
                Log::Refused { addr, reason } => e.log("warn", "log.refused", json!({ "address": addr, "reason": reason }), format!("{title}: refused a program from {addr}: {reason}")),
                _ => {}
            }
        });
        let settings = self.settings();
        let mut options = settings.window_options();
        options.full = args["full"].as_bool().unwrap_or(false);
        options.full_label = if korean { "전체 화면" } else { "Full screen" };
        options.activate = !crate::system::quiet();
        let cfg = Config { display, desktop: Some((w, h, name.clone())), clipboard: settings.clipboard_mode(), ..access };
        let handle = myx_core::start(cfg, logger, self.hoster(options, Some((w, h)))).map_err(|e| e.to_string())?;
        self.dress(&handle, display);
        let d = Arc::new(Desk { id, name, kind, command: command.into(), display, handle, stop: Default::default(), wsl: Default::default() });
        lock(&self.reach.desks).push(d.clone());
        self.log("info", "log.deskOpen", json!({ "name": d.name, "display": display }), format!("Desktop {} opened on display {display}", d.name));
        self.send_desks();
        Ok(d)
    }

    pub fn close_desk(&self, id: u32) {
        let d = {
            let mut all = lock(&self.reach.desks);
            let Some(at) = all.iter().position(|d| d.id == id) else { return };
            all.remove(at)
        };
        d.stop.store(true, Ordering::Relaxed);
        d.handle.stop();
        if let Some(w) = lock(&d.wsl).take() {
            w.close();
        }
        self.log("info", "log.deskClosed", json!({ "name": d.name }), format!("Desktop {} closed", d.name));
        self.send_desks();
    }
    pub(crate) fn desk_handles(&self) -> Vec<(Handle, u16)> {
        lock(&self.reach.desks).iter().map(|d| (d.handle.clone(), d.display)).collect()
    }
    pub fn close_desks(&self) {
        let all: Vec<u32> = lock(&self.reach.desks).iter().map(|d| d.id).collect();
        all.into_iter().for_each(|id| self.close_desk(id));
    }

    /// The desktop environment of a connected system.
    fn open_desktop(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let s = self.session(args)?;
        let command = text(args, "command");
        if command.is_empty() {
            return Err("noCommand".into());
        }
        // Only programs with this key come in: the way there shows it, nobody else on this computer knows it.
        let mut key = vec![0u8; 16];
        getrandom::fill(&mut key).map_err(|e| e.to_string())?;
        let display = self.free_display(false).ok_or("displayInUse")?;
        let d = self.new_desk(s.name.clone(), if matches!(s.way, Way::Ssh(_)) { "ssh" } else { "wsl" }, &command, display, args, Config { cookie: Some(key.clone()), ..Default::default() })?;
        let x: XServer = Arc::new(move || Some((6000 + display, Some(key.clone()))));
        let (me, id, name, what) = (self.clone(), d.id, s.name.clone(), command.clone());
        let tell = move |n: Notice| match n {
            Notice::Output(line) => me.log("debug", "log.said", json!({ "command": what, "text": line }), format!("{what}: {line}")),
            Notice::NoX => me.log("error", "log.noX", json!({ "name": name }), format!("{name} does not forward X11")),
            Notice::Ended(code) => {
                if code == Some(127) {
                    me.log("error", "log.notThere", json!({ "command": what, "name": name }), format!("{name} has no program {what}"));
                }
                // Some start scripts end while the desktop goes on.
                std::thread::sleep(Duration::from_secs(2));
                if lock(&me.reach.desks).iter().find(|d| d.id == id).is_some_and(|d| d.handle.clients().is_empty()) {
                    me.close_desk(id);
                }
            }
        };
        let begun = match &s.way {
            Way::Ssh(c) => c.run_on(x, &script(&command), tell).map_err(|e| format!("{e:?}")),
            Way::Wsl(w) => Wsl::connect(&w.name, x).map_err(|e| format!("{e:?}")).map(|own| {
                own.run(&script(&command), tell);
                *lock(&d.wsl) = Some(Arc::new(own));
            }),
        };
        if let Err(e) = begun {
            self.close_desk(d.id);
            return Err(e);
        }
        Ok(json!({ "id": d.id }))
    }

    /// The login screen of a display manager.
    fn open_login(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let host = text(args, "host");
        let port = args["port"].as_u64().unwrap_or(xdmcp::PORT as u64) as u16;
        let no = |code: &str, detail: String| Ok(json!({ "refused": code, "detail": detail }));
        if host.is_empty() {
            return Err("badTarget".into());
        }
        let to: SocketAddr = match (host.as_str(), port).to_socket_addrs().map(|mut a| a.next()) {
            Ok(Some(a)) => a,
            Ok(None) => return no("unreachable", host),
            Err(e) => return no("unreachable", e.to_string()),
        };
        let display = self.free_display(true).ok_or("displayInUse")?;
        let accepted = match xdmcp::request(to, display, &AtomicBool::new(false)) {
            Ok(a) => a,
            Err(Trouble::Declined(d)) => return no("xdmcpDeclined", d),
            Err(Trouble::Network(d)) => return no("unreachable", d),
            Err(_) => return no("xdmcpSilent", String::new()),
        };
        // Only that system may come, and only with the key it was told.
        let access = Config { remote: !to.ip().is_loopback(), allow: vec![to.ip()], cookie: accepted.key.clone(), ..Default::default() };
        let d = self.new_desk(host, "xdmcp", "", display, args, access)?;
        let me = self.clone();
        std::thread::spawn(move || {
            let r = accepted.manage(|| d.handle.clients().len(), &d.stop);
            match r {
                Err(Trouble::Declined(t)) => me.log("error", "log.xdmcpDeclined", json!({ "name": d.name, "text": t }), format!("{} does not give a session: {t}", d.name)),
                Err(Trouble::Silent) => me.log("error", "log.xdmcpSilent", json!({ "name": d.name }), format!("{} did not connect: a firewall may be in between", d.name)),
                _ => {}
            }
            me.close_desk(d.id);
        });
        Ok(json!({ "id": lock(&self.reach.desks).last().map(|d| d.id) }))
    }

    pub fn desk_call(self: &Arc<Self>, command: &str, args: &Value) -> Option<Result<Value, String>> {
        Some(match command {
            "desktops" => Ok(self.desks_json()),
            "openDesktop" => self.open_desktop(args),
            "openLogin" => self.open_login(args),
            "findLogins" => {
                let host = text(args, "host");
                let port = args["port"].as_u64().unwrap_or(xdmcp::PORT as u64) as u16;
                let to: Vec<SocketAddr> = if host.is_empty() { xdmcp::broadcasts() } else { (host.as_str(), port).to_socket_addrs().map(|a| a.collect()).unwrap_or_default() };
                let got = xdmcp::find(&to, Duration::from_secs(3), &AtomicBool::new(false));
                Ok(got.iter().map(|m| json!({ "ip": m.ip, "name": m.name, "status": m.status, "willing": m.willing })).collect())
            }
            "closeDesktop" => {
                self.close_desk(args["id"].as_u64().unwrap_or(0) as u32);
                Ok(Value::Null)
            }
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn commands_keep_their_quotes() {
        let s = super::script("x -t 'a b'");
        // Two shells take the quotes away again, one after the other.
        assert!(s.starts_with("sh -c '") && s.ends_with('\''));
        let once = s[7..s.len() - 1].replace(r"'\''", "'");
        assert!(once.contains(r"c='x -t '\''a b'\'''; if"), "{once}");
    }
}
