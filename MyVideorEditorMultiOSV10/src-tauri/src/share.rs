//! Sharing an exported file on the local network: a tiny read-only HTTP server (std::net only).
//!
//! - It serves one file, at `http://<LAN address>:<random port>/<token>/<file name>`; the token is 128
//!   random bits, so the address cannot be guessed. Every other path is 404, and only GET and HEAD
//!   are answered.
//! - It binds to the machine's LAN address (the one the default route uses), never to all
//!   interfaces.
//! - It runs until the user stops sharing, shares another file, or the app ends (the process takes
//!   the listening socket with it).
//! - Byte ranges are supported, so a phone can seek in the video while it plays.
use serde::Serialize;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::tr;

/// At most this many downloads at once (a phone opens a few range requests while it plays).
const MAX_CONNECTIONS: usize = 16;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareInfo {
    /// The address to open on another device.
    pub url: String,
    pub path: PathBuf,
    pub name: String,
    pub size: u64,
    pub address: String,
    pub port: u16,
}

struct Running {
    info: ShareInfo,
    stop: Arc<AtomicBool>,
    addr: SocketAddr,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

fn running() -> std::sync::MutexGuard<'static, Option<Running>> {
    RUNNING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 128 unpredictable bits as 32 hex digits. `RandomState` keys come from the operating system's
/// random source; hashing the time and a counter with two of them gives fresh bits each call.
pub fn random_token() -> String {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    let part = |salt: u64| {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(nanos);
        hasher.write_usize(count);
        hasher.write_u64(salt);
        hasher.write_u32(std::process::id());
        hasher.finish()
    };
    format!("{:016x}{:016x}", part(1), part(2))
}

/// The machine's address on the local network: the source address the system would use to reach
/// the internet. Connecting a UDP socket sends nothing; it only picks the route.
pub fn lan_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind(("0.0.0.0", 0)).ok()?;
    socket.connect(("192.0.2.1", 9)).ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

/// `name` as one URL path segment.
pub fn encode_segment(name: &str) -> String {
    let mut out = String::new();
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" | "qt" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "ogv" => "video/ogg",
        "mpg" | "mpeg" | "ts" | "m2ts" | "mts" => "video/mpeg",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "gif" => "image/gif",
        "png" => "image/png",
        "wav" => "audio/wav",
        "myvideoz" | "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// The byte range a `Range` header asks for: Some(Ok((first, last))) inclusive, Some(Err(())) when it
/// cannot be satisfied (416), None for the whole file.
pub fn byte_range(header: Option<&str>, size: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = header?.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    let (start, end) = (start.trim(), end.trim());
    let range = if start.is_empty() {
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

fn close(stream: &mut TcpStream) {
    let _ = stream.flush();
    // A graceful close: stop sending, let the other side read everything, then drop.
    let _ = stream.shutdown(std::net::Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut sink = [0u8; 1024];
    while matches!(stream.read(&mut sink), Ok(n) if n > 0) {}
}

fn plain(stream: &mut TcpStream, status: &str, head: bool) {
    let body = status.as_bytes();
    let header = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
    let _ = stream.write_all(header.as_bytes());
    if !head {
        let _ = stream.write_all(body);
    }
    close(stream);
}

/// Answers one request with the file that `find` gives for its path, nothing else. `page`: the app's own
/// page reads it too (media_server.rs), so it is told that it may.
pub(crate) fn serve(mut stream: TcpStream, page: bool, find: &dyn Fn(&str) -> Option<PathBuf>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut line = String::new();
    if reader.by_ref().take(4096).read_line(&mut line).is_err() {
        return;
    }
    let mut parts = line.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let mut range = None;
    let mut header_bytes = 0;
    loop {
        let mut header = String::new();
        match reader.by_ref().take(8192).read_line(&mut header) {
            Ok(0) | Err(_) => break,
            Ok(n) => header_bytes += n,
        }
        if header == "\r\n" || header == "\n" || header_bytes > 32 * 1024 {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }
    let head = method == "HEAD";
    let cors = if page { "Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: *\r\n" } else { "" };
    if page && method == "OPTIONS" {
        let _ = stream.write_all(format!("HTTP/1.1 204 No Content\r\n{cors}Access-Control-Allow-Headers: Range\r\nAccess-Control-Allow-Methods: GET, HEAD\r\nConnection: close\r\n\r\n").as_bytes());
        return close(&mut stream);
    }
    if method != "GET" && !head {
        return plain(&mut stream, "405 Method Not Allowed", false);
    }
    let path = target.split(['?', '#']).next().unwrap_or("");
    let Some(file) = find(path) else {
        return plain(&mut stream, "404 Not Found", head);
    };
    let Ok(mut source) = std::fs::File::open(&file) else {
        return plain(&mut stream, "404 Not Found", head);
    };
    let size = source.metadata().map(|m| m.len()).unwrap_or(0);
    let (status, first, last) = match byte_range(range.as_deref(), size) {
        Some(Ok((first, last))) => ("206 Partial Content", first, last),
        Some(Err(())) => {
            let header = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(header.as_bytes());
            return close(&mut stream);
        }
        None => ("200 OK", 0, size.saturating_sub(1)),
    };
    let length = if size == 0 { 0 } else { last - first + 1 };
    let content_range = if status.starts_with("206") { format!("Content-Range: bytes {first}-{last}/{size}\r\n") } else { String::new() };
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {length}\r\n{content_range}Content-Disposition: inline; filename*=UTF-8''{}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n{cors}Connection: close\r\n\r\n",
        mime(&file),
        encode_segment(&name)
    );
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
                    if stream.write_all(&buffer[..n]).is_err() {
                        return;
                    }
                    left -= n as u64;
                }
            }
        }
    }
    close(&mut stream);
}

/// Starts serving `file` on `ip` (a random port). Returns the address and a stop flag.
pub fn start_server(file: PathBuf, ip: IpAddr) -> Result<(ShareInfo, Arc<AtomicBool>, SocketAddr), String> {
    let meta = std::fs::metadata(&file).map_err(|error| tr!("파일을 찾을 수 없습니다 ({}): {error}", "The file was not found ({}): {error}", file.display()))?;
    if !meta.is_file() {
        return Err(tr!("파일이 아닙니다: {}", "Not a file: {}", file.display()));
    }
    let listener = TcpListener::bind((ip, 0)).map_err(|error| tr!("공유를 시작할 수 없습니다: {error}", "Could not start sharing: {error}"))?;
    let addr = listener.local_addr().map_err(|error| error.to_string())?;
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "video".into());
    let token = random_token();
    let expected = format!("/{token}/{}", encode_segment(&name));
    let host = match ip {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => format!("[{v6}]"),
    };
    let info = ShareInfo { url: format!("http://{host}:{}{expected}", addr.port()), path: file.clone(), name, size: meta.len(), address: ip.to_string(), port: addr.port() };
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    std::thread::Builder::new()
        .name("share".into())
        .spawn(move || {
            let active = Arc::new(AtomicUsize::new(0));
            for stream in listener.incoming() {
                if flag.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                if active.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                    continue; // dropped: the client retries
                }
                active.fetch_add(1, Ordering::SeqCst);
                let (file, expected, done) = (file.clone(), expected.clone(), active.clone());
                let spawned = std::thread::Builder::new().name("share-conn".into()).spawn(move || {
                    serve(stream, false, &|path| (path == expected).then(|| file.clone()));
                    done.fetch_sub(1, Ordering::SeqCst);
                });
                if spawned.is_err() {
                    active.fetch_sub(1, Ordering::SeqCst);
                }
            }
        })
        .map_err(|error| error.to_string())?;
    Ok((info, stop, addr))
}

/// Stops a server: the flag, then a connection of our own wakes the accept loop so it sees it.
fn stop_server(stop: &AtomicBool, addr: SocketAddr) {
    stop.store(true, Ordering::SeqCst);
    let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(500));
}

/// Shares `path` on the local network (stops any earlier share first).
#[tauri::command]
pub fn share_start(path: PathBuf) -> Result<ShareInfo, String> {
    let ip = lan_address().ok_or_else(|| tr!("로컬 네트워크에 연결되어 있지 않습니다.", "This computer is not connected to a local network."))?;
    let mut current = running();
    if let Some(old) = current.take() {
        stop_server(&old.stop, old.addr);
    }
    let (info, stop, addr) = start_server(path, ip)?;
    *current = Some(Running { info: info.clone(), stop, addr });
    Ok(info)
}

/// Stops sharing (nothing happens when nothing is shared).
#[tauri::command]
pub fn share_stop() {
    if let Some(old) = running().take() {
        stop_server(&old.stop, old.addr);
    }
}

/// What is being shared now, if anything.
#[tauri::command]
pub fn share_status() -> Option<ShareInfo> {
    running().as_ref().map(|r| r.info.clone())
}

/// Stops sharing when the app ends.
pub fn stop_all() {
    share_stop();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    fn get(addr: SocketAddr, path: &str, extra: &str) -> String {
        let mut stream = TcpStream::connect(addr).unwrap();
        write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\n{extra}\r\n").unwrap();
        let mut out = Vec::new();
        stream.read_to_end(&mut out).unwrap();
        String::from_utf8_lossy(&out).into_owned()
    }

    #[test]
    fn tokens_are_long_and_different() {
        let a = random_token();
        let b = random_token();
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn serves_only_the_shared_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("my video.mp4");
        std::fs::write(&file, b"0123456789").unwrap();
        let (info, stop, addr) = start_server(file, IpAddr::V4(Ipv4Addr::LOCALHOST)).unwrap();
        let path = info.url.splitn(4, '/').nth(3).map(|p| format!("/{p}")).unwrap();
        assert!(path.ends_with("/my%20video.mp4"));
        let whole = get(addr, &path, "");
        assert!(whole.starts_with("HTTP/1.1 200"), "{whole}");
        assert!(whole.ends_with("0123456789"));
        assert!(whole.contains("Content-Type: video/mp4"));
        let part = get(addr, &path, "Range: bytes=2-4\r\n");
        assert!(part.starts_with("HTTP/1.1 206"));
        assert!(part.contains("Content-Range: bytes 2-4/10"));
        assert!(part.ends_with("234"));
        for wrong in ["/", "/my%20video.mp4", &path.replace(&path[1..9], "00000000"), &format!("{path}/../x")] {
            assert!(get(addr, wrong, "").starts_with("HTTP/1.1 404"), "{wrong}");
        }
        let mut stream = TcpStream::connect(addr).unwrap();
        write!(stream, "PUT {path} HTTP/1.1\r\n\r\n").unwrap();
        let mut out = String::new();
        stream.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 405"));
        stop_server(&stop, addr);
        std::thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_err() || get(addr, &path, "").is_empty());
    }

    #[test]
    fn segments_are_encoded() {
        assert_eq!(encode_segment("a b/가.mp4"), "a%20b%2F%EA%B0%80.mp4");
    }
}
