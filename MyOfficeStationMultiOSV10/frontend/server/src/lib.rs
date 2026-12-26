//! The front end's own program: serves the page and passes what it asks under /api/ on to the
//! server. The browser needs to know only this address; the server need not be reachable for it.
use net::http::{self, Listener, Request, Response};
use net::{client::Trust, tls::Secure};
use std::sync::{Arc, RwLock};
use std::time::Duration;

pub type Files = Arc<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;
/// The longest wait: an AI service that takes its time.
const PATIENCE: Duration = Duration::from_secs(120);

/// Path and query as they go on: only what the server's paths are made of.
fn onward(r: &Request) -> String {
    let code = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~/:".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    let q: Vec<String> = r.query.iter().map(|(k, v)| format!("{}={}", code(k), code(v))).collect();
    if q.is_empty() { code(&r.path) } else { format!("{}?{}", code(&r.path), q.join("&")) }
}

/// The certificate of this folder, made the first time. The key stays readable for its owner only.
pub fn identity(folder: &std::path::Path) -> Result<net::tls::Identity, String> {
    let (c, k) = (folder.join("certificate.pem"), folder.join("key.pem"));
    if let (Ok(certificate), Ok(key)) = (std::fs::read_to_string(&c), std::fs::read_to_string(&k)) { return Ok(net::tls::Identity { certificate, key }) }
    if c.exists() || k.exists() { return Err("certificate.pem and key.pem belong together: one is missing".into()) }
    let i = net::tls::Identity::make()?;
    let keep = || -> std::io::Result<()> {
        std::fs::create_dir_all(folder)?;
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
        std::io::Write::write_all(&mut o.open(&k)?, i.key.as_bytes())?;
        std::fs::write(&c, &i.certificate)
    };
    keep().map_err(|e| e.to_string())?;
    Ok(i)
}

pub fn start(host: &str, port: u16, backend: &str, trust: Trust, own: Option<&net::tls::Identity>, files: Files) -> std::io::Result<Listener> {
    // Encrypted means only encrypted: a password must not slip through beside it.
    let secure = Secure { config: own.map(|i| i.config()).transpose().map_err(std::io::Error::other)?, only: own.is_some(), near: false };
    let backend = backend.trim_end_matches('/').to_string();
    http::start_secure(host, port, Arc::new(move |r: Request| {
        if r.path.starts_with("api/") {
            let headers = [("Authorization", r.header("authorization")), ("Content-Type", "application/json")];
            return match net::client::ask_trusting(&r.method, &format!("{backend}/{}", onward(&r)), &headers, &r.body, PATIENCE, &trust) {
                Ok(a) => Response::new(a.status, "application/json", a.body),
                Err(_) => Response::new(502, "application/json", r#"{"error":"no-server"}"#),
            };
        }
        if r.method != "GET" { return Response::text(405, "GET only") }
        let path = if r.path.is_empty() { "index.html" } else { &r.path };
        match files(path) {
            Some(b) => Response::new(200, http::mime(path), b),
            None => Response::text(404, "not here"),
        }
    }), Arc::new(RwLock::new(secure)))
}
