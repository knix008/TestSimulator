//! MyGeography for the browser: one program with the page inside.
use geoserver::http;
use std::path::PathBuf;
use std::sync::Arc;

include!(concat!(env!("OUT_DIR"), "/page.rs"));

const HELP: &str = "\
MyGeography web server

  mygeography-web [--port 8727] [--lan] [--page FOLDER]

  --port    the first port to try
  --lan     other computers may come in (else only this one)
  --page    serves the page from a folder instead of the one inside the program

Put a reverse proxy with HTTPS before it on the open internet.
";

struct Setup {
    port: u16,
    lan: bool,
    page: Option<PathBuf>,
}

fn setup(args: impl Iterator<Item = String>) -> Result<Option<Setup>, String> {
    let mut s = Setup { port: 8727, lan: false, page: None };
    let mut it = args;
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--port" => s.port = value()?.parse().map_err(|_| "the port is a number up to 65535")?,
            "--lan" => s.lan = true,
            "--page" => s.page = Some(value()?.into()),
            "--help" | "-h" => return Ok(None),
            _ => return Err(format!("unknown option {a}")),
        }
    }
    if PAGE.is_empty() && s.page.is_none() {
        return Err("no page inside: use --page FOLDER, or build with `cargo xtask build web`".into());
    }
    Ok(Some(s))
}

fn run(s: Setup) -> Result<(), String> {
    let folder = s.page;
    let files: http::Files = Arc::new(move |path| match &folder {
        Some(f) => std::fs::read(f.join(path)).ok(),
        None => PAGE.iter().find(|p| p.0 == path).map(|p| p.1.to_vec()),
    });
    let host = if s.lan { "0.0.0.0" } else { "127.0.0.1" };
    // The next free port, when another program has this one.
    let port = (s.port..s.port.saturating_add(50)).find_map(|p| http::start(host, p, files.clone()).ok()).ok_or(format!("no free port from {} on", s.port))?;
    println!("MyGeography V{}\n\n  http://127.0.0.1:{port}/", env!("CARGO_PKG_VERSION"));
    if s.lan {
        http::addresses().iter().for_each(|a| println!("  http://{a}:{port}/"));
    }
    println!("\nCtrl+C ends the server.");
    loop {
        std::thread::park();
    }
}

fn main() {
    let r = setup(std::env::args().skip(1)).and_then(|s| match s {
        Some(s) => run(s),
        None => {
            print!("{HELP}");
            Ok(())
        }
    });
    if let Err(e) = r {
        eprintln!("{e}\n\n{HELP}");
        std::process::exit(2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_are_read() {
        let s = |t: &str| setup(t.split_whitespace().map(String::from));
        let a = s("--port 9000 --lan --page dist").ok().flatten().unwrap();
        assert!(a.port == 9000 && a.lan && a.page == Some("dist".into()));
        assert!(s("--help").ok().unwrap().is_none());
        for t in ["--port", "--port x --page d", "--fly"] {
            assert!(s(t).is_err(), "{t}");
        }
    }
}
