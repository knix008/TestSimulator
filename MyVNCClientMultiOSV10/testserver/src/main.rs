//! A VNC server that shows a moving test picture: the viewer's tests and screenshots connect to it.
//!
//!   vnc-test-server [--port N] [--password PW] [--view-password PW] [--auth none|vnc]
//!                   [--file-root DIR] [--name TEXT] [--no-encryption] [--seconds N]
//!                   [--http-port N]
//!
//! With --http-port it also takes WebSocket connections on that port (the web edition's tests).
//! It prints `port N` (and `http N`) once it listens, and stops when its standard input closes (the parent quit),
//! after --seconds, or when killed.

use myvnc_core::config::Config;
use myvnc_core::identity::Identity;
use myvnc_core::server::Server;
use myvnc_core::security::vncauth;
use std::io::Read;
use std::time::{Duration, Instant};

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("vnc-test-server [--port N] [--password PW] [--view-password PW] [--auth none|vnc] [--file-root DIR] [--name TEXT] [--no-encryption] [--seconds N] [--http-port N]");
        return;
    }
    let mut cfg = Config {
        capture: "test".into(),
        http_enabled: false,
        loopback_only: true,
        port: arg(&args, "--port").and_then(|p| p.parse().ok()).unwrap_or(0),
        desktop_name: arg(&args, "--name").unwrap_or_else(|| "Test desktop".into()),
        query_connect: false,
        ..Config::default()
    };
    if let Some(p) = arg(&args, "--password") {
        cfg.password = vncauth::obscure(&p);
    }
    if let Some(p) = arg(&args, "--view-password") {
        cfg.view_password = vncauth::obscure(&p);
    }
    if let Some(a) = arg(&args, "--auth") {
        cfg.auth = a;
    }
    if let Some(d) = arg(&args, "--file-root") {
        cfg.file_transfer = true;
        cfg.file_upload = true;
        cfg.file_download = true;
        cfg.file_root = d;
    }
    if args.iter().any(|a| a == "--no-encryption") {
        cfg.sec_rsa_aes = false;
        cfg.sec_vencrypt = false;
    }
    if let Some(p) = arg(&args, "--http-port").and_then(|p| p.parse().ok()) {
        cfg.http_enabled = true;
        cfg.http_port = p;
        cfg.web_viewer = true;
        cfg.web_admin = false;
    }
    let server = Server::new(None, cfg, Identity::ephemeral(), None);
    let bound = match server.start() {
        Ok(b) => b,
        Err(e) => {
            eprintln!("Could not start: {e}");
            std::process::exit(1);
        }
    };
    println!("port {}", bound.rfb_port);
    if bound.http_port != 0 {
        println!("http {}", bound.http_port);
    }
    let watch_stdin = !args.iter().any(|a| a == "--keep");
    if watch_stdin {
        std::thread::spawn(|| {
            let mut sink = [0u8; 256];
            let mut input = std::io::stdin();
            while matches!(input.read(&mut sink), Ok(n) if n > 0) {}
            std::process::exit(0);
        });
    }
    let until = arg(&args, "--seconds").and_then(|s| s.parse::<u64>().ok()).map(|s| Instant::now() + Duration::from_secs(s));
    loop {
        std::thread::sleep(Duration::from_millis(250));
        if until.map(|u| Instant::now() >= u).unwrap_or(false) || !server.is_running() {
            server.stop();
            break;
        }
    }
}
