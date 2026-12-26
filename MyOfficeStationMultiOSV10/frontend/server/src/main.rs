//! myofficestation-web [--host 127.0.0.1] [--port 8716] [--server http://127.0.0.1:8717] [--page folder]
//! --page serves a folder instead of the page inside; doc/ may lie beside it, as in the sources.
use std::path::PathBuf;
use std::sync::Arc;

include!(concat!(env!("OUT_DIR"), "/page.rs"));

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |k: &str, d: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned().unwrap_or(d.into());
    if args.iter().any(|a| a == "--help") {
        println!("myofficestation-web [--host 127.0.0.1] [--port 8716] [--server http://127.0.0.1:8717] [--page folder]");
        return;
    }
    let (host, server, folder) = (get("--host", "127.0.0.1"), get("--server", "http://127.0.0.1:8717"), get("--page", ""));
    let files: web::Files = if folder.is_empty() { Arc::new(|p| PAGE.iter().find(|x| x.0 == p).map(|x| x.1.to_vec())) } else { let f = PathBuf::from(folder); Arc::new(move |p| std::fs::read(f.join(p)).ok().or_else(|| p.starts_with("doc/").then(|| std::fs::read(f.join("..").join(p)).ok())?)) };
    if files("index.html").is_none() { eprintln!("no page: name its folder with --page"); std::process::exit(1) }
    match web::start(&host, get("--port", "8716").parse().unwrap_or(8716), &server, files) {
        Ok(l) => { println!("MyOfficeStation: http://{host}:{}/  server: {server}", l.port); loop { std::thread::park() } }
        Err(e) => { eprintln!("{host}: {e}"); std::process::exit(1) }
    }
}
