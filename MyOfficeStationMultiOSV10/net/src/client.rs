//! Asking other servers.
use std::time::Duration;

pub struct Reply { pub status: u16, pub kind: String, pub body: Vec<u8>, pub challenge: String }
impl Reply { pub fn text(&self) -> String { String::from_utf8_lossy(&self.body).into_owned() } }

/// Whose certificates count.
#[derive(Clone, Default)]
pub enum Trust { #[default] System, /** Every one: only where the user says so. */ Any, /** This one (PEM) and nobody else's. */ Only(String) }

fn agent(wait: Duration, trust: &Trust) -> Result<ureq::Agent, String> {
    let roots = match trust { Trust::Only(pem) => ureq::tls::RootCerts::new_with_certs(&[ureq::tls::Certificate::from_pem(pem.as_bytes()).map_err(|e| e.to_string())?.to_owned()]), _ => ureq::tls::RootCerts::PlatformVerifier };
    let tls = ureq::tls::TlsConfig::builder().root_certs(roots).disable_verification(matches!(trust, Trust::Any)).build();
    Ok(ureq::Agent::config_builder().tls_config(tls).http_status_as_error(false).max_redirects(0).timeout_connect(Some(wait.min(Duration::from_secs(8)))).timeout_global(Some(wait)).build().into())
}

/// Reads an answer that goes on and on, line by line, until `line` says false or `most` is over.
/// Answers the status and, when it is another one than 200, where it points to.
pub fn listen(url: &str, headers: &[(&str, &str)], most: Duration, any_certificate: bool, line: &mut dyn FnMut(&str) -> bool) -> Result<(u16, String), String> {
    use std::io::BufRead;
    if !(url.starts_with("http://") || url.starts_with("https://")) { return Err("the address starts with http:// or https://".into()) }
    let agent = agent(most, if any_certificate { &Trust::Any } else { &Trust::System })?;
    let r = headers.iter().fold(agent.get(url), |q, (k, v)| q.header(*k, *v)).call().map_err(|e| e.to_string())?;
    let status = r.status().as_u16();
    if status != 200 { return Ok((status, r.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or("").into())) }
    let mut b = std::io::BufReader::new(r.into_body().into_reader());
    let mut l = vec![];
    loop {
        l.clear();
        match std::io::Read::take(&mut b, 4 << 20).read_until(b'\n', &mut l) {
            Ok(0) => return Ok((200, String::new())),
            Ok(_) => if !line(String::from_utf8_lossy(&l).trim()) { return Ok((200, String::new())) },
            Err(e) if e.to_string().contains("timeout") => return Ok((200, String::new())),
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// One request; redirects are not followed, so that a password goes nowhere else.
pub fn ask(method: &str, url: &str, headers: &[(&str, &str)], body: &[u8], wait: Duration, any_certificate: bool) -> Result<Reply, String> { ask_trusting(method, url, headers, body, wait, if any_certificate { &Trust::Any } else { &Trust::System }) }
pub fn ask_trusting(method: &str, url: &str, headers: &[(&str, &str)], body: &[u8], wait: Duration, trust: &Trust) -> Result<Reply, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) { return Err("the address starts with http:// or https://".into()) }
    let agent = agent(wait, trust)?;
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
