//! HTTP/1.x on our own connections: request heads written byte-exact (order, case, duplicates), response and
//! request heads parsed with httparse, Content-Length / chunked / close-delimited bodies. Used by the client, the
//! mock server and the capture proxy.

use super::tls::TlsInfo;
use super::transport::{BoxIo, ConnGuard};
use super::util::{err, io_err, NetResult};
use std::time::Instant;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone, Default)]
pub struct ConnInfo {
    pub remote_address: String,
    pub local_address: String,
    pub tls: Option<TlsInfo>,
    pub forward_proxy: bool,
}

/// A connection with its read-ahead buffer.
pub struct Conn {
    pub io: BoxIo,
    pub buf: Vec<u8>,
    pub info: ConnInfo,
    pub guard: Option<ConnGuard>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Framing {
    None,
    Length(u64),
    Chunked,
    UntilClose,
}

#[derive(Debug, Clone)]
pub struct RespHead {
    pub status: u16,
    pub reason: String,
    pub version: &'static str,
    pub headers: Vec<(String, String)>,
    pub size: usize,
}

#[derive(Debug, Clone)]
pub struct ReqHead {
    pub method: String,
    pub target: String,
    pub version: &'static str,
    pub headers: Vec<(String, String)>,
}

pub const MAX_HEAD: usize = 256 * 1024;

pub fn latin1_or_utf8(v: &[u8]) -> String {
    match std::str::from_utf8(v) {
        Ok(s) => s.to_string(),
        Err(_) => v.iter().map(|&b| b as char).collect(),
    }
}

fn version_text(v: Option<u8>) -> &'static str {
    match v {
        Some(0) => "HTTP/1.0",
        _ => "HTTP/1.1",
    }
}

pub fn parse_response_head(raw: &[u8]) -> NetResult<RespHead> {
    let mut n = 64;
    loop {
        let mut headers = vec![httparse::EMPTY_HEADER; n];
        let mut r = httparse::Response::new(&mut headers);
        match r.parse(raw) {
            Ok(httparse::Status::Complete(size)) => {
                return Ok(RespHead {
                    status: r.code.unwrap_or(0),
                    reason: r.reason.unwrap_or("").to_string(),
                    version: version_text(r.version),
                    headers: r.headers.iter().map(|h| (h.name.to_string(), latin1_or_utf8(h.value))).collect(),
                    size,
                })
            }
            Ok(httparse::Status::Partial) => return Err(err("EPROTO", "incomplete response head")),
            Err(httparse::Error::TooManyHeaders) if n < 8192 => n *= 4,
            Err(e) => return Err(err("EPROTO", format!("invalid HTTP response: {e}"))),
        }
    }
}

pub fn parse_request_head(raw: &[u8]) -> NetResult<ReqHead> {
    let mut n = 64;
    loop {
        let mut headers = vec![httparse::EMPTY_HEADER; n];
        let mut r = httparse::Request::new(&mut headers);
        match r.parse(raw) {
            Ok(httparse::Status::Complete(_)) => {
                return Ok(ReqHead {
                    method: r.method.unwrap_or("GET").to_string(),
                    target: r.path.unwrap_or("/").to_string(),
                    version: version_text(r.version),
                    headers: r.headers.iter().map(|h| (h.name.to_string(), latin1_or_utf8(h.value))).collect(),
                })
            }
            Ok(httparse::Status::Partial) => return Err(err("EPROTO", "incomplete request head")),
            Err(httparse::Error::TooManyHeaders) if n < 8192 => n *= 4,
            Err(e) => return Err(err("EPROTO", format!("invalid HTTP request: {e}"))),
        }
    }
}

fn has_chunked(headers: &[(String, String)]) -> bool {
    headers
        .iter()
        .filter(|(k, _)| k.eq_ignore_ascii_case("transfer-encoding"))
        .flat_map(|(_, v)| v.split(','))
        .last()
        .map(|t| t.trim().eq_ignore_ascii_case("chunked"))
        .unwrap_or(false)
}

fn content_length(headers: &[(String, String)]) -> Option<u64> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("content-length")).and_then(|(_, v)| v.split(',').next().and_then(|s| s.trim().parse().ok()))
}

pub fn response_framing(method: &str, status: u16, headers: &[(String, String)]) -> Framing {
    if method.eq_ignore_ascii_case("HEAD") || status == 204 || status == 304 || (100..200).contains(&status) {
        return Framing::None;
    }
    if method.eq_ignore_ascii_case("CONNECT") && (200..300).contains(&status) {
        return Framing::None;
    }
    if has_chunked(headers) {
        return Framing::Chunked;
    }
    match content_length(headers) {
        Some(0) => Framing::None,
        Some(n) => Framing::Length(n),
        None => Framing::UntilClose,
    }
}

pub fn request_framing(headers: &[(String, String)]) -> Framing {
    if has_chunked(headers) {
        return Framing::Chunked;
    }
    match content_length(headers) {
        Some(0) | None => Framing::None,
        Some(n) => Framing::Length(n),
    }
}

/// Whether the connection stays open after this message.
pub fn keep_alive(version: &str, headers: &[(String, String)]) -> bool {
    let conn: Vec<String> = headers
        .iter()
        .filter(|(k, _)| k.eq_ignore_ascii_case("connection") || k.eq_ignore_ascii_case("proxy-connection"))
        .flat_map(|(_, v)| v.split(',').map(|t| t.trim().to_ascii_lowercase()).collect::<Vec<_>>())
        .collect();
    if conn.iter().any(|t| t == "close") {
        return false;
    }
    version != "HTTP/1.0" || conn.iter().any(|t| t == "keep-alive")
}

/// Rejects CR/LF inside header names and values (they would split the head).
pub fn check_headers(headers: &[(String, String)]) -> NetResult<()> {
    for (k, v) in headers {
        if k.is_empty() || k.bytes().any(|b| b <= b' ' || b == b':' || b >= 0x7f) {
            return Err(err("EINVAL", format!("invalid header name {k:?}")));
        }
        if v.contains('\r') || v.contains('\n') {
            return Err(err("EINVAL", format!("header {k} has a line break in its value")));
        }
    }
    Ok(())
}

pub fn head_bytes(start_line: &str, headers: &[(String, String)]) -> Vec<u8> {
    let mut s = String::with_capacity(256);
    s.push_str(start_line);
    s.push_str("\r\n");
    for (k, v) in headers {
        s.push_str(k);
        s.push_str(": ");
        s.push_str(v);
        s.push_str("\r\n");
    }
    s.push_str("\r\n");
    // Non-ASCII values go out as UTF-8.
    s.into_bytes()
}

impl Conn {
    pub fn new(io: BoxIo, info: ConnInfo, guard: Option<ConnGuard>) -> Conn {
        Conn { io, buf: Vec::new(), info, guard }
    }

    async fn fill(&mut self) -> std::io::Result<usize> {
        let mut chunk = vec![0u8; 64 * 1024];
        let n = self.io.read(&mut chunk).await?;
        self.buf.extend_from_slice(&chunk[..n]);
        Ok(n)
    }

    /// Reads a message head. Ok(None) = the peer closed before sending anything. Also returns when the first byte came.
    pub async fn read_head(&mut self) -> NetResult<Option<(Vec<u8>, Instant)>> {
        let mut first = if self.buf.is_empty() { None } else { Some(Instant::now()) };
        let mut searched: usize = 0;
        loop {
            let from = searched.saturating_sub(3);
            if let Some(i) = self.buf[from..].windows(4).position(|w| w == b"\r\n\r\n") {
                let end = from + i + 4;
                let head: Vec<u8> = self.buf.drain(..end).collect();
                return Ok(Some((head, first.unwrap_or_else(Instant::now))));
            }
            searched = self.buf.len();
            if self.buf.len() > MAX_HEAD {
                return Err(err("ETOOLARGE", "message head larger than 256 KB"));
            }
            let n = self.fill().await.map_err(|e| io_err(&e, "reading the response"))?;
            if n == 0 {
                if self.buf.is_empty() {
                    return Ok(None);
                }
                return Err(err("ECONNRESET", "connection closed in the middle of the message head"));
            }
            if first.is_none() {
                first = Some(Instant::now());
            }
            // Tolerate leading empty lines before a head (RFC 9112 2.2).
            while self.buf.starts_with(b"\r\n") {
                self.buf.drain(..2);
                searched = 0;
            }
        }
    }

    async fn read_line(&mut self) -> NetResult<Vec<u8>> {
        loop {
            if let Some(i) = self.buf.windows(2).position(|w| w == b"\r\n") {
                let line: Vec<u8> = self.buf.drain(..i + 2).take(i).collect();
                return Ok(line);
            }
            if self.buf.len() > 64 * 1024 {
                return Err(err("EPROTO", "chunk header line too long"));
            }
            if self.fill().await.map_err(|e| io_err(&e, "reading the body"))? == 0 {
                return Err(err("ECONNRESET", "connection closed in the middle of a chunked body"));
            }
        }
    }

    async fn pass(&mut self, mut n: u64, f: &mut impl FnMut(&[u8]) -> bool) -> NetResult<bool> {
        while n > 0 {
            if self.buf.is_empty() && self.fill().await.map_err(|e| io_err(&e, "reading the body"))? == 0 {
                return Err(err("ECONNRESET", "connection closed before the whole body arrived"));
            }
            let k = (self.buf.len() as u64).min(n) as usize;
            let go_on = f(&self.buf[..k]);
            self.buf.drain(..k);
            n -= k as u64;
            if !go_on {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Reads a body, handing de-chunked bytes to `f` (false from `f` = stop). Ok(true) = read completely.
    pub async fn read_body(&mut self, framing: Framing, mut f: impl FnMut(&[u8]) -> bool) -> NetResult<bool> {
        match framing {
            Framing::None => Ok(true),
            Framing::Length(n) => self.pass(n, &mut f).await,
            Framing::UntilClose => loop {
                if !self.buf.is_empty() {
                    let data = std::mem::take(&mut self.buf);
                    if !f(&data) {
                        return Ok(false);
                    }
                }
                match self.fill().await {
                    Ok(0) => return Ok(true),
                    Ok(_) => {}
                    // A TLS server that closes without close_notify: the body is what came.
                    Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(true),
                    Err(e) => return Err(io_err(&e, "reading the body")),
                }
            },
            Framing::Chunked => loop {
                let line = self.read_line().await?;
                let text = String::from_utf8_lossy(&line);
                let size_text = text.split(';').next().unwrap_or("").trim();
                let size = u64::from_str_radix(size_text, 16).map_err(|_| err("EPROTO", format!("invalid chunk size {size_text:?}")))?;
                if size == 0 {
                    // Trailers up to the empty line.
                    loop {
                        if self.read_line().await?.is_empty() {
                            return Ok(true);
                        }
                    }
                }
                if !self.pass(size, &mut f).await? {
                    return Ok(false);
                }
                let crlf = self.read_line().await?;
                if !crlf.is_empty() {
                    return Err(err("EPROTO", "missing CRLF after a chunk"));
                }
            },
        }
    }

    pub async fn write_all(&mut self, data: &[u8]) -> NetResult<()> {
        self.io.write_all(data).await.map_err(|e| io_err(&e, "writing the request"))
    }

    pub async fn flush(&mut self) -> NetResult<()> {
        self.io.flush().await.map_err(|e| io_err(&e, "writing the request"))
    }
}
