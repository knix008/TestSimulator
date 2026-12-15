//! The network for the page: requests to web services, files fetched from an address and files sent
//! to a service. Here a service need not allow the app's origin, and large files never pass through
//! the page. (Local AI servers are spoken to by ai.rs.)
use crate::tr;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, Once, OnceLock};
use std::time::Duration;

const MAX_ANSWER: u64 = 64 << 20;

/// Transfers the user stopped, by name.
fn stopped() -> MutexGuard<'static, HashSet<String>> {
    static STOPPED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    STOPPED.get_or_init(Mutex::default).lock().unwrap_or_else(|e| e.into_inner())
}
pub fn stop(id: &str) {
    stopped().insert(id.to_string());
}
fn is_stopped(id: &str) -> bool {
    stopped().remove(id)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub status: u16,
    /// Names in lower case.
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

/// `follow`: goes where a redirect points. Not when something is sent: the services that take files in
/// parts answer 308 ("go on") without an address.
fn agent(timeout: Option<Duration>, follow: bool) -> ureq::Agent {
    static PROVIDER: Once = Once::new();
    #[allow(deprecated)] // the other provider needs CMake on every platform
    PROVIDER.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(if follow { 10 } else { 0 })
        .max_redirects_will_error(false)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_global(timeout)
        .user_agent(concat!("MyVideoEditor v", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent()
}

/// Only web addresses: the page must not read local files or other schemes this way.
fn checked(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        return Ok(());
    }
    Err(tr!("웹 주소가 아닙니다: {url}", "Not a web address: {url}"))
}

fn build(method: &str, url: &str, headers: &[(String, String)]) -> ureq::http::request::Builder {
    let mut request = ureq::http::Request::builder().method(method).uri(url);
    for (name, value) in headers {
        request = request.header(name, value);
    }
    request
}

fn headers_of(headers: &ureq::http::HeaderMap) -> HashMap<String, String> {
    headers.iter().filter_map(|(name, value)| Some((name.as_str().to_string(), value.to_str().ok()?.to_string()))).collect()
}

fn answer(response: ureq::http::Response<ureq::Body>) -> Result<Answer, String> {
    let status = response.status().as_u16();
    let headers = headers_of(response.headers());
    let body = response.into_body().into_with_config().limit(MAX_ANSWER).read_to_vec().map_err(|e| e.to_string())?;
    Ok(Answer { status, headers, body })
}

pub fn request(method: &str, url: &str, headers: &[(String, String)], body: Option<Vec<u8>>, timeout: Duration) -> Result<Answer, String> {
    checked(url)?;
    let agent = agent(Some(timeout), matches!(method, "GET" | "HEAD"));
    let request = build(method, url, headers);
    let response = match body {
        Some(bytes) => agent.run(request.body(bytes).map_err(|e| e.to_string())?),
        None => agent.run(request.body(()).map_err(|e| e.to_string())?),
    };
    answer(response.map_err(|e| e.to_string())?)
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    pub path: PathBuf,
    pub name: String,
    pub kind: String,
    pub size: u64,
}

/// The file name a server gives: Content-Disposition, else the end of the address.
pub fn name_of(url: &str, disposition: Option<&str>) -> String {
    let given = disposition.and_then(|text| {
        let star = text.split(';').map(str::trim).find_map(|part| part.strip_prefix("filename*=")).and_then(|v| v.split("''").nth(1)).map(unescape);
        star.or_else(|| text.split(';').map(str::trim).find_map(|part| part.strip_prefix("filename=")).map(|v| v.trim_matches('"').to_string()))
    });
    let path = url.split(['?', '#']).next().unwrap_or(url);
    let last = || path.splitn(4, '/').nth(3).and_then(|p| p.rsplit('/').next()).map(unescape).unwrap_or_default();
    let name = given.filter(|n| !n.trim().is_empty()).unwrap_or_else(last);
    let clean: String = name.chars().map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim_matches([' ', '.']).to_string();
    if clean.is_empty() { "download".into() } else { clean.chars().rev().take(120).collect::<Vec<_>>().into_iter().rev().collect() }
}

pub(crate) fn unescape(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The ending of a file of this type, for addresses without one.
fn extension_of(kind: &str) -> Option<&'static str> {
    Some(match kind.split(';').next()?.trim().to_ascii_lowercase().as_str() {
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "video/x-matroska" => "mkv",
        "audio/mpeg" => "mp3",
        "audio/mp4" | "audio/x-m4a" => "m4a",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/ogg" => "ogg",
        "audio/flac" => "flac",
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => return None,
    })
}

/// Fetches a file into `dir`. A web page in its place is refused. `report(done, total)` — total 0 when the server does not say.
pub fn download(url: &str, headers: &[(String, String)], dir: &Path, id: &str, mut report: impl FnMut(u64, u64)) -> Result<Fetched, String> {
    checked(url)?;
    is_stopped(id);
    let response = agent(None, true).run(build("GET", url, headers).body(()).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(tr!("서버가 파일을 주지 않았습니다 (HTTP {status})", "The server did not give the file (HTTP {status})"));
    }
    let found = headers_of(response.headers());
    let total = found.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let kind = found.get("content-type").cloned().unwrap_or_default();
    if kind.to_ascii_lowercase().starts_with("text/html") {
        return Err(tr!("이 주소에는 파일이 아니라 웹 페이지가 있습니다", "There is a web page at this address, not a file"));
    }
    let mut name = name_of(url, found.get("content-disposition").map(String::as_str));
    if !name.contains('.') {
        if let Some(ending) = extension_of(&kind) {
            name = format!("{name}.{ending}");
        }
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = crate::desk::free_name(dir, &name);
    let part = dir.join(format!("{name}.part"));
    let result = (|| {
        let mut from = response.into_body().into_with_config().limit(u64::MAX).reader();
        let mut to = File::create(&part)?;
        let mut buffer = vec![0; 1 << 18];
        let mut done = 0;
        loop {
            if is_stopped(id) {
                return Err(std::io::Error::other("cancelled"));
            }
            let n = from.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            to.write_all(&buffer[..n])?;
            done += n as u64;
            report(done, total);
        }
        to.flush()?;
        drop(to);
        std::fs::rename(&part, &path)?;
        Ok(done)
    })();
    match result {
        Ok(size) => Ok(Fetched { path, name, kind, size }),
        Err(error) => {
            let _ = std::fs::remove_file(&part);
            Err(error.to_string())
        }
    }
}

/// A part of a file being sent: counts what goes out, and ends when the user stops.
struct Sending<'a, F: FnMut(u64)> {
    file: std::io::Take<File>,
    id: &'a str,
    sent: u64,
    report: F,
}
impl<F: FnMut(u64)> Read for Sending<'_, F> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if is_stopped(self.id) {
            return Err(std::io::Error::other("cancelled"));
        }
        let n = self.file.read(buffer)?;
        self.sent += n as u64;
        (self.report)(self.sent);
        Ok(n)
    }
}

/// Where the sent bytes come from and what wraps them (a multipart request has text round the file).
pub struct Upload<'a> {
    pub path: &'a Path,
    pub from: u64,
    /// 0: to the end.
    pub length: u64,
}

pub fn upload(method: &str, url: &str, headers: &[(String, String)], what: &Upload, id: &str, mut report: impl FnMut(u64, u64)) -> Result<Answer, String> {
    checked(url)?;
    is_stopped(id);
    let mut file = File::open(what.path).map_err(|e| format!("{}: {e}", what.path.display()))?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    let rest = size.saturating_sub(what.from);
    let length = if what.length == 0 { rest } else { rest.min(what.length) };
    file.seek(SeekFrom::Start(what.from)).map_err(|e| e.to_string())?;
    let mut sending = Sending { file: file.take(length), id, sent: 0, report: |sent| report(what.from + sent, size) };
    let request = build(method, url, headers).header("content-length", length.to_string()).body(ureq::SendBody::from_reader(&mut sending)).map_err(|e| e.to_string())?;
    answer(agent(None, false).run(request).map_err(|e| e.to_string())?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    /// A server that answers one request with `answer` and gives back what it was sent.
    fn serve(answer: &'static [u8]) -> (String, std::thread::JoinHandle<(String, Vec<u8>)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream);
            let mut head = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
                head += &line;
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            reader.get_mut().write_all(answer).unwrap();
            (head, body)
        });
        (url, thread)
    }

    #[test]
    fn names_of_fetched_files() {
        assert_eq!(name_of("https://a.example/x/my%20clip.mp4?dl=1", None), "my clip.mp4");
        assert_eq!(name_of("https://a.example/get", Some("attachment; filename=\"a/b.mov\"")), "a_b.mov");
        assert_eq!(name_of("https://a.example/get", Some("attachment; filename=x.mp4; filename*=UTF-8''%EC%98%81%EC%83%81.mp4")), "영상.mp4");
        assert_eq!(name_of("https://a.example", None), "download");
        assert_eq!(name_of("https://a.example/..", None), "download");
    }

    #[test]
    fn a_request_goes_out_with_its_headers_and_body() {
        let (url, server) = serve(b"HTTP/1.1 403 Forbidden\r\nX-Why: no\r\nContent-Length: 2\r\n\r\nno");
        let answer = request("POST", &format!("{url}/v1"), &[("Api-Key".into(), "k".into())], Some(b"{}".to_vec()), Duration::from_secs(10)).unwrap();
        assert_eq!((answer.status, answer.headers["x-why"].as_str(), answer.body.as_slice()), (403, "no", &b"no"[..]));
        let (head, body) = server.join().unwrap();
        assert!(head.starts_with("POST /v1 ") && head.to_ascii_lowercase().contains("api-key: k"), "{head}");
        assert_eq!(body, b"{}");
        assert!(request("GET", "file:///etc/passwd", &[], None, Duration::from_secs(1)).is_err());
    }

    #[test]
    fn a_file_is_fetched_and_sent() {
        let dir = tempfile::tempdir().unwrap();
        let (url, server) = serve(b"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: 5\r\n\r\nhello");
        let mut seen = Vec::new();
        let got = download(&format!("{url}/a.mp4"), &[], dir.path(), "d", |done, total| seen.push((done, total))).unwrap();
        server.join().unwrap();
        assert_eq!((got.name.as_str(), got.size, got.kind.as_str()), ("a.mp4", 5, "video/mp4"));
        assert_eq!(std::fs::read(&got.path).unwrap(), b"hello");
        assert_eq!(seen.last(), Some(&(5, 5)));

        let (url, server) = serve(b"HTTP/1.1 201 Created\r\nLocation: /v/1\r\nContent-Length: 0\r\n\r\n");
        let mut last = (0, 0);
        let sent = upload("PUT", &url, &[], &Upload { path: &got.path, from: 1, length: 3 }, "u", |done, total| last = (done, total)).unwrap();
        assert_eq!((sent.status, sent.headers["location"].as_str(), last), (201, "/v/1", (4, 5)));
        assert_eq!(server.join().unwrap().1, b"ell");
    }

    #[test]
    fn a_file_without_an_ending_gets_one_and_a_page_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (url, _server) = serve(b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 1\r\n\r\nx");
        assert_eq!(download(&format!("{url}/get"), &[], dir.path(), "e", |_, _| {}).unwrap().name, "get.mp3");
        let (url, _server) = serve(b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: 1\r\n\r\nx");
        assert!(download(&format!("{url}/watch"), &[], dir.path(), "p", |_, _| {}).is_err());
    }

    #[test]
    fn a_refused_file_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (url, _server) = serve(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
        assert!(download(&format!("{url}/a.mp4"), &[], dir.path(), "x", |_, _| {}).unwrap_err().contains("404"));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
