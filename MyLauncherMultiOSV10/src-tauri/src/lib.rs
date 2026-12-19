// Tauri shell for MyLauncher.
//
// The window, its popups and the native dialogs live here. GitHub, builds,
// installers and the update scheduler stay in the Node service this process
// starts (host/desktop.js), the same code the web version serves.
mod printing;

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

// The session file format (core/store.js SESSION_VERSION). Only a session in this format is handed to the page.
const SESSION_VERSION: u64 = 1;
const APP_TITLE: &str = "MyLauncher";

// `service`: Ok(None) while it starts, Ok(Some((port, token))) once it is ready, Err(message) when it failed.
struct Host {
    service: Mutex<Result<Option<(u16, String)>, String>>,
    service_ready: Condvar,
    exiting: AtomicBool,
    child: Mutex<Option<Child>>,
}

#[derive(Serialize)]
struct HostInfo {
    port: u16,
    token: String,
    platform: String,
}

fn platform_name() -> &'static str {
    if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

/// The same folder as core/util.js defaultConfigDir().
fn default_config_dir() -> PathBuf {
    if let Some(over) = std::env::var_os("MLA_USER_DATA") {
        return PathBuf::from(over);
    }
    if cfg!(windows) {
        let base = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home_dir().join("AppData").join("Roaming"));
        base.join("MyLauncher")
    } else if cfg!(target_os = "macos") {
        home_dir().join("Library").join("Application Support").join("MyLauncher")
    } else {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home_dir().join(".config"));
        base.join("mylauncher")
    }
}

/// Removes `.` / `..` and the verbatim `\\?\` prefix (Node cannot start a script from a verbatim path).
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    let text = out.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc}"));
    }
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

fn node_on_path() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    std::env::split_paths(&path).map(|dir| dir.join(name)).find(|p| p.is_file())
}

fn node_binary(root: &Path) -> Result<PathBuf, String> {
    let bundled = if cfg!(windows) { root.join("node.exe") } else { root.join("node") };
    if bundled.is_file() {
        return Ok(bundled);
    }
    node_on_path().ok_or_else(|| "Node.js was not found. Install Node.js, or build MyLauncher so the runtime is bundled.".into())
}

fn project_root(app: &tauri::App) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return Ok(normalize(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")));
    }
    app.path()
        .resource_dir()
        .map(|dir| normalize(&dir.join("app")))
        .map_err(|err| err.to_string())
}

fn start_service(root: &Path, node: &Path, config: &Path) -> Result<(Child, u16, String), String> {
    let script = root.join("host").join("desktop.js");
    if !script.is_file() {
        return Err(format!("The MyLauncher service is missing ({})", script.display()));
    }
    let mut cmd = Command::new(node);
    cmd.arg(&script)
        .arg("--config")
        .arg(config)
        .current_dir(root)
        .env("MLA_HOST", "tauri")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|err| format!("Could not start Node.js: {err}"))?;
    let errors = Arc::new(Mutex::new(Vec::<String>::new()));
    let mut err_done = None;
    if let Some(stderr) = child.stderr.take() {
        let errors = Arc::clone(&errors);
        err_done = Some(std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                eprint!("[service] {line}");
                if let Ok(mut tail) = errors.lock() {
                    tail.push(line.trim_end().to_string());
                    if tail.len() > 12 {
                        tail.remove(0);
                    }
                }
                line.clear();
            }
        }));
    }
    let stdout = child.stdout.take().ok_or("The MyLauncher service has no stdout")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => {
                    let _ = tx.send(Err("The MyLauncher service stopped before it was ready".to_string()));
                    break;
                }
                Ok(_) => {
                    if let Some(rest) = line.trim().strip_prefix("MLA_READY ") {
                        let _ = tx.send(Ok(rest.to_string()));
                        break;
                    }
                }
                Err(err) => {
                    let _ = tx.send(Err(err.to_string()));
                    break;
                }
            }
        }
        // Keep draining stdout so the service never blocks on a full pipe.
        let mut sink = String::new();
        while reader.read_line(&mut sink).unwrap_or(0) > 0 {
            sink.clear();
        }
    });
    let ready = rx.recv_timeout(Duration::from_secs(30)).map_err(|_| {
        let _ = child.kill();
        "The MyLauncher service did not start in time".to_string()
    })?;
    let ready = ready.map_err(|msg| {
        let _ = child.wait();
        if let Some(done) = err_done {
            let _ = done.join();
        }
        let tail = errors.lock().map(|t| t.join("\n")).unwrap_or_default();
        if tail.is_empty() { msg } else { format!("{msg}\n\n{tail}") }
    })?;
    let value: Value = serde_json::from_str(&ready).map_err(|err| format!("Bad ready message: {err}"))?;
    let port = value.get("port").and_then(|v| v.as_u64()).ok_or("The service did not report a port")? as u16;
    let token = value.get("token").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if token.is_empty() {
        let _ = child.kill();
        return Err("The service did not report a token".into());
    }
    Ok((child, port, token))
}

fn read_session(config: &Path) -> Value {
    fs::read_to_string(config.join("session.json"))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

fn theme_color(session: &Value) -> (u8, u8, u8) {
    let hex = session.get("themeBg").and_then(|v| v.as_str()).unwrap_or("#12161c");
    let hex = hex.trim().trim_start_matches('#');
    u32::from_str_radix(hex, 16)
        .ok()
        .filter(|_| hex.len() == 6)
        .map(|n| (((n >> 16) & 0xff) as u8, ((n >> 8) & 0xff) as u8, (n & 0xff) as u8))
        .unwrap_or((0x12, 0x16, 0x1c))
}

fn kill_host(app: &tauri::AppHandle) {
    let Some(host) = app.try_state::<Host>() else { return };
    host.exiting.store(true, Ordering::SeqCst);
    let child = host.child.lock().ok().and_then(|mut slot| slot.take());
    drop(host);
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// The renderer asks for the service's address; this waits (off the main thread) until the service is up.
#[tauri::command]
async fn host_info(app: tauri::AppHandle) -> Result<HostInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let host = app.state::<Host>();
        let mut service = host.service.lock().map_err(|e| e.to_string())?;
        loop {
            match &*service {
                Ok(Some((port, token))) => {
                    return Ok(HostInfo { port: *port, token: token.clone(), platform: platform_name().to_string() });
                }
                Err(msg) => return Err(msg.clone()),
                Ok(None) => service = host.service_ready.wait(service).map_err(|e| e.to_string())?,
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn boot(app: &mut tauri::App) -> Result<(), String> {
    let root = project_root(app)?;
    let node = node_binary(&root)?;
    let config = default_config_dir();
    let _ = fs::create_dir_all(&config);
    let session = read_session(&config);
    // The saved session goes to the page with the window, so the first frame has the saved theme and language.
    let handed = if session.get("sessionVersion").and_then(|v| v.as_u64()).unwrap_or(0) >= SESSION_VERSION {
        serde_json::to_string(&session).ok().filter(|text| text.len() <= 1024 * 1024).unwrap_or_else(|| "null".into())
    } else {
        "null".into()
    };
    let script = format!("window.__MLA_HOST__={{platform:\"{platform}\"}};window.__MLA_SESSION__={handed};", platform = platform_name());
    app.manage(Host {
        service: Mutex::new(Ok(None)),
        service_ready: Condvar::new(),
        exiting: AtomicBool::new(false),
        child: Mutex::new(None),
    });
    {
        let handle = app.handle().clone();
        let (root, node, config) = (root.clone(), node.clone(), config.clone());
        std::thread::spawn(move || {
            let result = start_service(&root, &node, &config);
            let host = handle.state::<Host>();
            match result {
                Ok((mut child, port, token)) => {
                    if host.exiting.load(Ordering::SeqCst) {
                        let _ = child.kill();
                        let _ = child.wait();
                        return;
                    }
                    if cfg!(debug_assertions) {
                        eprintln!("[mylauncher] service http://127.0.0.1:{port}");
                    }
                    if let Ok(mut slot) = host.child.lock() {
                        *slot = Some(child);
                    }
                    if let Ok(mut service) = host.service.lock() {
                        *service = Ok(Some((port, token)));
                    }
                    host.service_ready.notify_all();
                }
                Err(msg) => {
                    if let Ok(mut service) = host.service.lock() {
                        *service = Err(msg.clone());
                    }
                    host.service_ready.notify_all();
                    let _ = handle.dialog().message(&msg).title(APP_TITLE).blocking_show();
                    handle.exit(1);
                }
            }
        });
    }

    let (r, g, b) = theme_color(&session);
    let bounds = session.get("windowBounds").cloned().unwrap_or(Value::Null);
    let width = bounds.get("width").and_then(|v| v.as_f64()).unwrap_or(1360.0).max(900.0);
    let height = bounds.get("height").and_then(|v| v.as_f64()).unwrap_or(820.0).max(600.0);
    let maximized = bounds.get("maximized").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(APP_TITLE)
        .inner_size(width, height)
        .min_inner_size(900.0, 600.0)
        .decorations(false)
        .shadow(true)
        .resizable(true)
        .visible(false)
        .initialization_script(&script)
        .background_color(tauri::window::Color(r, g, b, 255));
    if let (Some(x), Some(y)) = (bounds.get("x").and_then(|v| v.as_f64()), bounds.get("y").and_then(|v| v.as_f64())) {
        builder = builder.position(x, y);
    } else {
        builder = builder.center();
    }
    let win = builder.build().map_err(|err| err.to_string())?;
    if let Some(icon) = app.default_window_icon() {
        let _ = win.set_icon(icon.clone());
    }
    if maximized {
        let _ = win.maximize();
    }
    let _ = win.show();
    Ok(())
}

// ── Closing ────────────────────────────────────────────────
// The shell decides about closing the main window, not a listener in the page: a page that was reloaded
// (npm start reloads it on every change) or that hangs must never keep the app from closing.
//   close requested → the page is told (app:close-requested); it answers close_ack at once ("I'm on it":
//   saving the window place, asking about a running job) and later confirm_close. No answer within
//   4 s → the shell closes by itself. confirm_close destroys every window and ends the app.
static CLOSE_SEQ: AtomicU64 = AtomicU64::new(0);
static CLOSE_ACKED: AtomicU64 = AtomicU64::new(0);

fn close_everything(app: &tauri::AppHandle) {
    for (name, win) in app.webview_windows() {
        if name != "main" {
            let _ = win.destroy();
        }
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.destroy();
    }
    kill_host(app);
    app.exit(0);
}

#[tauri::command]
fn close_ack() {
    CLOSE_ACKED.store(CLOSE_SEQ.load(Ordering::SeqCst), Ordering::SeqCst);
}

#[tauri::command]
fn confirm_close(app: tauri::AppHandle) {
    close_everything(&app);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![host_info, close_ack, confirm_close, printing::print_list, printing::print_page, printing::print_pdf])
        .setup(|app| {
            if let Err(err) = boot(app) {
                let _ = app.dialog().message(&err).title(APP_TITLE).blocking_show();
                return Err(Box::new(std::io::Error::new(std::io::ErrorKind::Other, err)));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MyLauncher")
        .run(|app, event| match event {
            RunEvent::Exit => kill_host(app),
            RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == "main" => {
                api.prevent_close();
                let seq = CLOSE_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
                let _ = app.emit_to("main", "app:close-requested", seq);
                let handle = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(4));
                    // Still the latest request and the page never answered: close anyway.
                    if CLOSE_SEQ.load(Ordering::SeqCst) == seq && CLOSE_ACKED.load(Ordering::SeqCst) < seq {
                        close_everything(&handle);
                    }
                });
            }
            RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == "main" => {
                // Every popup (settings, about, log…) goes with the main window.
                for (name, win) in app.webview_windows() {
                    if name != "main" {
                        let _ = win.destroy();
                    }
                }
                kill_host(app);
                app.exit(0);
            }
            _ => {}
        });
}
