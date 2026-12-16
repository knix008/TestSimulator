//! The management page and the X windows in a browser: an X server of its own whose windows the browser
//! shows. Switched on in the window's settings, or the whole program started as that (`--web`).
use crate::engine::{lock, Engine, Settings, Show};
use crate::system;
use myx_core::host::Screen;
use myx_web::{Door, Lock, Stage, Web};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;

/// The page's files, out of the program.
pub type Files = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

/// The X server of the browser starts looking for a free display here, away from the window's own.
const DISPLAY: u16 = 20;

pub struct Served {
    pub engine: Arc<Engine>,
    pub web: Arc<Web>,
    /// The settings it was started with.
    used: (u16, bool, String),
}

struct Page {
    engine: Arc<Engine>,
    files: Files,
}
impl Door for Page {
    fn call(&self, command: &str, args: Value) -> Result<Value, String> {
        // These are the matters of whoever sits at the computer.
        if command.starts_with("web") || command == "setAutostart" {
            return Err("notHere".into());
        }
        self.engine.call(command, args)
    }
    fn asset(&self, path: &str) -> Option<Vec<u8>> {
        (self.files)(path)
    }
}

impl Served {
    pub fn start(files: Files, dir: PathBuf, password: String, port: u16, everyone: bool) -> std::io::Result<Served> {
        let path = dir.join("config.json");
        if !path.exists() {
            let _ = Settings { display: DISPLAY, ..Default::default() }.save(&path);
        }
        let stage = Stage::new(None, Screen { w: 1280, h: 800, dpi: 96 }, vec![]);
        let (engine, events) = Engine::new(path, Show::Stage(stage.clone()));
        let lock = Lock { password: (!password.is_empty()).then(|| password.clone()), key: myx_web::random() };
        let web = Web::start(stage.clone(), Arc::new(Page { engine: engine.clone(), files }), lock, port, everyone)?;
        std::thread::spawn(move || events.iter().for_each(|e| stage.event(&json!(e))));
        if engine.settings().start_listening {
            let e = engine.clone();
            std::thread::spawn(move || drop(e.start()));
        }
        Ok(Served { engine, web, used: (port, everyone, password) })
    }

    pub fn stop(&self) {
        self.web.stop();
        self.engine.close_desks();
        self.engine.reach.close_all();
        self.engine.stop();
    }
}

impl Engine {
    /// Opens, changes or closes the browser access as the settings say.
    pub fn follow_web(&self) {
        let Some(files) = lock(&self.files).clone() else { return };
        let s = self.settings();
        let wanted = s.web.then(|| (s.web_port, s.web_everyone, s.web_password.clone()));
        let mut now = lock(&self.served);
        if now.as_ref().map(|n| n.used.clone()) == wanted {
            return;
        }
        if let Some(old) = now.take() {
            old.stop();
            self.log("info", "log.webClosed", json!({}), "The browser access is closed".into());
        }
        let mut error = String::new();
        if let Some((port, everyone, password)) = wanted {
            match Served::start(files, self.dir().join("web"), password, port, everyone) {
                Ok(n) => {
                    self.log("info", "log.webOpen", json!({ "port": n.web.at.port() }), format!("The browser access is open on port {}", n.web.at.port()));
                    *now = Some(n);
                }
                Err(e) => {
                    error = if e.kind() == std::io::ErrorKind::AddrInUse { "webPortInUse".into() } else { e.to_string() };
                    self.log("error", "log.webFailed", json!({ "port": port, "error": e.to_string() }), format!("The browser access could not open port {port}: {e}"));
                }
            }
        }
        *lock(&self.web_error) = error;
    }

    pub fn close_web(&self) {
        if let Some(n) = lock(&self.served).take() {
            n.stop();
        }
    }

    pub fn web_status(&self) -> Value {
        let now = lock(&self.served);
        json!({
            "on": now.is_some(),
            "port": now.as_ref().map(|n| n.web.at.port()),
            "everyone": now.as_ref().is_some_and(|n| n.used.1),
            "pages": now.as_ref().map_or(0, |n| n.web.stage.viewers()),
            "error": *lock(&self.web_error),
        })
    }

    pub fn web_call(&self, command: &str, args: &Value) -> Option<Result<Value, String>> {
        Some(match command {
            // The address that lets in whoever sits here, for the browser of this computer.
            "webAddress" => lock(&self.served).as_ref().map(|n| json!(n.web.address())).ok_or("webOff".into()),
            "webHash" => {
                let p = args["password"].as_str().unwrap_or("");
                if p.chars().count() < 8 { Err("shortPassword".into()) } else { Ok(json!(myx_web::hash(p))) }
            }
            _ => return None,
        })
    }
}

/// `MyXWindows --web [--port N] [--everyone]`: no window here, only the browser access.
pub fn run(files: Files) -> i32 {
    console();
    let args: Vec<String> = std::env::args().collect();
    let own = Settings::load(&system::config_dir().join("config.json"));
    let port = match args.iter().position(|a| a == "--port").map(|i| args.get(i + 1).and_then(|p| p.parse::<u16>().ok())) {
        Some(Some(p)) => p,
        Some(None) => {
            eprintln!("--port needs a number from 0 to 65535");
            return 2;
        }
        None => own.web_port,
    };
    let everyone = args.iter().any(|a| a == "--everyone");
    let password = std::env::var("MYX_WEB_PASSWORD").ok().filter(|p| !p.is_empty()).map(|p| myx_web::hash(&p)).unwrap_or(own.web_password);
    let has_password = !password.is_empty();
    let s = match Served::start(files, system::config_dir().join("web"), password, port, everyone) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Port {port} cannot be opened: {e}");
            return 1;
        }
    };
    let address = s.web.address();
    println!("MyXWindows {} in the browser:\n  {address}", env!("CARGO_PKG_VERSION"));
    if everyone {
        let rest = address.split_once(&format!(":{}", s.web.at.port())).map_or("", |a| a.1);
        for a in system::addresses().iter().filter(|a| !a.loopback && !a.ipv6) {
            println!("  http://{}:{}{rest}", a.ip, s.web.at.port());
        }
    }
    println!("Whoever has this address can run programs here. {}", if has_password { "Without the key the page asks for the password." } else { "MYX_WEB_PASSWORD sets a password to sign in with." });
    println!("Ctrl+C ends it.");
    loop {
        std::thread::park();
    }
}

/// A program with a window has no console on Windows: the one it was started from is used.
fn console() {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn AttachConsole(process: u32) -> i32;
            fn GetStdHandle(which: u32) -> *mut std::ffi::c_void;
            fn SetStdHandle(which: u32, h: *mut std::ffi::c_void) -> i32;
        }
        use std::os::windows::io::IntoRawHandle;
        // SAFETY: plain Win32 calls; the handle given to SetStdHandle stays open for good.
        unsafe {
            // Output that goes to a file or a pipe is there already.
            if !GetStdHandle(-11i32 as u32).is_null() {
                return;
            }
            if AttachConsole(u32::MAX) != 0 {
                for which in [-11i32, -12] {
                    if let Ok(f) = std::fs::OpenOptions::new().read(true).write(true).open("CONOUT$") {
                        SetStdHandle(which as u32, f.into_raw_handle() as _);
                    }
                }
            }
        }
    }
}
