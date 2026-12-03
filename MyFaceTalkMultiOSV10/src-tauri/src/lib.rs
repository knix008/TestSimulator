//! MyFaceTalk desktop host: starts the core, lives in the tray, pops up the incoming-call window.
//!
//! The page talks to the core over its loopback WebSocket (the same way the web version does); this host
//! only adds what a browser cannot do: the tray icon and menu, the always-on-top incoming-call window,
//! starting with the computer, the frameless windows and the camera/microphone grant.

mod permissions;
mod tray;

use phone_core::{Config, Core, Hooks};
use serde_json::{json, Value};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

/// WebView2 flags, the same for every window (WebView2 refuses windows whose flags differ).
/// Real LAN addresses in ICE candidates instead of mDNS names, and a ringtone without a click first.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,WebRtcHideLocalIpsWithMdns --autoplay-policy=no-user-gesture-required";
/// Width until the page has measured its toolbar (fit_min_width), and the height of a first start.
const MAIN_SIZE: (f64, f64) = (560.0, 680.0);
const MAIN_MIN: (f64, f64) = (420.0, 540.0);
const INCOMING_SIZE: (f64, f64) = (380.0, 250.0);
/// The settings window (CSS pixels): fixed, sized so the tallest page fits without a scroll bar.
const SETTINGS_SIZE: (f64, f64) = (690.0, 600.0);

static APP: OnceLock<AppHandle> = OnceLock::new();

struct Host {
    core: Core,
    state: Mutex<HostState>,
}

#[derive(Default)]
struct HostState {
    language: String,
    ringing: bool,
    busy: bool,
    unread: bool,
    detail: String,
    start_hidden: bool,
    shown_once: bool,
    width_fitted: bool,
    /// The minimum width the page measured (logical px).
    min_width: f64,
}

fn host(app: &AppHandle) -> tauri::State<'_, Host> {
    app.state::<Host>()
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Refreshes the tray icon and tooltip from the current state.
fn update_tray(app: &AppHandle) {
    let Some(host) = app.try_state::<Host>() else { return };
    let dnd = host.core.settings()["dnd"].as_bool().unwrap_or(false);
    let s = lock(&host.state);
    let look = if s.ringing {
        tray::Look::Ringing
    } else if s.unread && !s.busy {
        tray::Look::Unread
    } else if dnd && !s.busy {
        tray::Look::Dnd
    } else {
        tray::Look::Idle
    };
    let listen = host.core.listen();
    let detail = if s.detail.is_empty() {
        let addresses = phone_core::net::local_addresses();
        format!("{}:{}", addresses.first().map(String::as_str).unwrap_or("127.0.0.1"), listen["port"])
    } else {
        s.detail.clone()
    };
    if let Some(t) = tray::get(app) {
        t.set_look(look, &s.language, s.busy, &detail);
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(host) = app.try_state::<Host>() {
        lock(&host.state).unread = false;
    }
    update_tray(app);
}

fn hide_main(app: &AppHandle) {
    save_geometry(app);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

/// Places the incoming-call window at the bottom right of the screen's work area and shows it on top.
/// `height`: the card's height in CSS pixels, measured by the page, so every line and button shows.
fn show_incoming(app: &AppHandle, height: f64) {
    let Some(w) = app.get_webview_window("incoming") else { return };
    let height = height.clamp(INCOMING_SIZE.1, 560.0);
    let _ = w.set_size(tauri::LogicalSize::new(INCOMING_SIZE.0, height));
    let monitor = app
        .get_webview_window("main")
        .and_then(|m| if m.is_visible().unwrap_or(false) { m.current_monitor().ok().flatten() } else { None })
        .or_else(|| w.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let width = (INCOMING_SIZE.0 * scale) as i32;
        let height = (height * scale) as i32;
        let margin = (16.0 * scale) as i32;
        let x = area.position.x + area.size.width as i32 - width - margin;
        let y = area.position.y + area.size.height as i32 - height - margin;
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    let _ = w.set_always_on_top(true);
    let _ = w.show();
    let _ = w.set_focus();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

fn hide_incoming(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("incoming") {
        let _ = w.hide();
    }
}

fn save_geometry(app: &AppHandle) {
    let (Some(w), Some(host)) = (app.get_webview_window("main"), app.try_state::<Host>()) else { return };
    if !w.is_visible().unwrap_or(false) {
        return;
    }
    let maximized = w.is_maximized().unwrap_or(false);
    let scale = w.scale_factor().unwrap_or(1.0);
    if maximized {
        let mut current = host.core.settings()["window"].clone();
        if current.is_object() {
            current["max"] = json!(true);
            host.core.patch_settings(json!({ "window": current }));
        }
        return;
    }
    if let (Ok(pos), Ok(size)) = (w.outer_position(), w.inner_size()) {
        let window = json!({
            "x": (pos.x as f64 / scale).round(), "y": (pos.y as f64 / scale).round(),
            "w": (size.width as f64 / scale).round(), "h": (size.height as f64 / scale).round(),
            "max": false,
        });
        host.core.patch_settings(json!({ "window": window }));
    }
}

/// The saved geometry if some monitor still shows its top-left corner.
fn saved_geometry(app: &AppHandle, saved: &Value) -> Option<(f64, f64, f64, f64, bool)> {
    let (x, y, w, h) = (saved["x"].as_f64()?, saved["y"].as_f64()?, saved["w"].as_f64()?, saved["h"].as_f64()?);
    let monitors = app.available_monitors().ok()?;
    let visible = monitors.iter().any(|m| {
        let scale = m.scale_factor();
        let (mx, my) = (m.position().x as f64 / scale, m.position().y as f64 / scale);
        let (mw, mh) = (m.size().width as f64 / scale, m.size().height as f64 / scale);
        x + 40.0 >= mx && x + 40.0 < mx + mw && y + 10.0 >= my && y + 10.0 < my + mh
    });
    visible.then_some((x, y, w.max(MAIN_MIN.0), h.max(MAIN_MIN.1), saved["max"].as_bool().unwrap_or(false)))
}

/// `install-language.txt` written by the installer next to the program: (language, modification time).
fn install_language(dir: &std::path::Path) -> Option<(String, u64)> {
    let path = dir.join("install-language.txt");
    let text = std::fs::read_to_string(&path).ok()?;
    let language = text.trim().to_ascii_lowercase();
    if !matches!(language.as_str(), "ko" | "en" | "ja") {
        return None;
    }
    let stamp = std::fs::metadata(&path).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some((language, stamp.max(1)))
}

#[cfg(test)]
mod tests {
    use super::install_language;

    #[test]
    fn installer_language_file() {
        let dir = std::env::temp_dir().join(format!("mft-lang-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(install_language(&dir).is_none(), "no file: follow the system");
        std::fs::write(dir.join("install-language.txt"), "ja").unwrap();
        let (language, stamp) = install_language(&dir).unwrap();
        assert_eq!(language, "ja");
        assert!(stamp > 0);
        std::fs::write(dir.join("install-language.txt"), "xx").unwrap();
        assert!(install_language(&dir).is_none(), "unknown language ignored");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

struct DesktopHooks;

impl Hooks for DesktopHooks {
    fn incoming(&self, call: &Value) {
        let Some(app) = APP.get().cloned() else { return };
        let detail = describe(call);
        let inner = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(host) = inner.try_state::<Host>() {
                let mut s = lock(&host.state);
                s.ringing = true;
                s.detail = detail;
            }
            update_tray(&inner);
        });
        // The incoming window sizes itself to the caller's card and asks to be shown (present_incoming);
        // if it has not done so shortly, it is shown at its default size.
        let later = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            let inner = later.clone();
            let _ = later.run_on_main_thread(move || {
                let ringing = inner.try_state::<Host>().is_some_and(|h| lock(&h.state).ringing);
                let shown = inner.get_webview_window("incoming").is_some_and(|w| w.is_visible().unwrap_or(false));
                if ringing && !shown {
                    show_incoming(&inner, INCOMING_SIZE.1);
                }
            });
        });
    }

    fn call_changed(&self, call: Option<&Value>) {
        let Some(app) = APP.get().cloned() else { return };
        let call = call.cloned();
        let inner = app.clone();
        let _ = app.run_on_main_thread(move || {
            let mut open_main = false;
            if let Some(host) = inner.try_state::<Host>() {
                let mut s = lock(&host.state);
                match &call {
                    Some(c) => {
                        let state = c["state"].as_str().unwrap_or("");
                        s.ringing = state == "incoming";
                        s.busy = state != "ended";
                        s.detail = describe(c);
                        open_main = c["dir"] == "in" && matches!(state, "connecting" | "active");
                    }
                    None => {
                        s.ringing = false;
                        s.busy = false;
                        s.detail.clear();
                    }
                }
            }
            let ringing = call.as_ref().is_some_and(|c| c["state"] == "incoming");
            if !ringing {
                hide_incoming(&inner);
            }
            if open_main {
                show_main(&inner);
            }
            update_tray(&inner);
        });
    }

    fn message(&self, _key: &str, _entry: &Value, _name: &str) {
        let Some(app) = APP.get().cloned() else { return };
        let inner = app.clone();
        let _ = app.run_on_main_thread(move || {
            let focused = inner.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
            if !focused {
                if let Some(host) = inner.try_state::<Host>() {
                    lock(&host.state).unread = true;
                }
                update_tray(&inner);
            }
        });
    }

    fn settings_changed(&self, settings: &Value) {
        let Some(app) = APP.get().cloned() else { return };
        let dnd = settings["dnd"].as_bool().unwrap_or(false);
        // A chosen language switches the tray at once ("follow the system" is resolved by the page).
        let language = settings["language"].as_str().filter(|l| !l.is_empty()).map(str::to_string);
        let inner = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(language) = &language {
                apply_language(&inner, language);
            }
            if let (Some(t), Some(host)) = (tray::get(&inner), inner.try_state::<Host>()) {
                let language = lock(&host.state).language.clone();
                t.set_dnd(&language, dnd);
            }
            update_tray(&inner);
        });
    }
}

/// "Name (192.168.0.20)" or just the address.
fn describe(call: &Value) -> String {
    let host = call["host"].as_str().unwrap_or("");
    match call["name"].as_str().filter(|n| !n.is_empty()) {
        Some(name) => format!("{name} ({host})"),
        None => host.to_string(),
    }
}

// ---- commands from the pages ---------------------------------------------------------------------

#[tauri::command]
fn core_endpoint(app: AppHandle) -> Value {
    let host = host(&app);
    json!({
        "url": format!("ws://{}/ws?t={}", host.core.ui_addr(), host.core.token()),
        "mode": "desktop",
        "platform": std::env::consts::OS,
    })
}

/// The main page has drawn itself: show the window (unless the computer started the app into the tray).
#[tauri::command]
fn main_ready(app: AppHandle) {
    let host = host(&app);
    let show = {
        let mut s = lock(&host.state);
        let show = !s.shown_once && !s.start_hidden;
        s.shown_once = true;
        show
    };
    if show {
        show_main(&app);
    }
}

/// The tray menu and tooltip in `language` ("ko", "en", "ja").
fn apply_language(app: &AppHandle, language: &str) {
    let Some(host) = app.try_state::<Host>() else { return };
    let dnd = host.core.settings()["dnd"].as_bool().unwrap_or(false);
    lock(&host.state).language = language.to_string();
    if let Some(t) = tray::get(app) {
        t.set_language(language, dnd);
    }
    update_tray(app);
}

/// The page's language (it resolves "follow the system" to ko/en/ja).
#[tauri::command]
fn set_language(app: AppHandle, language: String) {
    apply_language(&app, &language);
}

/// The tray menu's current texts, for tests.
#[tauri::command]
fn tray_texts(app: AppHandle) -> Vec<String> {
    tray::get(&app).map(|t| t.texts()).unwrap_or_default()
}

/// What the tray shows (icon state, tooltip, menu texts), for tests.
#[tauri::command]
fn tray_state(app: AppHandle) -> Value {
    let Some(t) = tray::get(&app) else { return Value::Null };
    let (look, tip) = t.shown.lock().unwrap_or_else(|e| e.into_inner()).clone();
    json!({ "look": format!("{look:?}"), "tooltip": tip, "texts": t.texts() })
}

/// Picks a tray menu item as a click would (tests only: refused outside a test run).
#[tauri::command]
fn tray_menu(app: AppHandle, id: String) -> Result<(), String> {
    if !e2e() {
        return Err("only in test runs".into());
    }
    on_tray_menu(&app, &id);
    Ok(())
}

/// A test run (MYFACETALK_E2E): no single-instance hand-over, autostart is not written to the system.
fn e2e() -> bool {
    std::env::var_os("MYFACETALK_E2E").is_some()
}

/// A second copy on the same PC for trying calls (MYFACETALK_INSTANCE=2, `npm run start:2`): it runs
/// next to the first one with its own data folder, WebView2 profile and peer port (47554 + n − 1),
/// never hands over to the first copy and never writes autostart.
fn instance() -> Option<u16> {
    std::env::var("MYFACETALK_INSTANCE").ok().and_then(|n| n.trim().parse().ok()).filter(|&n| n > 1)
}

/// Runs next to another copy: tests and numbered instances.
fn side_by_side() -> bool {
    e2e() || instance().is_some()
}

/// "MyFaceTalk", or "MyFaceTalk (2)" for a numbered instance, so the two copies can be told apart.
pub(crate) fn app_title() -> String {
    match instance() {
        Some(n) => format!("MyFaceTalk ({n})"),
        None => "MyFaceTalk".into(),
    }
}

/// The WebView2 profile of a numbered instance (the first copy keeps Tauri's default).
static WEBVIEW_DIR: OnceLock<std::path::PathBuf> = OnceLock::new();

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<bool, String> {
    if side_by_side() {
        // Tests must not change the login items the user's own copy uses.
        return Ok(on);
    }
    let launcher = app.autolaunch();
    if on {
        launcher.enable().map_err(|e| e.to_string())?;
    } else if launcher.is_enabled().unwrap_or(false) {
        launcher.disable().map_err(|e| e.to_string())?;
    }
    launcher.is_enabled().map_err(|e| e.to_string())
}

/// The page measured its toolbar: that is the window's minimum width, and every start begins at it
/// (the saved position and height are kept).
#[tauri::command]
fn fit_min_width(app: AppHandle, width: f64) {
    let Some(w) = app.get_webview_window("main") else { return };
    let width = width.ceil().clamp(MAIN_MIN.0, 2000.0);
    let _ = w.set_min_size(Some(tauri::LogicalSize::new(width, MAIN_MIN.1)));
    let first = app.try_state::<Host>().is_some_and(|h| {
        let mut s = lock(&h.state);
        let first = !s.width_fitted;
        s.width_fitted = true;
        s.min_width = width;
        first
    });
    if first && !w.is_maximized().unwrap_or(false) {
        let scale = w.scale_factor().unwrap_or(1.0);
        let height = w.inner_size().map(|s| s.height as f64 / scale).unwrap_or(MAIN_SIZE.1);
        let _ = w.set_size(tauri::LogicalSize::new(width, height));
    }
}

#[tauri::command]
fn open_main(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn close_main(app: AppHandle) {
    hide_main(&app);
}

/// The incoming window has drawn the caller's card (`height` CSS pixels): size it, place it, show it.
#[tauri::command]
fn present_incoming(app: AppHandle, height: f64) {
    let ringing = app.try_state::<Host>().is_some_and(|h| lock(&h.state).ringing);
    if ringing {
        show_incoming(&app, height);
    }
}

#[tauri::command]
fn close_incoming(app: AppHandle) {
    hide_incoming(&app);
}

/// The tab the settings window opens on (read by its page once it loads).
static SETTINGS_TAB: Mutex<String> = Mutex::new(String::new());

/// Opens the settings window on `tab`, or brings it forward and switches the tab when it is open.
/// Its own window with a fixed size: it cannot be resized or maximized, and its pages never scroll.
fn open_settings_window(app: &AppHandle, tab: &str) {
    let tab = if tab.is_empty() { "general" } else { tab };
    if let Some(w) = app.get_webview_window("settings") {
        let _ = app.emit_to("settings", "settings-tab", tab);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    *lock(&SETTINGS_TAB) = tab.to_string();
    let built = window(app, "settings", "settings.html")
        .inner_size(SETTINGS_SIZE.0, SETTINGS_SIZE.1)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .center()
        .build();
    match built {
        Ok(w) => permissions::allow_media(&w),
        Err(e) => eprintln!("settings window: {e}"),
    }
}

#[tauri::command]
async fn open_settings(app: AppHandle, tab: String) {
    open_settings_window(&app, &tab);
}

#[tauri::command]
fn settings_tab() -> String {
    let tab = lock(&SETTINGS_TAB).clone();
    if tab.is_empty() { "general".into() } else { tab }
}

/// The settings page has drawn itself: show the window (it starts hidden, so it never flashes blank).
#[tauri::command]
fn settings_ready(app: AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Closes the settings window for good (its camera test, if any, ends with it).
#[tauri::command]
fn close_settings(app: AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.destroy();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    quit(&app);
}

fn quit(app: &AppHandle) {
    save_geometry(app);
    let core = host(app).core.clone();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        core.shutdown().await;
        app.exit(0);
    });
}

fn on_tray_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => show_main(app),
        "call" | "profile" => {
            show_main(app);
            let _ = app.emit_to("main", "host-action", id);
        }
        // Settings has its own window; built off the menu handler so the window loop is never waited on.
        "settings" | "about" => {
            let app = app.clone();
            let tab = if id == "about" { "about" } else { "general" };
            tauri::async_runtime::spawn(async move { open_settings_window(&app, tab) });
        }
        "dnd" => {
            let host = host(app);
            let dnd = !host.core.settings()["dnd"].as_bool().unwrap_or(false);
            host.core.patch_settings(json!({ "dnd": dnd }));
            DesktopHooks.settings_changed(&host.core.settings());
        }
        "quit" => quit(app),
        _ => {}
    }
}

fn window<'a>(app: &'a AppHandle, label: &str, page: &str) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(app_title())
        .decorations(false)
        .visible(false)
        .additional_browser_args(BROWSER_ARGS);
    let builder = match WEBVIEW_DIR.get() {
        Some(dir) => builder.data_directory(dir.clone()),
        None => builder,
    };
    #[cfg(target_os = "windows")]
    let builder = builder.shadow(true);
    builder
}

fn build_windows(app: &AppHandle, settings: &Value) -> tauri::Result<(WebviewWindow, WebviewWindow)> {
    let mut main = window(app, "main", "index.html").inner_size(MAIN_SIZE.0, MAIN_SIZE.1).min_inner_size(MAIN_MIN.0, MAIN_MIN.1).resizable(true);
    let mut maximize = false;
    match saved_geometry(app, &settings["window"]) {
        Some((x, y, w, h, max)) => {
            main = main.position(x, y).inner_size(w, h);
            maximize = max;
        }
        None => main = main.center(),
    }
    let main = main.build()?;
    if maximize {
        let _ = main.maximize();
    }
    let incoming = window(app, "incoming", "incoming.html")
        .inner_size(INCOMING_SIZE.0, INCOMING_SIZE.1)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .build()?;
    for w in [&main, &incoming] {
        permissions::allow_media(w);
    }
    Ok((main, incoming))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_hidden = std::env::args().any(|a| a == "--hidden");
    let mut builder = tauri::Builder::default();
    // Tests and numbered instances run their own copy next to the user's (own data folder and port),
    // so they must not hand over to it.
    if !side_by_side() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));
    }
    builder
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .invoke_handler(tauri::generate_handler![core_endpoint, main_ready, set_language, set_autostart, open_main, close_main, present_incoming, close_incoming, open_settings, settings_tab, settings_ready, close_settings, quit_app, tray_texts, tray_state, tray_menu, fit_min_width])
        .setup(move |app| {
            let handle = app.handle().clone();
            let _ = APP.set(handle.clone());
            let data_dir = match std::env::var_os("MYFACETALK_DATA_DIR") {
                Some(dir) => std::path::PathBuf::from(dir),
                None => app.path().app_data_dir()?,
            };
            let data_dir = match instance() {
                Some(n) => data_dir.join(format!("instance-{n}")),
                None => data_dir,
            };
            if instance().is_some() {
                let _ = WEBVIEW_DIR.set(data_dir.join("webview"));
            }
            let peer_port = std::env::var("MYFACETALK_PEER_PORT")
                .ok()
                .and_then(|p| p.parse().ok())
                .or_else(|| instance().map(|n| phone_core::store::DEFAULT_PEER_PORT + n - 1));
            let mut origins: Vec<String> = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"].map(String::from).to_vec();
            if let Some(dev) = &app.config().build.dev_url {
                origins.push(dev.origin().ascii_serialization());
            }
            let config = Config {
                data_dir,
                ui_bind: "127.0.0.1:0".parse().expect("address"),
                static_dir: None,
                allowed_origins: origins,
                peer_port,
                mode: "desktop".into(),
            };
            let core = tauri::async_runtime::block_on(Core::start(config, std::sync::Arc::new(DesktopHooks)))?;
            // The language chosen in the installer, once per install.
            if let Some((language, stamp)) = std::env::current_exe().ok().and_then(|exe| install_language(exe.parent()?)) {
                if core.settings()["installStamp"].as_u64() != Some(stamp) {
                    core.patch_settings(json!({ "language": language, "installStamp": stamp }));
                }
            }
            let settings = core.settings();
            let language = match settings["language"].as_str() {
                Some(l) if !l.is_empty() => l.to_string(),
                _ => "ko".to_string(),
            };
            let dnd = settings["dnd"].as_bool().unwrap_or(false);
            app.manage(Host { core, state: Mutex::new(HostState { language: language.clone(), start_hidden, ..Default::default() }) });
            let tray = tray::build(&handle, &language, dnd, on_tray_menu)?;
            app.manage(tray);
            let (main, incoming) = build_windows(&handle, &settings)?;
            let app_for_main = handle.clone();
            main.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    hide_main(&app_for_main);
                }
                // The minimum width holds however the window was sized (the system only limits dragging).
                WindowEvent::Resized(size) => {
                    if let (Some(host), Some(w)) = (app_for_main.try_state::<Host>(), app_for_main.get_webview_window("main")) {
                        let min = lock(&host.state).min_width;
                        let scale = w.scale_factor().unwrap_or(1.0);
                        let width = size.width as f64 / scale;
                        if min > 0.0 && size.width > 0 && width + 0.5 < min && !w.is_minimized().unwrap_or(false) {
                            let _ = w.set_size(tauri::LogicalSize::new(min, size.height as f64 / scale));
                        }
                    }
                }
                WindowEvent::Focused(true) => {
                    if let Some(host) = app_for_main.try_state::<Host>() {
                        lock(&host.state).unread = false;
                    }
                    update_tray(&app_for_main);
                }
                _ => {}
            });
            let app_for_incoming = handle.clone();
            incoming.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    hide_incoming(&app_for_incoming);
                }
            });
            update_tray(&handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MyFaceTalk")
        .run(|_app, event| {
            // The app keeps running in the tray when its windows are hidden; only "Quit" ends it.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
                api.prevent_exit();
            }
        });
}
