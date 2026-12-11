//! A small static web server.
//!
//! - Sources (`cargo xtask start` / `serve`, the tests): the project folder as the page sees it in
//!   development — index.html, src/, assets/, docs/, samples/ at the top, everything else from
//!   public/; buildinfo.js made on request; nothing cached, so a reload shows the latest code.
//!   With `tests`, also test/ and xtask/page/ (at /__xtask/) — the test and tutorial pages.
//! - Folder: a built folder (dist/).
//!
//! A server started with a host answers the pages' /__host/<what> calls (see host.rs).
use crate::host::{self, Events};
use crate::util;
use anyhow::Result;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

#[derive(Clone)]
pub enum Site {
    /// The project folder as the page sees it in development.
    Sources { tests: bool },
    /// A built folder (dist/).
    Folder(PathBuf),
}

pub struct Server {
    pub url: String,
    pub port: u16,
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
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
        "txt" | "yaml" | "yml" => "text/plain; charset=utf-8",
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

/// What the development site holds at the top: these come from the project folder, everything else
/// from public/.
const SOURCE_TOPS: [&str; 8] = ["index.html", "src", "assets", "docs", "samples", "models", "catalog", "vendor"];

fn respond(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8], head: bool) {
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nCross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: credentialless\r\nAccept-Ranges: none\r\nConnection: close\r\n\r\n", body.len());
    let mut all = header.into_bytes();
    if !head {
        all.extend_from_slice(body);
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

/// The file a request means, or None.
fn file_for(site: &Site, rel: &Path) -> PathBuf {
    match site {
        Site::Folder(dir) => dir.join(rel),
        Site::Sources { tests } => {
            let mut parts = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned());
            let top = parts.next().unwrap_or_default();
            if *tests && top == "__xtask" {
                let rest: PathBuf = rel.components().skip(1).collect();
                return util::root().join("xtask").join("page").join(rest);
            }
            if SOURCE_TOPS.contains(&top.as_str()) || (*tests && top == "test") {
                util::root().join(rel)
            } else {
                util::root().join("public").join(rel)
            }
        }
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
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        length = v.trim().parse().unwrap_or(0);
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
        let answer = host::handle(what.split('?').next().unwrap_or(""), &body, events);
        respond(&mut stream, "200 OK", "application/json; charset=utf-8", answer.to_string().as_bytes(), head);
        return;
    }
    let Some(rel) = clean(target) else {
        respond(&mut stream, "400 Bad Request", "text/plain", b"bad path", head);
        return;
    };
    let rel = if rel.as_os_str().is_empty() { PathBuf::from("index.html") } else { rel };
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    if rel_str == "buildinfo.js" {
        if let Site::Sources { .. } = site {
            let js = util::build_info_js("development").unwrap_or_default();
            respond(&mut stream, "200 OK", "text/javascript; charset=utf-8", js.as_bytes(), head);
            return;
        }
    }
    let file = file_for(site, &rel);
    match std::fs::read(&file) {
        Ok(bytes) if file.is_file() => respond(&mut stream, "200 OK", mime(&file), &bytes, head),
        _ => respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", format!("not found: {rel_str}").as_bytes(), head),
    }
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
    Ok(Server { url: format!("http://127.0.0.1:{port}/"), port })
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
    fn sources_and_public() {
        let site = Site::Sources { tests: false };
        assert_eq!(file_for(&site, Path::new("src/main.js")), util::root().join("src/main.js"));
        assert_eq!(file_for(&site, Path::new("icon.png")), util::root().join("public").join("icon.png"));
        // The test pages are served to the tests only.
        assert_eq!(file_for(&site, Path::new("test/unit/model.test.js")), util::root().join("public").join("test/unit/model.test.js"));
        let tests = Site::Sources { tests: true };
        assert_eq!(file_for(&tests, Path::new("__xtask/runner.html")), util::root().join("xtask").join("page").join("runner.html"));
    }
}
