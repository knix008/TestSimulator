//! What a page run by xtask may ask of this computer (POST /__host/<what>, JSON in and out): its
//! files, programs, ports and a few helpers. The tests and the tutorial capture are JavaScript that
//! runs in a headless browser (they drive the app's own modules and its windows); xtask/page/node/*
//! gives them the module names they import (node:fs, node:child_process …) on top of these calls.
//! Only the test and tutorial servers answer them, on 127.0.0.1, for as long as xtask runs.
use crate::serve::{self, Site};
use crate::util::{self, root};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

/// The page's messages (results, log lines, progress, "done") for the runner that waits on them.
pub type Events = Arc<Mutex<Option<Sender<Value>>>>;

struct Proc {
    child: Child,
    stdin: Option<ChildStdin>,
    out: Arc<Mutex<Vec<u8>>>,
    err: Arc<Mutex<Vec<u8>>>,
    /// Output readers still running (the end is told once they have everything).
    pumps: Arc<std::sync::atomic::AtomicUsize>,
    code: Option<i32>,
}

static PROCS: Mutex<Option<HashMap<u64, Proc>>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);

/// Ends every program a page started (called when xtask finishes).
pub fn kill_all() {
    let mut procs = PROCS.lock().unwrap();
    if let Some(map) = procs.as_mut() {
        for p in map.values_mut() {
            if matches!(p.child.try_wait(), Ok(None)) {
                util::kill_tree(p.child.id());
            }
        }
        map.clear();
    }
}

fn err(code: &str, message: impl std::fmt::Display) -> Value {
    json!({ "error": { "code": code, "message": message.to_string() } })
}

fn io_err(e: &std::io::Error, path: &Path) -> Value {
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => "ENOENT",
        std::io::ErrorKind::AlreadyExists => "EEXIST",
        std::io::ErrorKind::PermissionDenied => "EPERM",
        _ if e.raw_os_error() == Some(32) => "EBUSY",
        _ => "EIO",
    };
    err(code, format!("{code}: {e}, '{}'", path.display()))
}

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

fn path_of(v: &Value, key: &str) -> PathBuf {
    let p = PathBuf::from(s(v, key));
    if p.is_absolute() {
        p
    } else {
        root().join(p)
    }
}

fn mtime_ms(m: &std::fs::Metadata) -> f64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

fn fs_op(v: &Value) -> Value {
    let path = path_of(v, "path");
    match s(v, "op") {
        "read" => match std::fs::read(&path) {
            Ok(bytes) => {
                if v.get("encoding").and_then(Value::as_str) == Some("utf8") {
                    json!({ "text": String::from_utf8_lossy(&bytes) })
                } else {
                    json!({ "b64": B64.encode(bytes) })
                }
            }
            Err(e) if path.is_dir() => err("EISDIR", format!("EISDIR: illegal operation on a directory, '{}' ({e})", path.display())),
            Err(e) => io_err(&e, &path),
        },
        "write" => {
            let bytes = match v.get("b64").and_then(Value::as_str) {
                Some(b) => B64.decode(b).unwrap_or_default(),
                None => s(v, "text").as_bytes().to_vec(),
            };
            let result = if v.get("append").and_then(Value::as_bool) == Some(true) {
                std::fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut f| f.write_all(&bytes))
            } else {
                std::fs::write(&path, &bytes)
            };
            match result {
                Ok(()) => json!({}),
                Err(e) => io_err(&e, &path),
            }
        }
        "exists" => json!({ "value": path.exists() }),
        "stat" => match std::fs::metadata(&path) {
            Ok(m) => json!({ "isFile": m.is_file(), "isDirectory": m.is_dir(), "size": m.len(), "mtimeMs": mtime_ms(&m) }),
            Err(e) => io_err(&e, &path),
        },
        "readdir" => match std::fs::read_dir(&path) {
            Ok(entries) => {
                let mut list: Vec<Value> = entries
                    .flatten()
                    .map(|e| {
                        let t = e.file_type().ok();
                        json!({ "name": e.file_name().to_string_lossy(), "isFile": t.is_some_and(|t| t.is_file()), "isDirectory": t.is_some_and(|t| t.is_dir()) })
                    })
                    .collect();
                list.sort_by(|a, b| s(a, "name").cmp(s(b, "name")));
                json!({ "value": list })
            }
            Err(e) => io_err(&e, &path),
        },
        "mkdir" => {
            let r = if v.get("recursive").and_then(Value::as_bool) == Some(true) { std::fs::create_dir_all(&path) } else { std::fs::create_dir(&path) };
            match r {
                Ok(()) => json!({}),
                Err(e) => io_err(&e, &path),
            }
        }
        "rm" => {
            if !path.exists() {
                return if v.get("force").and_then(Value::as_bool) == Some(true) { json!({}) } else { io_err(&std::io::Error::from(std::io::ErrorKind::NotFound), &path) };
            }
            // Windows may hold a file a moment longer (a WebView2 profile, a virus scanner): try again.
            let mut last = None;
            for _ in 0..6 {
                let r = if path.is_dir() {
                    if v.get("recursive").and_then(Value::as_bool) == Some(true) { std::fs::remove_dir_all(&path) } else { std::fs::remove_dir(&path) }
                } else {
                    std::fs::remove_file(&path)
                };
                match r {
                    Ok(()) => return json!({}),
                    Err(e) => last = Some(e),
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            io_err(&last.unwrap(), &path)
        }
        "mkdtemp" => {
            let prefix = s(v, "path");
            for n in 0..100u32 {
                let stamp = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0) ^ n.wrapping_mul(2_654_435_761);
                let candidate = PathBuf::from(format!("{prefix}{:06x}", stamp & 0xff_ffff));
                if std::fs::create_dir(&candidate).is_ok() {
                    return json!({ "value": candidate.to_string_lossy() });
                }
            }
            err("EIO", format!("mkdtemp {prefix}"))
        }
        "copy" => {
            let to = path_of(v, "to");
            match std::fs::copy(&path, &to) {
                Ok(_) => json!({}),
                Err(e) => io_err(&e, &path),
            }
        }
        "rename" => {
            let to = path_of(v, "to");
            match std::fs::rename(&path, &to) {
                Ok(()) => json!({}),
                Err(e) => io_err(&e, &path),
            }
        }
        "realpath" => match std::fs::canonicalize(&path) {
            Ok(p) => json!({ "value": p.to_string_lossy().trim_start_matches(r"\\?\") }),
            Err(e) => io_err(&e, &path),
        },
        other => err("EINVAL", format!("unknown fs operation {other}")),
    }
}

fn apply_env(cmd: &mut std::process::Command, v: &Value) {
    if let Some(env) = v.get("env").and_then(Value::as_object) {
        cmd.env_clear();
        for (k, val) in env {
            if let Some(val) = val.as_str() {
                cmd.env(k, val);
            }
        }
    }
    cmd.env_remove("ELECTRON_RUN_AS_NODE");
}

fn build_command(v: &Value) -> std::process::Command {
    let mut cmd = util::command(s(v, "cmd"));
    if let Some(args) = v.get("args").and_then(Value::as_array) {
        cmd.args(args.iter().map(|a| a.as_str().map(String::from).unwrap_or_else(|| a.to_string())));
    }
    let cwd = s(v, "cwd");
    cmd.current_dir(if cwd.is_empty() { root() } else { PathBuf::from(cwd) });
    apply_env(&mut cmd, v);
    #[cfg(windows)]
    if v.get("windowsHide").and_then(Value::as_bool) == Some(true) {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// spawnSync / execFileSync: runs to the end (or the time limit) and gives everything back.
fn exec(v: &Value) -> Value {
    let mut cmd = build_command(v);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return err("ENOENT", format!("spawn {} ENOENT ({e})", s(v, "cmd"))),
    };
    let input = v.get("input").and_then(Value::as_str).unwrap_or("").to_string();
    let mut stdin = child.stdin.take();
    std::thread::spawn(move || {
        if let Some(stdin) = stdin.as_mut() {
            let _ = stdin.write_all(input.as_bytes());
        }
    });
    let mut out = child.stdout.take().unwrap();
    let mut errs = child.stderr.take().unwrap();
    let t_out = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = out.read_to_end(&mut b);
        b
    });
    let t_err = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = errs.read_to_end(&mut b);
        b
    });
    let limit = v.get("timeout").and_then(Value::as_u64).filter(|t| *t > 0).map(Duration::from_millis);
    let start = Instant::now();
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if limit.is_some_and(|l| start.elapsed() > l) {
                    util::kill_tree(child.id());
                    timed_out = true;
                    break child.wait().ok();
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(_) => break None,
        }
    };
    let stdout = t_out.join().unwrap_or_default();
    let stderr = t_err.join().unwrap_or_default();
    json!({ "status": if timed_out { Value::Null } else { json!(status.and_then(|s| s.code())) }, "timedOut": timed_out, "pid": child.id(), "stdout": B64.encode(stdout), "stderr": B64.encode(stderr) })
}

fn pump(mut from: impl Read + Send + 'static, to: Arc<Mutex<Vec<u8>>>, pumps: Arc<std::sync::atomic::AtomicUsize>) {
    pumps.fetch_add(1, Ordering::SeqCst);
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while let Ok(n) = from.read(&mut buf) {
            if n == 0 {
                break;
            }
            to.lock().unwrap().extend_from_slice(&buf[..n]);
        }
        pumps.fetch_sub(1, Ordering::SeqCst);
    });
}

/// spawn: started in the background; the page polls its output and its end.
fn spawn(v: &Value) -> Value {
    let mut cmd = build_command(v);
    let ignore = s(v, "stdio") == "ignore";
    let with_stdin = v.get("stdin").and_then(Value::as_bool) == Some(true);
    cmd.stdin(if with_stdin { Stdio::piped() } else { Stdio::null() });
    if ignore {
        cmd.stdout(Stdio::null()).stderr(Stdio::null());
    } else {
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return err("ENOENT", format!("spawn {} ENOENT ({e})", s(v, "cmd"))),
    };
    let out = Arc::new(Mutex::new(Vec::new()));
    let errs = Arc::new(Mutex::new(Vec::new()));
    let pumps = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    if let Some(o) = child.stdout.take() {
        pump(o, Arc::clone(&out), Arc::clone(&pumps));
    }
    if let Some(e) = child.stderr.take() {
        pump(e, Arc::clone(&errs), Arc::clone(&pumps));
    }
    let stdin = child.stdin.take();
    let pid = child.id();
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    PROCS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, Proc { child, stdin, out, err: errs, pumps, code: None });
    json!({ "id": id, "pid": pid })
}

fn proc_op(v: &Value) -> Value {
    let id = v.get("id").and_then(Value::as_u64).unwrap_or(0);
    let mut procs = PROCS.lock().unwrap();
    let Some(p) = procs.get_or_insert_with(HashMap::new).get_mut(&id) else { return err("ESRCH", format!("no process {id}")) };
    match s(v, "op") {
        "poll" => {
            let drained = p.pumps.load(Ordering::SeqCst) == 0;
            let out = std::mem::take(&mut *p.out.lock().unwrap());
            let errs = std::mem::take(&mut *p.err.lock().unwrap());
            if p.code.is_none() {
                if let Ok(Some(status)) = p.child.try_wait() {
                    p.code = Some(status.code().unwrap_or(-1));
                }
            }
            // Its last output may still be on the way: the end is told once the pipes are drained.
            let exited = p.code.is_some() && drained && out.is_empty() && errs.is_empty();
            json!({ "stdout": B64.encode(out), "stderr": B64.encode(errs), "exited": exited, "code": p.code })
        }
        "write" => {
            let data = s(v, "text").as_bytes().to_vec();
            match p.stdin.as_mut().map(|i| i.write_all(&data).and_then(|_| i.flush())) {
                Some(Ok(())) => json!({}),
                _ => err("EPIPE", "the process's input is closed"),
            }
        }
        "end" => {
            p.stdin = None;
            json!({})
        }
        "kill" => {
            if matches!(p.child.try_wait(), Ok(None)) {
                util::kill_tree(p.child.id());
            }
            json!({})
        }
        other => err("EINVAL", format!("unknown process operation {other}")),
    }
}

/// A plain HTTP/1.1 GET/PUT on 127.0.0.1 (the DevTools endpoints answer no other origin).
fn fetch(v: &Value) -> Value {
    let url = s(v, "url");
    let Some(rest) = url.strip_prefix("http://") else { return err("EINVAL", format!("only http:// is fetched: {url}")) };
    let (authority, path) = rest.split_once('/').map(|(a, p)| (a, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let addr = authority.replace("localhost", "127.0.0.1");
    let method = v.get("method").and_then(Value::as_str).unwrap_or("GET");
    let body = s(v, "body");
    let timeout = Duration::from_millis(v.get("timeout").and_then(Value::as_u64).unwrap_or(10_000));
    let Ok(sock) = addr.parse::<std::net::SocketAddr>() else { return err("EINVAL", format!("bad address {addr}")) };
    let mut stream = match std::net::TcpStream::connect_timeout(&sock, Duration::from_millis(1500)) {
        Ok(s) => s,
        Err(e) => return err("ECONNREFUSED", format!("fetch failed: {e}")),
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let request = format!("{method} {path} HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    if let Err(e) = stream.write_all(request.as_bytes()) {
        return err("ECONNRESET", format!("fetch failed: {e}"));
    }
    // Read until the answer is complete (Content-Length, or the last chunk), not until the server closes:
    // the DevTools server of WebView2 keeps the connection open, and waiting for the read timeout made
    // every /json/list take 10 s.
    let mut raw = Vec::new();
    let mut buf = [0u8; 16 * 1024];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if response_complete(&raw) {
                    break;
                }
            }
            Err(e) => {
                if raw.is_empty() {
                    return err("ETIMEDOUT", format!("fetch failed: {e}"));
                }
                break;
            }
        }
    }
    let text = String::from_utf8_lossy(&raw).into_owned();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status: u16 = head.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let chunked = head.lines().any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:") && l.to_ascii_lowercase().contains("chunked"));
    let body = if chunked { dechunk(body) } else { body.to_string() };
    let content_type = head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("content-type")).map(|(_, v)| v.trim().to_string())).unwrap_or_default();
    json!({ "status": status, "body": body, "contentType": content_type })
}

/// Whether `raw` holds a whole HTTP answer: the head, then Content-Length bytes or the closing chunk.
/// An answer with neither (read to the end) is complete only when the server closes.
fn response_complete(raw: &[u8]) -> bool {
    let Some(end) = raw.windows(4).position(|w| w == b"\r\n\r\n") else { return false };
    let head = String::from_utf8_lossy(&raw[..end]).to_ascii_lowercase();
    let body = &raw[end + 4..];
    if let Some(len) = head.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()) {
        return body.len() >= len;
    }
    if head.lines().any(|l| l.starts_with("transfer-encoding:") && l.contains("chunked")) {
        return body.ends_with(b"0\r\n\r\n");
    }
    false
}

fn dechunk(body: &str) -> String {
    let mut out = String::new();
    let mut rest = body;
    while let Some((size, after)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || after.len() < n {
            break;
        }
        out.push_str(&after[..n]);
        rest = after[n..].trim_start_matches("\r\n");
    }
    out
}

fn zlib(v: &Value) -> Value {
    let data = B64.decode(s(v, "b64")).unwrap_or_default();
    let mut out = Vec::new();
    let r = match s(v, "op") {
        "inflate" => flate2::read::ZlibDecoder::new(&data[..]).read_to_end(&mut out).map(|_| ()),
        "deflate" => {
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(&data).and_then(|_| e.finish()).map(|v| out = v)
        }
        other => return err("EINVAL", format!("unknown zlib operation {other}")),
    };
    match r {
        Ok(()) => json!({ "b64": B64.encode(out) }),
        Err(e) => err("Z_DATA_ERROR", e),
    }
}

/// What the page needs to know at its start: this computer's kind, folders and environment.
pub fn info() -> Value {
    let env: serde_json::Map<String, Value> = std::env::vars().map(|(k, v)| (k, Value::String(v))).collect();
    let platform = if cfg!(windows) { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" };
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    json!({
        "root": root().to_string_lossy(),
        "platform": platform,
        "arch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
        "env": env,
        "tmpdir": std::env::temp_dir().to_string_lossy().trim_end_matches(['\\', '/']),
        "home": home,
        "pid": std::process::id(),
        "version": util::version().unwrap_or_default(),
    })
}

/// Answers one /__host/<what> call.
pub fn handle(what: &str, body: &[u8], events: &Events) -> Value {
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match what {
        "info" => info(),
        "fs" => fs_op(&v),
        "exec" => exec(&v),
        "spawn" => spawn(&v),
        "proc" => proc_op(&v),
        "fetch" => fetch(&v),
        "zlib" => zlib(&v),
        "port" => match s(&v, "op") {
            "open" => json!({ "value": util::port_open(v.get("host").and_then(Value::as_str).unwrap_or("127.0.0.1"), v.get("port").and_then(Value::as_u64).unwrap_or(0) as u16) }),
            _ => match util::any_port() {
                Ok(p) => json!({ "value": p }),
                Err(e) => err("EADDRINUSE", e),
            },
        },
        "serve" => match serve::start(Site::Folder(path_of(&v, "path")), 0, None) {
            Ok(server) => json!({ "url": server.url, "port": server.port }),
            Err(e) => err("EADDRINUSE", e),
        },
        "event" => {
            if let Some(tx) = events.lock().unwrap().as_ref() {
                let _ = tx.send(v);
            }
            json!({})
        }
        other => err("EINVAL", format!("unknown host call {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::response_complete;

    #[test]
    fn answers_end_without_waiting_for_the_server_to_close() {
        assert!(!response_complete(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n"));
        assert!(!response_complete(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nabc"));
        assert!(response_complete(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nabcde"));
        assert!(response_complete(b"HTTP/1.1 200 OK\r\ncontent-length:0\r\n\r\n"));
        assert!(!response_complete(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n"));
        assert!(response_complete(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n"));
        assert!(!response_complete(b"HTTP/1.1 200 OK\r\n\r\nno length: read until the server closes"));
    }
}
