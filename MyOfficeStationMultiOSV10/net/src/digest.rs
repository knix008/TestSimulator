//! HTTP Digest (MD5), as cameras use it for pictures and streams.
use md5::Digest;
use std::collections::HashMap;

fn md5(s: &str) -> String { crate::hex(&md5::Md5::digest(s.as_bytes())) }

/// `key="value"` pairs after the word Digest.
pub fn parts(header: &str) -> HashMap<String, String> {
    let rest = header.trim().get(6..).filter(|_| header.trim().to_ascii_lowercase().starts_with("digest")).unwrap_or("");
    let (mut out, mut quoted, mut one) = (HashMap::new(), false, String::new());
    for c in rest.chars().chain([',']) {
        match c {
            '"' => quoted = !quoted,
            ',' if !quoted => { if let Some((k, v)) = one.split_once('=') { out.insert(k.trim().to_ascii_lowercase(), v.trim().to_string()); } one.clear() }
            _ => one.push(c),
        }
    }
    out
}
fn response(user: &str, realm: &str, password: &str, method: &str, uri: &str, nonce: &str, qop: Option<(&str, &str, &str)>) -> String {
    let (a, b) = (md5(&format!("{user}:{realm}:{password}")), md5(&format!("{method}:{uri}")));
    match qop { Some((q, nc, cn)) => md5(&format!("{a}:{nonce}:{nc}:{cn}:{q}:{b}")), None => md5(&format!("{a}:{nonce}:{b}")) }
}
/// The Authorization line for a server's WWW-Authenticate line.
pub fn answer(challenge: &str, user: &str, password: &str, method: &str, uri: &str) -> Option<String> {
    let p = parts(challenge);
    let (realm, nonce) = (p.get("realm")?, p.get("nonce")?);
    let cn = crate::hex(&crate::random::<8>());
    let qop = p.get("qop").filter(|q| q.split(',').any(|x| x.trim() == "auth")).map(|_| ("auth", "00000001", cn.as_str()));
    let r = response(user, realm, password, method, uri, nonce, qop);
    let mut out = format!("Digest username=\"{user}\", realm=\"{realm}\", nonce=\"{nonce}\", uri=\"{uri}\", response=\"{r}\", algorithm=MD5");
    if qop.is_some() { out += &format!(", qop=auth, nc=00000001, cnonce=\"{cn}\"") }
    if let Some(o) = p.get("opaque") { out += &format!(", opaque=\"{o}\"") }
    Some(out)
}
pub fn challenge(realm: &str, nonce: &str) -> String { format!("Digest realm=\"{realm}\", nonce=\"{nonce}\", algorithm=MD5, qop=\"auth\"") }
/// Whether an Authorization line fits.
pub fn check(header: &str, realm: &str, nonce: &str, user: &str, password: &str, method: &str) -> bool {
    let p = parts(header);
    let g = |k: &str| p.get(k).map_or("", String::as_str);
    let qop = (g("qop") == "auth").then(|| ("auth", g("nc"), g("cnonce")));
    g("username") == user && g("nonce") == nonce && !password.is_empty() && g("response") == response(user, realm, password, method, g("uri"), nonce, qop)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_sides_agree() {
        let c = challenge("cam", "n1");
        let a = answer(&c, "me", "pw", "GET", "/snapshot").unwrap();
        assert!(check(&a, "cam", "n1", "me", "pw", "GET"));
        assert!(!check(&a, "cam", "n1", "me", "other", "GET") && !check(&a, "cam", "n2", "me", "pw", "GET"));
    }
}
