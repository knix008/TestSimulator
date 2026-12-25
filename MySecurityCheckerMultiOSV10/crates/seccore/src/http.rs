//! HTTP: to services we rely on (certificates checked) and to what is being tested (anything goes).
use crate::error::{Error, Result};
use rustls::crypto::CryptoProvider;
use serde_json::Value;
use std::io::Read;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig};

/// ring builds everywhere without extra tools. It has no post-quantum key exchange, which is why
/// rustls discourages it; nothing sent from here has to stay secret for decades.
#[allow(deprecated)]
pub fn crypto() -> Arc<CryptoProvider> {
    static C: OnceLock<Arc<CryptoProvider>> = OnceLock::new();
    C.get_or_init(|| Arc::new(rustls::crypto::ring::default_provider())).clone()
}

pub const AGENT: &str = concat!("MySecurityChecker/", env!("CARGO_PKG_VERSION"));

fn services() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| {
        ureq::Agent::config_builder()
            .http_status_as_error(false)
            .user_agent(AGENT)
            // A key in a header must not follow a redirect to another host.
            .max_redirects(3)
            .timeout_connect(Some(Duration::from_secs(20)))
            .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).unversioned_rustls_crypto_provider(crypto()).build())
            .build()
            .into()
    })
}

fn failed(url: &str, e: ureq::Error) -> Error {
    let place = url.split('?').next().unwrap_or(url);
    Error::new(match e { ureq::Error::Timeout(_) => "timeout", ureq::Error::HostNotFound => "dns", _ => "connect" }, format!("{place}: {e}"))
}

/// A large file of a service, written to `to`: the status.
pub fn service_file(url: &str, to: &std::path::Path, seconds: u64, most: u64) -> Result<u16> {
    let r = ureq::http::Request::builder().uri(url).body(String::new()).map_err(|e| Error::new("address", e))?;
    let r = services().configure_request(r).timeout_global(Some(Duration::from_secs(seconds))).build();
    let mut a = services().run(r).map_err(|e| failed(url, e))?;
    let mut f = std::fs::File::create(to)?;
    let n = std::io::copy(&mut a.body_mut().as_reader().take(most + 1), &mut f).map_err(|e| Error::new("closed", format!("{url}: {e}")))?;
    if n > most { return Err(Error::new("too-big", url)) }
    Ok(a.status().as_u16())
}
/// A request to a service: status and body. `body` None: GET.
pub fn service(url: &str, headers: &[(&str, &str)], body: Option<&Value>, seconds: u64, most: u64) -> Result<(u16, Vec<u8>)> {
    let mut b = ureq::http::Request::builder().method(if body.is_some() { "POST" } else { "GET" }).uri(url);
    for (k, v) in headers {
        b = b.header(*k, *v);
    }
    if body.is_some() {
        b = b.header("content-type", "application/json");
    }
    let r = b.body(body.map(|v| v.to_string()).unwrap_or_default()).map_err(|e| Error::new("address", e))?;
    let r = services().configure_request(r).timeout_global(Some(Duration::from_secs(seconds))).build();
    let mut a = services().run(r).map_err(|e| failed(url, e))?;
    let status = a.status().as_u16();
    let mut out = Vec::new();
    a.body_mut().as_reader().take(most + 1).read_to_end(&mut out).map_err(|e| Error::new("closed", format!("{url}: {e}")))?;
    if out.len() as u64 > most {
        return Err(Error::new("too-big", url));
    }
    Ok((status, out))
}
pub fn service_json(url: &str, headers: &[(&str, &str)], body: Option<&Value>, seconds: u64) -> Result<Value> {
    let (status, b) = service(url, headers, body, seconds, 64 << 20)?;
    let v: Value = serde_json::from_slice(&b).unwrap_or_default();
    if !(200..300).contains(&status) {
        let place = url.split('?').next().unwrap_or(url);
        let said = v["error"]["message"].as_str().or(v["error"].as_str()).or(v["message"].as_str()).map(String::from).unwrap_or_else(|| crate::util::clip(&String::from_utf8_lossy(&b), 300));
        return Err(Error::new(match status { 401 | 403 => "refused", 404 => "not-found", 429 => "busy", _ => "server" }, format!("{place}: {status} {said}")));
    }
    if v.is_null() {
        return Err(Error::new("data", url));
    }
    Ok(v)
}

/// An answer from the site under test.
#[derive(Clone, Debug, Default)]
pub struct Page {
    pub url: String,
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}
impl Page {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|h| h.0 == name).map(|h| h.1.as_str())
    }
    pub fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a str> {
        self.headers.iter().filter(move |h| h.0 == name).map(|h| h.1.as_str())
    }
    pub fn is_html(&self) -> bool {
        self.header("content-type").is_some_and(|t| t.contains("html"))
    }
}

/// Follows no redirect and trusts any certificate: both are looked at, not obeyed.
pub fn tester(seconds: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .user_agent(AGENT)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .allow_non_standard_methods(true)
        .timeout_global(Some(Duration::from_secs(seconds)))
        .tls_config(TlsConfig::builder().disable_verification(true).unversioned_rustls_crypto_provider(crypto()).build())
        .build()
        .into()
}

/// An answer as it came, byte for byte.
pub struct Raw {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}
pub fn send(agent: &ureq::Agent, method: &str, url: &str, headers: &[(&str, &str)], body: &[u8], most: u64) -> Result<Raw> {
    let mut b = ureq::http::Request::builder().method(method).uri(url);
    for (k, v) in headers {
        b = b.header(*k, *v);
    }
    let r = b.body(body).map_err(|e| Error::new("address", e))?;
    let mut a = agent.run(r).map_err(|e| failed(url, e))?;
    let headers = a.headers().iter().map(|(k, v)| (k.as_str().to_ascii_lowercase(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let status = a.status().as_u16();
    let mut out = Vec::new();
    a.body_mut().as_reader().take(most + 1).read_to_end(&mut out).map_err(|e| Error::new("closed", format!("{url}: {e}")))?;
    if out.len() as u64 > most { return Err(Error::new("too-big", url)) }
    Ok(Raw { status, headers, body: out })
}

pub fn fetch(agent: &ureq::Agent, method: &str, url: &str, headers: &[(&str, &str)], body: &str) -> Result<Page> {
    let mut b = ureq::http::Request::builder().method(method).uri(url);
    for (k, v) in headers {
        b = b.header(*k, *v);
    }
    let r = b.body(body.to_string()).map_err(|e| Error::new("address", e))?;
    let mut a = agent.run(r).map_err(|e| failed(url, e))?;
    let headers = a.headers().iter().map(|(k, v)| (k.as_str().to_ascii_lowercase(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let status = a.status().as_u16();
    let mut out = Vec::new();
    // A page that ends early is still worth looking at.
    let _ = a.body_mut().as_reader().take(3 << 20).read_to_end(&mut out);
    Ok(Page { url: url.into(), status, headers, body: String::from_utf8_lossy(&out).into_owned() })
}
