// ── The local engine (engine/mymeshmaker), started with the app ─────
//
// The steps are those of the launcher crate (src-tauri/launcher), which the web
// version's `cargo xtask engine` uses too:
//   1. uv (one binary) is downloaded into <engine>/bin once;
//   2. `uv venv` makes <engine>/venv with uv's own Python 3.11;
//   3. `python -m mymeshmaker --port <free port> --parent-pid <ours>` runs the engine.
//      It installs PyTorch, the models and their weights by itself on the
//      first run and serves its state and log over HTTP; the page polls it.
//
// What happens before the engine answers (downloading uv, creating the
// environment) and anything the interpreter writes to stderr goes to the
// page as `engine-log` events; `engine-state` says starting / running (with
// the URL) / failed / stopped. Exit code 75 means "restart me" (after
// /api/reinstall). The engine watches our process and exits with it, so it
// never outlives the app, even when the app is killed.
use mymeshmaker_launcher::{command, engine_home, ensure_uv, ensure_venv, quiet, remove_parts, Log, DEFAULT_PORT, LISTENING, REMOVED, RESTART_EXIT_CODE};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};


#[derive(Default)]
pub struct EngineState {
  inner: Mutex<Inner>,
  generation: AtomicU64,
}

#[derive(Default)]
struct Inner {
  child: Option<Child>,
  url: String,
  state: String,
  message: String,
}

fn engine(app: &AppHandle) -> tauri::State<'_, EngineState> {
  app.state::<EngineState>()
}

/// The engine's Python package: bundled as a resource in an installed app,
/// next to src-tauri in a development build.
fn engine_source(app: &AppHandle) -> PathBuf {
  if let Ok(res) = app.path().resource_dir() {
    let dir = res.join("engine");
    if dir.join("mymeshmaker").join("__init__.py").is_file() {
      return dir;
    }
  }
  PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("engine")
}

fn log(app: &AppHandle, level: &str, msg: impl Into<String>) {
  let _ = app.emit("engine-log", json!({ "level": level, "msg": msg.into() }));
}

fn set_state(app: &AppHandle, state: &str, url: &str, message: &str) {
  {
    let st = engine(app);
    let mut inner = st.inner.lock().unwrap();
    inner.state = state.to_string();
    inner.url = url.to_string();
    inner.message = message.to_string();
  }
  let _ = app.emit("engine-state", json!({ "state": state, "url": url, "message": message }));
}

fn free_port() -> u16 {
  std::net::TcpListener::bind(("127.0.0.1", 0)).ok().and_then(|l| l.local_addr().ok()).map(|a| a.port()).unwrap_or(DEFAULT_PORT)
}

fn pump<R: Read + Send + 'static>(app: AppHandle, stream: R, level: &'static str, gen: u64, on_listen: Option<std::sync::mpsc::Sender<u16>>) {
  std::thread::spawn(move || {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    let mut listening = false;
    loop {
      buf.clear();
      match reader.read_until(b'\n', &mut buf) {
        Ok(0) | Err(_) => break,
        Ok(_) => {}
      }
      let line = String::from_utf8_lossy(&buf).trim_end().to_string();
      if line.is_empty() || engine(&app).generation.load(Ordering::SeqCst) != gen {
        continue;
      }
      if let Some(rest) = line.strip_prefix(LISTENING) {
        listening = true;
        if let (Some(tx), Ok(port)) = (&on_listen, rest.trim().parse::<u16>()) {
          let _ = tx.send(port);
        }
        continue;
      }
      // Once it answers, the engine's own log comes over HTTP; its stdout
      // only repeats it. stderr is always passed on (interpreter errors).
      if level == "info" && listening {
        continue;
      }
      log(&app, level, line);
    }
  });
}

fn run(app: AppHandle, gen: u64) {
  let current = |app: &AppHandle| engine(app).generation.load(Ordering::SeqCst) == gen;
  let home = engine_home();
  set_state(&app, "starting", "", "");
  log(&app, "info", format!("Engine folder: {}", home.display()));
  let say: Log = &|level, msg| log(&app, level, msg);
  let prepared = std::fs::create_dir_all(&home)
    .map_err(|e| format!("{e}: {}", home.display()))
    .and_then(|_| ensure_uv(say, &home))
    .and_then(|uv| ensure_venv(say, &home, &uv).map(|py| (uv, py)));
  let (uv, py) = match prepared {
    Ok(v) => v,
    Err(e) => {
      log(&app, "error", format!("The engine could not be prepared: {e}"));
      set_state(&app, "failed", "", &e);
      return;
    }
  };
  let src = engine_source(&app);
  loop {
    if !current(&app) {
      return;
    }
    let port = free_port();
    let mut cmd = command(&py, &uv, &home, &src, None, port);
    quiet(&mut cmd).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
      Ok(c) => c,
      Err(e) => {
        log(&app, "error", format!("The engine could not start: {e}"));
        set_state(&app, "failed", "", &e.to_string());
        return;
      }
    };
    log(&app, "info", format!("Engine process {} on port {port}", child.id()));
    let (tx, rx) = std::sync::mpsc::channel();
    if let Some(out) = child.stdout.take() {
      pump(app.clone(), out, "info", gen, Some(tx));
    }
    if let Some(err) = child.stderr.take() {
      pump(app.clone(), err, "warn", gen, None);
    }
    engine(&app).inner.lock().unwrap().child = Some(child);

    // Running once it says where it listens.
    let waiter = app.clone();
    std::thread::spawn(move || {
      if let Ok(p) = rx.recv_timeout(Duration::from_secs(120)) {
        if engine(&waiter).generation.load(Ordering::SeqCst) == gen {
          set_state(&waiter, "running", &format!("http://127.0.0.1:{p}"), "");
        }
      }
    });

    // Wait for it to end, without holding the lock (restart/stop take it).
    let code = loop {
      std::thread::sleep(Duration::from_millis(300));
      let st = engine(&app);
      let mut inner = st.inner.lock().unwrap();
      let Some(child) = inner.child.as_mut() else { break None };
      match child.try_wait() {
        Ok(Some(status)) => {
          inner.child = None;
          break Some(status.code().unwrap_or(-1));
        }
        Ok(None) => {}
        Err(_) => {
          inner.child = None;
          break Some(-1);
        }
      }
    };
    if !current(&app) {
      return;
    }
    match code {
      Some(RESTART_EXIT_CODE) => {
        log(&app, "info", "Restarting the engine …");
        set_state(&app, "starting", "", "");
        continue;
      }
      Some(c) => {
        let msg = format!("The engine stopped (exit code {c}).");
        log(&app, "error", msg.clone());
        set_state(&app, "failed", "", &msg);
        return;
      }
      None => {
        set_state(&app, "stopped", "", "");
        return;
      }
    }
  }
}

/// With the program: starts the engine unless the user removed it.
pub fn start_if_wanted(app: &AppHandle) {
  if engine_home().join(REMOVED).exists() {
    set_state(app, "removed", "", "");
  } else {
    start(app);
  }
}

/// Starts (or restarts) the engine in the background.
pub fn start(app: &AppHandle) {
  stop(app);
  let gen = engine(app).generation.fetch_add(1, Ordering::SeqCst) + 1;
  let handle = app.clone();
  std::thread::spawn(move || run(handle, gen));
}

/// Stops the engine.
pub fn stop(app: &AppHandle) {
  engine(app).generation.fetch_add(1, Ordering::SeqCst);
  let child = engine(app).inner.lock().unwrap().child.take();
  if let Some(mut child) = child {
    let _ = child.kill();
    let _ = child.wait();
  }
}

#[tauri::command]
pub fn engine_status(app: AppHandle) -> Value {
  let st = engine(&app);
  let inner = st.inner.lock().unwrap();
  json!({ "state": inner.state, "url": inner.url, "message": inner.message, "home": engine_home().to_string_lossy() })
}

#[tauri::command]
pub fn engine_url(app: AppHandle) -> String {
  engine(&app).inner.lock().unwrap().url.clone()
}

#[tauri::command]
pub async fn engine_restart(app: AppHandle) -> bool {
  log(&app, "info", "Restarting the engine at the user's request …");
  let _ = std::fs::remove_file(engine_home().join(REMOVED));
  tauri::async_runtime::spawn_blocking(move || start(&app)).await.is_ok()
}

#[tauri::command]
pub async fn engine_stop(app: AppHandle) -> bool {
  tauri::async_runtime::spawn_blocking(move || {
    stop(&app);
    set_state(&app, "stopped", "", "");
  })
  .await
  .is_ok()
}

/// Settings → Components: the whole engine with every model in its folder.
/// The Hugging Face cache, shared with other programs, is left alone.
#[tauri::command]
pub async fn engine_remove(app: AppHandle) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    stop(&app);
    log(&app, "warn", "Removing the engine at the user's request …");
    set_state(&app, "removing", "", "");
    let home = engine_home();
    // A process that has just ended may still hold a file for a moment.
    let mut done = remove_parts(&home);
    for _ in 0..10 {
      if done.is_ok() {
        break;
      }
      std::thread::sleep(Duration::from_millis(500));
      done = remove_parts(&home);
    }
    match &done {
      Ok(()) => {
        let _ = std::fs::write(home.join(REMOVED), "Removed in the settings. It is installed again when it is needed.\n");
        log(&app, "info", "The engine was removed.");
        set_state(&app, "removed", "", "");
      }
      Err(e) => {
        log(&app, "error", format!("The engine could not be removed: {e}"));
        set_state(&app, "failed", "", e);
      }
    }
    done
  })
  .await
  .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn engine_folder() -> String {
  let home = engine_home();
  let _ = std::fs::create_dir_all(&home);
  home.to_string_lossy().to_string()
}

// ── Stability AI's paid API (only when the user chose it) ─
pub const STABILITY_ENDPOINT: &str = "https://api.stability.ai/v2beta/3d/stable-fast-3d";

/// A multipart/form-data body: the image and the text fields.
pub fn multipart(boundary: &str, file_name: &str, image: &[u8], fields: &[(String, String)]) -> Vec<u8> {
  let mut body = Vec::with_capacity(image.len() + 1024);
  for (k, v) in fields {
    let _ = write!(body, "--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n");
  }
  let safe: String = file_name.chars().filter(|c| *c != '"' && *c != '\r' && *c != '\n').collect();
  let _ = write!(body, "--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{safe}\"\r\nContent-Type: application/octet-stream\r\n\r\n");
  body.extend_from_slice(image);
  let _ = write!(body, "\r\n--{boundary}--\r\n");
  body
}

pub fn stability_convert(key: &str, name: &str, fields: &[(String, String)], image: &[u8]) -> Result<Vec<u8>, String> {
  if key.trim().is_empty() {
    return Err("No Stability AI API key".into());
  }
  let boundary = format!("----mymeshmaker{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
  let body = multipart(&boundary, name, image, fields);
  let resp = ureq::post(STABILITY_ENDPOINT)
    .timeout(Duration::from_secs(300))
    .set("Authorization", &format!("Bearer {}", key.trim()))
    .set("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
    .send_bytes(&body);
  match resp {
    Ok(r) => {
      let mut out = Vec::new();
      r.into_reader().read_to_end(&mut out).map_err(|e| e.to_string())?;
      Ok(out)
    }
    Err(ureq::Error::Status(code, r)) => Err(format!("Stability AI API: HTTP {code} {}", r.into_string().unwrap_or_default())),
    Err(e) => Err(format!("Stability AI API: {e}")),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn multipart_body_has_fields_and_file() {
    let body = multipart("XYZ", "chair.png", b"PNGDATA", &[("remesh".into(), "none".into())]);
    let text = String::from_utf8_lossy(&body);
    assert!(text.contains("name=\"remesh\"\r\n\r\nnone\r\n"));
    assert!(text.contains("name=\"image\"; filename=\"chair.png\""));
    assert!(text.contains("PNGDATA"));
    assert!(text.ends_with("--XYZ--\r\n"));
  }
}
