//! Certificate status for checked signatures: the PDF core says which addresses to ask (OCSP, lists of
//! revoked certificates, issuers' certificates — all named by the certificates themselves) and what to
//! send; this fetches them. The answers are signed, so http is fine and usual.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use std::io::Read;
use std::time::Duration;

fn fetch(url: &str, request: Option<Vec<u8>>) -> Result<Vec<u8>, String> {
    let low = url.to_ascii_lowercase();
    if !(low.starts_with("http://") || low.starts_with("https://")) {
        return Err("the address is not a web address".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(15))).max_redirects(3).build().into();
    let response = match request {
        Some(body) => agent.post(url).header("Content-Type", "application/ocsp-request").header("Accept", "application/ocsp-response").send(&body),
        None => agent.get(url).call(),
    }
    .map_err(|e| e.to_string())?;
    let mut body = Vec::new();
    // Lists of revoked certificates can be large; no more than this is taken.
    const MOST: u64 = 20 << 20;
    response.into_body().into_reader().take(MOST + 1).read_to_end(&mut body).map_err(|e| e.to_string())?;
    if body.len() as u64 > MOST { Err("the answer is too large".into()) } else { Ok(body) }
}

/// Asks `url` (with `request`, base64, as an OCSP question) → the answer in base64.
#[tauri::command]
pub async fn pki_fetch(url: String, request: Option<String>) -> Result<String, String> {
    crate::blocking(move || {
        let request = request.map(|r| B64.decode(r)).transpose().map_err(|e| e.to_string())?;
        fetch(&url, request).map(|b| B64.encode(b))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::fetch;
    use std::io::{Read, Write};

    #[test]
    fn only_web_addresses() {
        assert!(fetch("ldap://example.com/cn=x", None).is_err());
        assert!(fetch("file:///c:/x", None).is_err());
    }

    #[test]
    fn a_question_is_posted_and_the_answer_comes_back() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/ocsp", server.local_addr().unwrap());
        let seen = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut got = Vec::new();
            let mut b = [0u8; 1024];
            while !got.ends_with(b"question") {
                let n = s.read(&mut b).unwrap();
                got.extend_from_slice(&b[..n]);
            }
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nanswer").unwrap();
            String::from_utf8_lossy(&got).to_lowercase()
        });
        assert_eq!(fetch(&url, Some(b"question".to_vec())).unwrap(), b"answer");
        let head = seen.join().unwrap();
        assert!(head.starts_with("post /ocsp") && head.contains("content-type: application/ocsp-request"), "{head}");
    }
}
