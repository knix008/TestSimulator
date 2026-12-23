//! HTTPS requests: OAuth, CalDAV and CardDAV, calendar subscriptions, server settings lookup.
use crate::error::{err, Error, Result};
use std::sync::OnceLock;
use std::time::Duration;
use ureq::http::Request;

pub struct Answer {
    pub status: u16,
    pub body: String,
    pub etag: String,
    pub url: String,
}

fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .timeout_connect(Some(Duration::from_secs(12)))
            .http_status_as_error(false)
            .allow_non_standard_methods(true)
            .max_redirects(5)
            .user_agent("MyMailBox/1.0")
            .tls_config(ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).unversioned_rustls_crypto_provider(crate::net::crypto()).build())
            .build()
            .into()
    })
}

/// `auth`: the Authorization header, sent only over HTTPS (or to this computer).
pub fn request(method: &str, url: &str, auth: Option<&str>, headers: &[(&str, &str)], body: &str) -> Result<Answer> {
    let local = ["http://127.0.0.1", "http://localhost", "http://[::1]"].iter().any(|p| url.starts_with(p));
    if !(url.starts_with("https://") || (url.starts_with("http://") && (auth.is_none() || local))) {
        return err("insecure", url);
    }
    let mut r = Request::builder().method(method).uri(url);
    if let Some(a) = auth {
        r = r.header("Authorization", a);
    }
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    let r = r.body(body.to_string()).map_err(|e| Error::new("address", e))?;
    let mut a = agent().run(r).map_err(|e| Error::new(match e { ureq::Error::Timeout(_) => "timeout", ureq::Error::HostNotFound => "dns", _ => "connect" }, format!("{url}: {e}")))?;
    let etag = a.headers().get("etag").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    use ureq::ResponseExt;
    let final_url = a.get_uri().to_string();
    let bytes = a.body_mut().with_config().limit(60 << 20).read_to_vec().map_err(|e| Error::new("closed", e))?;
    Ok(Answer { status: a.status().as_u16(), body: String::from_utf8_lossy(&bytes).into_owned(), etag, url: final_url })
}

/// A picture or another file that is not text.
pub fn download(url: &str) -> Result<Vec<u8>> {
    let mut a = agent().get(url).call().map_err(|e| Error::new("connect", format!("{url}: {e}")))?;
    if a.status().as_u16() != 200 {
        return err("server", format!("{url}: {}", a.status().as_u16()));
    }
    a.body_mut().with_config().limit(8 << 20).read_to_vec().map_err(|e| Error::new("closed", e))
}

pub fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

pub fn form(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", encode(k), encode(v))).collect::<Vec<_>>().join("&")
}

pub fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        match (b[i] == b'%').then(|| b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten() {
            Some(n) => { out.push(n); i += 3; }
            None => { out.push(if b[i] == b'+' { b' ' } else { b[i] }); i += 1; }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A server's own address against a path it answered with.
pub fn join(base: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        return href.to_string();
    }
    let host_end = base.find("://").and_then(|i| base[i + 3..].find('/').map(|j| i + 3 + j)).unwrap_or(base.len());
    if href.starts_with('/') { format!("{}{href}", &base[..host_end]) } else { format!("{}/{href}", base.trim_end_matches('/')) }
}
