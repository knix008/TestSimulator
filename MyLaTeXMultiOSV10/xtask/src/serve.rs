//! A small static web server for `cargo xtask start`: the sources as they are (index.html, src/, vendor/, doc/,
//! assets/, samples/ and public/ at the top, buildinfo.js made on request, nothing cached, so a reload shows the
//! latest code); and `Local`, the real server (mylatex-server) on the sources, for the checks and the pictures.
use crate::util;
use anyhow::{bail, Result};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};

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

fn respond(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8], head: bool) {
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", body.len());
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

fn handle(mut stream: TcpStream) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut first = String::new();
    if reader.read_line(&mut first).is_err() {
        return;
    }
    // The rest of the request head says nothing that matters here.
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => {}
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
    let rel = if rel.as_os_str().is_empty() { PathBuf::from("index.html") } else { rel };
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    if rel_str == "buildinfo.js" {
        let js = util::build_info_js().unwrap_or_default();
        respond(&mut stream, "200 OK", "text/javascript; charset=utf-8", js.as_bytes(), head);
        return;
    }
    let top = rel.components().next().map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
    let file = if SOURCE_TOPS.contains(&top.as_str()) { util::root().join(&rel) } else { util::root().join("public").join(&rel) };
    match std::fs::read(&file) {
        Ok(bytes) if file.is_file() => respond(&mut stream, "200 OK", mime(&file), &bytes, head),
        _ => respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", format!("not found: {rel_str}").as_bytes(), head),
    }
}

/// Starts serving the sources on 127.0.0.1:`port` (0: any free port) in the background.
pub fn start(port: u16) -> Result<Server> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || handle(stream));
        }
    });
    Ok(Server { url: format!("http://127.0.0.1:{port}/") })
}

/// The server of the program for one person, on the sources, with a data folder of its own that goes with it.
pub struct Local {
    child: std::process::Child,
    data: PathBuf,
    pub url: String,
    /// The code for the first account (a server with accounts).
    pub code: String,
}

impl Local {
    pub fn start() -> Result<Self> {
        Self::open(false)
    }
    /// `accounts`: as it runs for many, with the administrator still to come.
    pub fn open(accounts: bool) -> Result<Self> {
        let tectonic = crate::kit::tectonic()?;
        let cache = crate::kit::unpacked()?;
        let o = util::command("cargo").args(["build", "-q", "-p", "mylatex-server"]).current_dir(util::root()).output()?;
        if !o.status.success() {
            bail!("the server does not build: {}", String::from_utf8_lossy(&o.stderr).lines().filter(|l| l.contains("error")).take(6).collect::<Vec<_>>().join(" | "));
        }
        let data = util::temp_dir("mylatex-server")?;
        let port = data.join("port");
        let mut child = util::command(&util::target_dir().join("debug").join("mylatex-server").to_string_lossy())
            .args(["--port", "0", "--port-file", &port.to_string_lossy(), "--site", &util::root().to_string_lossy(), "--data", &data.join("data").to_string_lossy()])
            .env("MYLATEX_TECTONIC", tectonic)
            .env("MYLATEX_TEST_CACHE", cache)
            .env("MYLATEX_ALLOW_UNGUARDED", "1")
            .args(if accounts { &[][..] } else { &["--local"][..] })
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()?;
        let (tell, code) = std::sync::mpsc::channel();
        let said = child.stdout.take();
        std::thread::spawn(move || for l in said.into_iter().flat_map(|s| BufReader::new(s).lines()).map_while(Result::ok) {
            if let Some((_, c)) = l.split_once("(the administrator's): ") { let _ = tell.send(c.trim().to_string()); }
        });
        let mut it = Self { child, data, url: String::new(), code: String::new() };
        for _ in 0..200 {
            if let Some(n) = std::fs::read_to_string(&port).ok().and_then(|t| t.trim().parse::<u16>().ok()) {
                it.url = format!("http://127.0.0.1:{n}/");
                if accounts { it.code = code.recv_timeout(std::time::Duration::from_secs(5)).unwrap_or_default() }
                return Ok(it);
            }
            if let Some(s) = it.child.try_wait()? {
                bail!("the server ended: {s}");
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        bail!("the server does not answer")
    }
}

impl Drop for Local {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        for _ in 0..10 {
            if std::fs::remove_dir_all(&self.data).is_ok() { break }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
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
