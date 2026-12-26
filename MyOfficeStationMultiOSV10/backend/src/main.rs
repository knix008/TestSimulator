//! myofficestation-server [--data folder] [--host 127.0.0.1] [--port 8717] [--terminal-host 0.0.0.0]
//!   [--terminal-port 8718] [--database address] [--standby address]
//! --reset-admin: the account admin gets the password admin again (end the server first).
//! Database addresses hold passwords: STATION_DATABASE and STATION_STANDBY do as well as the two options.
use station::{serve, Station, API_PORT, TERMINAL_PORT};
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help") {
        println!("myofficestation-server [--data folder] [--host 127.0.0.1] [--port {API_PORT}] [--terminal-host 0.0.0.0] [--terminal-port {TERMINAL_PORT}] [--database address] [--standby address] [--reset-admin]");
        return;
    }
    let get = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let n = |k: &str, d: u16| get(k).and_then(|p| p.parse().ok()).unwrap_or(d);
    let folder = get("--data").map_or_else(|| PathBuf::from("station-data"), PathBuf::from);
    let databases = [("--database", "STATION_DATABASE"), ("--standby", "STATION_STANDBY")].into_iter().filter_map(|(a, e)| get(a).or_else(|| std::env::var(e).ok()).filter(|v| !v.is_empty())).collect();
    let run = || -> Result<(), String> {
        let s = Station::open(&folder, databases)?;
        if args.iter().any(|a| a == "--reset-admin") {
            s.reset_admin().map_err(|e| e.1)?;
            println!("The account admin has the password admin again. Data: {}", folder.display());
            return Ok(());
        }
        let t = s.listen(&get("--terminal-host").unwrap_or_else(|| "0.0.0.0".into()), n("--terminal-port", TERMINAL_PORT))?;
        let host = get("--host").unwrap_or_else(|| "127.0.0.1".into());
        let l = serve(s, &host, n("--port", API_PORT)).map_err(|e| format!("port {}: {e}", n("--port", API_PORT)))?;
        println!("MyOfficeStation server  API http://{host}:{}/api/  terminals: port {t}  data: {}", l.port, folder.display());
        // Started by the desktop program: it closes the pipe when it ends, and so does this.
        if args.iter().any(|a| a == "--with-parent") { let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink()); return Ok(()) }
        loop { std::thread::park() }
    };
    if let Err(e) = run() { eprintln!("{e}"); std::process::exit(1) }
}
