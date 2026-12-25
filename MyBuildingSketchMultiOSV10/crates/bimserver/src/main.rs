//! MyBuildingSketch for the browser: one program with the page inside, and the rooms in which
//! several people work on one building.
use bimserver::{http, Hub};
use std::path::PathBuf;
use std::sync::Arc;

include!(concat!(env!("OUT_DIR"), "/page.rs"));

const HELP: &str = "\
MyBuildingSketch web server

  mybuildingsketch-web [--port 8717] [--lan] [--data FOLDER] [--page FOLDER]

  --port    the first port to try
  --lan     other computers may come in (else only this one)
  --data    keeps the rooms of people working together in this folder
  --page    serves the page from a folder instead of the one inside the program

Put a reverse proxy with HTTPS before it on the open internet.
";

struct Setup {
    port: u16,
    lan: bool,
    data: Option<PathBuf>,
    page: Option<PathBuf>,
}

fn setup(args: impl Iterator<Item = String>) -> Result<Option<Setup>, String> {
    let mut s = Setup { port: 8717, lan: false, data: None, page: None };
    let mut it = args;
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--port" => s.port = value()?.parse().map_err(|_| "the port is a number up to 65535")?,
            "--lan" => s.lan = true,
            "--data" => s.data = Some(value()?.into()),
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
    if let Some(d) = &s.data {
        std::fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?;
    }
    let folder = s.page;
    let files: http::Files = Arc::new(move |path| match &folder {
        Some(f) => std::fs::read(f.join(path)).ok(),
        None => PAGE.iter().find(|p| p.0 == path).map(|p| p.1.to_vec()),
    });
    let host = if s.lan { "0.0.0.0" } else { "127.0.0.1" };
    let hub = Arc::new(Hub::new(s.data));
    // The next free port, when another program has this one.
    let port = (s.port..s.port.saturating_add(50)).find_map(|p| http::start(host, p, hub.clone(), files.clone()).ok()).ok_or(format!("no free port from {} on", s.port))?;
    println!("MyBuildingSketch V{}\n\n  http://127.0.0.1:{port}/", env!("CARGO_PKG_VERSION"));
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
        let a = s("--port 9000 --lan --data rooms --page dist").ok().flatten().unwrap();
        assert!(a.port == 9000 && a.lan && a.data == Some("rooms".into()));
        assert!(s("--help").ok().unwrap().is_none());
        for t in ["--port", "--port x --page d", "--fly"] {
            assert!(s(t).is_err(), "{t}");
        }
    }
}
