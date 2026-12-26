//! Asking other servers.
use std::time::Duration;

pub struct Reply { pub status: u16, pub kind: String, pub body: Vec<u8>, pub challenge: String }
impl Reply { pub fn text(&self) -> String { String::from_utf8_lossy(&self.body).into_owned() } }

/// One request; redirects are not followed, so that a password goes nowhere else.
pub fn ask(method: &str, url: &str, headers: &[(&str, &str)], body: &[u8], wait: Duration, any_certificate: bool) -> Result<Reply, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) { return Err("the address starts with http:// or https://".into()) }
    let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).disable_verification(any_certificate).build();
    let agent: ureq::Agent = ureq::Agent::config_builder().tls_config(tls).http_status_as_error(false).max_redirects(0).timeout_connect(Some(wait.min(Duration::from_secs(8)))).timeout_global(Some(wait)).build().into();
    let r = match method {
        "POST" | "PUT" => headers.iter().fold(if method == "PUT" { agent.put(url) } else { agent.post(url) }, |q, (k, v)| q.header(*k, *v)).send(body),
        "GET" | "DELETE" => headers.iter().fold(if method == "DELETE" { agent.delete(url) } else { agent.get(url) }, |q, (k, v)| q.header(*k, *v)).call(),
        _ => return Err("unknown method".into()),
    };
    let mut r = r.map_err(|e| e.to_string())?;
    let head = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let (status, kind, challenge) = (r.status().as_u16(), head("content-type"), head("www-authenticate"));
    let body = r.body_mut().with_config().limit(32 << 20).read_to_vec().map_err(|e| e.to_string())?;
    Ok(Reply { status, kind, body, challenge })
}

/// The part of an address after the server: what Digest signs.
pub fn path_of(url: &str) -> &str { url.split_once("://").map_or(url, |x| x.1).find('/').map_or("/", |i| &url[url.find("://").map_or(0, |p| p + 3) + i..]) }

/// GET with a name and password, by Digest or Basic, whichever the server wants.
pub fn get_signed(url: &str, user: &str, password: &str, wait: Duration) -> Result<Reply, String> {
    let first = ask("GET", url, &[], &[], wait, false)?;
    if first.status != 401 || user.is_empty() { return Ok(first) }
    let auth = if first.challenge.to_ascii_lowercase().starts_with("digest") {
        crate::digest::answer(&first.challenge, user, password, "GET", path_of(url)).ok_or("unknown sign-in")?
    } else {
        use base64::Engine;
        format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}")))
    };
    ask("GET", url, &[("Authorization", &auth)], &[], wait, false)
}
#[cfg(test)]
#[test]
fn paths() { assert_eq!((path_of("http://a:1/b?c=1"), path_of("http://a")), ("/b?c=1", "/")); }
