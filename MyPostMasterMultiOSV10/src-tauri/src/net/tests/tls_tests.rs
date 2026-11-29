use super::support::*;
use crate::net::http;
use crate::net::tls::ClientCert;
use std::sync::Arc;

fn write(dir: &std::path::Path, name: &str, data: &[u8]) -> String {
    let p = dir.join(name);
    std::fs::write(&p, data).unwrap();
    p.to_string_lossy().to_string()
}

#[tokio::test]
async fn self_signed_verify_on_off() {
    let pki = pki();
    let cfg = server_config(vec![pki.self_signed_der.clone()], pki.self_signed_key.clone(), &["http/1.1"], None);
    let addr = https_server(cfg, |_| ans(200, &[], b"secret")).await;
    let st = state();
    let url = format!("https://localhost:{}/", addr.port());
    let e = http::send(st.clone(), None, req(&url)).await.unwrap_err();
    assert_eq!(e.code, "ECERT", "{e}");
    let mut r = req(&url);
    r.options.tls.verify_tls = Some(false);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.body_bytes(), b"secret");
    let tls = resp.tls.unwrap();
    assert!(!tls.authorized);
    assert!(tls.authorization_error.unwrap().contains("unknown issuer"));
    assert!(tls.protocol.starts_with("TLSv1."));
    assert!(!tls.cipher.is_empty());
    let cert = tls.peer_certificate.unwrap();
    assert!(cert.subject.contains("self-signed localhost"), "{}", cert.subject);
    assert!(cert.subject_alt_names.contains(&"DNS:localhost".to_string()));
    assert!(cert.subject_alt_names.contains(&"IP Address:127.0.0.1".to_string()));
    assert_eq!(cert.fingerprint256.len(), 32 * 3 - 1);
    assert!(resp.timings.tls > 0.0);
}

#[tokio::test]
async fn custom_ca_and_versions_and_sni() {
    let pki = pki();
    let dir = tempfile::tempdir().unwrap();
    let ca = write(dir.path(), "ca.pem", pki.ca_pem.as_bytes());
    let cfg = server_config(pki.server_chain.clone(), pki.server_key.clone(), &["http/1.1"], None);
    let addr = https_server(cfg, |_| ans(200, &[], b"ok")).await;
    let st = state();
    let mut r = req(&format!("https://127.0.0.1:{}/", addr.port()));
    r.options.tls.ca_cert_paths = Some(vec![ca.clone()]);
    let resp = http::send(st.clone(), None, r).await.unwrap();
    let tls = resp.tls.unwrap();
    assert!(tls.authorized, "{:?}", tls.authorization_error);
    assert!(tls.peer_certificate.unwrap().issuer.contains("MyPostMaster Test CA"));
    // TLS 1.2 only.
    let mut r = req(&format!("https://localhost:{}/", addr.port()));
    r.options.tls.ca_cert_paths = Some(vec![ca.clone()]);
    r.options.tls.tls_max_version = Some("1.2".into());
    r.options.keep_alive = Some(false);
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().tls.unwrap().protocol, "TLSv1.2");
    let mut r = req(&format!("https://localhost:{}/", addr.port()));
    r.options.tls.ca_cert_paths = Some(vec![ca.clone()]);
    r.options.tls.tls_min_version = Some("1.0".into());
    r.options.keep_alive = Some(false);
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().tls.unwrap().protocol, "TLSv1.3");
    // Wrong SNI name → name mismatch.
    let mut r = req(&format!("https://127.0.0.1:{}/", addr.port()));
    r.options.tls.ca_cert_paths = Some(vec![ca]);
    r.options.tls.server_name = Some("example.org".into());
    r.options.keep_alive = Some(false);
    let e = http::send(st.clone(), None, r).await.unwrap_err();
    assert_eq!(e.code, "ECERT");
    assert!(e.msg.contains("not valid"), "{e}");
}

#[tokio::test]
async fn client_certificate_required() {
    let pki = pki();
    let dir = tempfile::tempdir().unwrap();
    let ca = write(dir.path(), "ca.pem", pki.ca_pem.as_bytes());
    let cert = write(dir.path(), "client.crt", pki.client_cert_pem.as_bytes());
    let key = write(dir.path(), "client.key", pki.client_key_pem.as_bytes());
    let mut ks = p12_keystore::KeyStore::new();
    let chain = p12_keystore::PrivateKeyChain::new(&pki.client_key_der, [7u8; 20], vec![p12_keystore::Certificate::from_der(&pki.client_cert_der).unwrap()]);
    ks.add_entry("client", p12_keystore::KeyStoreEntry::PrivateKeyChain(chain));
    let pfx = write(dir.path(), "client.pfx", &ks.writer("s3cret").write().unwrap());

    let cfg = server_config(pki.server_chain.clone(), pki.server_key.clone(), &["http/1.1"], Some(&pki.ca_der));
    let addr = https_server(cfg, |_| ans(200, &[], b"mutual")).await;
    let st = state();
    let url = format!("https://localhost:{}/", addr.port());
    let mut base = req(&url);
    base.options.tls.ca_cert_paths = Some(vec![ca]);
    base.options.keep_alive = Some(false);

    let e = http::send(st.clone(), None, base.clone()).await.unwrap_err();
    assert!(e.code == "ECERT" || e.code == "ECONNRESET" || e.code == "ETLS", "{e}");

    let mut r = base.clone();
    r.options.tls.client_cert = Some(ClientCert { cert_path: Some(cert), key_path: Some(key), ..Default::default() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().body_bytes(), b"mutual");

    let mut r = base.clone();
    r.options.tls.client_cert = Some(ClientCert { pfx_path: Some(pfx.clone()), passphrase: Some("s3cret".into()), ..Default::default() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap().body_bytes(), b"mutual");

    let mut r = base.clone();
    r.options.tls.client_cert = Some(ClientCert { pfx_path: Some(pfx), passphrase: Some("wrong".into()), ..Default::default() });
    assert_eq!(http::send(st.clone(), None, r).await.unwrap_err().code, "ECERT");
}

fn h2_echo() -> H2Handler {
    Arc::new(|req, body| {
        let text = format!("{} {} {}", req.method(), req.uri().path(), String::from_utf8_lossy(&body));
        (200, vec![("x-proto".into(), "h2".into()), ("content-type".into(), "text/plain".into())], vec![text.into_bytes()], None)
    })
}

#[tokio::test]
async fn http2_over_tls_alpn_and_h2c() {
    let pki = pki();
    let cfg = server_config(pki.server_chain.clone(), pki.server_key.clone(), &["h2", "http/1.1"], None);
    let addr = h2_tls_server(cfg, h2_echo(), |_| ans(200, &[], b"h1")).await;
    let st = state();
    let mut r = req(&format!("https://localhost:{}/hello", addr.port()));
    r.options.tls.verify_tls = Some(false);
    r.method = "POST".into();
    r.body = Some(crate::net::body::ReqBody::Text { text: "body".into() });
    r.headers = vec![("X-Mixed-Case".into(), "1".into()), ("Connection".into(), "keep-alive".into())];
    let resp = http::send(st.clone(), None, r.clone()).await.unwrap();
    assert_eq!(resp.http_version, "HTTP/2");
    assert_eq!(resp.body_bytes(), b"POST /hello body");
    assert_eq!(resp.tls.as_ref().unwrap().alpn.as_deref(), Some("h2"));
    assert_eq!(resp.status_text, "OK");
    assert!(resp.request.headers.iter().all(|(k, _)| k == &k.to_lowercase() && k != "connection"));
    // Second request multiplexed on the same connection.
    let resp2 = http::send(st.clone(), None, r.clone()).await.unwrap();
    assert_eq!(resp2.timings.tls, 0.0);
    // http1 forced.
    let mut r1 = req(&format!("https://localhost:{}/", addr.port()));
    r1.options.tls.verify_tls = Some(false);
    r1.options.http_version = Some("http1".into());
    let resp = http::send(st.clone(), None, r1).await.unwrap();
    assert_eq!(resp.http_version, "HTTP/1.1");
    assert_eq!(resp.body_bytes(), b"h1");

    let addr = h2c_server(h2_echo()).await;
    let mut r = req(&format!("http://127.0.0.1:{}/plain", addr.port()));
    r.options.http_version = Some("http2".into());
    let resp = http::send(st.clone(), None, r).await.unwrap();
    assert_eq!(resp.http_version, "HTTP/2");
    assert_eq!(resp.body_bytes(), b"GET /plain ");
    assert_eq!(resp.header("x-proto"), Some("h2"));
}
