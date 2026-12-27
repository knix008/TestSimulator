//! MyOfficeStation Camera, in one of two modes. As an IP camera it lets the station, and every other
//! ONVIF program, use the webcam. As a face terminal it registers faces, knows them again and
//! decides at a door, by itself or with the rights of a server.
//!
//! MyOfficeStationCamera [--data folder] [--port 8719] [--rtsp 8554] [--background] [--with-parent]
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[path = "../../../src-tauri/src/window_state.rs"]
#[allow(dead_code)]
mod window_state;
mod gate;

use camera::settings::{Settings, FACE};
use camera::source::Source;
use camera::{source, Camera, Service};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

type R<T> = Result<T, String>;
fn say(e: impl std::fmt::Display) -> String { e.to_string() }
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> R<T> + Send + 'static) -> R<T> { tauri::async_runtime::spawn_blocking(work).await.map_err(say)? }
/// Tests keep the program's data away from the user's.
fn test_folder() -> Option<PathBuf> { std::env::var_os("MYOFFICESTATION_CONFIG_DIR").map(PathBuf::from) }
fn debug(name: &str) -> Option<String> { std::env::var(name).ok().filter(|_| cfg!(debug_assertions)) }

struct App {
    folder: PathBuf,
    ports: (u16, u16),
    settings: Mutex<Settings>,
    service: Mutex<Option<Service>>,
    gate: Mutex<Option<gate::Gate>>,
    engine: Mutex<Option<Arc<face::Engine>>>,
    /// The face terminal's menu is open: whoever stands there gave the password.
    open: AtomicBool,
    tries: Mutex<(u32, Option<Instant>)>,
    handle: AppHandle,
    error: Mutex<String>,
    /// The user was asked whether to end although somebody is looking.
    asked: AtomicBool,
}
impl App {
    /// Ends the camera and starts it with the settings as they are now.
    fn restart(&self) {
        let mut at = lock(&self.service);
        // First the old one ends: it holds the ports and the webcam.
        drop(at.take());
        drop(lock(&self.gate).take());
        let s = lock(&self.settings).clone();
        if s.mode == FACE {
            *lock(&self.error) = self.start_gate(&s).err().unwrap_or_default();
            return;
        }
        let r = Service::start(Camera::new(&s.shown_name(), &s.user, &s.password, &s.source, s.size()), s.host(), self.ports.0, self.ports.1, s.network);
        *lock(&self.error) = match r {
            Ok(x) => { *at = Some(x); String::new() }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => "camera-port".into(),
            Err(e) => e.to_string(),
        };
    }
    fn start_gate(&self, s: &Settings) -> R<()> {
        // The networks are read once; that takes a moment.
        let engine = { let mut e = lock(&self.engine); match &*e { Some(x) => x.clone(), None => e.insert(Arc::new(face::Engine::new()?)).clone() } };
        let handle = self.handle.clone();
        *lock(&self.gate) = Some(gate::Gate::open(&self.folder, s, engine, move |k, v| { let _ = handle.emit(k, v); })?);
        Ok(())
    }
    /// The settings and people of a face terminal are behind the password.
    fn allowed(&self) -> R<()> { if lock(&self.settings).mode != FACE || self.open.load(Ordering::SeqCst) { Ok(()) } else { Err("locked".into()) } }
    fn with_gate<T>(&self, f: impl FnOnce(&gate::Gate) -> R<T>) -> R<T> { self.allowed()?; f(lock(&self.gate).as_ref().ok_or("not-ready")?) }
    fn note(&self, what: &str, pin: &str, detail: &str) { if let Some(g) = &*lock(&self.gate) { g.note(what, pin, detail) } }
    /// Never both locks at once: `restart` holds the one while it takes the other.
    fn source(&self) -> Option<Arc<Source>> {
        let gate = lock(&self.gate).as_ref().map(|g| g.source.clone());
        gate.or_else(|| self.camera().map(|c| c.source.clone()))
    }
    fn camera(&self) -> Option<Arc<Camera>> { lock(&self.service).as_ref().map(|s| s.camera.clone()) }
    fn state(&self) -> Value {
        let mut s = lock(&self.settings).clone();
        let first = s.password == "admin";
        if self.allowed().is_err() { s.password.clear() }
        if s.mode == FACE {
            let g = lock(&self.gate);
            return json!({
                "settings": s, "name": s.shown_name(), "error": *lock(&self.error), "first": first, "open": self.open.load(Ordering::SeqCst),
                "on": g.as_ref().is_some_and(|g| g.source.active()), "problem": g.as_ref().map(|g| g.source.error()), "lookers": [],
                "gate": g.as_ref().map(gate::Gate::state), "version": env!("CARGO_PKG_VERSION"),
            });
        }
        let service = lock(&self.service);
        let own = net::http::addresses();
        let host = if s.network { own.first().map_or("127.0.0.1", String::as_str) } else { "127.0.0.1" };
        let c = service.as_ref().map(|x| &x.camera);
        json!({
            "settings": s, "name": c.map(|c| c.name.clone()), "error": *lock(&self.error), "first": first, "open": true,
            "onvif": service.as_ref().map(|x| format!("http://{host}:{}/onvif/device_service", x.http)),
            "rtsp": service.as_ref().map(|x| format!("rtsp://{host}:{}/live", x.rtsp)),
            "on": c.is_some_and(|c| c.source.active()), "problem": c.map(|c| c.source.error()),
            "lookers": c.map(|c| c.lookers().into_iter().map(|(who, how, ago)| json!({ "who": who, "how": how, "ago": ago })).collect::<Vec<_>>()).unwrap_or_default(),
            "version": env!("CARGO_PKG_VERSION"),
        })
    }
    /// Somebody used the camera within the last quarter of a minute.
    fn in_use(&self) -> bool { self.camera().is_some_and(|c| c.lookers().first().is_some_and(|l| l.2 < 15)) }
}

#[tauri::command]
async fn state(app: AppHandle) -> R<Value> { blocking(move || Ok(app.state::<App>().state())).await }
#[tauri::command]
async fn webcams() -> R<Vec<String>> { blocking(|| Ok(source::webcams().into_iter().map(|c| c.1).collect())).await }
#[tauri::command]
async fn change(app: AppHandle, mut settings: Settings) -> R<Value> {
    blocking(move || {
        let a = app.state::<App>();
        a.allowed()?;
        settings.server = settings.server.trim().trim_end_matches('/').to_string();
        if let Some(code) = settings.wrong() { return Err(code.into()) }
        if settings.mode == FACE {
            if settings.sn.is_empty() { settings.sn = format!("MOF{}", net::hex(&net::random::<4>()).to_uppercase()) }
            // Whoever switches is at the settings already.
            a.open.store(true, Ordering::SeqCst);
        }
        let news = { let old = serde_json::to_value(&*lock(&a.settings)).unwrap_or_default(); let new = serde_json::to_value(&settings).unwrap_or_default(); new.as_object().into_iter().flatten().filter(|(k, v)| old[k.as_str()] != **v).map(|(k, v)| if ["password", "certificate"].contains(&k.as_str()) { k.clone() } else { format!("{k}={v}") }).collect::<Vec<_>>().join(" ") };
        settings.save(&a.folder)?;
        *lock(&a.settings) = settings;
        // Into the log of the terminal that was, or of the one that begins.
        let was = lock(&a.gate).as_ref().map(|g| g.note("settings-changed", "", &news)).is_some();
        a.restart();
        if !was { a.note("settings-changed", "", &news) }
        Ok(a.state())
    }).await
}
/// Opens the menu of the face terminal. After five wrong passwords it waits half a minute.
#[tauri::command]
async fn unlock(app: AppHandle, password: String) -> R<Value> {
    blocking(move || {
        let a = app.state::<App>();
        let mut t = lock(&a.tries);
        if t.1.is_some_and(|u| Instant::now() < u) { return Err("too-many-tries".into()) }
        if password != lock(&a.settings).password {
            t.0 += 1;
            a.note("menu-refused", "", "");
            if t.0 >= 5 { *t = (0, Some(Instant::now() + Duration::from_secs(30))) }
            return Err("menu-password".into());
        }
        *t = (0, None);
        a.open.store(true, Ordering::SeqCst);
        a.note("menu-opened", "", "");
        Ok(a.state())
    }).await
}
#[tauri::command]
async fn lock_menu(app: AppHandle) -> R<Value> {
    blocking(move || {
        let a = app.state::<App>();
        a.open.store(false, Ordering::SeqCst);
        a.note("menu-locked", "", "");
        if let Some(g) = &*lock(&a.gate) { g.reader.cancel() }
        Ok(a.state())
    }).await
}
/// Everybody this terminal knows.
#[tauri::command]
async fn people(app: AppHandle) -> R<Value> { blocking(move || app.state::<App>().with_gate(|g| Ok(g.people()))).await }
#[tauri::command]
async fn register(app: AppHandle, pin: String, name: String, consent: bool) -> R<()> { blocking(move || app.state::<App>().with_gate(|g| g.register(&pin, &name, consent))).await }
#[tauri::command]
async fn stop_register(app: AppHandle) -> R<()> { blocking(move || app.state::<App>().with_gate(|g| { g.reader.cancel(); Ok(()) })).await }
#[tauri::command]
async fn forget(app: AppHandle, pin: String) -> R<Value> { blocking(move || app.state::<App>().with_gate(|g| { g.note("forgotten", &pin, ""); g.device.forget(&pin); Ok(g.people()) })).await }

/// The log: `kind` "" all, visit, admin, system; between two days; the newest first.
#[tauri::command]
async fn logs(app: AppHandle, kind: String, text: String, from: String, to: String) -> R<Value> { blocking(move || app.state::<App>().with_gate(|g| Ok(json!({ "rows": g.logs(&kind, &text, &from, &to, 500), "total": g.store.log_count() })))).await }
/// The log or the people as a file where the user says; false: they changed their mind.
#[tauri::command]
async fn export(app: AppHandle, window: WebviewWindow, what: String, kind: String, text: String, from: String, to: String) -> R<bool> {
    let handle = app.clone();
    let csv = blocking(move || handle.state::<App>().with_gate(|g| Ok(if what == "people" { g.note("people-exported", "", ""); (what, g.people_csv()) } else {
        let mut all = g.logs(&kind, &text, &from, &to, usize::MAX);
        all.reverse();
        g.note("logs-exported", "", &all.len().to_string());
        (what, gate::log_csv(&all))
    }))).await?;
    let name = format!("{}-{}.csv", csv.0, chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let Some(p) = app.dialog().file().set_parent(&window).set_file_name(name).add_filter("CSV", &["csv"]).blocking_save_file() else { return Ok(false) };
    std::fs::write(p.into_path().map_err(say)?, csv.1).map_err(say)?;
    Ok(true)
}
/// Everybody to the server ("send") or from it ("fetch"), in one go; how many.
#[tauri::command]
async fn exchange(app: AppHandle, way: String) -> R<usize> {
    blocking(move || {
        // Not under the lock: it takes a while.
        let device = app.state::<App>().with_gate(|g| { g.note(if way == "send" { "send-asked" } else { "fetch-asked" }, "", ""); Ok(g.device.clone()) })?;
        if device.link() != terminal::device::Link::On { return Err("server-away".into()) }
        if way == "send" { Ok(device.offer()) } else { device.fetch().map_err(|_| "server-away".into()) }
    }).await
}
/// What the log files do not have yet goes into them now.
#[tauri::command]
async fn write_logs(app: AppHandle) -> R<usize> { blocking(move || app.state::<App>().with_gate(|g| g.write_logs())).await }

/// The next picture after number `after`: the number in 8 bytes, then the JPEG. While the window is
/// out of sight nothing is asked of the webcam.
#[tauri::command]
async fn picture(app: AppHandle, window: WebviewWindow, after: u64) -> R<tauri::ipc::Response> {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true) { return Err("hidden".into()) }
    blocking(move || {
        let (n, j) = app.state::<App>().source().ok_or("not-ready")?.next(after)?;
        let mut b = n.to_le_bytes().to_vec();
        b.extend_from_slice(&j);
        Ok(tauri::ipc::Response::new(b))
    }).await
}
/// Keeps the picture of this moment where the user says; false: they changed their mind.
#[tauri::command]
async fn save_picture(app: AppHandle, window: WebviewWindow) -> R<bool> {
    let c = app.state::<App>().source().ok_or("not-ready")?;
    let j = blocking(move || Ok(c.next(0)?.1)).await?;
    let name = format!("camera-{}.jpg", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let Some(p) = app.dialog().file().set_parent(&window).set_file_name(name).add_filter("JPEG", &["jpg"]).blocking_save_file() else { return Ok(false) };
    std::fs::write(p.into_path().map_err(say)?, j.as_slice()).map_err(say)?;
    Ok(true)
}
#[tauri::command]
fn quit(app: AppHandle) { app.exit(0) }
/// Called by the page once it has drawn itself: the window appears without a white flash.
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    // Started by the station: there, but not in the way.
    if std::env::args().any(|a| a == "--background") { let _ = window.minimize(); }
    let _ = window.show();
    if test_folder().is_none() && !window.is_minimized().unwrap_or(false) { let _ = window.set_focus(); }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let port = |k: &str, d: u16| get(k).and_then(|p| p.parse().ok()).unwrap_or(d);
    let folder = get("--data").map(PathBuf::from).or_else(|| test_folder().map(|f| f.join("camera"))).unwrap_or_else(net::camera_folder);
    let ports = (port("--port", 8719), port("--rtsp", 8554));
    let with_parent = args.iter().any(|a| a == "--with-parent");
    let background = args.iter().any(|a| a == "--background");
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    if let Some(url) = debug("MYOFFICESTATION_PAGE").and_then(|u| u.parse().ok()) { context.config_mut().build.dev_url = Some(url); }
    let mut builder = tauri::Builder::default();
    if test_folder().is_none() {
        // One camera program at a time: a second start shows the window of the first.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|a| a == "--background") { return }
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            // macOS asks the user before a program may see the webcam.
            nokhwa::nokhwa_initialize(|_| {});
            app.manage(App { settings: Mutex::new(Settings::load(&folder)), folder: folder.clone(), ports, service: Mutex::default(), gate: Mutex::default(), engine: Mutex::default(), open: AtomicBool::new(false), tries: Mutex::new((0, None)), handle: app.handle().clone(), error: Mutex::default(), asked: AtomicBool::new(false) });
            let handle = app.handle().clone();
            std::thread::spawn(move || { handle.state::<App>().restart(); let _ = handle.emit("changed", ()); });
            if with_parent {
                // The station's program closes the pipe when it ends, and so does this.
                let handle = app.handle().clone();
                std::thread::spawn(move || { let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink()); handle.exit(0) });
            }
            let state_path = Some(folder.join("window-state.json"));
            let mut b = WebviewWindowBuilder::new(app.handle(), "main", WebviewUrl::App("camera.html".into())).title("MyOfficeStation Camera").decorations(false).shadow(true).min_inner_size(860.0, 600.0).visible(false).focused(test_folder().is_none() && !background);
            let own = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
            b = b.additional_browser_args(&debug("MYOFFICESTATION_CAMERA_DEBUG_PORT").filter(|p| p.parse::<u16>().is_ok()).map_or_else(|| own.to_string(), |p| format!("{own} --remote-debugging-port={p}")));
            if let Some(d) = test_folder() { b = b.data_directory(d.join("camera-browser")); }
            b = match state_path.as_deref().and_then(|p| window_state::saved_placement(app.handle(), p)) {
                Some((s, scale)) => b.position(f64::from(s.x) / scale, f64::from(s.y) / scale).inner_size(f64::from(s.width) / scale, f64::from(s.height) / scale).maximized(s.maximized),
                None => b.inner_size(1140.0, 790.0).center(),
            };
            let main = b.build()?;
            let late = main.clone();
            std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(12)); if !late.is_visible().unwrap_or(true) { let _ = late.show(); } });
            if let Some(p) = state_path { window_state::track(&main, p) }
            let handle = app.handle().clone();
            main.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    let a = handle.state::<App>();
                    // The page asks. If it cannot, closing once more ends the program.
                    if a.in_use() && !a.asked.swap(true, Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = handle.emit("in-use", ());
                        let handle = handle.clone();
                        std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(20)); handle.state::<App>().asked.store(false, Ordering::SeqCst) });
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![state, webcams, change, picture, save_picture, unlock, lock_menu, people, register, stop_register, forget, quit, window_ready, logs, export, exchange, write_logs])
        .build(context)
        .expect("error while starting MyOfficeStation Camera")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event { let a = app.state::<App>(); drop(lock(&a.service).take()); drop(lock(&a.gate).take()); }
        });
}
