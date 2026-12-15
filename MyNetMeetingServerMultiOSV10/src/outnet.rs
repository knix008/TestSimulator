//! Connections the server makes itself: to a live-streaming service (rtmp://, rtmps://) and to an AI
//! service (http://, https://). TLS checks the other side's certificate against the usual public
//! certificate authorities.

use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// A URL split into its parts: scheme://host:port/path?query.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Url {
    pub scheme: String,
    pub host: String,
    pub port: u16,
    /// Starts with '/', with the query.
    pub path: String,
}

pub fn parse_url(url: &str) -> Option<Url> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default = match scheme.as_str() {
        "http" => 80,
        "https" => 443,
        "rtmp" => 1935,
        "rtmps" => 443,
        _ => return None,
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].to_string()),
        None => (rest, "/".to_string()),
    };
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port) = if let Some(v6) = authority.strip_prefix('[') {
        let (h, tail) = v6.split_once(']')?;
        (h.to_string(), tail.strip_prefix(':').and_then(|p| p.parse().ok()).unwrap_or(default))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse().ok()?),
            None => (authority.to_string(), default),
        }
    };
    if host.is_empty() {
        return None;
    }
    Some(Url { scheme, host, port, path })
}

fn client_config() -> Arc<rustls::ClientConfig> {
    static CONFIG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
            // The ring provider, as the server's own TLS (tls.rs).
            #[allow(deprecated)]
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            Arc::new(rustls::ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().expect("TLS versions").with_root_certificates(roots).with_no_client_auth())
        })
        .clone()
}

/// Opens a connection to host:port, in TLS when `tls`. Reads time out after `timeout`.
pub fn open(host: &str, port: u16, tls: bool, timeout: Duration) -> io::Result<Box<dyn Stream>> {
    let addr = (host, port).to_socket_addrs()?.next().ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no address"))?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(10))?;
    tcp.set_nodelay(true).ok();
    tcp.set_read_timeout(Some(timeout))?;
    tcp.set_write_timeout(Some(Duration::from_secs(20)))?;
    if !tls {
        return Ok(Box::new(crate::wait::Waiting(tcp)));
    }
    let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    let conn = rustls::ClientConnection::new(client_config(), name).map_err(io::Error::other)?;
    Ok(Box::new(rustls::StreamOwned::new(conn, crate::wait::Waiting(tcp))))
}

/// Puts TLS around a connection already open (SMTP's STARTTLS), checking the server's name.
pub fn tls_wrap(tcp: TcpStream, host: &str) -> io::Result<Box<dyn Stream>> {
    let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    let conn = rustls::ClientConnection::new(client_config(), name).map_err(io::Error::other)?;
    Ok(Box::new(rustls::StreamOwned::new(conn, crate::wait::Waiting(tcp))))
}

/// A connection to another server of the cluster: TLS whose certificate must have `fingerprint`
/// (SHA-256, as tls.rs writes it) — the servers make their own certificates, so no authority vouches.
pub fn open_pinned(host: &str, port: u16, fingerprint: &str, timeout: Duration) -> io::Result<Box<dyn Stream>> {
    let addr = (host, port).to_socket_addrs()?.next().ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no address"))?;
    let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
    tcp.set_nodelay(true).ok();
    tcp.set_read_timeout(Some(timeout))?;
    tcp.set_write_timeout(Some(Duration::from_secs(10)))?;
    tls_wrap_pinned(tcp, fingerprint)
}

/// Puts TLS around an open connection to a server whose certificate has this fingerprint.
pub fn tls_wrap_pinned(tcp: TcpStream, fingerprint: &str) -> io::Result<Box<dyn Stream>> {
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verifier = Arc::new(Pinned { fingerprint: fingerprint.to_string(), provider: provider.clone() });
    let config = rustls::ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().map_err(io::Error::other)?.dangerous().with_custom_certificate_verifier(verifier).with_no_client_auth();
    let name = rustls::pki_types::ServerName::try_from("mymeet.cluster").map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    let conn = rustls::ClientConnection::new(Arc::new(config), name).map_err(io::Error::other)?;
    Ok(Box::new(rustls::StreamOwned::new(conn, crate::wait::Waiting(tcp))))
}

#[derive(Debug)]
struct Pinned {
    fingerprint: String,
    provider: Arc<rustls::crypto::CryptoProvider>,
}

impl rustls::client::danger::ServerCertVerifier for Pinned {
    fn verify_server_cert(&self, end_entity: &rustls::pki_types::CertificateDer<'_>, _: &[rustls::pki_types::CertificateDer<'_>], _: &rustls::pki_types::ServerName<'_>, _: &[u8], _: rustls::pki_types::UnixTime) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        let got = crate::tls::fingerprint(end_entity.as_ref());
        if crate::config::same(&got.to_ascii_uppercase(), &self.fingerprint.trim().to_ascii_uppercase()) {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(format!("certificate fingerprint {got} is not the one expected")))
        }
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// An HTTP request's answer.
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

/// One HTTP(S) request (GET, or POST with a body of `content_type`) and its whole answer.
pub fn request(method: &str, url: &str, content_type: &str, body: &[u8], bearer: &str, timeout: Duration) -> Result<Response, String> {
    let auth = if bearer.is_empty() { String::new() } else { format!("Authorization: Bearer {bearer}\r\n") };
    request_with(method, url, &format!("Accept: application/json\r\n{auth}"), content_type, body, timeout)
}

/// One HTTP(S) request of any method with extra header lines (each ending in CRLF).
pub fn request_with(method: &str, url: &str, headers: &str, content_type: &str, body: &[u8], timeout: Duration) -> Result<Response, String> {
    let u = parse_url(url).filter(|u| u.scheme == "http" || u.scheme == "https").ok_or("net.badUrl")?;
    let mut s = open(&u.host, u.port, u.scheme == "https", timeout).map_err(|e| format!("net.connect: {e}"))?;
    let host = if u.host.contains(':') { format!("[{}]", u.host) } else { u.host.clone() };
    let kind = if content_type.is_empty() { String::new() } else { format!("Content-Type: {content_type}\r\n") };
    let length = if method == "GET" { String::new() } else { format!("Content-Length: {}\r\n", body.len()) };
    let head = format!("{method} {} HTTP/1.1\r\nHost: {host}:{}\r\nUser-Agent: MyNetMeetingServer\r\n{headers}{kind}{length}Connection: close\r\n\r\n", u.path, u.port);
    s.write_all(head.as_bytes()).and_then(|_| s.write_all(body)).and_then(|_| s.flush()).map_err(|e| format!("net.send: {e}"))?;
    read_response(&mut s, timeout)
}

/// POSTs `body` (JSON) to `url` and reads the whole answer (Content-Length or chunked).
pub fn post_json(url: &str, body: &str, bearer: &str, timeout: Duration) -> Result<Response, String> {
    let u = parse_url(url).filter(|u| u.scheme == "http" || u.scheme == "https").ok_or("ai.badUrl")?;
    let mut s = open(&u.host, u.port, u.scheme == "https", timeout).map_err(|e| format!("ai.connect: {e}"))?;
    let host = if u.host.contains(':') { format!("[{}]", u.host) } else { u.host.clone() };
    let auth = if bearer.is_empty() { String::new() } else { format!("Authorization: Bearer {bearer}\r\n") };
    let head = format!("POST {} HTTP/1.1\r\nHost: {host}:{}\r\nContent-Type: application/json\r\nAccept: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n", u.path, u.port, body.len());
    s.write_all(head.as_bytes()).and_then(|_| s.write_all(body.as_bytes())).and_then(|_| s.flush()).map_err(|e| format!("ai.send: {e}"))?;
    read_response(&mut s, timeout)
}

/// Reads one HTTP response to its end.
pub fn read_response(s: &mut dyn Read, timeout: Duration) -> Result<Response, String> {
    let deadline = Instant::now() + timeout;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16384];
    let mut read_more = |buf: &mut Vec<u8>| -> Result<bool, String> {
        if Instant::now() > deadline {
            return Err("ai.timeout".into());
        }
        match s.read(&mut chunk) {
            Ok(0) => Ok(false),
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                Ok(true)
            }
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted) => Ok(true),
            // A server that closes without a TLS goodbye: what came is the answer.
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(false),
            Err(e) => Err(format!("ai.read: {e}")),
        }
    };
    let head_end = loop {
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break p;
        }
        if !read_more(&mut buf)? {
            return Err("ai.closed".into());
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let status = head.split_whitespace().nth(1).and_then(|x| x.parse().ok()).unwrap_or(0);
    let header = |name: &str| head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string()));
    let mut body = buf.split_off(head_end + 4);
    let chunked = header("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    if chunked {
        loop {
            if let Some(out) = dechunk(&body) {
                return Ok(Response { status, body: out });
            }
            if !read_more(&mut body)? {
                return dechunk(&body).map(|out| Response { status, body: out }).ok_or_else(|| "ai.closed".into());
            }
        }
    }
    let len: Option<usize> = header("content-length").and_then(|v| v.parse().ok());
    loop {
        if len.is_some_and(|n| body.len() >= n) {
            body.truncate(len.unwrap_or(0));
            return Ok(Response { status, body });
        }
        if !read_more(&mut body)? {
            return Ok(Response { status, body });
        }
    }
}

/// The body of a chunked answer once its last (empty) chunk has come.
fn dechunk(data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0;
    loop {
        let line_end = data[i..].windows(2).position(|w| w == b"\r\n")? + i;
        let size_text = String::from_utf8_lossy(&data[i..line_end]);
        let size = usize::from_str_radix(size_text.split(';').next()?.trim(), 16).ok()?;
        let start = line_end + 2;
        if size == 0 {
            return Some(out);
        }
        if data.len() < start + size + 2 {
            return None;
        }
        out.extend_from_slice(&data[start..start + size]);
        i = start + size + 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        let u = parse_url("rtmp://live.example.org/app/sub").unwrap();
        assert_eq!((u.host.as_str(), u.port, u.path.as_str()), ("live.example.org", 1935, "/app/sub"));
        let u = parse_url("https://[::1]:8443/v1?x=1").unwrap();
        assert_eq!((u.host.as_str(), u.port, u.path.as_str()), ("::1", 8443, "/v1?x=1"));
        assert_eq!(parse_url("http://h").unwrap().path, "/");
        assert!(parse_url("ftp://h").is_none() && parse_url("nothing").is_none());
    }

    #[test]
    fn chunked_and_plain_answers() {
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n6\r\npedia \r\n0\r\n\r\n";
        let r = read_response(&mut &raw[..], Duration::from_secs(1)).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (200, &b"Wikipedia "[..]));
        let raw = b"HTTP/1.1 404 Not Found\r\nContent-Length: 3\r\n\r\nabcdef";
        let r = read_response(&mut &raw[..], Duration::from_secs(1)).unwrap();
        assert_eq!((r.status, r.body.as_slice()), (404, &b"abc"[..]));
    }
}
