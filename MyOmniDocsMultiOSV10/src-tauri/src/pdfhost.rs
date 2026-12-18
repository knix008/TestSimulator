//! What the PDF core needs from the desktop: the system's trusted root certificates (for checking
//! signatures) and a way to reach a time-stamp server (for signing with a time stamp). Fonts the core
//! finds on its own.

use std::io::Read;
use std::time::Duration;

/// Root certificates of the operating system's trust store (DER).
fn system_roots() -> Vec<Vec<u8>> {
    let found = rustls_native_certs::load_native_certs();
    found.certs.into_iter().map(|c| c.as_ref().to_vec()).collect()
}

/// POST a time-stamp request and return the server's answer.
fn post_timestamp(url: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("the time-stamp server address must start with http:// or https://".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).build().into();
    let response = agent
        .post(url)
        .header("Content-Type", "application/timestamp-query")
        .send(request)
        .map_err(|e| format!("time-stamp server: {e}"))?;
    let mut body = Vec::new();
    response.into_body().into_reader().take(1 << 20).read_to_end(&mut body).map_err(|e| format!("time-stamp server: {e}"))?;
    Ok(body)
}

pub fn install() {
    pdfcore::host::set_system_roots(system_roots);
    pdfcore::host::set_timestamp_client(post_timestamp);
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_the_system_trust_store() {
        let roots = super::system_roots();
        // Every desktop system ships trusted roots; each parses as a certificate (a DER sequence).
        assert!(!roots.is_empty(), "no system roots");
        assert!(roots.iter().all(|r| r.first() == Some(&0x30)));
    }

    #[test]
    fn refuses_addresses_that_are_not_web() {
        assert!(super::post_timestamp("file:///x", b"").is_err());
    }
}
