//! A small static web server: the development server (`cargo xtask start` / `serve`) serves the
//! sources as they are (index.html, src/, vendor/, doc/, assets/ and public/ at the top, buildinfo.js
//! made on request, nothing cached, so a reload shows the latest code); the test server serves a
//! built folder (dist/) and, for the unit tests, test/ and the list of the sources.
use crate::util;
use anyhow::Result;
use std::io::{BufRead, BufReader, Write};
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
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "tex" | "ltx" | "bib" | "sty" | "cls" => "text/plain; charset=utf-8",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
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
const SOURCE_TOPS: [&str; 6] = ["index.html", "src", "vendor", "doc", "assets", "samples"];

/// The JavaScript sources (src/, i18n/ left out) as [[file, text]] — the unit tests check them.
fn sources_json() -> String {
    fn walk(dir: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let p = e.path();
            if p.is_dir() {
                if e.file_name() != "i18n" {
                    walk(&p, out);
                }
            } else if p.extension().is_some_and(|x| x == "js") {
                let rel = p.strip_prefix(util::root()).unwrap_or(&p).to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).unwrap_or_default()));
            }
        }
    }
    let mut list = Vec::new();
    walk(&util::root().join("src"), &mut list);
    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
}

fn respond(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8], head: bool) {
    respond_with(stream, status, kind, body, head, &[]);
}

fn respond_with(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8], head: bool, extra: &[(String, String)]) {
    let extra: String = extra.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n{extra}Connection: close\r\n\r\n", body.len());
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
    while matches!(std::io::Read::read(stream, &mut sink), Ok(n) if n > 0) {}
}

fn handle(mut stream: TcpStream, site: &Site) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut first = String::new();
    if reader.read_line(&mut first).is_err() {
        return;
    }
    // The rest of the request head; a body only matters to the test fakes (fake.rs).
    let mut headers: Vec<(String, String)> = Vec::new();
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => {
                if let Some((k, v)) = line.split_once(':') {
                    headers.push((k.trim().to_string(), v.trim().to_string()));
                }
            }
        }
    }
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let head = method == "HEAD";
    let Some(rel) = clean(target) else {
        respond(&mut stream, "400 Bad Request", "text/plain", b"bad path", head);
        return;
    };
    if let Site::Sources { tests: true } = site {
        let path = rel.to_string_lossy().replace('\\', "/");
        if path.starts_with("__fake/") {
            let length = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("content-length")).and_then(|(_, v)| v.parse::<usize>().ok()).unwrap_or(0);
            let mut body = vec![0u8; length.min(64 * 1024 * 1024)];
            if std::io::Read::read_exact(&mut reader, &mut body).is_err() {
                return;
            }
            if let Some(a) = crate::fake::handle(method, &path, &headers, &body) {
                respond_with(&mut stream, a.status, a.kind, &a.body, head, &a.headers);
                return;
            }
        }
    }
    let rel = if rel.as_os_str().is_empty() { PathBuf::from("index.html") } else { rel };
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    if rel_str == "buildinfo.js" {
        if let Site::Sources { .. } = site {
            let js = util::build_info_js().unwrap_or_default();
            respond(&mut stream, "200 OK", "text/javascript; charset=utf-8", js.as_bytes(), head);
            return;
        }
    }
    if rel_str == "__test/sources" {
        if let Site::Sources { tests: true } = site {
            respond(&mut stream, "200 OK", "application/json; charset=utf-8", sources_json().as_bytes(), head);
            return;
        }
    }
    let file = match site {
        Site::Folder(dir) => dir.join(&rel),
        Site::Sources { tests } => {
            let top = rel.components().next().map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
            if SOURCE_TOPS.contains(&top.as_str()) || (*tests && top == "test") {
                util::root().join(&rel)
            } else {
                util::root().join("public").join(&rel)
            }
        }
    };
    match std::fs::read(&file) {
        Ok(bytes) if file.is_file() => respond(&mut stream, "200 OK", mime(&file), &bytes, head),
        _ => respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", format!("not found: {rel_str}").as_bytes(), head),
    }
}

/// Starts serving `site` on 127.0.0.1:`port` (0: any free port) in the background.
pub fn start(site: Site, port: u16) -> Result<Server> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    let site = Arc::new(site);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let site = Arc::clone(&site);
            std::thread::spawn(move || handle(stream, &site));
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
        assert_eq!(clean("/doc/images/ko/start.webp"), Some(PathBuf::from("doc/images/ko/start.webp")));
        assert_eq!(clean("/../secret"), None);
        assert_eq!(clean("/a%20b.svg"), Some(PathBuf::from("a b.svg")));
        assert_eq!(percent_decode("%E2%9C%93"), "✓");
    }
}
