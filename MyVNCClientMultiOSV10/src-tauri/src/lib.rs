//! MyVNCClient desktop app: the viewer engine (myvncclient-core) behind the window (src/).
//!
//! Sessions live here; the page draws them. Each session's events reach the page as "vnc-event"
//! ({ session, type, … }); the screen's changed parts are fetched by the page with `vnc_frame`
//! as raw bytes (never JSON), so a full screen costs one copy. Passwords and server identities
//! are asked through "vnc-prompt" and answered with `answer_prompt`.

use myvncclient_core::addressbook::{self, AddressBook, Entry};
use myvncclient_core::files::Job;
use myvncclient_core::knownhosts::{Check, KnownHosts};
use myvncclient_core::listen::Listener;
use myvncclient_core::options::{parse_address, Options, DEFAULT_LISTEN_PORT, DEFAULT_PORT};
use myvncclient_core::session::{Event, Host, Session};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

mod helpwin;
mod printing;

struct AppState {
    sessions: Mutex<HashMap<u32, Arc<Session>>>,
    /// Session → address book entry (for its picture and the "last connected" time).
    entries: Mutex<HashMap<u32, String>>,
    next: AtomicU32,
    host: Arc<TauriHost>,
    book: AddressBook,
    known: Arc<KnownHosts>,
    listener: Mutex<Option<Listener>>,
    listen_options: Mutex<Options>,
    /// connection addresses or files given on the command line, opened when the page is ready.
    pending_open: Mutex<Vec<String>>,
}

fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

/// The page's side of the sessions' questions.
struct TauriHost {
    app: Mutex<Option<AppHandle>>,
    prompts: Mutex<HashMap<u32, Sender<Value>>>,
    next_prompt: AtomicU32,
}

impl TauriHost {
    fn emit(&self, event: &str, payload: Value) {
        if let Some(app) = self.app.lock().unwrap().as_ref() {
            let _ = app.emit(event, payload);
        }
    }

    /// Asks the page and waits (up to ten minutes) for the answer.
    fn ask(&self, mut question: Value) -> Option<Value> {
        let id = self.next_prompt.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = channel();
        self.prompts.lock().unwrap().insert(id, tx);
        question["prompt"] = json!(id);
        self.emit("vnc-prompt", question);
        let answer = rx.recv_timeout(Duration::from_secs(600)).ok();
        self.prompts.lock().unwrap().remove(&id);
        answer.filter(|a| !a.is_null())
    }
}

impl Host for TauriHost {
    fn event(&self, session: u32, event: Event) {
        let closing = matches!(event, Event::Closed { .. });
        let connected = matches!(event, Event::Connected { .. });
        let mut payload = serde_json::to_value(&event).unwrap_or(Value::Null);
        payload["session"] = json!(session);
        self.emit("vnc-event", payload);
        let Some(app) = self.app.lock().unwrap().clone() else { return };
        if connected {
            let st = state(&app);
            let entry = st.entries.lock().unwrap().get(&session).cloned();
            if let Some(entry) = entry {
                st.book.connected(&entry, None);
            }
        }
        if closing {
            let st = state(&app);
            let session_obj = st.sessions.lock().unwrap().get(&session).cloned();
            if let Some(s) = session_obj {
                keep_thumbnail(&st, session, &s);
            }
        }
    }

    fn credentials(&self, session: u32, need_user: bool) -> Option<(String, String)> {
        let a = self.ask(json!({ "kind": "credentials", "session": session, "needUser": need_user }))?;
        Some((a["username"].as_str().unwrap_or("").to_string(), a["password"].as_str().unwrap_or("").to_string()))
    }

    fn identity(&self, session: u32, kind: &str, fingerprint: &str, check: &Check) -> bool {
        let a = self.ask(json!({ "kind": "identity", "session": session, "identity": kind, "fingerprint": fingerprint, "check": check }));
        a.and_then(|v| v.as_bool()).unwrap_or(false)
    }
}

fn session(app: &AppHandle, id: u32) -> Result<Arc<Session>, String> {
    state(app).sessions.lock().unwrap().get(&id).cloned().ok_or_else(|| "noSession".to_string())
}

fn start_session(app: &AppHandle, options: Options, entry: Option<String>) -> u32 {
    let st = state(app);
    let id = st.next.fetch_add(1, Ordering::Relaxed) + 1;
    if let Some(e) = entry {
        st.entries.lock().unwrap().insert(id, e);
    }
    let s = Session::connect(id, options, st.host.clone(), st.known.clone());
    st.sessions.lock().unwrap().insert(id, s);
    id
}

// ───────────────────────── sessions

/// Connects: to an address book entry (its saved options and password) or to `options`.
#[tauri::command]
fn vnc_connect(app: AppHandle, entry: Option<String>, options: Option<Options>, password: Option<String>) -> Result<Value, String> {
    let st = state(&app);
    let mut opts = match (&entry, options) {
        (Some(id), None) => st.book.options_for(id).ok_or("noEntry")?,
        (_, Some(o)) => o,
        (None, None) => return Err("noAddress".into()),
    };
    if let Some(p) = password {
        if !p.is_empty() {
            opts.password = p;
        }
    }
    if opts.host.trim().is_empty() {
        return Err("noAddress".into());
    }
    let title = entry.as_ref().and_then(|id| st.book.get(id)).map(|e| e.name).unwrap_or_else(|| if opts.port == DEFAULT_PORT { opts.host.clone() } else { format!("{}:{}", opts.host, opts.port) });
    let view = entry.as_ref().and_then(|id| st.book.get(id)).map(|e| e.view).unwrap_or(Value::Null);
    let options = serde_json::to_value(Options { password: String::new(), ..opts.clone() }).unwrap_or(Value::Null);
    let id = start_session(&app, opts, entry.clone());
    Ok(json!({ "id": id, "title": title, "entry": entry, "view": view, "options": options }))
}

/// "host", "host:1", "host::5901", "vnc://host:port" → the address's parts.
#[tauri::command]
fn parse_server(text: String) -> Option<Value> {
    parse_address(&text, DEFAULT_PORT).map(|(host, port)| json!({ "host": host, "port": port }))
}

/// The address book entry's picture: the screen as it was last seen.
fn keep_thumbnail(st: &AppState, id: u32, s: &Session) {
    let entry = st.entries.lock().unwrap().get(&id).cloned();
    if let Some(entry) = entry {
        if s.size().0 > 0 && s.info().connected_at > 0 {
            if let Some(jpeg) = s.thumbnail_jpeg(320) {
                st.book.set_thumbnail(&entry, &jpeg);
            }
        }
    }
}

#[tauri::command]
fn vnc_close(app: AppHandle, id: u32) {
    let st = state(&app);
    let s = st.sessions.lock().unwrap().remove(&id);
    if let Some(s) = s {
        // Closed here, the session is no longer listed when its end is reported: keep its picture now.
        keep_thumbnail(&st, id, &s);
        std::thread::spawn(move || s.close());
    }
}

/// Forgets a session the page no longer shows (after it closed).
#[tauri::command]
fn vnc_forget(app: AppHandle, id: u32) {
    let st = state(&app);
    st.sessions.lock().unwrap().remove(&id);
    st.entries.lock().unwrap().remove(&id);
}

/// The screen's changed parts: u32 count, then per part x, y, w, h (u32 LE) and RGBA.
#[tauri::command]
fn vnc_frame(app: AppHandle, id: u32) -> tauri::ipc::Response {
    let data = session(&app, id).map(|s| s.take_update()).unwrap_or_default();
    tauri::ipc::Response::new(data)
}

#[tauri::command]
fn vnc_redraw(app: AppHandle, id: u32) -> Result<(), String> {
    session(&app, id)?.redraw();
    Ok(())
}

#[tauri::command]
fn vnc_key(app: AppHandle, id: u32, keysym: u32, code: u32, down: bool) -> Result<(), String> {
    session(&app, id)?.key(keysym, code, down);
    Ok(())
}

#[tauri::command]
fn vnc_send_keys(app: AppHandle, id: u32, keys: Vec<u32>) -> Result<(), String> {
    session(&app, id)?.send_keys(&keys);
    Ok(())
}

#[tauri::command]
fn vnc_release_keys(app: AppHandle, id: u32) -> Result<(), String> {
    session(&app, id)?.release_keys();
    Ok(())
}

#[tauri::command]
fn vnc_pointer(app: AppHandle, id: u32, x: u16, y: u16, mask: u8) -> Result<(), String> {
    session(&app, id)?.pointer(x, y, mask);
    Ok(())
}

#[tauri::command]
fn vnc_wheel(app: AppHandle, id: u32, x: u16, y: u16, dx: i32, dy: i32) -> Result<(), String> {
    session(&app, id)?.wheel(x, y, dx, dy);
    Ok(())
}

#[tauri::command]
fn vnc_clipboard(app: AppHandle, id: u32, text: String) -> Result<(), String> {
    session(&app, id)?.clipboard(&text);
    Ok(())
}

#[tauri::command]
fn vnc_chat(app: AppHandle, id: u32, text: String) -> Result<(), String> {
    session(&app, id)?.chat(&text);
    Ok(())
}

#[tauri::command]
fn vnc_chat_close(app: AppHandle, id: u32) -> Result<(), String> {
    session(&app, id)?.chat_close();
    Ok(())
}

#[tauri::command]
fn vnc_set_options(app: AppHandle, id: u32, options: Options) -> Result<(), String> {
    session(&app, id)?.set_options(options);
    Ok(())
}

#[tauri::command]
fn vnc_refresh(app: AppHandle, id: u32) -> Result<(), String> {
    session(&app, id)?.refresh();
    Ok(())
}

#[tauri::command]
fn vnc_resize(app: AppHandle, id: u32, width: u16, height: u16) -> Result<bool, String> {
    Ok(session(&app, id)?.resize_remote(width, height))
}

#[tauri::command]
fn vnc_info(app: AppHandle, id: u32) -> Result<Value, String> {
    let s = session(&app, id)?;
    let mut v = s.info_json();
    v["stats"] = s.stats_json();
    v["options"] = serde_json::to_value(Options { password: String::new(), ..s.options() }).unwrap_or(Value::Null);
    Ok(v)
}

/// The pointer's shape again (a tab shown again).
#[tauri::command]
fn vnc_cursor(app: AppHandle, id: u32) -> Result<Value, String> {
    use base64::Engine as _;
    let s = session(&app, id)?;
    Ok(s.cursor().map(|c| json!({ "width": c.width, "height": c.height, "hotX": c.hot_x, "hotY": c.hot_y, "rgba": base64::engine::general_purpose::STANDARD.encode(&c.rgba) })).unwrap_or(Value::Null))
}

/// Saves the screen as PNG: through the save dialog, or to `path` when given (tests).
#[tauri::command]
async fn vnc_screenshot(app: AppHandle, id: u32, name: String, path: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let s = session(&app, id)?;
    let png = tauri::async_runtime::spawn_blocking(move || s.screenshot_png()).await.map_err(|e| e.to_string())?;
    let target = match path {
        Some(p) => Some(PathBuf::from(p)),
        None => app.dialog().file().set_file_name(format!("{name}.png")).add_filter("PNG", &["png"]).blocking_save_file().and_then(|p| p.into_path().ok()),
    };
    let Some(target) = target else { return Ok(None) };
    std::fs::write(&target, png).map_err(|e| e.to_string())?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

#[tauri::command]
fn answer_prompt(app: AppHandle, prompt: u32, answer: Value) {
    if let Some(tx) = state(&app).host.prompts.lock().unwrap().get(&prompt) {
        let _ = tx.send(answer);
    }
}

// ───────────────────────── this computer's clipboard

#[tauri::command]
fn clipboard_get() -> Option<String> {
    arboard::Clipboard::new().ok()?.get_text().ok()
}

#[tauri::command]
fn clipboard_set(text: String) -> bool {
    arboard::Clipboard::new().and_then(|mut c| c.set_text(text)).is_ok()
}

// ───────────────────────── files

#[tauri::command]
async fn files_list(app: AppHandle, id: u32, path: String) -> Result<Value, String> {
    let s = session(&app, id)?;
    let list = tauri::async_runtime::spawn_blocking(move || s.list_files(&path)).await.map_err(|e| e.to_string())??;
    Ok(serde_json::to_value(list).unwrap_or(Value::Null))
}

#[tauri::command]
async fn files_action(app: AppHandle, id: u32, action: String, path: String, to: Option<String>) -> Result<(), String> {
    let s = session(&app, id)?;
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "mkdir" => s.make_folder(&path),
        "delete" => s.delete_file(&path),
        "rename" => s.rename_file(&path, to.as_deref().unwrap_or("")),
        _ => Err("unknownAction".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Downloads a server file or folder into `local` (a folder here), asking for one when not given.
#[tauri::command]
async fn files_download(app: AppHandle, id: u32, remote: String, name: String, folder: bool, size: u64, local: Option<String>) -> Result<Option<u32>, String> {
    use tauri_plugin_dialog::DialogExt;
    let s = session(&app, id)?;
    let dir = match local {
        Some(d) => PathBuf::from(d),
        None => match app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok()) {
            Some(d) => d,
            None => return Ok(None),
        },
    };
    let target = free_path(&dir, &myvncclient_core::files::safe_name(&name));
    s.queue_transfer(Job::Download { remote, local: target, folder, size }).map(Some)
}

/// `dir/name`, or `dir/name (2).ext` … when that is taken: a download never replaces a file here.
fn free_path(dir: &std::path::Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..10_000).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Uploads files or folders (paths given, or picked) into the server folder `remote`.
#[tauri::command]
async fn files_upload(app: AppHandle, id: u32, remote: String, paths: Option<Vec<String>>, folders: Option<bool>) -> Result<Vec<u32>, String> {
    use tauri_plugin_dialog::DialogExt;
    let s = session(&app, id)?;
    let picked: Vec<PathBuf> = match paths {
        Some(p) => p.into_iter().map(PathBuf::from).collect(),
        None if folders.unwrap_or(false) => app.dialog().file().blocking_pick_folders().unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect(),
        None => app.dialog().file().blocking_pick_files().unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect(),
    };
    let mut ids = Vec::new();
    for p in picked {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        ids.push(s.queue_transfer(Job::Upload { local: p, remote: myvncclient_core::files::join(&remote, &name) })?);
    }
    Ok(ids)
}

#[tauri::command]
fn files_cancel(app: AppHandle, id: u32, transfer: u32) -> Result<(), String> {
    session(&app, id)?.cancel_transfer(transfer);
    Ok(())
}

/// This computer's folders for the file window: entries of `path`, or the drives / home when empty.
#[tauri::command]
fn local_list(path: Option<String>) -> Result<Value, String> {
    let path = path.filter(|p| !p.trim().is_empty());
    let Some(path) = path else {
        let mut roots = Vec::new();
        if let Some(home) = dirs::home_dir() {
            roots.push(json!({ "name": home.to_string_lossy(), "folder": true, "size": 0, "modified": 0, "path": home.to_string_lossy() }));
        }
        if let Some(d) = dirs::download_dir() {
            roots.push(json!({ "name": d.to_string_lossy(), "folder": true, "size": 0, "modified": 0, "path": d.to_string_lossy() }));
        }
        #[cfg(windows)]
        for letter in b'A'..=b'Z' {
            let root = format!("{}:\\", letter as char);
            if std::path::Path::new(&root).exists() {
                roots.push(json!({ "name": root, "folder": true, "size": 0, "modified": 0, "path": root }));
            }
        }
        #[cfg(not(windows))]
        roots.push(json!({ "name": "/", "folder": true, "size": 0, "modified": 0, "path": "/" }));
        return Ok(json!({ "path": "", "entries": roots }));
    };
    let mut entries = Vec::new();
    for e in std::fs::read_dir(&path).map_err(|e| e.to_string())?.flatten() {
        let meta = e.metadata().ok();
        let folder = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let modified = meta.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        entries.push(json!({ "name": e.file_name().to_string_lossy(), "folder": folder, "size": if folder { 0 } else { meta.map(|m| m.len()).unwrap_or(0) }, "modified": modified, "path": e.path().to_string_lossy() }));
    }
    entries.sort_by(|a, b| b["folder"].as_bool().cmp(&a["folder"].as_bool()).then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())));
    let parent = std::path::Path::new(&path).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(json!({ "path": path, "parent": parent, "entries": entries }))
}

// ───────────────────────── address book, known servers

#[tauri::command]
fn book_list(app: AppHandle) -> Value {
    let list: Vec<Value> = state(&app)
        .book
        .list()
        .into_iter()
        .map(|e| {
            let has = !e.password.is_empty();
            let mut v = serde_json::to_value(&e).unwrap_or(Value::Null);
            v["password"] = json!("");
            v["hasPassword"] = json!(has);
            v
        })
        .collect();
    json!(list)
}

/// Saves an entry. `password`: null keeps the saved one, "" forgets it.
#[tauri::command]
fn book_save(app: AppHandle, entry: Entry, password: Option<String>) -> Result<Value, String> {
    let saved = state(&app).book.save(entry, password.as_deref())?;
    Ok(json!({ "id": saved.id }))
}

#[tauri::command]
fn book_remove(app: AppHandle, id: String) -> Result<(), String> {
    state(&app).book.remove(&id)
}

/// Reads connection files (picked, or `paths`) into the address book; returns how many.
#[tauri::command]
async fn book_import(app: AppHandle, paths: Option<Vec<String>>) -> Result<usize, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked: Vec<PathBuf> = match paths {
        Some(p) => p.into_iter().map(PathBuf::from).collect(),
        None => app.dialog().file().add_filter("VNC", &["vnc"]).blocking_pick_files().unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect(),
    };
    let mut n = 0;
    for p in picked {
        let text = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
        let (mut entry, password) = addressbook::from_vnc_file(&text).ok_or("badFile")?;
        if entry.name.is_empty() || entry.name == entry.options.host {
            entry.name = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or(entry.name);
        }
        state(&app).book.save(entry, Some(&password))?;
        n += 1;
    }
    Ok(n)
}

/// A connection file's details without saving them (opening a .vnc file).
#[tauri::command]
fn vnc_file_read(path: String) -> Result<Value, String> {
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let (mut entry, password) = addressbook::from_vnc_file(&text).ok_or("badFile")?;
    entry.options.password = password;
    Ok(json!({ "name": entry.name, "options": entry.options, "view": entry.view }))
}

#[tauri::command]
async fn book_export(app: AppHandle, id: String, with_password: bool, path: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let entry = state(&app).book.get(&id).ok_or("noEntry")?;
    let text = addressbook::to_vnc_file(&entry, with_password);
    let target = match path {
        Some(p) => Some(PathBuf::from(p)),
        None => app.dialog().file().set_file_name(format!("{}.vnc", myvncclient_core::files::safe_name(&entry.name))).add_filter("VNC", &["vnc"]).blocking_save_file().and_then(|p| p.into_path().ok()),
    };
    let Some(target) = target else { return Ok(None) };
    std::fs::write(&target, text).map_err(|e| e.to_string())?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

#[tauri::command]
fn known_list(app: AppHandle) -> Value {
    json!(state(&app).known.list().into_iter().map(|(k, v)| json!({ "key": k, "kind": v.kind, "fingerprint": v.fingerprint, "firstSeen": v.first_seen, "lastSeen": v.last_seen })).collect::<Vec<_>>())
}

#[tauri::command]
fn known_forget(app: AppHandle, key: String) {
    state(&app).known.forget(&key);
}

// ───────────────────────── listening mode

#[tauri::command]
fn listen_start(app: AppHandle, port: Option<u16>, options: Option<Options>) -> Result<Value, String> {
    let st = state(&app);
    if let Some(o) = options {
        *st.listen_options.lock().unwrap() = o;
    }
    let mut slot = st.listener.lock().unwrap();
    if let Some(l) = slot.as_ref() {
        return Ok(json!({ "listening": true, "port": l.port }));
    }
    let handle = app.clone();
    let listener = Listener::start(port.unwrap_or(DEFAULT_LISTEN_PORT), move |tcp| {
        let st = state(&handle);
        let id = st.next.fetch_add(1, Ordering::Relaxed) + 1;
        let peer = tcp.peer_addr().map(|a| a.ip().to_string()).unwrap_or_default();
        let opts = st.listen_options.lock().unwrap().clone();
        let s = Session::accept(id, tcp, opts.clone(), st.host.clone(), st.known.clone());
        st.sessions.lock().unwrap().insert(id, s);
        let options = serde_json::to_value(Options { password: String::new(), ..opts }).unwrap_or(Value::Null);
        let _ = handle.emit("vnc-incoming", json!({ "id": id, "title": peer, "options": options }));
    })
    .map_err(|e| e.to_string())?;
    let port = listener.port;
    *slot = Some(listener);
    Ok(json!({ "listening": true, "port": port }))
}

#[tauri::command]
fn listen_stop(app: AppHandle) -> Value {
    if let Some(l) = state(&app).listener.lock().unwrap().take() {
        l.stop();
    }
    json!({ "listening": false })
}

#[tauri::command]
fn listen_status(app: AppHandle) -> Value {
    match state(&app).listener.lock().unwrap().as_ref() {
        Some(l) => json!({ "listening": true, "port": l.port }),
        None => json!({ "listening": false }),
    }
}

/// Addresses and connection files from the command line (and from a second start).
#[tauri::command]
fn take_pending_open(app: AppHandle) -> Vec<String> {
    std::mem::take(&mut *state(&app).pending_open.lock().unwrap())
}

// ───────────────────────── the window

/// Brings the window forward (a password is asked, a server connected in listening mode).
#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn frontend_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn app_exit(app: AppHandle) {
    quit(&app);
}

fn quit(app: &AppHandle) {
    let sessions: Vec<Arc<Session>> = state(app).sessions.lock().unwrap().drain().map(|(_, s)| s).collect();
    for s in sessions {
        s.close();
    }
    app.exit(0);
}

#[tauri::command]
fn set_fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Err("only web addresses can be opened".into());
    }
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", &url]).creation_flags(0x0800_0000);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(&url);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&url);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Saves text through the system's save dialog. Returns the path, or null when cancelled.
#[tauri::command]
async fn save_text_file(app: AppHandle, text: String, name: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let ext = name.rsplit('.').next().unwrap_or("txt").to_string();
    let picked = app.dialog().file().set_file_name(&name).add_filter(ext.to_uppercase(), &[ext.as_str()]).blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Video files being recorded: only these may be appended to (record_append).
static RECORDING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Starts a session recording: asks where to save the video (unless `path` is given), creates the file empty and allows
/// record_append to add to it. Returns the path, or null when cancelled.
#[tauri::command]
async fn record_start(app: AppHandle, name: String, path: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = match path {
        Some(p) => Some(PathBuf::from(p)),
        None => app.dialog().file().set_file_name(format!("{name}.webm")).add_filter("WebM", &["webm"]).blocking_save_file().and_then(|p| p.into_path().ok()),
    };
    let Some(path) = picked else { return Ok(None) };
    std::fs::write(&path, b"").map_err(|e| e.to_string())?;
    let mut open = RECORDING.lock().map_err(|e| e.to_string())?;
    if !open.contains(&path) {
        open.push(path.clone());
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Adds the request's raw body to a recording record_start opened; the path is in the
/// URI-encoded x-path header.
#[tauri::command]
fn record_append(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    use std::io::Write;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("raw body expected".into()) };
    let header = request.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("x-path missing")?;
    let path = PathBuf::from(percent_decode(header)?);
    if !RECORDING.lock().map_err(|e| e.to_string())?.contains(&path) {
        return Err("not a recording".into());
    }
    let mut file = std::fs::OpenOptions::new().append(true).open(&path).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())
}

/// Decodes encodeURIComponent's output.
fn percent_decode(text: &str) -> Result<String, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3).ok_or("bad escape")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

/// Moves (no edge) or resizes (edge = "SouthEast", …) the frameless window from where the pointer is.
#[tauri::command]
fn window_drag(window: WebviewWindow, edge: Option<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn ReleaseCapture() -> i32;
            fn PostMessageW(hwnd: *mut std::ffi::c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
        }
        const WM_SYSCOMMAND: u32 = 0x0112;
        let command = match edge.as_deref() {
            None => 0xF012,
            Some("West") => 0xF001,
            Some("East") => 0xF002,
            Some("North") => 0xF003,
            Some("NorthWest") => 0xF004,
            Some("NorthEast") => 0xF005,
            Some("South") => 0xF006,
            Some("SouthWest") => 0xF007,
            Some(_) => 0xF008,
        };
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        // SAFETY: plain Win32 calls on this window's own handle.
        unsafe {
            ReleaseCapture();
            PostMessageW(hwnd.0 as _, WM_SYSCOMMAND, command, 0);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        use tauri::window::ResizeDirection;
        let direction = match edge.as_deref() {
            None => return window.start_dragging().map_err(|e| e.to_string()),
            Some("West") => ResizeDirection::West,
            Some("East") => ResizeDirection::East,
            Some("North") => ResizeDirection::North,
            Some("NorthWest") => ResizeDirection::NorthWest,
            Some("NorthEast") => ResizeDirection::NorthEast,
            Some("South") => ResizeDirection::South,
            Some("SouthWest") => ResizeDirection::SouthWest,
            Some(_) => ResizeDirection::SouthEast,
        };
        window.start_resize_dragging(direction).map_err(|e| e.to_string())
    }
}

/// The page's smallest size (logical px): the measured title row and toolbar.
static MIN_PAGE_SIZE: Mutex<Option<(f64, f64)>> = Mutex::new(None);
/// The frameless window's invisible resize border (outer − inner, logical px), last seen while not maximized.
static FRAME_EXTRA: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

/// The OS minimum binds the OUTER rect (with the invisible borders of a frameless window), so the
/// border is added; otherwise an edge drag stops short and the window jumps back.
#[tauri::command]
fn set_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let (width, height) = (width.max(1.0), height.max(1.0));
    *MIN_PAGE_SIZE.lock().unwrap_or_else(|p| p.into_inner()) = Some((width, height));
    let (extra_w, extra_h) = frame_extra(&window);
    window.set_min_size(Some(tauri::LogicalSize::new(width + extra_w, height + extra_h))).map_err(|e| e.to_string())?;
    hold_min_size(&window);
    Ok(())
}

fn frame_extra(window: &WebviewWindow) -> (f64, f64) {
    let mut stored = FRAME_EXTRA.lock().unwrap_or_else(|p| p.into_inner());
    if !window.is_maximized().unwrap_or(false) && !window.is_minimized().unwrap_or(false) && !window.is_fullscreen().unwrap_or(false) {
        if let (Ok(outer), Ok(inner), Ok(scale)) = (window.outer_size(), window.inner_size(), window.scale_factor()) {
            *stored = (f64::from(outer.width.saturating_sub(inner.width)) / scale, f64::from(outer.height.saturating_sub(inner.height)) / scale);
        }
    }
    *stored
}

/// Grows the window back to the minimum when something other than an edge drag (Snap, a program
/// moving it) made it smaller; the OS minimum alone does not hold those.
fn hold_min_size(window: &WebviewWindow) {
    let Some((min_w, min_h)) = *MIN_PAGE_SIZE.lock().unwrap_or_else(|p| p.into_inner()) else { return };
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let (Ok(inner), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = inner.to_logical::<f64>(scale);
    if size.width + 0.5 < min_w || size.height + 0.5 < min_h {
        let _ = window.set_size(tauri::LogicalSize::new(size.width.max(min_w), size.height.max(min_h)));
    }
}

// ───────────────────────── start

/// yyyy-mm-dd of a Unix time (days → civil date).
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

fn build_info() -> String {
    let unix: u64 = env!("BUILD_UNIX_TIME").parse().unwrap_or(0);
    let info = json!({ "version": env!("CARGO_PKG_VERSION"), "date": date_of(unix), "commit": env!("BUILD_COMMIT"), "os": std::env::consts::OS, "arch": std::env::consts::ARCH });
    format!("globalThis.__MYVNC_BUILD__ = {info};")
}

/// Command-line words that are addresses or connection files (not flags).
fn open_args(args: &[String]) -> Vec<String> {
    args.iter().skip(1).filter(|a| !a.starts_with("--")).cloned().collect()
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn run() {
    myvncclient_core::rsaaes::warm_up();
    let args: Vec<String> = std::env::args().collect();
    let listen_at_start = args.iter().any(|a| a == "--listen");
    let host = Arc::new(TauriHost { app: Mutex::new(None), prompts: Mutex::new(HashMap::new()), next_prompt: AtomicU32::new(0) });
    let app_state = AppState {
        sessions: Mutex::new(HashMap::new()),
        entries: Mutex::new(HashMap::new()),
        next: AtomicU32::new(0),
        host: host.clone(),
        book: AddressBook::load(AddressBook::default_path()),
        known: Arc::new(KnownHosts::load(KnownHosts::default_path())),
        listener: Mutex::new(None),
        listen_options: Mutex::new(Options::default()),
        pending_open: Mutex::new(open_args(&args)),
    };
    let closing = Arc::new(AtomicBool::new(false));
    let mut builder = tauri::Builder::default();
    // A second start hands its addresses to the running window. A run with its own settings
    // folder (the tests, the document pictures) stands alone: it must never reach the user's app.
    if std::env::var_os("MYVNCCLIENT_CONFIG_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let more = open_args(&args);
            if !more.is_empty() {
                state(app).pending_open.lock().unwrap().extend(more);
                let _ = app.emit("vnc-open", json!({}));
            }
            show_main(app);
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(app_state)
        .setup(move |app| {
            let handle = app.handle().clone();
            *host.app.lock().unwrap() = Some(handle.clone());
            // The first start after installing opens in the installer's language (windows/hooks.nsh).
            let install_language = take_install_language(&myvncclient_core::util::config_dir().join(INSTALL_LANGUAGE));
            // No system title bar: the page's title row carries the icon, name, menus and the
            // window buttons, and is the drag area (src/app.js renderMenubar).
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("MyVNCClient")
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 600.0)
                .inner_size(1400.0, 880.0)
                .center()
                .visible(false)
                .initialization_script(build_info())
                .initialization_script(install_language_script(install_language))
                .initialization_script(welcome_script())
                .build()?;
            let unshown = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(15));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            let held = window.clone();
            let events_handle = handle.clone();
            let drop_handle = handle.clone();
            let closing = closing.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::Destroyed => {
                    if !closing.swap(true, Ordering::Relaxed) {
                        quit(&events_handle);
                    }
                }
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                // Connection files dropped on the window open like files given on the command line.
                tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                    let files: Vec<String> = paths.iter().filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("vnc"))).map(|p| p.to_string_lossy().into_owned()).collect();
                    if !files.is_empty() {
                        state(&drop_handle).pending_open.lock().unwrap().extend(files);
                        let _ = drop_handle.emit("vnc-open", json!({}));
                    }
                }
                _ => {}
            });
            if listen_at_start {
                let _ = listen_start(handle.clone(), None, None);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vnc_connect,
            parse_server,
            vnc_close,
            vnc_forget,
            vnc_frame,
            vnc_redraw,
            vnc_key,
            vnc_send_keys,
            vnc_release_keys,
            vnc_pointer,
            vnc_wheel,
            vnc_clipboard,
            vnc_chat,
            vnc_chat_close,
            vnc_set_options,
            vnc_refresh,
            vnc_resize,
            vnc_info,
            vnc_cursor,
            vnc_screenshot,
            answer_prompt,
            clipboard_get,
            clipboard_set,
            files_list,
            files_action,
            files_download,
            files_upload,
            files_cancel,
            local_list,
            book_list,
            book_save,
            book_remove,
            book_import,
            book_export,
            vnc_file_read,
            known_list,
            known_forget,
            listen_start,
            listen_stop,
            listen_status,
            take_pending_open,
            frontend_ready,
            show_window,
            app_exit,
            set_fullscreen,
            open_url,
            save_text_file,
            record_start,
            record_append,
            window_drag,
            set_min_size,
            helpwin::open_window,
            helpwin::window_ready,
            helpwin::window_close,
            helpwin::refresh_windows,
            printing::list_printers,
            printing::print_direct,
            printing::print_pages_to_pdf
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyVNCClient");
}

/// The installer's language marker: written by windows/hooks.nsh into the settings folder (config_dir).
const INSTALL_LANGUAGE: &str = "install-language";

/// The language the installer ran in ("ko" or "en"), once: the first start after installing opens
/// in it. The marker is deleted, so later starts keep the user's own choice.
fn take_install_language(marker: &std::path::Path) -> Option<&'static str> {
    let text = std::fs::read_to_string(marker).ok()?;
    let _ = std::fs::remove_file(marker);
    match text.trim() {
        "ko" => Some("ko"),
        "en" => Some("en"),
        _ => None,
    }
}

/// A run with its own settings (the tests, the document pictures: MYVNCCLIENT_CONFIG_DIR) does not offer
/// the tutorial over the start page (src/app.js boot): it would cover what they look at.
fn welcome_script() -> &'static str {
    if std::env::var_os("MYVNCCLIENT_CONFIG_DIR").is_some() {
        "globalThis.__MYVNC_NO_WELCOME__ = true;"
    } else {
        ""
    }
}

/// Hands the installer's language to the page (src/settings.js applyInstallLanguage). The token
/// tells a reload of the page from a new installation, so a reload does not undo a later choice.
fn install_language_script(language: Option<&str>) -> String {
    let Some(language) = language else { return String::new() };
    let token = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("window.__MYVNC_INSTALL__ = {{ language: '{language}', token: '{token}' }};")
}

#[cfg(test)]
mod tests {
    #[test]
    fn install_language_is_read_once() {
        let dir = std::env::temp_dir().join(format!("myvnc-install-language-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let marker = dir.join(super::INSTALL_LANGUAGE);
        assert_eq!(super::take_install_language(&marker), None, "no marker");
        for language in ["ko", "en"] {
            std::fs::write(&marker, format!("{language}\r\n")).unwrap();
            assert_eq!(super::take_install_language(&marker), Some(language));
            assert_eq!(super::take_install_language(&marker), None, "only once");
        }
        std::fs::write(&marker, "fr").unwrap();
        assert_eq!(super::take_install_language(&marker), None, "anything else is ignored");
        assert!(!marker.exists(), "an unknown marker is removed too");
        assert!(super::install_language_script(None).is_empty());
        assert!(super::install_language_script(Some("ko")).contains("language: 'ko'"));
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn dates_and_args() {
        assert_eq!(super::date_of(1_796_860_800), "2026-12-10");
        let args: Vec<String> = ["app", "--listen", "host:1", "a.vnc"].iter().map(|s| s.to_string()).collect();
        assert_eq!(super::open_args(&args), vec!["host:1", "a.vnc"]);
    }

    #[test]
    fn downloads_never_replace_a_file() {
        let dir = std::env::temp_dir().join(format!("myvncclient-free-path-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(super::free_path(&dir, "a.txt"), dir.join("a.txt"));
        std::fs::write(dir.join("a.txt"), "1").unwrap();
        assert_eq!(super::free_path(&dir, "a.txt"), dir.join("a (2).txt"));
        std::fs::write(dir.join("a (2).txt"), "2").unwrap();
        assert_eq!(super::free_path(&dir, "a.txt"), dir.join("a (3).txt"));
        std::fs::create_dir_all(dir.join("Photos")).unwrap();
        assert_eq!(super::free_path(&dir, "Photos"), dir.join("Photos (2)"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
