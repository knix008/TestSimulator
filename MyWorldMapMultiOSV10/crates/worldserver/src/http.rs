//! A small web server for the files of the page. One thread for each connection, which is plenty
//! for a team; put a reverse proxy with HTTPS before it on the open internet.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

/// Gives the content of a path ("index.html", "src/app.js"), or none.
pub type Files = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

pub fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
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

/// A request path as a path inside the site: no "..", no drive letters, no empty parts.
pub fn clean(target: &str) -> Option<String> {
    let raw = target.split(['?', '#']).next().unwrap_or("").as_bytes();
    let mut b = vec![];
    let mut i = 0;
    while i < raw.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        match (raw[i], raw.get(i + 1).and_then(|c| hex(*c)), raw.get(i + 2).and_then(|c| hex(*c))) {
            (b'%', Some(h), Some(l)) => {
                b.push((h * 16 + l) as u8);
                i += 3;
            }
            (c, ..) => {
                b.push(c);
                i += 1;
            }
        }
    }
    let path = String::from_utf8(b).ok()?;
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    if parts.iter().any(|p| *p == ".." || p.contains(['\\', ':', '\0'])) {
        return None;
    }
    Some(if parts.is_empty() { "index.html".into() } else { parts.join("/") })
}

fn respond(stream: &mut TcpStream, status: u16, kind: &str, body: &[u8], head: bool) {
    let word = match status { 200 => "OK", 204 => "No Content", 400 => "Bad Request", 403 => "Forbidden", 404 => "Not Found", 409 => "Conflict", 413 => "Content Too Large", _ => "Error" };
    let mut all = format!("HTTP/1.1 {status} {word}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
    if !head {
        all.extend_from_slice(body);
    }
    let _ = stream.write_all(&all);
    let _ = stream.flush();
    // Stop sending, let the browser read everything, then drop: closing with unread bytes resets the connection on Windows.
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut sink = [0u8; 1024];
    while matches!(stream.read(&mut sink), Ok(n) if n > 0) {}
}

fn handle(mut stream: TcpStream, files: &Files) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let Ok(copy) = stream.try_clone() else { return };
    // The head may not go on for ever.
    let mut reader = BufReader::new(copy);
    let mut line = |most: u64| { let mut s = String::new(); (&mut reader).take(most).read_line(&mut s).ok().filter(|n| *n > 0).map(|_| s) };
    let Some(first) = line(16_384) else { return };
    for _ in 0..200 {
        match line(16_384) {
            None => return,
            Some(l) if l.trim().is_empty() => break,
            Some(_) => {}
        }
    }
    let mut parts = first.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or("/"));
    let head = method == "HEAD";
    let Some(path) = clean(target) else { return respond(&mut stream, 400, "text/plain", b"bad path", head) };
    if method == "OPTIONS" {
        return respond(&mut stream, 204, "text/plain", b"", true);
    }
    match files(&path) {
        Some(b) if matches!(method, "GET" | "HEAD") => respond(&mut stream, 200, mime(&path), &b, head),
        _ => respond(&mut stream, 404, "text/plain; charset=utf-8", format!("not found: {path}").as_bytes(), head),
    }
}

/// Serves in the background; answers the port that was taken (0 asks for any free one).
pub fn start(host: &str, port: u16, files: Files) -> std::io::Result<u16> {
    let listener = TcpListener::bind((host, port))?;
    let port = listener.local_addr()?.port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let files = files.clone();
            std::thread::spawn(move || handle(stream, &files));
        }
    });
    Ok(port)
}

/// The addresses of this computer in its network. Nothing is sent: a UDP socket only asks the
/// system which of its own addresses it would use.
pub fn addresses() -> Vec<String> {
    let own = |target: &str| {
        let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
        s.connect(target).ok()?;
        Some(s.local_addr().ok()?.ip()).filter(|a| !a.is_loopback() && !a.is_unspecified()).map(|a| a.to_string())
    };
    let mut all: Vec<String> = ["192.168.0.1:9", "10.0.0.1:9", "172.16.0.1:9", "192.0.2.1:9"].into_iter().filter_map(own).collect();
    all.sort();
    all.dedup();
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside() {
        assert_eq!(clean("/src/app.js?x=1").as_deref(), Some("src/app.js"));
        assert_eq!(clean("/").as_deref(), Some("index.html"));
        assert_eq!(clean("/a%20b.svg").as_deref(), Some("a b.svg"));
        for p in ["/../secret", "/%2e%2e/secret", "/c:/x", "/a%5c..%5cb"] {
            assert_eq!(clean(p), None, "{p}");
        }
    }

    #[test]
    fn files_over_http() {
        let port = start("127.0.0.1", 0, Arc::new(|p: &str| (p == "index.html").then(|| b"page".to_vec()))).unwrap();
        let ask = |head: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "{head} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut t = String::new();
            s.read_to_string(&mut t).unwrap();
            t
        };
        assert!(ask("GET /").ends_with("page"));
        assert!(ask("HEAD /").starts_with("HTTP/1.1 200") && !ask("HEAD /").ends_with("page"));
        assert!(ask("GET /nothing").starts_with("HTTP/1.1 404"));
        assert!(ask("POST /").starts_with("HTTP/1.1 404"));
    }
}
