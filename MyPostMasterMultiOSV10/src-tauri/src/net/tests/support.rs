//! Test servers on 127.0.0.1 (HTTP/1.1, TLS, HTTP/2, proxies) and an event recorder.

use crate::net::h1::{self, Conn, ConnInfo, ReqHead};
use crate::net::http::{HttpOptions, HttpRequest};
use crate::net::mock::read_request_body;
use crate::net::transport::BoxIo;
use crate::net::{NetState, Sink};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use serde_json::Value;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Records every event.
#[derive(Clone, Default)]
pub struct Recorder {
    pub events: Arc<Mutex<Vec<(String, Value)>>>,
}

impl Recorder {
    pub fn sink(&self) -> Sink {
        let ev = self.events.clone();
        Arc::new(move |name: &str, v: Value| ev.lock().unwrap().push((name.to_string(), v)))
    }
    pub fn of(&self, name: &str) -> Vec<Value> {
        self.events.lock().unwrap().iter().filter(|(n, _)| n == name).map(|(_, v)| v.clone()).collect()
    }
    /// Waits until `pred` holds for the events named `name` (5 s).
    pub async fn wait(&self, name: &str, pred: impl Fn(&[Value]) -> bool) -> Vec<Value> {
        for _ in 0..500 {
            let list = self.of(name);
            if pred(&list) {
                return list;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("timed out waiting for {name} events; have {:?}", self.of(name));
    }
}

pub fn state() -> Arc<NetState> {
    Arc::new(NetState::default())
}

pub fn req(url: &str) -> HttpRequest {
    HttpRequest { id: format!("t{}", rand_id()), method: "GET".into(), url: url.into(), headers: vec![], body: None, options: HttpOptions::default() }
}

pub fn rand_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(1);
    N.fetch_add(1, Ordering::SeqCst)
}

/// Accepts connections forever, running `f` on each.
pub async fn listen<F, Fut>(f: F) -> SocketAddr
where
    F: Fn(TcpStream) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ()> + Send + 'static,
{
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    let f = Arc::new(f);
    tokio::spawn(async move {
        loop {
            let Ok((s, _)) = l.accept().await else { return };
            let f = f.clone();
            tokio::spawn(async move { f(s).await });
        }
    });
    addr
}

/// A received request.
#[derive(Debug, Clone)]
pub struct Got {
    pub head: ReqHead,
    pub body: Vec<u8>,
    pub conn_no: u64,
    pub port: u16,
}

/// A response to write: status, headers, body (Content-Length added unless a framing header is given).
pub struct Answer {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

pub fn ans(status: u16, headers: &[(&str, &str)], body: &[u8]) -> Answer {
    Answer { status, headers: headers.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(), body: body.to_vec() }
}

/// Serves HTTP/1.1 on any stream with keep-alive, calling `handler` for every request.
pub async fn serve_h1(io: BoxIo, conn_no: u64, port: u16, handler: Arc<dyn Fn(&Got) -> Answer + Send + Sync>) {
    let mut conn = Conn::new(io, ConnInfo::default(), None);
    loop {
        let Ok(Some((raw, _))) = conn.read_head().await else { return };
        let head = h1::parse_request_head(&raw).unwrap();
        let body = read_request_body(&mut conn, h1::request_framing(&head.headers), 1 << 30).await.unwrap_or_default();
        let got = Got { head, body, conn_no, port };
        let a = handler(&got);
        let close = !h1::keep_alive(got.head.version, &got.head.headers) || crate::net::util::header(&a.headers, "connection") == Some("close");
        let head_only = got.head.method == "HEAD";
        if crate::net::mock::write_response(&mut conn, a.status, &a.headers, &a.body, head_only, false).await.is_err() || close {
            let _ = conn.io.shutdown().await;
            return;
        }
    }
}

pub async fn http_server(handler: impl Fn(&Got) -> Answer + Send + Sync + 'static) -> SocketAddr {
    let handler: Arc<dyn Fn(&Got) -> Answer + Send + Sync> = Arc::new(handler);
    let counter = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((s, _)) = l.accept().await else { return };
            let n = counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            tokio::spawn(serve_h1(Box::new(s), n, addr.port(), handler.clone()));
        }
    });
    addr
}

// ---- certificates ----

pub struct Pki {
    pub ca_pem: String,
    pub ca_der: CertificateDer<'static>,
    pub server_chain: Vec<CertificateDer<'static>>,
    pub server_key: Vec<u8>,
    pub client_cert_pem: String,
    pub client_key_pem: String,
    pub client_cert_der: Vec<u8>,
    pub client_key_der: Vec<u8>,
    pub self_signed_der: CertificateDer<'static>,
    pub self_signed_key: Vec<u8>,
}

pub fn pki() -> Pki {
    use rcgen::{BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair, SanType};
    let ca_key = KeyPair::generate().unwrap();
    let mut cap = CertificateParams::new(Vec::<String>::new()).unwrap();
    cap.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    cap.distinguished_name.push(DnType::CommonName, "MyPostMaster Test CA");
    let ca = cap.self_signed(&ca_key).unwrap();

    let sk = KeyPair::generate().unwrap();
    let mut sp = CertificateParams::new(vec!["localhost".to_string()]).unwrap();
    sp.subject_alt_names.push(SanType::IpAddress("127.0.0.1".parse().unwrap()));
    sp.distinguished_name.push(DnType::CommonName, "localhost");
    let server = sp.signed_by(&sk, &ca, &ca_key).unwrap();

    let ck = KeyPair::generate().unwrap();
    let mut cp = CertificateParams::new(Vec::<String>::new()).unwrap();
    cp.distinguished_name.push(DnType::CommonName, "test client");
    cp.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];
    let client = cp.signed_by(&ck, &ca, &ca_key).unwrap();

    let ssk = KeyPair::generate().unwrap();
    let mut ssp = CertificateParams::new(vec!["localhost".to_string()]).unwrap();
    ssp.subject_alt_names.push(SanType::IpAddress("127.0.0.1".parse().unwrap()));
    ssp.distinguished_name.push(DnType::CommonName, "self-signed localhost");
    let ss = ssp.self_signed(&ssk).unwrap();

    Pki {
        ca_pem: ca.pem(),
        ca_der: ca.der().clone(),
        server_chain: vec![server.der().clone()],
        server_key: sk.serialize_der(),
        client_cert_pem: client.pem(),
        client_key_pem: ck.serialize_pem(),
        client_cert_der: client.der().to_vec(),
        client_key_der: ck.serialize_der(),
        self_signed_der: ss.der().clone(),
        self_signed_key: ssk.serialize_der(),
    }
}

pub fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

pub fn server_config(chain: Vec<CertificateDer<'static>>, key: Vec<u8>, alpn: &[&str], client_ca: Option<&CertificateDer<'static>>) -> Arc<rustls::ServerConfig> {
    let b = rustls::ServerConfig::builder_with_provider(provider()).with_safe_default_protocol_versions().unwrap();
    let b = match client_ca {
        Some(ca) => {
            let mut roots = rustls::RootCertStore::empty();
            roots.add(ca.clone()).unwrap();
            let v = rustls::server::WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider()).build().unwrap();
            b.with_client_cert_verifier(v)
        }
        None => b.with_no_client_auth(),
    };
    let mut cfg = b.with_single_cert(chain, PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key))).unwrap();
    cfg.alpn_protocols = alpn.iter().map(|a| a.as_bytes().to_vec()).collect();
    Arc::new(cfg)
}

/// HTTPS server (HTTP/1.1 handler) with the given TLS configuration.
pub async fn https_server(cfg: Arc<rustls::ServerConfig>, handler: impl Fn(&Got) -> Answer + Send + Sync + 'static) -> SocketAddr {
    let handler: Arc<dyn Fn(&Got) -> Answer + Send + Sync> = Arc::new(handler);
    let acceptor = tokio_rustls::TlsAcceptor::from(cfg);
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        let mut n = 0;
        loop {
            let Ok((s, _)) = l.accept().await else { return };
            n += 1;
            let (acceptor, handler) = (acceptor.clone(), handler.clone());
            tokio::spawn(async move {
                if let Ok(tls) = acceptor.accept(s).await {
                    serve_h1(Box::new(tls), n, addr.port(), handler).await;
                }
            });
        }
    });
    addr
}

/// HTTP/2 handler: (method, path, headers, body) → (status, headers, body chunks, trailers).
pub type H2Handler = Arc<dyn Fn(&http::Request<()>, Vec<u8>) -> (u16, Vec<(String, String)>, Vec<Vec<u8>>, Option<Vec<(String, String)>>) + Send + Sync>;

pub async fn serve_h2(io: BoxIo, handler: H2Handler) {
    let Ok(mut conn) = h2::server::handshake(io).await else { return };
    while let Some(Ok((req, mut respond))) = conn.accept().await {
        let handler = handler.clone();
        tokio::spawn(async move {
            let (parts, mut body) = req.into_parts();
            let mut data = Vec::new();
            while let Some(Ok(c)) = body.data().await {
                let _ = body.flow_control().release_capacity(c.len());
                data.extend_from_slice(&c);
            }
            let req = http::Request::from_parts(parts, ());
            let (status, headers, chunks, trailers) = handler(&req, data);
            let mut b = http::Response::builder().status(status);
            for (k, v) in &headers {
                b = b.header(k.as_str(), v.as_str());
            }
            let end_now = chunks.is_empty() && trailers.is_none();
            let Ok(mut send) = respond.send_response(b.body(()).unwrap(), end_now) else { return };
            if end_now {
                return;
            }
            for c in chunks {
                let _ = send.send_data(bytes::Bytes::from(c), false);
            }
            match trailers {
                Some(t) => {
                    let mut map = http::HeaderMap::new();
                    for (k, v) in t {
                        map.append(http::HeaderName::from_bytes(k.as_bytes()).unwrap(), http::HeaderValue::from_str(&v).unwrap());
                    }
                    let _ = send.send_trailers(map);
                }
                None => {
                    let _ = send.send_data(bytes::Bytes::new(), true);
                }
            }
        });
    }
}

pub async fn h2c_server(handler: H2Handler) -> SocketAddr {
    listen(move |s| {
        let h = handler.clone();
        async move { serve_h2(Box::new(s), h).await }
    })
    .await
}

/// HTTPS server answering HTTP/2 when ALPN says h2, HTTP/1.1 otherwise.
pub async fn h2_tls_server(cfg: Arc<rustls::ServerConfig>, handler: H2Handler, h1: impl Fn(&Got) -> Answer + Send + Sync + 'static) -> SocketAddr {
    let h1: Arc<dyn Fn(&Got) -> Answer + Send + Sync> = Arc::new(h1);
    let acceptor = tokio_rustls::TlsAcceptor::from(cfg);
    listen(move |s| {
        let (acceptor, handler, h1) = (acceptor.clone(), handler.clone(), h1.clone());
        async move {
            let Ok(tls) = acceptor.accept(s).await else { return };
            let h2 = tls.get_ref().1.alpn_protocol() == Some(b"h2");
            if h2 {
                serve_h2(Box::new(tls), handler).await;
            } else {
                serve_h1(Box::new(tls), 1, 0, h1).await;
            }
        }
    })
    .await
}

// ---- proxies ----

/// A minimal SOCKS5 server (no auth, or user/pass "u"/"p" when `auth`). Counts handled connections.
pub async fn socks5_server(auth: bool, count: Arc<std::sync::atomic::AtomicUsize>) -> SocketAddr {
    listen(move |mut s| {
        let count = count.clone();
        async move {
            let mut h = [0u8; 2];
            if s.read_exact(&mut h).await.is_err() {
                return;
            }
            let mut m = vec![0u8; h[1] as usize];
            s.read_exact(&mut m).await.unwrap();
            if auth {
                s.write_all(&[5, 2]).await.unwrap();
                let mut v = [0u8; 2];
                s.read_exact(&mut v).await.unwrap();
                let mut u = vec![0u8; v[1] as usize];
                s.read_exact(&mut u).await.unwrap();
                let mut pl = [0u8; 1];
                s.read_exact(&mut pl).await.unwrap();
                let mut p = vec![0u8; pl[0] as usize];
                s.read_exact(&mut p).await.unwrap();
                let ok = u == b"u" && p == b"p";
                s.write_all(&[1, if ok { 0 } else { 1 }]).await.unwrap();
                if !ok {
                    return;
                }
            } else {
                s.write_all(&[5, 0]).await.unwrap();
            }
            let mut r = [0u8; 4];
            s.read_exact(&mut r).await.unwrap();
            let host = match r[3] {
                1 => {
                    let mut a = [0u8; 4];
                    s.read_exact(&mut a).await.unwrap();
                    std::net::Ipv4Addr::from(a).to_string()
                }
                4 => {
                    let mut a = [0u8; 16];
                    s.read_exact(&mut a).await.unwrap();
                    std::net::Ipv6Addr::from(a).to_string()
                }
                3 => {
                    let mut l = [0u8; 1];
                    s.read_exact(&mut l).await.unwrap();
                    let mut d = vec![0u8; l[0] as usize];
                    s.read_exact(&mut d).await.unwrap();
                    String::from_utf8(d).unwrap()
                }
                _ => return,
            };
            let mut pb = [0u8; 2];
            s.read_exact(&mut pb).await.unwrap();
            let port = u16::from_be_bytes(pb);
            let Ok(mut up) = TcpStream::connect((host.as_str(), port)).await else {
                let _ = s.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                return;
            };
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            s.write_all(&[5, 0, 0, 1, 127, 0, 0, 1, 0, 0]).await.unwrap();
            let _ = tokio::io::copy_bidirectional(&mut s, &mut up).await;
        }
    })
    .await
}
