//! Video from elsewhere for the Video view: a small server on 127.0.0.1 that the page reads like any web
//! address, answering with the headers that let the page read the frames (Access-Control-Allow-Origin).
//!
//! * `/proxy?t=TOKEN&url=http…` passes a web address through (a video file with ranges, an MJPEG stream of an
//!   IP camera, a still picture), so a camera or site that does not allow other pages still works.
//! * `/decode?t=TOKEN&src=…&loop=1` runs python/yoloworks_decode.py (OpenCV) on what the page's own player
//!   cannot play — RTSP, RTMP, UDP, SRT, HLS and DASH streams, AVI, MKV, WMV, FLV and other files — and sends
//!   its frames as an MJPEG stream (multipart/x-mixed-replace). The decoder stops when the page stops reading.
//!
//! The server listens only on 127.0.0.1 and answers only requests with the token of this run, so other
//! programs and web pages cannot use it.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

use crate::pyenv;

#[derive(Clone, Serialize)]
pub struct ServerInfo {
    pub port: u16,
    pub token: String,
}

static SERVER: OnceLock<ServerInfo> = OnceLock::new();
/// The Python chosen in Settings › Packages (None: the managed one), for the decoder.
static PYTHON: Mutex<Option<String>> = Mutex::new(None);
static DECODERS: AtomicU64 = AtomicU64::new(0);

/// Schemes the decoder takes besides a file path.
const STREAM_SCHEMES: &[&str] = &["rtsp", "rtsps", "rtmp", "rtmps", "rtp", "udp", "tcp", "srt", "mms", "mmsh", "http", "https"];

/// A token nobody can guess: two hashers seeded at random by the standard library, the time and the process.
fn new_token() -> String {
    let mut parts = String::new();
    for salt in 0..2u64 {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u64(salt);
        hasher.write_u32(std::process::id());
        hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        parts.push_str(&format!("{:016x}", hasher.finish()));
    }
    parts
}

/// Starts the server once and returns where it listens. `python` is Settings › Packages' own Python, if any.
pub fn start(app: &AppHandle, python: Option<String>) -> Result<ServerInfo, String> {
    *PYTHON.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = python.filter(|p| !p.trim().is_empty());
    if let Some(info) = SERVER.get() {
        return Ok(info.clone());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let info = ServerInfo { port, token: new_token() };
    let token = info.token.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            let token = token.clone();
            std::thread::spawn(move || {
                let _ = serve(&app, stream, &token);
            });
        }
    });
    Ok(SERVER.get_or_init(|| info).clone())
}

/// One request: its path, query and the Range header.
#[derive(Debug, PartialEq)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub range: Option<String>,
}

impl Request {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.query.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

/// `%41` → `A`, `+` → space; bytes that are not UTF-8 are replaced.
pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                match hex {
                    Some(byte) => {
                        out.push(byte);
                        i += 2;
                    }
                    None => out.push(b'%'),
                }
            }
            byte => out.push(byte),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Reads the request line and headers (up to 16 KB).
pub fn read_request(reader: &mut impl BufRead) -> Option<Request> {
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let query = query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            (percent_decode(k), percent_decode(v))
        })
        .collect();
    let mut range = None;
    let mut total = 0;
    loop {
        let mut header = String::new();
        let read = reader.read_line(&mut header).ok()?;
        total += read;
        if read == 0 || header.trim().is_empty() || total > 16 * 1024 {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }
    Some(Request { method, path: path.to_string(), query, range })
}

const CORS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range\r\nAccess-Control-Expose-Headers: Content-Type, Content-Length, Content-Range, Accept-Ranges\r\nCache-Control: no-store\r\nConnection: close\r\n";

fn reply_text(stream: &mut TcpStream, status: &str, text: &str) -> std::io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\n{CORS}Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\r\n{text}", text.len())
}

fn serve(app: &AppHandle, stream: TcpStream, token: &str) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut stream = stream;
    let Some(request) = read_request(&mut reader) else { return Ok(()) };
    if request.method == "OPTIONS" {
        return write!(stream, "HTTP/1.1 204 No Content\r\n{CORS}Access-Control-Allow-Methods: GET, OPTIONS\r\n\r\n");
    }
    if request.get("t") != Some(token) {
        return reply_text(&mut stream, "403 Forbidden", "forbidden");
    }
    match request.path.as_str() {
        "/proxy" => proxy(&mut stream, &request),
        "/decode" => decode(app, &mut stream, &request),
        _ => reply_text(&mut stream, "404 Not Found", "not found"),
    }
}

/// `https://…` and `http://…` only.
pub fn is_web_address(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

/// A file that exists, or an address with a scheme the decoder reads.
pub fn decodable(source: &str) -> bool {
    let source = source.trim();
    if source.is_empty() {
        return false;
    }
    if let Some((scheme, rest)) = source.split_once("://") {
        return !rest.is_empty() && STREAM_SCHEMES.contains(&scheme.to_ascii_lowercase().as_str());
    }
    Path::new(source).is_file()
}

fn proxy(stream: &mut TcpStream, request: &Request) -> std::io::Result<()> {
    let Some(url) = request.get("url").filter(|url| is_web_address(url)) else {
        return reply_text(stream, "400 Bad Request", "an http or https address is needed");
    };
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(12)).redirects(8).build();
    let mut call = agent.get(url);
    if let Some(range) = &request.range {
        call = call.set("Range", range);
    }
    let response = match call.call() {
        Ok(response) | Err(ureq::Error::Status(_, response)) => response,
        Err(error) => return reply_text(stream, "502 Bad Gateway", &error.to_string()),
    };
    let mut head = format!("HTTP/1.1 {} {}\r\n{CORS}", response.status(), response.status_text());
    for name in ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"] {
        if let Some(value) = response.header(name) {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    let mut body = response.into_reader();
    std::io::copy(&mut body, stream)?;
    Ok(())
}

/// The decoder's first error line as a short message (its code first: NO_OPENCV, OPEN_FAILED, NO_FRAMES).
fn decoder_error(text: &str) -> String {
    let line = text.lines().rev().find(|line| {
        let line = line.trim();
        line.starts_with("NO_OPENCV") || line.starts_with("OPEN_FAILED") || line.starts_with("NO_FRAMES")
    });
    line.or_else(|| text.lines().rev().find(|line| !line.trim().is_empty())).unwrap_or("NO_FRAMES").trim().to_string()
}

/// One frame of an MJPEG stream.
pub fn mjpeg_part(jpeg: &[u8]) -> Vec<u8> {
    let mut part = format!("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n", jpeg.len()).into_bytes();
    part.extend_from_slice(jpeg);
    part.extend_from_slice(b"\r\n");
    part
}

fn read_frame(reader: &mut impl Read) -> Option<Vec<u8>> {
    let mut size = [0u8; 4];
    reader.read_exact(&mut size).ok()?;
    let size = u32::from_be_bytes(size) as usize;
    if size == 0 || size > 64 * 1024 * 1024 {
        return None;
    }
    let mut frame = vec![0u8; size];
    reader.read_exact(&mut frame).ok()?;
    Some(frame)
}

fn decode(app: &AppHandle, stream: &mut TcpStream, request: &Request) -> std::io::Result<()> {
    let Some(source) = request.get("src").map(str::trim).filter(|s| decodable(s)) else {
        return reply_text(stream, "400 Bad Request", "OPEN_FAILED unknown source");
    };
    let python = PYTHON.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
    let mut command = match pyenv::script_command(app, "yoloworks_decode.py", python.as_deref()) {
        Ok(command) => command,
        Err(message) => return reply_text(stream, "503 Service Unavailable", &format!("NO_PYTHON {message}")),
    };
    command.arg(source).arg(if request.get("loop") == Some("1") { "1" } else { "0" }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return reply_text(stream, "503 Service Unavailable", &format!("NO_PYTHON {error}")),
    };
    let id = format!("decode-{}", DECODERS.fetch_add(1, Ordering::Relaxed));
    pyenv::track_process(&id, child.id());
    let errors = child.stderr.take();
    let err_thread = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut errors) = errors {
            let _ = errors.read_to_string(&mut text);
        }
        text
    });
    let mut frames = BufReader::new(child.stdout.take().expect("piped stdout"));
    let result = match read_frame(&mut frames) {
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let text = err_thread.join().unwrap_or_default();
            reply_text(stream, "502 Bad Gateway", &decoder_error(&text))
        }
        Some(first) => {
            let sent = (|| -> std::io::Result<()> {
                write!(stream, "HTTP/1.1 200 OK\r\n{CORS}Content-Type: multipart/x-mixed-replace; boundary=frame\r\n\r\n")?;
                stream.write_all(&mjpeg_part(&first))?;
                while let Some(frame) = read_frame(&mut frames) {
                    stream.write_all(&mjpeg_part(&frame))?;
                }
                stream.flush()
            })();
            // The page went away or the video ended: stop the decoder either way.
            let _ = child.kill();
            let _ = child.wait();
            drop(err_thread);
            sent
        }
    };
    pyenv::untrack_process(&id);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("rtsp%3A%2F%2Fcam%2Fa%20b+c"), "rtsp://cam/a b c");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
        assert_eq!(percent_decode("%ED%95%9C"), "한");
    }

    #[test]
    fn request_line_query_and_range() {
        let text = "GET /proxy?t=abc&url=http%3A%2F%2Fx%2Fv.mp4%3Fa%3D1 HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=0-\r\n\r\n";
        let request = read_request(&mut std::io::Cursor::new(text)).expect("parsed");
        assert_eq!(request.method, "GET");
        assert_eq!(request.path, "/proxy");
        assert_eq!(request.get("t"), Some("abc"));
        assert_eq!(request.get("url"), Some("http://x/v.mp4?a=1"));
        assert_eq!(request.range.as_deref(), Some("bytes=0-"));
    }

    #[test]
    fn sources_the_decoder_takes() {
        assert!(decodable("rtsp://192.168.0.10:554/stream1"));
        assert!(decodable("RTMP://example.org/live/key"));
        assert!(decodable("udp://@239.0.0.1:1234"));
        assert!(decodable("https://example.org/live/index.m3u8"));
        assert!(!decodable("file:///etc/passwd"));
        assert!(!decodable("javascript://x"));
        assert!(!decodable("rtsp://"));
        assert!(!decodable(""));
        assert!(!decodable("no-such-file-here.avi"));
        assert!(is_web_address(" HTTPS://a/b "));
        assert!(!is_web_address("rtsp://a/b"));
    }

    #[test]
    fn mjpeg_parts_and_errors() {
        let part = mjpeg_part(&[0xFF, 0xD8, 0xFF, 0xD9]);
        assert!(part.starts_with(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: 4\r\n\r\n"));
        assert!(part.ends_with(&[0xFF, 0xD8, 0xFF, 0xD9, b'\r', b'\n']));
        assert_eq!(decoder_error("warning\nOPEN_FAILED rtsp://x\n"), "OPEN_FAILED rtsp://x");
        assert_eq!(decoder_error("Traceback\nboom\n"), "boom");
        let mut framed = Vec::new();
        framed.extend_from_slice(&3u32.to_be_bytes());
        framed.extend_from_slice(b"abc");
        assert_eq!(read_frame(&mut std::io::Cursor::new(framed)), Some(b"abc".to_vec()));
        assert_eq!(read_frame(&mut std::io::Cursor::new(vec![0, 0])), None);
    }

    #[test]
    fn tokens_differ() {
        let a = new_token();
        assert_eq!(a.len(), 32);
        assert_ne!(a, new_token());
    }
}
