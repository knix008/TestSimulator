//! myvncserver: MyVNCServer without a window. It shares this computer's screen (or a test picture)
//! and is managed from a browser: the admin console on the web port (/admin), the viewer at /.
//!
//!   myvncserver [--config FILE] [--port N] [--http-port N] [--password PW] [--view-password PW]
//!               [--admin-password PW] [--web-admin] [--display all|N] [--test-pattern]
//!               [--loopback] [--file-root DIR] [--no-http] [--web-root DIR] [--open] [--verbose]
//!   myvncserver control <status|stop|disconnect-all|reverse HOST[:PORT]> [--http-port N] [--admin-password PW]
//!   myvncserver service <install|uninstall|start|stop|status>   (Windows, as administrator)

use myvnc_core::config::{default_path, Config};
use myvnc_core::identity::Identity;
use myvnc_core::security::vncauth;
use myvnc_core::server::{Server, VERSION};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;

const HELP: &str = "MyVNCServer (headless) — shares this computer's screen over VNC.

USAGE
  myvncserver [options]
  myvncserver control <command> [--http-port N] [--admin-password PW]

OPTIONS
  --config FILE          settings file (default: the user's configuration folder)
  --port N               VNC port (default 5900)
  --http-port N          web port: browser viewer and admin console (default 5800)
  --password PW          set the VNC password (saved)
  --view-password PW     set the view-only password (saved)
  --admin-password PW    set the admin password (saved); needed to log in to /admin
  --web-admin            turn the browser admin console on (saved)
  --display all|N        share all displays or display N
  --test-pattern         share a moving test picture instead of the screen
  --loopback             accept connections from this computer only
  --file-root DIR        file transfer sees only DIR
  --no-http              no web port
  --web-root DIR         serve the web pages from DIR (development)
  --open                 open the admin console in the browser
  --verbose              also print the log to the terminal
  --version, --help

SERVICE (Windows; install, uninstall, start and stop need administrator rights)
  myvncserver service install     start with the computer; also shares the sign-in screen,
                                  the lock screen and administrator prompts
  myvncserver service uninstall | start | stop | status
  The service keeps its settings in %ProgramData%\\MyVNCServer (the user's are copied there once).

CONTROL COMMANDS (a running server, through its web port on this computer)
  status | stop | disconnect-all | reverse HOST[:PORT]
";

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn open_browser(url: &str) {
    let _ = if cfg!(windows) {
        std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn()
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).spawn()
    } else {
        std::process::Command::new("xdg-open").arg(url).spawn()
    };
}

/// A small HTTP POST to the local admin API.
fn post(port: u16, path: &str, token: &str, body: &str) -> Result<serde_json::Value, String> {
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).map_err(|e| format!("no server on port {port}: {e}"))?;
    s.set_read_timeout(Some(Duration::from_secs(15))).ok();
    let req = format!("POST {path} HTTP/1.1\r\nHost: localhost\r\nX-Admin-Token: {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 65536];
    loop {
        let n = s.read(&mut chunk).unwrap_or(0);
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf);
        if let Some(end) = text.find("\r\n\r\n") {
            let len: usize = text[..end].lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
            if buf.len() >= end + 4 + len {
                break;
            }
        }
    }
    let text = String::from_utf8_lossy(&buf).into_owned();
    let body = text.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
    let v: serde_json::Value = serde_json::from_str(body).map_err(|_| text.lines().next().unwrap_or("no answer").to_string())?;
    match v.get("error") {
        Some(e) => Err(e.as_str().unwrap_or("error").to_string()),
        None => Ok(v.get("ok").cloned().unwrap_or(v)),
    }
}

fn control(args: &[String]) -> i32 {
    let cfg = Config::load(&arg(args, "--config").map(PathBuf::from).unwrap_or_else(default_path));
    let port: u16 = arg(args, "--http-port").and_then(|p| p.parse().ok()).unwrap_or(cfg.http_port);
    let password = arg(args, "--admin-password").or_else(|| std::env::var("MYVNC_ADMIN_PASSWORD").ok()).unwrap_or_default();
    let login = serde_json::json!({ "password": password }).to_string();
    let token = match post(port, "/api/login", "", &login) {
        Ok(v) => v.get("token").and_then(|t| t.as_str()).unwrap_or("").to_string(),
        Err(e) => {
            eprintln!("Login failed: {e}");
            return 2;
        }
    };
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("status");
    let result = match cmd {
        "status" => post(port, "/api/status", &token, "{}"),
        "stop" => post(port, "/api/stop", &token, "{}"),
        "disconnect-all" => post(port, "/api/disconnectAll", &token, "{}"),
        "reverse" => {
            let target = args.get(2).cloned().unwrap_or_default();
            let (host, p) = target.rsplit_once(':').map(|(h, p)| (h.to_string(), p.parse().unwrap_or(5500))).unwrap_or((target.clone(), 5500u16));
            post(port, "/api/reverse", &token, &serde_json::json!({ "host": host, "port": p }).to_string())
        }
        other => Err(format!("unknown control command {other}")),
    };
    match result {
        Ok(v) => {
            println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if flag(&args, "--help") || flag(&args, "-h") {
        print!("{HELP}");
        return;
    }
    if flag(&args, "--version") {
        println!("myvncserver {VERSION}");
        return;
    }
    if let Some(code) = myvnc_core::service::handle(&args) {
        std::process::exit(code);
    }
    if args.first().map(|a| a == "control").unwrap_or(false) {
        std::process::exit(control(&args));
    }
    if flag(&args, "--verbose") {
        std::env::set_var("MYVNC_LOG_STDERR", "1");
    }
    let path = arg(&args, "--config").map(PathBuf::from).unwrap_or_else(default_path);
    let mut cfg = Config::load(&path);
    let mut save = false;
    if let Some(p) = arg(&args, "--password") {
        cfg.password = vncauth::obscure(&p);
        save = true;
    }
    if let Some(p) = arg(&args, "--view-password") {
        cfg.view_password = vncauth::obscure(&p);
        save = true;
    }
    if let Some(p) = arg(&args, "--admin-password") {
        cfg.set_admin_password(&p);
        save = true;
    }
    if flag(&args, "--web-admin") {
        cfg.web_admin = true;
        save = true;
    }
    if save {
        if let Err(e) = cfg.save(&path) {
            eprintln!("Could not save {}: {e}", path.display());
        }
    }
    // Options for this run only.
    if let Some(p) = arg(&args, "--port").and_then(|p| p.parse().ok()) {
        cfg.port = p;
    }
    if let Some(p) = arg(&args, "--http-port").and_then(|p| p.parse().ok()) {
        cfg.http_port = p;
    }
    if let Some(d) = arg(&args, "--display") {
        cfg.display = d;
    }
    if flag(&args, "--test-pattern") {
        cfg.capture = "test".into();
    }
    if flag(&args, "--loopback") {
        cfg.loopback_only = true;
    }
    if let Some(d) = arg(&args, "--file-root") {
        cfg.file_root = d;
    }
    if flag(&args, "--no-http") {
        cfg.http_enabled = false;
    }
    let web_root = arg(&args, "--web-root").map(PathBuf::from);
    let identity = match Identity::load_or_create(path.parent().unwrap_or(&std::env::temp_dir())) {
        Ok(id) => id,
        Err(e) => {
            eprintln!("Could not create the server identity: {e}");
            std::process::exit(1);
        }
    };
    let web_admin = cfg.web_admin;
    let server = Server::new(Some(path.clone()), cfg.clone(), identity, web_root);
    match server.start() {
        Ok(bound) => {
            println!("MyVNCServer {VERSION}");
            println!("  settings      {}", path.display());
            println!("  VNC           port {}", bound.rfb_port);
            if bound.http_port > 0 {
                println!("  web viewer    http://localhost:{}/", bound.http_port);
                if web_admin {
                    // A login link for this run, so a fresh install can be set up from the browser.
                    let token = server.shared.new_admin_token();
                    let url = format!("http://localhost:{}/admin/#token={token}", bound.http_port);
                    println!("  admin console {url}");
                    if flag(&args, "--open") {
                        open_browser(&url);
                    }
                } else if flag(&args, "--open") {
                    open_browser(&format!("http://localhost:{}/", bound.http_port));
                }
            }
            if cfg.password.is_empty() && cfg.view_password.is_empty() && cfg.auth == "vnc" {
                println!("  note          no VNC password is set: viewers cannot log in (--password PW)");
            }
            println!("  identity      {}", server.shared.identity.catchphrase());
        }
        Err(e) => {
            eprintln!("Could not start: {e}");
            std::process::exit(1);
        }
    }
    // Runs until stopped from the admin console ("stop" ends the process) or killed. A restart stops
    // the server for a moment too: only a server that stays stopped ends the process.
    let mut stopped_for = 0;
    loop {
        std::thread::sleep(Duration::from_millis(500));
        stopped_for = if server.is_running() { 0 } else { stopped_for + 1 };
        if stopped_for >= 3 {
            println!("Stopped.");
            break;
        }
    }
}
