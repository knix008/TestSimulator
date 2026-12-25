//! `mysecuritychecker-web`: MySecurityChecker in a browser, for one person. The same engine and the same page as the
//! desktop program behind a small web server with one password. It listens on this computer only
//! unless told otherwise.
mod server;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

const HELP: &str = "\
mysecuritychecker-web — MySecurityChecker in the browser (one user)

  mysecuritychecker-web [options]

  --port <n>          port (default 8420; the next free one when it is taken)
  --host <address>    address to listen on (default 127.0.0.1: this computer only;
                      0.0.0.0 for the network — put an HTTPS proxy in front of it)
  --data <folder>     where results and settings are kept
  --set-password      asks for a new password and ends
  --no-login          no password; only on 127.0.0.1
  --edit-files        with --host: files of the checked folders may be edited from other computers
  --no-open           does not open the browser
  --source <folder>   development: serves the page from the project folder
  --help
";

fn data_dir() -> PathBuf {
    let home = |v: &str| std::env::var_os(v).map(PathBuf::from);
    let base = if cfg!(windows) { home("APPDATA") } else if cfg!(target_os = "macos") { home("HOME").map(|h| h.join("Library/Application Support")) } else { home("XDG_DATA_HOME").or_else(|| home("HOME").map(|h| h.join(".local/share"))) };
    base.unwrap_or_else(|| PathBuf::from(".")).join("mysecuritychecker-web")
}

fn open_browser(url: &str) {
    let program = if cfg!(windows) { "explorer.exe" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let _ = std::process::Command::new(program).arg(url).spawn();
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let flag = |name: &str| args.iter().any(|a| a == name);
    if flag("--help") || flag("-h") {
        print!("{HELP}");
        return Ok(());
    }
    let known = ["--port", "--host", "--data", "--source"];
    let mut skip = false;
    for a in &args {
        if !skip && !known.contains(&a.as_str()) && !["--set-password", "--no-login", "--no-open", "--edit-files"].contains(&a.as_str()) {
            return Err(format!("unknown option {a}\n\n{HELP}"));
        }
        skip = !skip && known.contains(&a.as_str());
    }
    let options = server::Options {
        host: value("--host").unwrap_or_else(|| "127.0.0.1".into()),
        port: value("--port").map(|p| p.parse().map_err(|_| format!("--port {p}: not a number"))).transpose()?.unwrap_or(8420),
        exact_port: value("--port").is_some(),
        data: value("--data").map(PathBuf::from).unwrap_or_else(data_dir),
        source: value("--source").map(PathBuf::from),
        login: !flag("--no-login"),
        edit: flag("--edit-files"),
    };
    if flag("--set-password") {
        println!("New password (at least 8 characters):");
        let mut p = String::new();
        std::io::stdin().read_line(&mut p).map_err(|e| e.to_string())?;
        server::set_password(&options.data, p.trim_end_matches(['\r', '\n']))?;
        println!("Saved.");
        return Ok(());
    }
    static STOP: AtomicBool = AtomicBool::new(false);
    let s = server::start(options)?;
    println!("MySecurityChecker is at {}  (Ctrl+C stops it)", s.url);
    if let Some(code) = &s.setup_code {
        println!("First visit: enter this code and choose a password: {code}");
    }
    if !flag("--no-open") {
        open_browser(&s.url);
    }
    while !STOP.load(Ordering::Relaxed) {
        std::thread::park();
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = seccore::record::helper(&args) {
        std::process::exit(code);
    }
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
