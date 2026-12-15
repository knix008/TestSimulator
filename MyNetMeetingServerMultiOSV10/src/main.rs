//! `mymeetserver`: the meeting server without a window.
//!
//!   mymeetserver [--port N] [--name TEXT] [--data DIR] [--web-root DIR] [--local]
//!                [--admin-user ID] [--admin-password PW] [--create-password PW] [--accounts POLICY] [--sip-port N]
//!                [--ai-url URL] [--ai-model NAME] [--quiet]
//!   mymeetserver --version | --help

use mymeet_server::{config, start, Options};

const HELP: &str = "MyNetMeetingServer — the meeting server for MyNetMeetingClient

Usage: mymeetserver [options]
  --port N               TCP port for HTTP/HTTPS/WebSocket and UDP port for STUN (default 47800)
  --name TEXT            the name clients see
  --data DIR             settings, certificate, schedule and history (default: the user's data folder)
  --web-root DIR         serve the browser client from DIR (the client's web build)
  --local                listen on this computer only (127.0.0.1)
  --admin-user ID        set the admin console's sign-in ID (admin at first)
  --admin-password PW    set the admin console's password (admin at first; http(s)://host:port/admin/)
  --create-password PW   only people who know PW may start or schedule meetings
  --accounts POLICY      user accounts: off, on (anyone may start meetings) or required (default:
                         only registered users start meetings)
  --sip-port N           UDP port for joining by phone (SIP; default 5060, 0 = off)
  --h323-port N          TCP port for room systems (H.323; default 1720, 0 = off)
  --ai-url URL           AI service for summaries and caption translation (chat completions, e.g. http://127.0.0.1:11434/v1)
  --ai-model NAME        the AI service's model
  --quiet                no log on the console
  --version, --help";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("{HELP}");
        return;
    }
    if args.iter().any(|a| a == "--version" || a == "-V") {
        println!("mymeetserver {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let data_dir = value("--data").map(std::path::PathBuf::from).unwrap_or_else(config::default_data_dir);
    let cfg_path = data_dir.join("server.json");
    // Settings given on the command line are kept.
    let mut cfg = config::Config::load(&cfg_path);
    let mut changed = false;
    if let Some(name) = value("--name") {
        cfg.name = name;
        changed = true;
    }
    if let Some(user) = value("--admin-user") {
        cfg.admin_user = user.trim().to_lowercase();
        changed = true;
    }
    if let Some(pw) = value("--admin-password") {
        cfg.set_admin_password(&pw);
        changed = true;
    }
    if let Some(pw) = value("--create-password") {
        cfg.set_create_password(&pw);
        cfg.create_policy = if pw.is_empty() { "anyone".into() } else { "password".into() };
        changed = true;
    }
    if let Some(policy) = value("--accounts") {
        if !["off", "on", "required"].contains(&policy.as_str()) {
            eprintln!("--accounts takes off, on or required");
            std::process::exit(2);
        }
        // The settings' own update first (it makes older servers ask for accounts), then this choice.
        cfg.migrate();
        cfg.accounts = policy;
        changed = true;
    }
    if let Some(url) = value("--ai-url") {
        cfg.ai_url = url;
        changed = true;
    }
    if let Some(model) = value("--ai-model") {
        cfg.ai_model = model;
        changed = true;
    }
    if args.iter().any(|a| a == "--local") {
        cfg.public = false;
        changed = true;
    }
    if changed {
        if let Err(e) = cfg.save(&cfg_path) {
            eprintln!("Could not save {}: {e}", cfg_path.display());
        }
    }
    let port = value("--port").and_then(|p| p.parse().ok());
    let sip_port = value("--sip-port").and_then(|p| p.parse().ok());
    let h323_port = value("--h323-port").and_then(|p| p.parse().ok());
    let options = Options { data_dir: data_dir.clone(), web_root: value("--web-root").map(Into::into), port, quiet: args.iter().any(|a| a == "--quiet"), ephemeral: false, sip_port, h323_port, ai_url: None, listen: true };
    match start(options) {
        Ok(running) => {
            let cfg = running.hub.cfg();
            if cfg.admin_is_default() {
                println!("[warn] The admin console still signs in with admin / admin: change it in the console (or --admin-user / --admin-password).");
            }
            println!("[info] Data folder: {}", data_dir.display());
            println!("[info] Admin console: https://localhost:{}/admin/", running.port);
            loop {
                std::thread::park();
            }
        }
        Err(e) => {
            eprintln!("Could not start: {e}");
            std::process::exit(1);
        }
    }
}
