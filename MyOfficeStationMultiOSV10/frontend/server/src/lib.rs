//! The front end's own program: serves the page and passes what it asks under /api/ on to the
//! server. The browser needs to know only this address; the server need not be reachable for it.
use net::http::{self, Listener, Request, Response};
use std::sync::Arc;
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

pub fn start(host: &str, port: u16, backend: &str, files: Files) -> std::io::Result<Listener> {
    let backend = backend.trim_end_matches('/').to_string();
    http::start(host, port, Arc::new(move |r: Request| {
        if r.path.starts_with("api/") {
            let headers = [("Authorization", r.header("authorization")), ("Content-Type", "application/json")];
            return match net::client::ask(&r.method, &format!("{backend}/{}", onward(&r)), &headers, &r.body, PATIENCE, false) {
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
    }))
}
