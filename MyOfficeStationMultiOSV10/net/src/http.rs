//! A small HTTP/1.1 server: one thread for each connection, one answer for each connection.
//! With a certificate the same port takes encrypted connections too: the first byte tells.
use crate::tls::{Secure, Shared};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

const LARGEST: usize = 24 << 20;
const MOST_CONNECTIONS: usize = 512;

pub struct Request {
    pub method: String,
    /// Decoded, without the first slash: "iclock/cdata".
    pub path: String,
    pub query: HashMap<String, String>,
    /// Names in lower case.
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
    pub peer: String,
    /// It came encrypted.
    pub secure: bool,
}
impl Request {
    pub fn q(&self, k: &str) -> &str {
        self.query.get(k).map_or("", String::as_str)
    }
    pub fn header(&self, k: &str) -> &str {
        self.headers.get(k).map_or("", String::as_str)
    }
    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.header("cookie").split(';').filter_map(|p| p.trim().split_once('=')).find(|(k, _)| *k == name).map(|x| x.1)
    }
}

pub struct Response {
    pub status: u16,
    pub kind: String,
    pub body: Vec<u8>,
    /// More header lines, each with its line end.
    pub extra: String,
}
impl Response {
    pub fn new(status: u16, kind: &str, body: impl Into<Vec<u8>>) -> Self {
        Response { status, kind: kind.into(), body: body.into(), extra: String::new() }
    }
    pub fn text(status: u16, body: impl Into<Vec<u8>>) -> Self {
        Self::new(status, "text/plain; charset=utf-8", body)
    }
}

pub type Handler = Arc<dyn Fn(Request) -> Response + Send + Sync>;

pub fn mime(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "md" => "text/markdown; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let hex = |i: usize| b.get(i).and_then(|c| (*c as char).to_digit(16));
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() {
        if let (b'%', Some(h), Some(l)) = (b[i], hex(i + 1), hex(i + 2)) {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(if b[i] == b'+' { b' ' } else { b[i] });
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
pub fn query(s: &str) -> HashMap<String, String> {
    s.split('&').filter(|p| !p.is_empty()).map(|p| p.split_once('=').unwrap_or((p, ""))).map(|(k, v)| (decode(k), decode(v))).collect()
}
/// A path inside the site; none for "..", drive letters and the like.
pub fn clean(raw: &str) -> Option<String> {
    let path = decode(raw);
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    (!parts.iter().any(|p| *p == ".." || p.contains(['\\', ':', '\0']))).then(|| parts.join("/"))
}

enum Stream { Plain(TcpStream), Secure(Box<rustls::StreamOwned<rustls::ServerConnection, TcpStream>>) }
impl Stream {
    fn tcp(&self) -> &TcpStream { match self { Stream::Plain(s) => s, Stream::Secure(s) => &s.sock } }
}
impl Read for Stream { fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> { match self { Stream::Plain(s) => s.read(b), Stream::Secure(s) => s.read(b) } } }
impl Write for Stream {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> { match self { Stream::Plain(s) => s.write(b), Stream::Secure(s) => s.write(b) } }
    fn flush(&mut self) -> std::io::Result<()> { match self { Stream::Plain(s) => s.flush(), Stream::Secure(s) => s.flush() } }
}

fn body(reader: &mut BufReader<&mut Stream>, headers: &HashMap<String, String>) -> Result<Vec<u8>, u16> {
    let mut out = vec![];
    if headers.get("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked")) {
        loop {
            let mut line = String::new();
            reader.by_ref().take(128).read_line(&mut line).map_err(|_| 400u16)?;
            let n = usize::from_str_radix(line.trim().split(';').next().unwrap_or(""), 16).map_err(|_| 400u16)?;
            if n > LARGEST || out.len() + n > LARGEST {
                return Err(413);
            }
            let at = out.len();
            out.resize(at + n, 0);
            reader.read_exact(&mut out[at..]).map_err(|_| 400u16)?;
            let mut end = [0u8; 2];
            reader.read_exact(&mut end).map_err(|_| 400u16)?;
            if n == 0 {
                return Ok(out);
            }
        }
    }
    let n = match headers.get("content-length") {
        Some(v) => v.parse::<usize>().map_err(|_| 400u16)?,
        None => 0,
    };
    if n > LARGEST {
        return Err(413);
    }
    reader.by_ref().take(n as u64).read_to_end(&mut out).map_err(|_| 400u16)?;
    if out.len() < n { Err(400) } else { Ok(out) }
}

fn read(stream: &mut Stream) -> Option<Result<Request, u16>> {
    let secure = matches!(stream, Stream::Secure(_));
    let peer = stream.tcp().peer_addr().map(|a| a.ip().to_string()).unwrap_or_default();
    let mut reader = BufReader::new(stream);
    let mut line = || {
        let mut s = vec![];
        reader.by_ref().take(16_384).read_until(b'\n', &mut s).ok().filter(|n| *n > 0).map(|_| String::from_utf8_lossy(&s).trim().to_string())
    };
    let first = line()?;
    let mut headers = HashMap::new();
    for i in 0.. {
        let l = line()?;
        if l.is_empty() {
            break;
        }
        if i > 100 {
            return Some(Err(400));
        }
        if let Some((k, v)) = l.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let mut parts = first.split_whitespace();
    let (method, target) = (parts.next()?.to_string(), parts.next()?.to_string());
    let (path, q) = target.split_once('?').unwrap_or((&target, ""));
    let Some(path) = clean(path) else { return Some(Err(400)) };
    if headers.get("expect").is_some() {
        let _ = reader.get_mut().write_all(b"HTTP/1.1 100 Continue\r\n\r\n").and_then(|()| reader.get_mut().flush());
    }
    let body = match body(&mut reader, &headers) {
        Ok(b) => b,
        Err(e) => return Some(Err(e)),
    };
    Some(Ok(Request { method, path, query: query(q), headers, body, peer, secure }))
}

fn answer(mut stream: Stream, r: Response) {
    let word = match r.status { 200 => "OK", 301 => "Moved Permanently", 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 406 => "Not Acceptable", 409 => "Conflict", 413 => "Content Too Large", 503 => "Service Unavailable", _ => "Error" };
    // Terminals set their clock by the Date line.
    let date = chrono::Utc::now().format("%a, %d %b %Y %H:%M:%S GMT");
    let head = format!(
        "HTTP/1.1 {} {word}\r\nDate: {date}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n{}\r\n",
        r.status, r.kind, r.body.len(), r.extra
    );
    let _ = stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(&r.body)).and_then(|_| stream.flush());
    // Closing with unread bytes resets the connection on Windows: let the other side finish first.
    if let Stream::Secure(s) = &mut stream { s.conn.send_close_notify(); let _ = s.flush(); }
    let mut tcp = stream.tcp();
    let _ = tcp.shutdown(std::net::Shutdown::Write);
    let _ = tcp.set_read_timeout(Some(Duration::from_secs(1)));
    let mut sink = [0u8; 1024];
    while matches!(tcp.read(&mut sink), Ok(n) if n > 0) {}
}

/// A running listener; `stop` lets it end.
pub struct Listener {
    pub port: u16,
    stop: Arc<AtomicBool>,
}
impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], self.port).into(), Duration::from_millis(300));
    }
}

/// What an unencrypted request hears where only encrypted ones are taken.
fn away(r: &Request) -> Response {
    let host: String = r.header("host").chars().filter(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(*c)).collect();
    if r.method != "GET" || host.is_empty() { return Response::text(403, "https only") }
    let path: String = r.path.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_./".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    let mut a = Response::text(301, "https only");
    a.extra = format!("Location: https://{host}/{path}\r\n");
    a
}
fn encrypted(stream: TcpStream, secure: &Secure) -> Option<Stream> {
    let mut first = [0u8; 1];
    // 22 begins a TLS handshake; no HTTP method does.
    if stream.peek(&mut first).ok()? == 0 { return None }
    if first[0] != 22 { return Some(Stream::Plain(stream)) }
    let c = rustls::ServerConnection::new(secure.config.clone()?).ok()?;
    Some(Stream::Secure(Box::new(rustls::StreamOwned::new(c, stream))))
}

pub fn start(host: &str, port: u16, handler: Handler) -> std::io::Result<Listener> { start_secure(host, port, handler, Shared::default()) }
pub fn start_secure(host: &str, port: u16, handler: Handler, secure: Shared) -> std::io::Result<Listener> {
    let listener = TcpListener::bind((host, port))?;
    let port = listener.local_addr()?.port();
    let stop = Arc::new(AtomicBool::new(false));
    let ended = stop.clone();
    std::thread::spawn(move || {
        let open = Arc::new(AtomicUsize::new(0));
        for stream in listener.incoming() {
            if ended.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = stream else { continue };
            if open.fetch_add(1, Ordering::SeqCst) >= MOST_CONNECTIONS {
                open.fetch_sub(1, Ordering::SeqCst);
                continue;
            }
            let (handler, open, secure) = (handler.clone(), open.clone(), secure.read().unwrap_or_else(|e| e.into_inner()).clone());
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));
                let mut stream = encrypted(stream, &secure);
                let done = match stream.as_mut().and_then(read) {
                    None => None,
                    Some(Err(status)) => Some(Response::text(status, "bad request")),
                    Some(Ok(r)) if secure.only && !r.secure && !(secure.near && r.peer.parse::<std::net::IpAddr>().is_ok_and(|a| a.to_canonical().is_loopback())) => Some(away(&r)),
                    Some(Ok(r)) => Some(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handler(r))).unwrap_or_else(|_| Response::text(500, "error"))),
                };
                if let (Some(r), Some(stream)) = (done, stream) { answer(stream, r) }
                open.fetch_sub(1, Ordering::SeqCst);
            });
        }
    });
    Ok(Listener { port, stop })
}

/// The addresses of this computer in its network, for the terminals' settings. Nothing is sent.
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
        assert_eq!(clean("/src/app.js").as_deref(), Some("src/app.js"));
        for p in ["/../x", "/%2e%2e/x", "/c:/x", "/a%5c..%5cb"] {
            assert_eq!(clean(p), None, "{p}");
        }
    }

    #[test]
    fn encrypted_and_not_at_one_port() {
        use crate::client::{ask_trusting, Trust};
        let id = crate::tls::Identity::make().unwrap();
        let secure = Shared::default();
        let l = start_secure("127.0.0.1", 0, Arc::new(|r: Request| Response::text(200, format!("{} {}", r.secure, r.body.len()))), secure.clone()).unwrap();
        let ask = |scheme: &str, method: &str, t: &Trust| ask_trusting(method, &format!("{scheme}://127.0.0.1:{}/a b", l.port).replace(' ', "%20"), &[], &[7; 100_000], Duration::from_secs(5), t);
        let ours = Trust::Only(id.certificate.clone());
        assert!(ask("https", "GET", &ours).is_err(), "no certificate yet");
        *secure.write().unwrap() = Secure { config: Some(id.config().unwrap()), ..Secure::default() };
        assert_eq!(ask("https", "POST", &ours).unwrap().text(), "true 100000");
        assert_eq!(ask("http", "GET", &Trust::System).unwrap().text(), "false 0");
        assert!(ask("https", "GET", &Trust::System).is_err(), "nobody vouches for it");
        assert!(ask("https", "GET", &Trust::Only(crate::tls::Identity::make().unwrap().certificate)).is_err(), "another one's certificate");
        secure.write().unwrap().only = true;
        assert_eq!((ask("http", "GET", &Trust::System).unwrap().status, ask("http", "POST", &Trust::System).unwrap().status, ask("https", "GET", &ours).unwrap().status), (301, 403, 200));
        secure.write().unwrap().near = true;
        assert_eq!(ask("http", "GET", &Trust::System).unwrap().status, 200);
        let other = crate::tls::Identity::make().unwrap();
        assert!(crate::tls::Identity { certificate: id.certificate, key: other.key }.config().is_err(), "a key of another certificate");
    }

    #[test]
    fn chunked_bodies_are_read() {
        let l = start("127.0.0.1", 0, Arc::new(|r: Request| Response::text(200, r.body))).unwrap();
        let mut s = TcpStream::connect(("127.0.0.1", l.port)).unwrap();
        s.write_all(b"POST /x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n1\r\n!\r\n0\r\n\r\n").unwrap();
        let mut t = String::new();
        s.read_to_string(&mut t).unwrap();
        assert!(t.ends_with("hello!"), "{t}");
    }
}
