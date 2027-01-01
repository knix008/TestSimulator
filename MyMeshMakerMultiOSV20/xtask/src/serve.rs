//! A small web server.
//!
//! - Sources (`cargo xtask start` / `serve`, the tests): the page straight from the project (site.rs),
//!   its modules made ready on request (modules.rs); nothing is cached in the browser, so a reload
//!   shows the latest code. With `tests`, also test/ and xtask/page/ (at /__xtask/).
//! - Folder: a built folder (dist/).
//!
//! A server started with a host answers the pages' /__host/<what> calls (see host.rs).
use crate::host::{self, Events};
use crate::{modules, site};
use anyhow::Result;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

#[derive(Clone)]
pub enum Site {
    /// The project folder as the page sees it in development.
    Sources { tests: bool },
    /// A built folder (dist/).
    Folder(PathBuf),
}

pub struct Server {
    pub url: String,
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "jsx" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "glb" => "model/gltf-binary",
        "txt" | "mtl" | "obj" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// A request path as a relative path inside the site (no "..", no drive letters).
fn clean(path: &str) -> Option<PathBuf> {
    let decoded = percent_decode(path.split(['?', '#']).next().unwrap_or(""));
    let rel = Path::new(decoded.trim_start_matches('/'));
    let mut out = PathBuf::new();
    for c in rel.components() {
        match c {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What a request gets.
struct Answer {
    status: &'static str,
    kind: &'static str,
    body: Vec<u8>,
    /// For a part of a file (videos ask for them): "bytes a-b/total".
    range: Option<String>,
}

impl Answer {
    fn new(status: &'static str, kind: &'static str, body: impl Into<Vec<u8>>) -> Self {
        Answer { status, kind, body: body.into(), range: None }
    }
}

fn respond(stream: &mut TcpStream, answer: Answer, head: bool) {
    let range = answer.range.map(|r| format!("Content-Range: {r}\r\n")).unwrap_or_default();
    let header = format!("HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\n{range}Cache-Control: no-store\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n", answer.status, answer.kind, answer.body.len());
    let mut all = header.into_bytes();
    if !head {
        all.extend_from_slice(&answer.body);
    }
    let _ = stream.write_all(&all);
    let _ = stream.flush();
    // A graceful close: stop sending, let the browser read everything, then drop. Closing with
    // unread bytes makes Windows reset the connection, and the browser loses the response.
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
    let mut sink = [0u8; 1024];
    while matches!(stream.read(&mut sink), Ok(n) if n > 0) {}
}

/// "bytes=a-b" of a file of `total` bytes, as the first and last byte.
fn part(range: &str, total: usize) -> Option<(usize, usize)> {
    let (from, to) = range.trim().strip_prefix("bytes=")?.split_once('-')?;
    let last = total.checked_sub(1)?;
    let (a, b) = match (from.parse::<usize>(), to.parse::<usize>()) {
        (Ok(a), Ok(b)) => (a, b.min(last)),
        (Ok(a), Err(_)) => (a, last),
        (Err(_), Ok(n)) => (total.saturating_sub(n), last),
        _ => return None,
    };
    (a <= b).then_some((a, b))
}

/// Modules already made ready, until their file changes.
static READY: Mutex<Option<HashMap<PathBuf, (SystemTime, String)>>> = Mutex::new(None);

/// A module made ready. A mistake in it goes to the terminal and, as an error, to the page.
fn module(file: &Path, address: &str) -> Option<String> {
    let time = file.metadata().and_then(|m| m.modified()).ok()?;
    if let Some((t, js)) = READY.lock().unwrap().get_or_insert_with(HashMap::new).get(file) {
        if *t == time {
            return Some(js.clone());
        }
    }
    let at = match address.rsplit_once('.') {
        Some((stem, _)) if file.extension().is_some_and(|e| e == "jsx") => format!("{stem}.jsx"),
        _ => address.to_string(),
    };
    match std::fs::read_to_string(file).map_err(anyhow::Error::from).and_then(|code| modules::compile(&code, &at, false)) {
        Ok(js) => {
            READY.lock().unwrap().get_or_insert_with(HashMap::new).insert(file.to_path_buf(), (time, js.clone()));
            Some(js)
        }
        Err(e) => {
            eprintln!("error: {e:#}");
            Some(format!("throw new SyntaxError({});\n", serde_json::Value::String(format!("{e:#}"))))
        }
    }
}

fn answer(site: &Site, address: &str, range: Option<&str>) -> Answer {
    let missing = || Answer::new("404 Not Found", "text/plain; charset=utf-8", format!("not found: {address}"));
    let file = match site {
        Site::Folder(dir) => dir.join(address),
        Site::Sources { tests } => {
            if address == site::BUILD_INFO {
                return Answer::new("200 OK", mime(Path::new(address)), site::build_info().unwrap_or_default());
            }
            let Some(file) = site::file(address, *tests) else { return missing() };
            if site::is_module(address) {
                return match module(&file, address) {
                    Some(js) => Answer::new("200 OK", mime(Path::new(address)), js),
                    None => missing(),
                };
            }
            file
        }
    };
    match std::fs::read(&file) {
        Ok(bytes) => match range.and_then(|r| part(r, bytes.len())) {
            Some((a, b)) => Answer { range: Some(format!("bytes {a}-{b}/{}", bytes.len())), ..Answer::new("206 Partial Content", mime(&file), &bytes[a..=b]) },
            None => Answer::new("200 OK", mime(&file), bytes),
        },
        Err(_) => missing(),
    }
}

fn handle(mut stream: TcpStream, site: &Site, events: Option<&Events>) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut first = String::new();
    if reader.read_line(&mut first).is_err() {
        return;
    }
    let mut length = 0usize;
    let mut range = None;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        length = v.trim().parse().unwrap_or(0);
                    } else if k.trim().eq_ignore_ascii_case("range") {
                        range = Some(v.trim().to_string());
                    }
                }
            }
        }
    }
    let mut body = vec![0u8; length];
    if length > 0 && reader.read_exact(&mut body).is_err() {
        return;
    }
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let head = method == "HEAD";
    if let (Some(events), Some(what)) = (events, target.strip_prefix("/__host/")) {
        let reply = host::handle(what.split('?').next().unwrap_or(""), &body, events);
        respond(&mut stream, Answer::new("200 OK", "application/json; charset=utf-8", reply.to_string()), head);
        return;
    }
    let Some(rel) = clean(target) else {
        respond(&mut stream, Answer::new("400 Bad Request", "text/plain", "bad path"), head);
        return;
    };
    let address = rel.to_string_lossy().replace('\\', "/");
    let address = if address.is_empty() { "index.html" } else { &address };
    respond(&mut stream, answer(site, address, range.as_deref()), head);
}

/// Starts serving `site` on 127.0.0.1:`port` (0: any free port) in the background; with `events`,
/// it also answers the page's /__host/ calls and passes its messages on.
pub fn start(site: Site, port: u16, events: Option<Events>) -> Result<Server> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    let site = Arc::new(site);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let site = Arc::clone(&site);
            let events = events.clone();
            std::thread::spawn(move || handle(stream, &site, events.as_ref()));
        }
    });
    Ok(Server { url: format!("http://127.0.0.1:{port}/") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_site() {
        assert_eq!(clean("/src/main.js?x=1"), Some(PathBuf::from("src").join("main.js")));
        assert_eq!(clean("/docs/tutorial/images/01.png"), Some(PathBuf::from("docs/tutorial/images/01.png")));
        assert_eq!(clean("/../secret"), None);
        assert_eq!(clean("/a%20b.svg"), Some(PathBuf::from("a b.svg")));
        assert_eq!(percent_decode("%E2%9C%93"), "✓");
    }

    #[test]
    fn parts_of_files() {
        assert_eq!(part("bytes=0-", 10), Some((0, 9)));
        assert_eq!(part("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(part("bytes=-3", 10), Some((7, 9)));
        assert_eq!(part("bytes=12-", 10), None);
    }

    #[test]
    fn modules_are_made_ready_and_mistakes_are_told() {
        let site = Site::Sources { tests: false };
        let main = answer(&site, "src/main.js", None);
        assert_eq!(main.status, "200 OK");
        assert!(String::from_utf8(main.body).unwrap().contains("../vendor/react/react.js"));
        assert_eq!(answer(&site, "src/nothing.js", None).status, "404 Not Found");
        assert_eq!(answer(&site, "xtask/Cargo.toml", None).status, "404 Not Found");
    }
}
