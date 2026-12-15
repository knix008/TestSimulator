//! A small static web server.
//!
//! - Sources (`cargo xtask start` / `serve`, the tests): the project folder as the page sees it in
//!   development — index.html, src/, assets/, docs/, samples/ at the top, everything else from
//!   public/; buildinfo.js made on request; nothing cached, so a reload shows the latest code.
//!   With `tests`, also test/ and xtask/page/ (at /__xtask/) — the test and tutorial pages.
//! - Folder: a built folder (dist/).
//!
//! A server started with a host answers the pages' /__host/<what> calls (see host.rs).
//!
//! Files are answered with their media type and support byte ranges (`Range: bytes=a-b` → 206), so
//! the browser can seek in a video or sound file without loading all of it.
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
        "avif" => "image/avif",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/ogg; codecs=opus",
        "flac" => "audio/flac",
        "srt" => "application/x-subrip; charset=utf-8",
        "vtt" => "text/vtt; charset=utf-8",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "zip" | "myclipz" => "application/zip",
        "txt" | "myclip" | "myclipt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The byte range a `Range` header asks for in a file of `size` bytes: Some(Ok((first, last)))
/// inclusive, Some(Err(())) when it cannot be satisfied (416), None when there is no usable single
/// range (the whole file is sent).
fn byte_range(header: Option<&str>, size: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = header?.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    let (start, end) = (start.trim(), end.trim());
    let range = if start.is_empty() {
        // The last `end` bytes.
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 || size == 0 {
            return Some(Err(()));
        }
        (size.saturating_sub(suffix), size - 1)
    } else {
        let first: u64 = start.parse().ok()?;
        let last = if end.is_empty() { size.saturating_sub(1) } else { end.parse::<u64>().ok()?.min(size.saturating_sub(1)) };
        if first >= size || last < first {
            return Some(Err(()));
        }
        (first, last)
    };
    Some(Ok(range))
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
const SOURCE_TOPS: [&str; 5] = ["index.html", "src", "assets", "docs", "samples"];

fn respond(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8], head: bool) {
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n", body.len());
    let mut all = header.into_bytes();
    if !head {
        all.extend_from_slice(body);
    }
    let _ = stream.write_all(&all);
    close(stream);
}

/// Sends a file (or the part `range` asks for) in chunks, without reading all of it first.
fn send_file(stream: &mut TcpStream, file: &Path, range: Option<&str>, head: bool) {
    let Ok(mut source) = std::fs::File::open(file) else {
        respond(stream, "404 Not Found", "text/plain; charset=utf-8", b"not found", head);
        return;
    };
    let size = source.metadata().map(|m| m.len()).unwrap_or(0);
    let kind = mime(file);
    let (status, first, last) = match byte_range(range, size) {
        Some(Ok((first, last))) => ("206 Partial Content", first, last),
        Some(Err(())) => {
            let header = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(header.as_bytes());
            close(stream);
            return;
        }
        None => ("200 OK", 0, size.saturating_sub(1)),
    };
    let length = if size == 0 { 0 } else { last - first + 1 };
    let content_range = if status.starts_with("206") { format!("Content-Range: bytes {first}-{last}/{size}\r\n") } else { String::new() };
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {length}\r\n{content_range}Cache-Control: no-store\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n");
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }
    if !head && length > 0 && std::io::Seek::seek(&mut source, std::io::SeekFrom::Start(first)).is_ok() {
        let mut left = length;
        let mut buffer = vec![0u8; 256 * 1024];
        while left > 0 {
            let want = buffer.len().min(usize::try_from(left).unwrap_or(usize::MAX));
            match source.read(&mut buffer[..want]) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    // The browser often stops reading a video once it has enough: that is not an error.
                    if stream.write_all(&buffer[..n]).is_err() {
                        return;
                    }
                    left -= n as u64;
                }
            }
        }
    }
    close(stream);
}

fn close(stream: &mut TcpStream) {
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
    let mut range: Option<String> = None;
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
    if file.is_file() {
        send_file(&mut stream, &file, range.as_deref(), head);
    } else {
        respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", format!("not found: {rel_str}").as_bytes(), head);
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
    fn media_types() {
        for (name, kind) in [("a.mp4", "video/mp4"), ("a.webm", "video/webm"), ("a.mkv", "video/x-matroska"), ("a.MOV", "video/quicktime"), ("a.mp3", "audio/mpeg"), ("a.m4a", "audio/mp4"), ("a.aac", "audio/aac"), ("a.wav", "audio/wav"), ("a.ogg", "audio/ogg"), ("a.flac", "audio/flac"), ("a.gif", "image/gif"), ("a.vtt", "text/vtt; charset=utf-8")] {
            assert_eq!(mime(Path::new(name)), kind, "{name}");
        }
        assert!(mime(Path::new("a.opus")).starts_with("audio/ogg"));
        assert!(mime(Path::new("a.srt")).starts_with("application/x-subrip"));
    }

    #[test]
    fn byte_ranges() {
        assert_eq!(byte_range(None, 100), None);
        assert_eq!(byte_range(Some("bytes=0-0"), 100), Some(Ok((0, 0))));
        assert_eq!(byte_range(Some("bytes=10-"), 100), Some(Ok((10, 99))));
        assert_eq!(byte_range(Some("bytes=90-200"), 100), Some(Ok((90, 99))));
        assert_eq!(byte_range(Some("bytes=-30"), 100), Some(Ok((70, 99))));
        assert_eq!(byte_range(Some("bytes=-300"), 100), Some(Ok((0, 99))));
        assert_eq!(byte_range(Some("bytes=100-"), 100), Some(Err(())));
        assert_eq!(byte_range(Some("bytes=5-2"), 100), Some(Err(())));
        assert_eq!(byte_range(Some("bytes=0-1,5-6"), 100), None);
        assert_eq!(byte_range(Some("items=0-1"), 100), None);
    }

    #[test]
    fn range_requests_get_partial_content() {
        let dir = std::env::temp_dir().join(format!("xtask-serve-range-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bytes: Vec<u8> = (0..=255u8).cycle().take(1000).collect();
        std::fs::write(dir.join("clip.mp4"), &bytes).unwrap();
        let server = start(Site::Folder(dir.clone()), 0, None).unwrap();
        let get = |extra: &str| {
            let mut stream = TcpStream::connect(("127.0.0.1", server.port)).unwrap();
            stream.write_all(format!("GET /clip.mp4 HTTP/1.1\r\nHost: x\r\n{extra}\r\n").as_bytes()).unwrap();
            let mut out = Vec::new();
            stream.read_to_end(&mut out).unwrap();
            let split = out.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            (String::from_utf8_lossy(&out[..split]).into_owned(), out[split + 4..].to_vec())
        };
        let (head, body) = get("Range: bytes=100-199\r\n");
        assert!(head.starts_with("HTTP/1.1 206"), "{head}");
        assert!(head.contains("Content-Range: bytes 100-199/1000"), "{head}");
        assert!(head.contains("Content-Type: video/mp4"), "{head}");
        assert_eq!(body, bytes[100..200]);
        let (head, body) = get("");
        assert!(head.starts_with("HTTP/1.1 200") && head.contains("Accept-Ranges: bytes"), "{head}");
        assert_eq!(body, bytes);
        let (head, _) = get("Range: bytes=5000-\r\n");
        assert!(head.starts_with("HTTP/1.1 416"), "{head}");
        let _ = std::fs::remove_dir_all(&dir);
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
