//! MyNetMeetingClient's program. The page (src/) draws everything and runs the media (WebRTC); this
//! side does the rest: the connection to the meeting server (net.rs: TLS with the server's certificate
//! pinned, WebSocket, reconnecting), chat files, recordings and the app's data on disk (files.rs),
//! remote control input (input.rs) and LAN discovery. What only a computer has (the frameless window, the
//! tray, windows of their own, printing) is in desktop.rs; mobile.rs is the program on a phone or tablet.

#[cfg(desktop)]
mod desktop;
mod files;
#[cfg(desktop)]
mod helpwin;
mod input;
#[cfg(mobile)]
mod mobile;
mod net;
#[cfg(desktop)]
mod printing;
mod wait;
#[cfg(desktop)]
mod winstate;

#[cfg(desktop)]
pub use desktop::run;
#[cfg(mobile)]
pub use mobile::run;

use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

/// What both the computers' and the phones' program keep while running.
#[derive(Default)]
struct AppState {
    language: Mutex<String>,
    link: Mutex<Option<net::Link>>,
}

fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

// ───────── the meeting server

/// Connects to a meeting server (closing any earlier connection). Its messages come as `meet-event`.
#[tauri::command]
fn meet_connect(app: AppHandle, address: String, fingerprint: Option<String>) -> Result<Value, String> {
    let addr = net::parse_address(&address).ok_or("net.badAddress")?;
    let s = state(&app);
    if let Some(old) = s.link.lock().unwrap().take() {
        old.stop.store(true, Ordering::Relaxed);
        let _ = old.tx.send(net::Out::Close);
    }
    let handle = app.clone();
    let emit: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |text: String| {
        let _ = handle.emit_to("main", "meet-event", text);
    });
    let link = net::connect(addr.clone(), fingerprint.unwrap_or_default(), emit);
    *s.link.lock().unwrap() = Some(link);
    Ok(json!({ "host": addr.host, "port": addr.port, "tls": addr.tls }))
}

#[tauri::command]
fn meet_send(app: AppHandle, text: String) -> Result<(), String> {
    let s = state(&app);
    let guard = s.link.lock().unwrap();
    let link = guard.as_ref().ok_or("net.notConnected")?;
    link.tx.send(net::Out::Text(text)).map_err(|_| "net.notConnected".to_string())
}

#[tauri::command]
fn meet_close(app: AppHandle) {
    if let Some(old) = state(&app).link.lock().unwrap().take() {
        old.stop.store(true, Ordering::Relaxed);
        let _ = old.tx.send(net::Out::Close);
    }
}

fn link_target(app: &AppHandle) -> Result<(net::Address, String), String> {
    let s = state(app);
    let guard = s.link.lock().unwrap();
    let link = guard.as_ref().ok_or("net.notConnected")?;
    let fp = link.fingerprint.lock().unwrap().clone();
    Ok((link.address.clone(), fp))
}

fn progress_emitter(app: &AppHandle, xfer: String) -> impl Fn(u64, u64) {
    let app = app.clone();
    move |done, total| {
        let _ = app.emit_to("main", "meet-transfer", json!({ "id": xfer, "done": done, "total": total }));
    }
}

/// Sends a file from disk to the meeting's chat (the server keeps it while the meeting lasts).
#[tauri::command]
async fn meet_upload(app: AppHandle, path: String, token: String, xfer: String, channel: Option<u64>) -> Result<Value, String> {
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let file = std::fs::File::open(&path).map_err(|_| "files.readFailed".to_string())?;
        let total = file.metadata().map(|m| m.len()).unwrap_or(0);
        let name = std::path::Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
        net::upload(&addr, &fp, &token, channel.unwrap_or(0), &name, std::io::BufReader::new(file), total, &progress_emitter(&app, xfer))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The same for bytes the page has (a pasted picture, a whiteboard, a file dropped on the page).
/// Body: the bytes; headers: x-name, x-token, x-xfer, x-channel.
#[tauri::command]
async fn meet_upload_bytes(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Value, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("files.noBytes".into()) };
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let (name, token, xfer) = (head("x-name"), head("x-token"), head("x-xfer"));
    let channel = head("x-channel").parse().unwrap_or(0);
    let name = percent_decode(&name);
    let bytes = bytes.clone();
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let total = bytes.len() as u64;
        net::upload(&addr, &fp, &token, channel, &name, std::io::Cursor::new(bytes), total, &progress_emitter(&app, xfer))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Fetches a chat file into the downloads folder (Downloads/MyNetMeetingClient); returns its path.
#[tauri::command]
async fn meet_download(app: AppHandle, id: String, name: String, token: String, xfer: String) -> Result<String, String> {
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = files::downloads_dir();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = files::unique(&dir, &files::safe_name(&name));
        let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
        let result = net::download(&addr, &fp, &token, &id, &mut file, &progress_emitter(&app, xfer));
        if let Err(e) = result {
            drop(file);
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A chat picture's bytes, for its preview in the chat (at most 16 MB; bigger ones are only downloaded).
#[tauri::command]
async fn meet_file_bytes(app: AppHandle, id: String, token: String) -> Result<tauri::ipc::Response, String> {
    let (addr, fp) = link_target(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mut out = Limited { buf: Vec::new(), max: 16 << 20 };
        net::download(&addr, &fp, &token, &id, &mut out, &|_, _| {})?;
        Ok::<Vec<u8>, String>(out.buf)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Bytes in memory, up to a limit.
struct Limited {
    buf: Vec<u8>,
    max: usize,
}

impl std::io::Write for Limited {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        if self.buf.len() + b.len() > self.max {
            return Err(std::io::Error::other("files.tooBig"));
        }
        self.buf.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A clip made on the page. Body: the film; headers: x-title, x-token, x-xfer.
#[tauri::command]
async fn meet_clip_upload(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Value, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("files.noBytes".into()) };
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let (title, token, xfer) = (percent_decode(&head("x-title")), head("x-token"), head("x-xfer"));
    let bytes = bytes.clone();
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let total = bytes.len() as u64;
        net::upload_clip(&addr, &fp, &token, &title, std::io::Cursor::new(bytes), total, &progress_emitter(&app, xfer))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A clip (or its picture) for the page to play: at most 4 GB, which is the most a server takes.
#[tauri::command]
async fn meet_clip_bytes(app: AppHandle, id: String, poster: bool, token: String, xfer: String) -> Result<tauri::ipc::Response, String> {
    let (addr, fp) = link_target(&app)?;
    let id: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mut out = Limited { buf: Vec::new(), max: if poster { 1 << 20 } else { u32::MAX as usize } };
        net::fetch(&addr, &fp, &format!("/clips/{id}{}?token={token}", if poster { ".jpg" } else { "" }), &mut out, &progress_emitter(&app, xfer))?;
        Ok::<Vec<u8>, String>(out.buf)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// One piece of a cloud recording or a live stream to the meeting server.
#[tauri::command]
async fn meet_media_piece(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("files.noBytes".into()) };
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let (sid, token) = (head("x-sid"), head("x-token"));
    let bytes = bytes.clone();
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || net::post_media(&addr, &fp, &token, &sid, &bytes)).await.map_err(|e| e.to_string())?
}

/// A cloud recording (or its text) or a clip from the meeting server into the downloads folder.
#[tauri::command]
async fn meet_fetch(app: AppHandle, path: String, name: String, xfer: String) -> Result<String, String> {
    if !path.starts_with("/recordings/") && !path.starts_with("/clips/") {
        return Err("files.forbidden".into());
    }
    let (addr, fp) = link_target(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = files::downloads_dir();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let target = files::unique(&dir, &files::safe_name(&name));
        let mut file = std::fs::File::create(&target).map_err(|e| e.to_string())?;
        let result = net::fetch(&addr, &fp, &path, &mut file, &progress_emitter(&app, xfer));
        if let Err(e) = result {
            drop(file);
            let _ = std::fs::remove_file(&target);
            return Err(e);
        }
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Meeting servers on the local networks (UDP broadcast).
#[tauri::command]
async fn discover_servers() -> Vec<Value> {
    tauri::async_runtime::spawn_blocking(|| net::discover(std::time::Duration::from_millis(900))).await.unwrap_or_default()
}

// ───────── recordings, files and data

#[tauri::command]
fn record_begin(title: String, ext: String, offset: i64, folder: Option<String>) -> Result<Value, String> {
    files::record_begin(&title, &ext, offset, folder)
}

/// A piece of a recording. Body: the bytes; header x-id: the recording.
#[tauri::command]
fn record_chunk(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("record.noBytes".into()) };
    let id = request.headers().get("x-id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("record.unknown")?;
    files::record_chunk(id, bytes)
}

#[tauri::command]
fn record_end(id: u64) -> Result<Value, String> {
    files::record_end(id)
}

#[tauri::command]
fn write_beside(folder: String, name: String, text: String) -> Result<String, String> {
    files::write_beside(&folder, &name, &text)
}

#[tauri::command]
fn list_recordings() -> Value {
    files::list_recordings()
}

#[tauri::command]
fn delete_recording(path: String) -> Result<(), String> {
    files::delete_recording(&path)
}

#[tauri::command]
fn rename_recording(path: String, name: String) -> Result<String, String> {
    files::rename_recording(&path, &name)
}

#[tauri::command]
fn open_path(path: String, reveal: Option<bool>) -> Result<(), String> {
    files::open_path(&path, reveal.unwrap_or(false))
}

#[tauri::command]
fn folders() -> Value {
    json!({ "recordings": files::recordings_dir(), "downloads": files::downloads_dir(), "config": files::config_dir() })
}

#[tauri::command]
fn data_all() -> Value {
    files::data_all()
}

#[tauri::command]
fn data_set(key: String, value: Value) -> Result<(), String> {
    files::data_set(&key, value)
}

/// Asks where to save (a phone has no such window: the downloads folder). None: cancelled.
fn save_place(app: &AppHandle, name: &str) -> Result<Option<std::path::PathBuf>, String> {
    if cfg!(mobile) {
        let dir = files::downloads_dir();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        return Ok(Some(files::unique(&dir, &files::safe_name(name))));
    }
    use tauri_plugin_dialog::DialogExt;
    let ext = name.rsplit('.').next().unwrap_or("txt").to_string();
    let picked = app.dialog().file().set_file_name(name).add_filter(ext.to_uppercase(), &[ext.as_str()]).blocking_save_file();
    Ok(picked.and_then(|p| p.into_path().ok()))
}

/// Saves text through the system's save dialog. Returns the path, or null when cancelled.
#[tauri::command]
async fn save_text_file(app: AppHandle, text: String, name: String) -> Result<Option<String>, String> {
    let Some(path) = save_place(&app, &name)? else { return Ok(None) };
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Saves bytes (a whiteboard picture) through the save dialog. Body: the bytes; header x-name.
#[tauri::command]
async fn save_bytes_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("files.noBytes".into()) };
    let name = percent_decode(request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("file.png"));
    let bytes = bytes.clone();
    let Some(path) = save_place(&app, &name)? else { return Ok(None) };
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// A calendar file (.ics) of a scheduled meeting, through the save dialog.
#[tauri::command]
async fn save_ics(app: AppHandle, meeting: Value) -> Result<Option<String>, String> {
    let name = format!("{}.ics", files::safe_name(meeting.get("title").and_then(|t| t.as_str()).unwrap_or("meeting")));
    save_text_file(app, files::ics(&meeting), name).await
}

#[tauri::command]
fn ics_text(meeting: Value) -> String {
    files::ics(&meeting)
}

// ───────── remote control

#[tauri::command]
fn rc_supported() -> bool {
    input::supported()
}

#[tauri::command]
fn rc_play(ev: Value) -> Result<(), String> {
    input::play(&ev)
}

/// Before control is given: the system's own permission, where it has one (it may ask the user).
#[tauri::command(async)]
fn rc_prepare() -> Result<(), String> {
    input::prepare()
}

/// The control ended: nothing stays pressed.
#[tauri::command(async)]
fn rc_release() {
    input::release()
}

/// The next, previous, first or last slide of the program behind this one.
#[tauri::command(async)]
fn slides_key(key: String) -> Result<(), String> {
    input::slide(&key)
}

// ───────── outside, and what is built in

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Err("only web addresses can be opened".into());
    }
    open_outside(&app, &url)
}

#[cfg(mobile)]
fn open_outside(app: &AppHandle, url: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn open_outside(_app: &AppHandle, url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]).creation_flags(0x0800_0000);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// The meeting's connection is closed before the program ends.
fn close_link(app: &AppHandle) {
    if let Some(old) = state(app).link.lock().unwrap().take() {
        old.stop.store(true, Ordering::Relaxed);
        let _ = old.tx.send(net::Out::Close);
    }
}

fn date_of(unix: u64) -> String {
    let days = (unix / 86_400) as i64 + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn build_info() -> String {
    let unix: u64 = env!("BUILD_UNIX_TIME").parse().unwrap_or(0);
    let info = json!({ "version": env!("CARGO_PKG_VERSION"), "date": date_of(unix), "commit": env!("BUILD_COMMIT"), "os": std::env::consts::OS });
    format!("globalThis.__MYMEET_BUILD__ = {info};")
}

#[cfg(test)]
mod tests {
    #[test]
    fn percent_decoding_and_dates() {
        assert_eq!(super::percent_decode("%ED%9A%8C%EC%9D%98.png"), "회의.png");
        assert_eq!(super::percent_decode("a%2"), "a%2");
        assert_eq!(super::date_of(1_796_860_800), "2026-12-10");
    }
}
