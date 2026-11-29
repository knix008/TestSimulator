//! Small shared pieces: the error type ("CODE: message"), base64, clocks, a byte-exact URL splitter (the page has
//! already encoded the URL, so nothing here re-encodes), host patterns, MIME guessing and `file_info`.

use base64::Engine;
use serde::Serialize;
use std::fmt;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// An engine error: shown to the page as `"CODE: message"`.
#[derive(Debug, Clone, PartialEq)]
pub struct NetError {
    pub code: &'static str,
    pub msg: String,
}

impl fmt::Display for NetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.msg)
    }
}

impl From<NetError> for String {
    fn from(e: NetError) -> String {
        e.to_string()
    }
}

pub type NetResult<T> = Result<T, NetError>;

pub fn err(code: &'static str, msg: impl Into<String>) -> NetError {
    NetError { code, msg: msg.into() }
}

/// Maps an I/O error (socket or TLS) to an engine error; `what` says what was going on ("connecting to x").
pub fn io_err(e: &std::io::Error, what: &str) -> NetError {
    use std::io::ErrorKind as K;
    if let Some(inner) = e.get_ref() {
        if let Some(tls) = inner.downcast_ref::<rustls::Error>() {
            return super::tls::tls_error(tls);
        }
    }
    let code = match e.kind() {
        K::ConnectionRefused => "ECONNREFUSED",
        K::ConnectionReset | K::ConnectionAborted | K::BrokenPipe | K::UnexpectedEof => "ECONNRESET",
        K::TimedOut => "ETIMEDOUT",
        K::InvalidData => "EPROTO",
        _ => "EUNKNOWN",
    };
    err(code, format!("{what}: {e}"))
}

pub fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}

pub fn unb64(text: &str) -> NetResult<Vec<u8>> {
    let clean: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD
        .decode(clean.as_bytes())
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(clean.trim_end_matches('=').as_bytes()))
        .map_err(|e| err("EINVAL", format!("invalid base64: {e}")))
}

pub fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

pub fn ms_since(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

pub fn ms_between(a: Instant, b: Instant) -> f64 {
    b.saturating_duration_since(a).as_secs_f64() * 1000.0
}

/// An absolute URL split into its parts, keeping the path and query exactly as given.
#[derive(Debug, Clone, PartialEq)]
pub struct Url {
    pub scheme: String,
    pub userinfo: Option<String>,
    /// Without the IPv6 brackets.
    pub host: String,
    pub port: u16,
    pub explicit_port: bool,
    /// Starts with '/' (or is '*'); includes the query, never the fragment.
    pub path_query: String,
    pub fragment: Option<String>,
}

pub fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" | "ws" => Some(80),
        "https" | "wss" => Some(443),
        "socks5" | "socks5h" | "socks" | "socks4" => Some(1080),
        _ => None,
    }
}

impl Url {
    pub fn parse(text: &str) -> NetResult<Url> {
        let text = text.trim();
        let bad = || err("EINVAL", format!("invalid URL: {text}"));
        let (scheme, rest) = text.split_once("://").ok_or_else(bad)?;
        if scheme.is_empty() || !scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
            return Err(bad());
        }
        let scheme = scheme.to_ascii_lowercase();
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        let (authority, tail) = rest.split_at(end);
        let (userinfo, hostport) = match authority.rfind('@') {
            Some(i) => (Some(authority[..i].to_string()), &authority[i + 1..]),
            None => (None, authority),
        };
        let (host, port_text) = if let Some(stripped) = hostport.strip_prefix('[') {
            let close = stripped.find(']').ok_or_else(bad)?;
            let host = &stripped[..close];
            let after = &stripped[close + 1..];
            (host.to_string(), after.strip_prefix(':'))
        } else {
            match hostport.rsplit_once(':') {
                Some((h, p)) => (h.to_string(), Some(p)),
                None => (hostport.to_string(), None),
            }
        };
        if host.is_empty() {
            return Err(bad());
        }
        let (port, explicit_port) = match port_text {
            Some(p) if !p.is_empty() => (p.parse::<u16>().map_err(|_| bad())?, true),
            _ => (default_port(&scheme).ok_or_else(|| err("EINVAL", format!("no port in URL: {text}")))?, false),
        };
        let (pq, fragment) = match tail.split_once('#') {
            Some((a, f)) => (a, Some(f.to_string())),
            None => (tail, None),
        };
        let path_query = if pq.starts_with('/') || pq == "*" { pq.to_string() } else { format!("/{pq}") };
        Ok(Url { scheme, userinfo, host: host.to_ascii_lowercase(), port, explicit_port, path_query, fragment })
    }

    pub fn is_tls(&self) -> bool {
        self.scheme == "https" || self.scheme == "wss"
    }

    /// `host[:port]` as for a Host header (brackets for IPv6, the port only when not the default).
    pub fn host_header(&self) -> String {
        let host = self.host_for_uri();
        if Some(self.port) == default_port(&self.scheme) {
            host
        } else {
            format!("{host}:{}", self.port)
        }
    }

    pub fn host_for_uri(&self) -> String {
        if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        }
    }

    /// `host:port` always with the port (CONNECT target).
    pub fn authority_with_port(&self) -> String {
        format!("{}:{}", self.host_for_uri(), self.port)
    }

    /// The URL without the fragment (what goes on the wire as absolute-form, or in Referer).
    pub fn without_fragment(&self) -> String {
        let user = self.userinfo.as_ref().map(|u| format!("{u}@")).unwrap_or_default();
        format!("{}://{}{}{}", self.scheme, user, self.host_header(), self.path_query)
    }

    pub fn full(&self) -> String {
        match &self.fragment {
            Some(f) => format!("{}#{f}", self.without_fragment()),
            None => self.without_fragment(),
        }
    }

    pub fn path_only(&self) -> &str {
        self.path_query.split('?').next().unwrap_or("/")
    }

    /// Resolves a Location header against this URL (RFC 3986 section 5.2, kept byte-exact otherwise).
    pub fn join(&self, reference: &str) -> NetResult<Url> {
        let r = reference.trim();
        if let Some(colon) = r.find("://") {
            if r[..colon].chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
                return Url::parse(r);
            }
        }
        if let Some(rest) = r.strip_prefix("//") {
            return Url::parse(&format!("{}://{rest}", self.scheme));
        }
        let mut out = self.clone();
        out.fragment = None;
        let (r, frag) = match r.split_once('#') {
            Some((a, f)) => (a, Some(f.to_string())),
            None => (r, None),
        };
        if r.is_empty() {
            out.fragment = frag.or_else(|| self.fragment.clone());
            return Ok(out);
        }
        if r.starts_with('?') {
            out.path_query = format!("{}{r}", self.path_only());
        } else if r.starts_with('/') {
            out.path_query = remove_dot_segments(r);
        } else {
            let base = self.path_only();
            let dir = &base[..base.rfind('/').map(|i| i + 1).unwrap_or(0)];
            out.path_query = remove_dot_segments(&format!("{dir}{r}"));
        }
        out.fragment = frag;
        Ok(out)
    }
}

fn remove_dot_segments(path_query: &str) -> String {
    let (path, query) = match path_query.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (path_query, None),
    };
    let mut out: Vec<&str> = Vec::new();
    let segs: Vec<&str> = path.split('/').collect();
    let last = segs.len().saturating_sub(1);
    for (i, seg) in segs.iter().enumerate() {
        match *seg {
            "." => {
                if i == last {
                    out.push("");
                }
            }
            ".." => {
                if out.len() > 1 {
                    out.pop();
                }
                if i == last {
                    out.push("");
                }
            }
            s => out.push(s),
        }
    }
    let mut p = out.join("/");
    if !p.starts_with('/') {
        p.insert(0, '/');
    }
    match query {
        Some(q) => format!("{p}?{q}"),
        None => p,
    }
}

/// Proxy bypass / NO_PROXY patterns: 'localhost', '127.0.0.1', '*.example.com', '.example.com', 'example.com'
/// (the domain and its subdomains), 'example.com:8080', '*', '<local>' (Windows: names without a dot), globs.
pub fn host_matches_pattern(host: &str, port: u16, pattern: &str) -> bool {
    let pattern = pattern.trim().to_ascii_lowercase();
    if pattern.is_empty() {
        return false;
    }
    if pattern == "*" {
        return true;
    }
    let host = host.to_ascii_lowercase();
    if pattern == "<local>" {
        return !host.contains('.') && !host.contains(':');
    }
    // A port given: it must match.
    let (pat_host, pat_port) = split_pattern_port(&pattern);
    if let Some(p) = pat_port {
        if p != port {
            return false;
        }
    }
    let pat_host = pat_host.trim_start_matches('[').trim_end_matches(']');
    if pat_host.contains('*') && !pat_host.starts_with("*.") {
        return glob(pat_host, &host);
    }
    let base = pat_host.trim_start_matches("*.").trim_start_matches('.');
    if base.is_empty() {
        return false;
    }
    host == base || host.ends_with(&format!(".{base}"))
}

fn split_pattern_port(p: &str) -> (&str, Option<u16>) {
    if p.starts_with('[') {
        if let Some(i) = p.find("]:") {
            return (&p[..i + 1], p[i + 2..].parse().ok());
        }
        return (p, None);
    }
    if p.matches(':').count() == 1 {
        let (h, port) = p.split_once(':').unwrap_or((p, ""));
        if let Ok(n) = port.parse() {
            return (h, Some(n));
        }
    }
    (p, None)
}

fn glob(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == t[ti] || p[pi] == '?') {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// A MIME type from a file name's extension (multipart parts, file_info).
pub fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "txt" | "text" | "log" => "text/plain",
        "htm" | "html" => "text/html",
        "css" => "text/css",
        "csv" => "text/csv",
        "js" | "mjs" => "text/javascript",
        "json" => "application/json",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "md" => "text/markdown",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "tar" => "application/x-tar",
        "7z" => "application/x-7z-compressed",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "proto" => "text/plain",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

/// The last path component of a file path (either separator, so Windows paths work everywhere).
pub fn base_name(path: &str) -> String {
    path.rsplit(['/', '\\']).next().unwrap_or(path).to_string()
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub exists: bool,
    pub is_file: bool,
    pub size: u64,
    pub name: String,
    pub mime: String,
}

pub fn file_info(paths: &[String]) -> Vec<FileInfo> {
    paths
        .iter()
        .map(|p| {
            let meta = std::fs::metadata(p).ok();
            let name = base_name(p);
            FileInfo {
                path: p.clone(),
                exists: meta.is_some(),
                is_file: meta.as_ref().map(|m| m.is_file()).unwrap_or(false),
                size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                mime: mime_for(&name).to_string(),
                name,
            }
        })
        .collect()
}

/// Percent-decoding (grpc-message, query values); invalid escapes are kept as is.
pub fn percent_decode(text: &str) -> String {
    let b = text.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex_val(b[i + 1]), hex_val(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

pub fn hex_upper(bytes: &[u8], sep: &str) -> String {
    bytes.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(sep)
}

/// Random bytes from the system generator (boundaries, WebSocket keys, NTLM client challenges).
pub fn random_bytes(n: usize) -> Vec<u8> {
    use ring::rand::SecureRandom;
    let mut v = vec![0u8; n];
    let _ = ring::rand::SystemRandom::new().fill(&mut v);
    v
}

/// Finds a header (case-insensitive name) in a [name, value] list.
pub fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

pub fn has_header(headers: &[(String, String)], name: &str) -> bool {
    headers.iter().any(|(k, _)| k.eq_ignore_ascii_case(name))
}

/// Status text for a code (HTTP/2 responses have none on the wire, the mock server writes it).
pub fn reason_phrase(status: u16) -> &'static str {
    http::StatusCode::from_u16(status).ok().and_then(|s| s.canonical_reason()).unwrap_or("")
}
