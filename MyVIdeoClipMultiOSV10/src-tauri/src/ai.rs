//! The optional AI pack's file cache and plain HTTP to local AI servers.
//!
//! Cache: the page downloads the speech recognition and cut-out models (and their runtime) once, on
//! demand, and keeps them here (`<data>/ai`), so they work offline and never grow the installer. Each
//! entry is a file named after a hash of its key (a URL), with the key itself in a `.key` file beside
//! it. Bodies travel as raw bytes both ways (never JSON arrays).
//!
//! HTTP: a local server (on this computer or the network) may refuse the app's origin by CORS; the
//! page asks Rust to make plain `http://` requests for it instead. No TLS: `https://` services are
//! called by the page itself.
use crate::files;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// FNV-1a, 64 bit: a short, stable file name for any key.
pub fn key_hash(key: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in key.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// The file of a key: `<hash>-<tail>`, the tail being the key's last readable characters (for people
/// looking into the folder), never anything that names another folder.
pub fn entry_name(key: &str) -> String {
    let tail: String = key.rsplit('/').next().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
    let tail: String = tail.trim_matches('.').chars().rev().take(48).collect::<Vec<_>>().into_iter().rev().collect();
    if tail.is_empty() {
        key_hash(key)
    } else {
        format!("{}-{tail}", key_hash(key))
    }
}

pub fn entry_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(entry_name(key))
}

fn key_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".key");
    path.with_file_name(name)
}

pub fn get(dir: &Path, key: &str) -> Option<Vec<u8>> {
    std::fs::read(entry_path(dir, key)).ok()
}

pub fn put(dir: &Path, key: &str, bytes: &[u8]) -> Result<(), String> {
    let path = entry_path(dir, key);
    files::write_with_progress(&path, bytes, |_, _| {})?;
    std::fs::write(key_path(&path), key.as_bytes()).map_err(|error| error.to_string())
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Entry {
    pub key: String,
    pub size: u64,
}

/// Every entry: its key and size.
pub fn list(dir: &Path) -> Vec<Entry> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<Entry> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().is_some_and(|e| e == "key" || e == "tmp") {
                return None;
            }
            let key = std::fs::read_to_string(key_path(&path)).ok()?;
            Some(Entry { key, size: entry.metadata().ok()?.len() })
        })
        .collect();
    out.sort_by(|a, b| a.key.cmp(&b.key));
    out
}

/// Deletes the entries whose key starts with `prefix` (all of them for an empty prefix); returns how many.
pub fn delete(dir: &Path, prefix: &str) -> usize {
    let mut count = 0;
    for entry in list(dir).into_iter().filter(|e| e.key.starts_with(prefix)) {
        let path = entry_path(dir, &entry.key);
        if std::fs::remove_file(&path).is_ok() {
            count += 1;
        }
        let _ = std::fs::remove_file(key_path(&path));
    }
    count
}

// ───────────────────────── HTTP (plain, local servers)

#[derive(Debug, PartialEq)]
pub struct Url {
    pub host: String,
    pub port: u16,
    pub path: String,
}

/// `http://host[:port]/path?query` (no TLS: https is the page's own fetch).
pub fn parse_http_url(url: &str) -> Result<Url, String> {
    let rest = url.strip_prefix("http://").ok_or_else(|| format!("only http:// URLs: {url}"))?;
    let (authority, path) = match rest.find('/') {
        Some(at) => (&rest[..at], &rest[at..]),
        None => (rest, "/"),
    };
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port) = if let Some(stripped) = authority.strip_prefix('[') {
        // [::1]:port
        let end = stripped.find(']').ok_or("bad IPv6 address")?;
        let port = stripped[end + 1..].strip_prefix(':').map(str::parse).transpose().map_err(|_| "bad port")?;
        (stripped[..end].to_string(), port.unwrap_or(80))
    } else {
        match authority.rsplit_once(':') {
            Some((host, port)) => (host.to_string(), port.parse().map_err(|_| "bad port")?),
            None => (authority.to_string(), 80),
        }
    };
    if host.is_empty() {
        return Err(format!("no host in {url}"));
    }
    Ok(Url { host, port, path: path.to_string() })
}

#[derive(serde::Serialize, Debug)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

/// Decodes a `Transfer-Encoding: chunked` body.
pub fn dechunk(mut body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len());
    loop {
        let Some(line_end) = body.windows(2).position(|w| w == b"\r\n") else { break };
        let size_text = String::from_utf8_lossy(&body[..line_end]);
        let size = usize::from_str_radix(size_text.split(';').next().unwrap_or("").trim(), 16).unwrap_or(0);
        body = &body[line_end + 2..];
        if size == 0 || body.len() < size {
            out.extend_from_slice(&body[..size.min(body.len())]);
            break;
        }
        out.extend_from_slice(&body[..size]);
        body = body.get(size + 2..).unwrap_or(&[]);
    }
    out
}

/// Splits a raw HTTP/1.x response into status and body.
pub fn parse_response(raw: &[u8]) -> Result<HttpResponse, String> {
    let head_end = raw.windows(4).position(|w| w == b"\r\n\r\n").ok_or("the server's answer has no header")?;
    let head = String::from_utf8_lossy(&raw[..head_end]);
    let status = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).ok_or("the server's answer has no status")?;
    let chunked = head.lines().any(|l| {
        let l = l.to_ascii_lowercase();
        l.starts_with("transfer-encoding:") && l.contains("chunked")
    });
    let body = &raw[head_end + 4..];
    let body = if chunked { dechunk(body) } else { body.to_vec() };
    Ok(HttpResponse { status, body: String::from_utf8_lossy(&body).into_owned() })
}

/// One request: GET, or POST/PUT/DELETE with a body. Headers are (name, value) pairs.
pub fn request(method: &str, url: &str, headers: &[(String, String)], body: Option<&[u8]>, timeout: Duration) -> Result<HttpResponse, String> {
    let target = parse_http_url(url)?;
    let address = (target.host.as_str(), target.port)
        .to_socket_addrs()
        .map_err(|error| format!("{}: {error}", target.host))?
        .next()
        .ok_or_else(|| format!("{}: no address", target.host))?;
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(5)).map_err(|error| format!("{url}: {error}"))?;
    stream.set_read_timeout(Some(timeout)).ok();
    stream.set_write_timeout(Some(Duration::from_secs(30))).ok();
    let host = if target.port == 80 { target.host.clone() } else { format!("{}:{}", target.host, target.port) };
    let mut head = format!("{} {} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nAccept: application/json\r\nUser-Agent: MyVideoClip\r\n", method.to_ascii_uppercase(), target.path);
    for (name, value) in headers {
        if name.contains(['\r', '\n', ':']) || value.contains(['\r', '\n']) || name.eq_ignore_ascii_case("host") || name.eq_ignore_ascii_case("content-length") {
            continue;
        }
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    if let Some(body) = body {
        head.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    head.push_str("\r\n");
    let mut message = head.into_bytes();
    message.extend_from_slice(body.unwrap_or_default());
    stream.write_all(&message).map_err(|error| error.to_string())?;
    let mut raw = Vec::new();
    // A server may close the connection hard once it has answered: keep what arrived.
    if let Err(error) = stream.read_to_end(&mut raw) {
        if raw.is_empty() {
            return Err(format!("{url}: {error}"));
        }
    }
    parse_response(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_round_trip_list_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let a = "https://cdn.example/npm/lib@1.0.0/dist/lib.min.js";
        let b = "https://models.example/m/resolve/abc/onnx/model_quantized.onnx";
        assert_eq!(get(dir.path(), a), None);
        put(dir.path(), a, b"\x00\xffbinary").unwrap();
        put(dir.path(), b, &[7u8; 3000]).unwrap();
        assert_eq!(get(dir.path(), a).unwrap(), b"\x00\xffbinary");
        assert_eq!(list(dir.path()), vec![Entry { key: a.into(), size: 8 }, Entry { key: b.into(), size: 3000 }]);
        assert_eq!(delete(dir.path(), "https://models.example/"), 1);
        assert_eq!(list(dir.path()).len(), 1);
        assert_eq!(delete(dir.path(), ""), 1);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn entry_names_are_plain_and_distinct() {
        let name = entry_name("https://h/x/../../evil/model.onnx");
        assert!(name.ends_with("-model.onnx"), "{name}");
        assert!(!name.contains('/') && !name.contains('\\'));
        assert_ne!(entry_name("a/model.onnx"), entry_name("b/model.onnx"));
        assert_eq!(entry_name("https://h/"), key_hash("https://h/"));
    }

    #[test]
    fn parses_http_urls() {
        assert_eq!(parse_http_url("http://127.0.0.1:11434/api/tags").unwrap(), Url { host: "127.0.0.1".into(), port: 11434, path: "/api/tags".into() });
        assert_eq!(parse_http_url("http://localhost").unwrap(), Url { host: "localhost".into(), port: 80, path: "/".into() });
        assert_eq!(parse_http_url("http://[::1]:8080/v1/models").unwrap(), Url { host: "::1".into(), port: 8080, path: "/v1/models".into() });
        assert!(parse_http_url("https://example.com/").is_err());
        assert!(parse_http_url("http://:80/").is_err());
    }

    #[test]
    fn parses_plain_and_chunked_responses() {
        let plain = parse_response(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"a\":1}").unwrap();
        assert_eq!((plain.status, plain.body.as_str()), (200, "{\"a\":1}"));
        let chunked = parse_response(b"HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"b\"\r\n3\r\n:2}\r\n0\r\n\r\n").unwrap();
        assert_eq!((chunked.status, chunked.body.as_str()), (404, "{\"b\":2}"));
    }

    #[test]
    fn talks_to_a_local_server() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buffer = vec![0u8; 4096];
            let read = socket.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}").unwrap();
            request
        });
        let response = request("POST", &format!("http://127.0.0.1:{port}/api/chat"), &[("Content-Type".into(), "application/json".into())], Some(b"{}"), Duration::from_secs(5)).unwrap();
        assert_eq!((response.status, response.body.as_str()), (200, "{\"ok\":true}"));
        let sent = server.join().unwrap();
        assert!(sent.starts_with("POST /api/chat HTTP/1.1\r\n"), "{sent}");
        assert!(sent.contains("Content-Length: 2\r\n") && sent.ends_with("\r\n\r\n{}"), "{sent}");
    }
}
