//! Proxy settings: the page's proxy object, the system proxy (environment variables, the Windows Internet Settings
//! registry), bypass lists, and the two tunnel handshakes (HTTP CONNECT, SOCKS5).

use super::util::{b64, err, host_matches_pattern, percent_decode, NetResult, Url};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

#[derive(Deserialize, Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProxyOptions {
    pub url: String,
    pub username: Option<String>,
    pub password: Option<String>,
    pub bypass: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyKind {
    Http,
    Socks5,
    /// SOCKS5 with the host name resolved by the proxy.
    Socks5h,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyConfig {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    pub auth: Option<(String, String)>,
}

impl ProxyConfig {
    pub fn parse(url: &str, username: Option<&str>, password: Option<&str>) -> NetResult<ProxyConfig> {
        let text = if url.contains("://") { url.to_string() } else { format!("http://{url}") };
        let u = Url::parse(&text).map_err(|_| err("EPROXY", format!("invalid proxy URL: {url}")))?;
        let kind = match u.scheme.as_str() {
            "http" => ProxyKind::Http,
            "socks5" | "socks" => ProxyKind::Socks5,
            "socks5h" => ProxyKind::Socks5h,
            other => return Err(err("EPROXY", format!("unsupported proxy scheme {other}:// (use http, socks5 or socks5h)"))),
        };
        let port = if u.explicit_port { u.port } else if kind == ProxyKind::Http { 80 } else { 1080 };
        let mut auth = None;
        if let Some(info) = &u.userinfo {
            let (a, b) = info.split_once(':').unwrap_or((info, ""));
            auth = Some((percent_decode(a), percent_decode(b)));
        }
        if let Some(user) = username.filter(|u| !u.is_empty()) {
            auth = Some((user.to_string(), password.unwrap_or("").to_string()));
        }
        Ok(ProxyConfig { kind, host: u.host, port, auth })
    }

    pub fn basic_auth(&self) -> Option<String> {
        self.auth.as_ref().map(|(u, p)| format!("Basic {}", b64(format!("{u}:{p}").as_bytes())))
    }
}

#[derive(Serialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemProxy {
    pub http: Option<String>,
    pub https: Option<String>,
    pub no_proxy: Vec<String>,
    pub source: String,
}

/// The proxy from HTTP(S)_PROXY / ALL_PROXY / NO_PROXY (any case) given a variable reader (testable).
pub fn proxy_from_env(get: impl Fn(&str) -> Option<String>) -> Option<SystemProxy> {
    let read = |names: &[&str]| -> Option<String> {
        names.iter().find_map(|n| get(n).or_else(|| get(&n.to_ascii_lowercase())).filter(|v| !v.trim().is_empty()).map(|v| v.trim().to_string()))
    };
    let all = read(&["ALL_PROXY"]);
    let http = read(&["HTTP_PROXY"]).or_else(|| all.clone());
    let https = read(&["HTTPS_PROXY"]).or_else(|| all.clone());
    if http.is_none() && https.is_none() {
        return None;
    }
    let no_proxy = read(&["NO_PROXY"]).map(|v| split_list(&v, &[','])).unwrap_or_default();
    Some(SystemProxy { http, https, no_proxy, source: "env".into() })
}

fn split_list(text: &str, seps: &[char]) -> Vec<String> {
    text.split(seps).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
}

/// Parses the Windows ProxyServer value ("host:port" or "http=h:p;https=h:p;socks=h:p") and ProxyOverride ("a;b;<local>").
pub fn parse_windows_proxy(server: &str, overrides: &str) -> SystemProxy {
    let mut http = None;
    let mut https = None;
    let mut socks = None;
    let with_scheme = |v: &str, scheme: &str| if v.contains("://") { v.to_string() } else { format!("{scheme}://{v}") };
    if server.contains('=') {
        for part in split_list(server, &[';', ' ']) {
            if let Some((k, v)) = part.split_once('=') {
                match k.trim().to_ascii_lowercase().as_str() {
                    "http" => http = Some(with_scheme(v.trim(), "http")),
                    "https" => https = Some(with_scheme(v.trim(), "http")),
                    "socks" => socks = Some(with_scheme(v.trim(), "socks5")),
                    _ => {}
                }
            }
        }
        if http.is_none() && https.is_none() {
            http = socks.clone();
            https = socks;
        }
    } else if !server.trim().is_empty() {
        let p = with_scheme(server.trim(), "http");
        http = Some(p.clone());
        https = Some(p);
    }
    SystemProxy { http, https, no_proxy: split_list(overrides, &[';']), source: "registry".into() }
}

#[cfg(windows)]
fn proxy_from_registry() -> Option<SystemProxy> {
    use winreg::enums::HKEY_CURRENT_USER;
    let key = winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings").ok()?;
    let enabled: u32 = key.get_value("ProxyEnable").unwrap_or(0);
    if enabled == 0 {
        return None;
    }
    let server: String = key.get_value("ProxyServer").unwrap_or_default();
    if server.trim().is_empty() {
        return None;
    }
    let overrides: String = key.get_value("ProxyOverride").unwrap_or_default();
    Some(parse_windows_proxy(&server, &overrides))
}

#[cfg(not(windows))]
fn proxy_from_registry() -> Option<SystemProxy> {
    None
}

pub fn system_proxy() -> SystemProxy {
    if let Some(p) = proxy_from_env(|n| std::env::var(n).ok()) {
        return p;
    }
    proxy_from_registry().unwrap_or(SystemProxy { source: "none".into(), ..Default::default() })
}

/// The proxy to use for `url`: the page's (unless bypassed) or, with `use_system`, the system one.
pub fn resolve(explicit: Option<&ProxyOptions>, use_system: bool, url: &Url) -> NetResult<Option<ProxyConfig>> {
    if let Some(p) = explicit.filter(|p| !p.url.trim().is_empty()) {
        if p.bypass.iter().flatten().any(|b| host_matches_pattern(&url.host, url.port, b)) {
            return Ok(None);
        }
        return ProxyConfig::parse(&p.url, p.username.as_deref(), p.password.as_deref()).map(Some);
    }
    if !use_system {
        return Ok(None);
    }
    let sys = system_proxy();
    let chosen = if url.is_tls() { sys.https.clone() } else { sys.http.clone() };
    let Some(chosen) = chosen else { return Ok(None) };
    if sys.no_proxy.iter().any(|b| host_matches_pattern(&url.host, url.port, b)) {
        return Ok(None);
    }
    ProxyConfig::parse(&chosen, None, None).map(Some)
}

/// HTTP CONNECT through an already connected proxy socket. Returns bytes read past the proxy's answer (normally none).
pub async fn http_connect<S: AsyncRead + AsyncWrite + Unpin>(io: &mut S, proxy: &ProxyConfig, target: &str) -> NetResult<Vec<u8>> {
    let mut req = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n");
    if let Some(a) = proxy.basic_auth() {
        req.push_str(&format!("Proxy-Authorization: {a}\r\n"));
    }
    req.push_str("\r\n");
    io.write_all(req.as_bytes()).await.map_err(|e| err("EPROXY", format!("writing CONNECT to the proxy: {e}")))?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    let end = loop {
        let n = io.read(&mut chunk).await.map_err(|e| err("EPROXY", format!("reading the proxy answer: {e}")))?;
        if n == 0 {
            return Err(err("EPROXY", "the proxy closed the connection during CONNECT"));
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > 64 * 1024 {
            return Err(err("EPROXY", "the proxy answer to CONNECT is too long"));
        }
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let status_line = head.lines().next().unwrap_or("");
    let status: u16 = status_line.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    if !(200..300).contains(&status) {
        return Err(err("EPROXY", format!("the proxy refused CONNECT {target}: {}", status_line.trim())));
    }
    Ok(buf[end..].to_vec())
}

/// SOCKS5 handshake (RFC 1928, user/password RFC 1929). `host` is sent as a name, or as an address when it is one.
pub async fn socks5_connect<S: AsyncRead + AsyncWrite + Unpin>(io: &mut S, proxy: &ProxyConfig, host: &str, port: u16) -> NetResult<()> {
    let e = |m: String| err("EPROXY", m);
    let methods: &[u8] = if proxy.auth.is_some() { &[0x00, 0x02] } else { &[0x00] };
    let mut hello = vec![0x05, methods.len() as u8];
    hello.extend_from_slice(methods);
    io.write_all(&hello).await.map_err(|x| e(format!("SOCKS5 greeting: {x}")))?;
    let mut reply = [0u8; 2];
    io.read_exact(&mut reply).await.map_err(|x| e(format!("SOCKS5 greeting answer: {x}")))?;
    if reply[0] != 0x05 {
        return Err(e("not a SOCKS5 proxy".into()));
    }
    match reply[1] {
        0x00 => {}
        0x02 => {
            let (u, p) = proxy.auth.clone().unwrap_or_default();
            let mut auth = vec![0x01, u.len().min(255) as u8];
            auth.extend_from_slice(&u.as_bytes()[..u.len().min(255)]);
            auth.push(p.len().min(255) as u8);
            auth.extend_from_slice(&p.as_bytes()[..p.len().min(255)]);
            io.write_all(&auth).await.map_err(|x| e(format!("SOCKS5 authentication: {x}")))?;
            let mut ar = [0u8; 2];
            io.read_exact(&mut ar).await.map_err(|x| e(format!("SOCKS5 authentication answer: {x}")))?;
            if ar[1] != 0 {
                return Err(e("SOCKS5 proxy rejected the user name or password".into()));
            }
        }
        0xFF => return Err(e("SOCKS5 proxy accepts none of the offered authentication methods".into())),
        m => return Err(e(format!("SOCKS5 proxy chose an unsupported method {m}"))),
    }
    let mut req = vec![0x05, 0x01, 0x00];
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    match bare.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(v4)) => {
            req.push(0x01);
            req.extend_from_slice(&v4.octets());
        }
        Ok(std::net::IpAddr::V6(v6)) => {
            req.push(0x04);
            req.extend_from_slice(&v6.octets());
        }
        Err(_) => {
            if bare.len() > 255 {
                return Err(err("EINVAL", "host name too long for SOCKS5"));
            }
            req.push(0x03);
            req.push(bare.len() as u8);
            req.extend_from_slice(bare.as_bytes());
        }
    }
    req.extend_from_slice(&port.to_be_bytes());
    io.write_all(&req).await.map_err(|x| e(format!("SOCKS5 connect request: {x}")))?;
    let mut head = [0u8; 4];
    io.read_exact(&mut head).await.map_err(|x| e(format!("SOCKS5 connect answer: {x}")))?;
    if head[1] != 0 {
        let why = match head[1] {
            1 => "general failure",
            2 => "connection not allowed by ruleset",
            3 => "network unreachable",
            4 => "host unreachable",
            5 => "connection refused",
            6 => "TTL expired",
            7 => "command not supported",
            8 => "address type not supported",
            _ => "unknown error",
        };
        let code = if head[1] == 5 { "ECONNREFUSED" } else { "EPROXY" };
        return Err(err(code, format!("SOCKS5 proxy could not reach {host}:{port}: {why}")));
    }
    let skip = match head[3] {
        0x01 => 4,
        0x04 => 16,
        0x03 => {
            let mut l = [0u8; 1];
            io.read_exact(&mut l).await.map_err(|x| e(x.to_string()))?;
            l[0] as usize
        }
        _ => return Err(e("SOCKS5 answer has an unknown address type".into())),
    };
    let mut rest = vec![0u8; skip + 2];
    io.read_exact(&mut rest).await.map_err(|x| e(x.to_string()))?;
    Ok(())
}
