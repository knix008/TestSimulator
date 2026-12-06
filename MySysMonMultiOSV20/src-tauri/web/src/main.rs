//! mysysmon-web: MySysMon in any browser.
//!
//! One file: it samples this machine with sysmon-core and serves the same
//! pages the desktop program shows, plus a small JSON API the pages read.
//! It listens on 127.0.0.1 unless told otherwise, because a process list is
//! not something to hand to the whole network by accident.

mod http;

use http::{content_type, is_safe_path, parse_request, Response};
use serde_json::json;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::time::Duration;
use sysmon_core::{Monitor, DEFAULT_INTERVAL_MS};

mod assets {
  include!(concat!(env!("OUT_DIR"), "/assets.rs"));
}

const VERSION: &str = env!("CARGO_PKG_VERSION");
const HEAD_LIMIT: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct Options {
  pub bind: String,
  pub port: u16,
  pub interval: u64,
  pub token: Option<String>,
  pub dir: Option<PathBuf>,
  pub open: bool,
}

impl Default for Options {
  fn default() -> Self {
    Self { bind: "127.0.0.1".into(), port: 7878, interval: DEFAULT_INTERVAL_MS, token: None, dir: None, open: false }
  }
}

const HELP: &str = "mysysmon-web - MySysMon in a browser

Usage: mysysmon-web [options]

  --port N        port to listen on (default 7878)
  --bind ADDR     address to listen on (default 127.0.0.1; 0.0.0.0 for every interface)
  --interval MS   time between samples, 500-60000 (default 2000)
  --token TEXT    require this token from API clients (?token=TEXT or Authorization: Bearer TEXT)
  --dir PATH      serve pages from a folder instead of the built-in copy
  --open          open the page in the default browser
  --help          show this text
  --version       show the version
";

pub fn parse_args(args: &[String]) -> Result<Option<Options>, String> {
  let mut options = Options::default();
  let mut at = 0;
  let value = |at: &mut usize, name: &str| -> Result<String, String> {
    *at += 1;
    args.get(*at).cloned().ok_or_else(|| format!("{name} needs a value"))
  };
  while at < args.len() {
    match args[at].as_str() {
      "--help" | "-h" => {
        print!("{HELP}");
        return Ok(None);
      }
      "--version" | "-V" => {
        println!("mysysmon-web {VERSION}");
        return Ok(None);
      }
      "--port" => options.port = value(&mut at, "--port")?.parse().map_err(|_| "--port must be a number".to_string())?,
      "--bind" => options.bind = value(&mut at, "--bind")?,
      "--interval" => options.interval = value(&mut at, "--interval")?.parse().map_err(|_| "--interval must be a number".to_string())?,
      "--token" => options.token = Some(value(&mut at, "--token")?).filter(|token| !token.is_empty()),
      "--dir" => options.dir = Some(PathBuf::from(value(&mut at, "--dir")?)),
      "--open" => options.open = true,
      other => return Err(format!("unknown option {other} (try --help)")),
    }
    at += 1;
  }
  Ok(Some(options))
}

fn authorized(request: &http::Request, token: &Option<String>) -> bool {
  let Some(expected) = token else { return true };
  if request.query.get("token") == Some(expected) {
    return true;
  }
  let bearer = request.headers.get("authorization").and_then(|value| value.strip_prefix("Bearer ")).map(str::trim);
  bearer == Some(expected.as_str()) || request.headers.get("x-sysmon-token") == Some(expected)
}

fn cors(response: Response) -> Response {
  response
    .with("Access-Control-Allow-Origin", "*")
    .with("Access-Control-Allow-Headers", "Authorization, X-SysMon-Token")
    .with("Cache-Control", "no-store")
}

fn static_file(path: &str, dir: &Option<PathBuf>) -> Option<Vec<u8>> {
  if !is_safe_path(path) {
    return None;
  }
  if let Some(root) = dir {
    return std::fs::read(root.join(path.trim_start_matches('/'))).ok();
  }
  assets::FILES.iter().find(|(url, _)| *url == path).map(|(_, bytes)| bytes.to_vec())
}

pub fn route(request: &http::Request, monitor: &Monitor, options: &Options) -> Response {
  if request.method == "OPTIONS" {
    return cors(Response::new(204, "text/plain", Vec::new()));
  }
  if request.method != "GET" && request.method != "HEAD" {
    return Response::text(405, "GET only");
  }
  let number = |name: &str, fallback: u64| request.query.get(name).and_then(|value| value.parse::<u64>().ok()).unwrap_or(fallback);
  if let Some(api) = request.path.strip_prefix("/api/") {
    if !authorized(request, &options.token) {
      return cors(Response::text(401, "token required"));
    }
    let body = match api {
      "health" => json!({ "ok": true, "app": "MySysMon", "version": VERSION, "intervalMs": monitor.interval_ms(), "token": options.token.is_some() }),
      "snapshot" => monitor.snapshot(number("since", 0)),
      "info" => monitor.info(),
      "processes" => {
        let sort = request.query.get("sort").map(String::as_str).unwrap_or("cpu");
        let filter = request.query.get("filter").map(String::as_str).unwrap_or("");
        monitor.processes(sort, number("limit", 50).min(500) as usize, filter)
      }
      "interval" => json!({ "intervalMs": monitor.set_interval(number("ms", monitor.interval_ms())) }),
      _ => return cors(Response::text(404, "no such API")),
    };
    return cors(Response::json(&body));
  }
  if request.path == "/" || request.path == "/index.html" {
    let query = request.query.get("token").map(|token| format!("?token={token}")).unwrap_or_default();
    return Response::new(302, "text/plain", Vec::new()).with("Location", format!("/src/index.html{query}"));
  }
  match static_file(&request.path, &options.dir) {
    Some(bytes) => Response::new(200, content_type(&request.path), bytes).with("Cache-Control", "no-cache"),
    None if assets::FILES.is_empty() && options.dir.is_none() => {
      Response::text(404, "The pages were not built into this server. Run `npm run build:web`, or start it with --dir web-dist.")
    }
    None => Response::text(404, "not found"),
  }
}

fn serve(mut stream: TcpStream, monitor: &Monitor, options: &Options) {
  let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
  let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
  let mut head = Vec::new();
  let mut buffer = [0u8; 2048];
  while !head.windows(4).any(|window| window == b"\r\n\r\n") {
    match stream.read(&mut buffer) {
      Ok(0) | Err(_) => return,
      Ok(read) => head.extend_from_slice(&buffer[..read]),
    }
    if head.len() > HEAD_LIMIT {
      let _ = stream.write_all(&Response::text(400, "request too large").to_bytes(false));
      return;
    }
  }
  let text = String::from_utf8_lossy(&head);
  let response = match parse_request(&text) {
    Some(request) => {
      let head_only = request.method == "HEAD";
      (route(&request, monitor, options), head_only)
    }
    None => (Response::text(400, "bad request"), false),
  };
  let _ = stream.write_all(&response.0.to_bytes(response.1));
}

fn open_browser(url: &str) {
  #[cfg(windows)]
  let result = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
  #[cfg(target_os = "macos")]
  let result = std::process::Command::new("open").arg(url).spawn();
  #[cfg(all(unix, not(target_os = "macos")))]
  let result = std::process::Command::new("xdg-open").arg(url).spawn();
  if let Err(error) = result {
    eprintln!("Could not open a browser: {error}");
  }
}

fn main() {
  let args: Vec<String> = std::env::args().skip(1).collect();
  let options = match parse_args(&args) {
    Ok(Some(options)) => options,
    Ok(None) => return,
    Err(message) => {
      eprintln!("{message}");
      std::process::exit(2);
    }
  };
  let listener = match TcpListener::bind((options.bind.as_str(), options.port)) {
    Ok(listener) => listener,
    Err(error) => {
      eprintln!("Cannot listen on {}:{}: {error}", options.bind, options.port);
      std::process::exit(1);
    }
  };
  let monitor = Monitor::start(options.interval);
  let shown_host = if options.bind == "0.0.0.0" { "127.0.0.1" } else { options.bind.as_str() };
  let token = options.token.as_ref().map(|token| format!("?token={token}")).unwrap_or_default();
  let url = format!("http://{shown_host}:{}/{token}", options.port);
  println!("MySysMon web {VERSION} - {url}");
  if options.bind != "127.0.0.1" && options.bind != "localhost" && options.token.is_none() {
    println!("Warning: listening on {} without --token; anyone who can reach this port sees the process list.", options.bind);
  }
  if options.open {
    open_browser(&url);
  }
  let options = std::sync::Arc::new(options);
  for stream in listener.incoming().flatten() {
    let monitor = monitor.clone();
    let options = options.clone();
    std::thread::spawn(move || serve(stream, &monitor, &options));
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn args(text: &str) -> Vec<String> {
    text.split_whitespace().map(String::from).collect()
  }

  fn get(path: &str) -> http::Request {
    parse_request(&format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n")).unwrap()
  }

  #[test]
  fn options() {
    assert_eq!(parse_args(&[]).unwrap().unwrap(), Options::default());
    let parsed = parse_args(&args("--port 9000 --bind 0.0.0.0 --interval 1000 --token abc --open")).unwrap().unwrap();
    assert_eq!(parsed.port, 9000);
    assert_eq!(parsed.bind, "0.0.0.0");
    assert_eq!(parsed.interval, 1000);
    assert_eq!(parsed.token.as_deref(), Some("abc"));
    assert!(parsed.open);
    assert!(parse_args(&args("--port")).is_err());
    assert!(parse_args(&args("--port x")).is_err());
    assert!(parse_args(&args("--what")).is_err());
  }

  #[test]
  fn api_answers_and_guards() {
    let monitor = Monitor::start(500);
    let open = Options::default();
    let health = route(&get("/api/health"), &monitor, &open);
    assert_eq!(health.status, 200);
    assert!(String::from_utf8_lossy(&health.body).contains("\"app\":\"MySysMon\""));
    assert!(health.extra.iter().any(|(name, value)| *name == "Access-Control-Allow-Origin" && value == "*"));
    let snap = route(&get("/api/snapshot?since=0"), &monitor, &open);
    let value: serde_json::Value = serde_json::from_slice(&snap.body).unwrap();
    assert!(value.get("history").is_some());
    let procs = route(&get("/api/processes?sort=memory&limit=2"), &monitor, &open);
    let value: serde_json::Value = serde_json::from_slice(&procs.body).unwrap();
    assert!(value["list"].as_array().unwrap().len() <= 2);
    assert_eq!(route(&get("/api/nope"), &monitor, &open).status, 404);

    let locked = Options { token: Some("s3cret".into()), ..Options::default() };
    assert_eq!(route(&get("/api/snapshot"), &monitor, &locked).status, 401);
    assert_eq!(route(&get("/api/snapshot?token=s3cret"), &monitor, &locked).status, 200);
    let bearer = parse_request("GET /api/info HTTP/1.1\r\nAuthorization: Bearer s3cret\r\n\r\n").unwrap();
    assert_eq!(route(&bearer, &monitor, &locked).status, 200);
    monitor.stop();
  }

  #[test]
  fn pages_and_redirects() {
    let monitor = Monitor::start(500);
    let open = Options::default();
    let root = route(&get("/?token=a"), &monitor, &open);
    assert_eq!(root.status, 302);
    assert!(root.extra.iter().any(|(name, value)| *name == "Location" && value == "/src/index.html?token=a"));
    assert_eq!(route(&get("/../Cargo.toml"), &monitor, &open).status, 404);
    let post = parse_request("POST /api/health HTTP/1.1\r\n\r\n").unwrap();
    assert_eq!(route(&post, &monitor, &open).status, 405);
    let options = parse_request("OPTIONS /api/health HTTP/1.1\r\n\r\n").unwrap();
    assert_eq!(route(&options, &monitor, &open).status, 204);
    monitor.stop();
  }
}
