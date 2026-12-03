//! `myfacetalk-web` — MyFaceTalk in a web browser.
//!
//! A browser page cannot listen for calls, so this program does it: it keeps the phone line (the peer
//! port) open and serves the page on this computer only. Open the printed address in a browser and keep
//! the tab open to receive calls. Browsers allow the camera and microphone on `localhost` pages.
//!
//! ```text
//! myfacetalk-web [--http-port 47580] [--peer-port 47554] [--data-dir DIR] [--static DIR]
//!               [--allow-origin URL]...
//! ```

use phone_core::{Config, Core, Hooks};
use serde_json::Value;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;

struct Console;

impl Hooks for Console {
    fn incoming(&self, call: &Value) {
        let who = call["name"].as_str().filter(|n| !n.is_empty()).unwrap_or_else(|| call["host"].as_str().unwrap_or("?"));
        println!("incoming call from {who} ({})", call["key"].as_str().unwrap_or(""));
    }
}

const HELP: &str = "MyFaceTalk web server

Usage: myfacetalk-web [options]
  --http-port N       page and UI port on this computer (default 47580)
  --peer-port N       phone port on the internal network (default: saved setting, 47554)
  --data-dir DIR      where contacts, messages and settings are kept
  --static DIR        the built page (default: ./web next to the program, else ./dist)
  --allow-origin URL  another page origin allowed to connect (development server)
  -h, --help          this text";

fn main() {
    let mut http_port = 47580u16;
    let mut peer_port = None;
    let mut data_dir = None;
    let mut static_dir = None;
    let mut origins = Vec::new();
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().unwrap_or_else(|| fail(&format!("{name} needs a value")));
        match arg.as_str() {
            "--http-port" => http_port = value("--http-port").parse().unwrap_or_else(|_| fail("bad --http-port")),
            "--peer-port" => peer_port = Some(value("--peer-port").parse().unwrap_or_else(|_| fail("bad --peer-port"))),
            "--data-dir" => data_dir = Some(PathBuf::from(value("--data-dir"))),
            "--static" => static_dir = Some(PathBuf::from(value("--static"))),
            "--allow-origin" => origins.push(value("--allow-origin")),
            "-h" | "--help" => {
                println!("{HELP}");
                return;
            }
            other => fail(&format!("unknown option {other}")),
        }
    }
    let static_dir = static_dir.or_else(default_static).unwrap_or_else(|| fail("page files not found; build them with `npm run build` or pass --static"));
    if !static_dir.join("index.html").is_file() {
        fail(&format!("{} has no index.html", static_dir.display()));
    }
    let data_dir = data_dir.unwrap_or_else(|| dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("MyFaceTalk-web"));

    let runtime = tokio::runtime::Runtime::new().expect("runtime");
    runtime.block_on(async move {
        let config = Config {
            data_dir: data_dir.clone(),
            ui_bind: SocketAddr::from((Ipv4Addr::LOCALHOST, http_port)),
            static_dir: Some(static_dir),
            allowed_origins: origins,
            peer_port,
            mode: "web".into(),
        };
        let core = match Core::start(config, Arc::new(Console)).await {
            Ok(core) => core,
            Err(e) => fail(&format!("cannot open port {http_port}: {e}")),
        };
        let listen = core.listen();
        println!("MyFaceTalk web {}", phone_core::VERSION);
        println!("  open      http://localhost:{}/", core.ui_addr().port());
        println!("  data      {}", data_dir.display());
        if listen["ok"] == true {
            println!("  phone     port {} on {}", listen["port"], phone_core::net::local_addresses().join(", "));
        } else {
            println!("  phone     port {} is not available: {}", listen["port"], listen["error"].as_str().unwrap_or(""));
        }
        let _ = tokio::signal::ctrl_c().await;
        core.shutdown().await;
    });
}

fn default_static() -> Option<PathBuf> {
    let beside = std::env::current_exe().ok()?.parent()?.join("web");
    if beside.join("index.html").is_file() {
        return Some(beside);
    }
    let dist = std::env::current_dir().ok()?.join("dist");
    dist.join("index.html").is_file().then_some(dist)
}

fn fail(text: &str) -> ! {
    eprintln!("myfacetalk-web: {text}");
    std::process::exit(2)
}
