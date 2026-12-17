//! MyNetMeetingServer, the server with a window. The meeting server (the mymeet_server library) runs
//! in this process; the page (gui/src) is its window and calls the same commands as the web console
//! (`server_call` → mymeet_server::admin). This side does the rest: the frameless window, the tray,
//! starting with the system, the program's own data, and files and folders.

mod files;
mod helpwin;
mod printing;
mod winstate;

use mymeet_server::hub::Hub;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{IconMenuItem, Menu, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TRAY_ID: &str = "main-tray";
const WHO: &str = "Server window";

/// What the tray shows of the server (the page tells it: update_tray).
#[derive(Clone, Default, PartialEq)]
struct TrayInfo {
    listening: bool,
    meetings: u64,
    people: u64,
}

struct AppState {
    hub: Arc<Hub>,
    language: Mutex<String>,
    tray: Mutex<TrayInfo>,
    tray_key: Mutex<String>,
    shown_once: AtomicBool,
    minimized: bool,
}

fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

// ───────── the server

/// One command of the server (mymeet_server::admin::COMMANDS), as the web console has them.
#[tauri::command]
async fn server_call(app: AppHandle, cmd: String, args: Option<Value>) -> Result<Value, String> {
    let hub = state(&app).hub.clone();
    let args = args.unwrap_or_else(|| json!({}));
    // Some take time (an AI service's answer, opening sockets): not on the window's thread.
    let result = tauri::async_runtime::spawn_blocking(move || mymeet_server::admin::call(&hub, &cmd, &args, WHO)).await.map_err(|e| e.to_string())?;
    refresh_tray_from_hub(&app);
    result
}

/// Where things are, and how the program starts.
#[tauri::command]
fn program_info(app: AppHandle) -> Value {
    let hub = state(&app).hub.clone();
    let port = hub.cfg().port;
    json!({
        "dataDir": hub.data_dir, "configDir": files::config_dir(), "version": env!("CARGO_PKG_VERSION"),
        "autostart": autostart::enabled(), "startServer": files::data_get("startServer").as_bool().unwrap_or(true),
        "webConsole": format!("https://localhost:{port}/admin/"),
    })
}

#[tauri::command]
fn set_autostart(on: bool) -> Result<bool, String> {
    autostart::set(on)?;
    Ok(autostart::enabled())
}

// ───────── files

#[tauri::command]
fn open_path(path: String, reveal: Option<bool>) -> Result<(), String> {
    files::open_path(&path, reveal.unwrap_or(false))
}

#[tauri::command]
fn data_all() -> Value {
    files::data_all()
}

#[tauri::command]
fn data_set(key: String, value: Value) -> Result<(), String> {
    files::data_set(&key, value)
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

/// A text file the user picks (a certificate, its key): { name, text }, or null when cancelled.
#[tauri::command]
async fn read_text_file(app: AppHandle, extensions: Vec<String>) -> Result<Option<Value>, String> {
    use tauri_plugin_dialog::DialogExt;
    let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let mut dialog = app.dialog().file();
    if !exts.is_empty() {
        dialog = dialog.add_filter(exts.join(", ").to_uppercase(), &exts);
    }
    let Some(path) = dialog.blocking_pick_file().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 1024 * 1024 {
        return Err("files.tooLarge".into());
    }
    let text = std::fs::read_to_string(&path).map_err(|_| "files.notText".to_string())?;
    Ok(Some(json!({ "name": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), "text": text })))
}

/// A folder the user picks (the browser client's): its path, or null.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

// ───────── the window

#[tauri::command]
fn frontend_ready(app: AppHandle, window: WebviewWindow) {
    let s = state(&app);
    if !s.minimized || s.shown_once.load(Ordering::Relaxed) {
        let _ = window.show();
        winstate::after_show(&window);
        let _ = window.set_focus();
    }
    s.shown_once.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        winstate::after_show(&w);
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn hide_window(window: WebviewWindow) {
    winstate::keep(&window);
    let _ = window.hide();
}

#[tauri::command]
fn set_language(app: AppHandle, language: String) {
    *state(&app).language.lock().unwrap() = if language.starts_with("ko") { "ko".into() } else { "en".into() };
    refresh_tray(&app);
}

#[tauri::command]
fn update_tray(app: AppHandle) {
    refresh_tray_from_hub(&app);
}

/// Stops the server (every meeting ends) and closes the program.
#[tauri::command]
fn app_exit(app: AppHandle) {
    keep_and_quit(&app);
}

fn keep_and_quit(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        winstate::keep(&w);
    }
    quit(app);
}

fn quit(app: &AppHandle) {
    let hub = state(app).hub.clone();
    if hub.listening.load(Ordering::SeqCst) {
        mymeet_server::unbind(&hub);
    }
    app.exit(0);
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
        let window = window.as_ref().window();
        let Some(edge) = edge else { return window.start_dragging().map_err(|e| e.to_string()) };
        // The names are those of Tauri's own ResizeDirection, which only its inner crate exports.
        let direction = serde_json::from_value(Value::String(edge)).map_err(|e| e.to_string())?;
        window.start_resize_dragging(direction).map_err(|e| e.to_string())
    }
}

static MIN_PAGE_SIZE: Mutex<Option<(f64, f64)>> = Mutex::new(None);
static FRAME_EXTRA: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

/// The page's smallest size (logical px), measured from the title row and the toolbar. The OS minimum
/// binds the outer rect (with the invisible borders of a frameless window), so the border is added.
#[tauri::command]
fn set_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let (width, height) = (width.max(1.0), height.max(1.0));
    *MIN_PAGE_SIZE.lock().unwrap_or_else(|p| p.into_inner()) = Some((width, height));
    MIN_WAITS.store(true, Ordering::SeqCst);
    hold_min_size(&window);
    Ok(())
}

/// A new minimum waits to be given to the window: giving it while the window is maximized would end that.
static MIN_WAITS: AtomicBool = AtomicBool::new(false);

fn frame_extra(window: &WebviewWindow) -> (f64, f64) {
    let mut stored = FRAME_EXTRA.lock().unwrap_or_else(|p| p.into_inner());
    if !window.is_maximized().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
        if let (Ok(outer), Ok(inner), Ok(scale)) = (window.outer_size(), window.inner_size(), window.scale_factor()) {
            *stored = (f64::from(outer.width.saturating_sub(inner.width)) / scale, f64::from(outer.height.saturating_sub(inner.height)) / scale);
        }
    }
    *stored
}

/// Grows the window back to the minimum when Snap or another program made it smaller.
fn hold_min_size(window: &WebviewWindow) {
    let Some((min_w, min_h)) = *MIN_PAGE_SIZE.lock().unwrap_or_else(|p| p.into_inner()) else { return };
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    if MIN_WAITS.swap(false, Ordering::SeqCst) {
        let (extra_w, extra_h) = frame_extra(window);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(min_w + extra_w, min_h + extra_h)));
    }
    let (Ok(inner), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let size = inner.to_logical::<f64>(scale);
    if size.width + 0.5 < min_w || size.height + 0.5 < min_h {
        let _ = window.set_size(tauri::LogicalSize::new(size.width.max(min_w), size.height.max(min_h)));
    }
}

// ───────── starting with the system

mod autostart {
    //! Starts the program (in the tray, server running) when the user logs in: the Run key on Windows,
    //! a LaunchAgent on macOS, an autostart entry on Linux. A run with its own settings folder (the tests)
    //! keeps a marker there instead, so a test never changes how the user's computer starts.
    use std::path::PathBuf;

    #[cfg(not(target_os = "macos"))]
    const NAME: &str = "MyNetMeetingServer";

    fn exe() -> String {
        std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
    }

    fn test_marker() -> Option<PathBuf> {
        std::env::var_os("MYMEET_CONFIG_DIR").map(|d| PathBuf::from(d).join("autostart.test"))
    }

    pub fn enabled() -> bool {
        if let Some(marker) = test_marker() {
            return marker.exists();
        }
        imp::enabled()
    }

    pub fn set(on: bool) -> Result<(), String> {
        if let Some(marker) = test_marker() {
            return if on { std::fs::write(marker, super::autostart_line()).map_err(|e| e.to_string()) } else { std::fs::remove_file(marker).or(Ok(())) };
        }
        imp::set(on)
    }

    #[cfg(windows)]
    mod imp {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

        fn reg() -> Command {
            let dir = std::env::var_os("SystemRoot").map(std::path::PathBuf::from).unwrap_or_else(|| r"C:\Windows".into());
            let mut c = Command::new(dir.join("System32").join("reg.exe"));
            c.creation_flags(0x0800_0000);
            c
        }

        pub fn enabled() -> bool {
            reg().args(["query", KEY, "/v", super::NAME]).output().map(|o| o.status.success()).unwrap_or(false)
        }

        pub fn set(on: bool) -> Result<(), String> {
            let out = if on {
                reg().args(["add", KEY, "/v", super::NAME, "/t", "REG_SZ", "/d", &super::super::autostart_line(), "/f"]).output()
            } else {
                reg().args(["delete", KEY, "/v", super::NAME, "/f"]).output()
            }
            .map_err(|e| e.to_string())?;
            if out.status.success() || (!on && !enabled()) {
                Ok(())
            } else {
                Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
            }
        }
    }

    #[cfg(target_os = "macos")]
    mod imp {
        fn path() -> std::path::PathBuf {
            dirs::home_dir().unwrap_or_default().join("Library/LaunchAgents/com.shkwon.mynetmeeting-server.plist")
        }

        pub fn enabled() -> bool {
            path().exists()
        }

        pub fn set(on: bool) -> Result<(), String> {
            if !on {
                return std::fs::remove_file(path()).or(Ok(()));
            }
            let plist = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>com.shkwon.mynetmeeting-server</string><key>ProgramArguments</key><array><string>{}</string><string>--minimized</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
                super::exe()
            );
            std::fs::create_dir_all(path().parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::write(path(), plist).map_err(|e| e.to_string())
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    mod imp {
        fn path() -> std::path::PathBuf {
            dirs::config_dir().unwrap_or_default().join("autostart/mynetmeeting-server.desktop")
        }

        pub fn enabled() -> bool {
            path().exists()
        }

        pub fn set(on: bool) -> Result<(), String> {
            if !on {
                return std::fs::remove_file(path()).or(Ok(()));
            }
            let entry = format!("[Desktop Entry]\nType=Application\nName={}\nExec=\"{}\" --minimized\nX-GNOME-Autostart-enabled=true\n", super::NAME, super::exe());
            std::fs::create_dir_all(path().parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::write(path(), entry).map_err(|e| e.to_string())
        }
    }

    pub(super) fn exe_path() -> String {
        exe()
    }
}

/// The command line that starts the program with the system: in the tray.
fn autostart_line() -> String {
    format!("\"{}\" --minimized", autostart::exe_path())
}

// ───────── the tray

struct TrayText {
    show: &'static str,
    start: &'static str,
    stop: &'static str,
    web: &'static str,
    settings: &'static str,
    language: &'static str,
    guide: &'static str,
    about: &'static str,
    exit: &'static str,
    running: &'static str,
    stopped: &'static str,
}

fn tray_text(language: &str) -> TrayText {
    if language == "ko" {
        TrayText { show: "창 열기", start: "서버 시작", stop: "서버 중지", web: "브라우저에서 열기", settings: "서버 설정…", language: "언어", guide: "사용자 설명서", about: "정보", exit: "끝내기", running: "실행 중", stopped: "중지됨" }
    } else {
        TrayText { show: "Open window", start: "Start server", stop: "Stop server", web: "Open in browser", settings: "Server settings…", language: "Language", guide: "User's guide", about: "About", exit: "Exit", running: "running", stopped: "stopped" }
    }
}

/// The tray menu's pictures (32 × 32), made from the program's icons by test/tray-icons.mjs.
fn tray_picture(name: &str) -> Option<tauri::image::Image<'static>> {
    let bytes: &'static [u8] = match name {
        "running" => include_bytes!("../icons/tray/running.png"),
        "stopped" => include_bytes!("../icons/tray/stopped.png"),
        "open" => include_bytes!("../icons/tray/open.png"),
        "start" => include_bytes!("../icons/tray/start.png"),
        "stop" => include_bytes!("../icons/tray/stop.png"),
        "web" => include_bytes!("../icons/tray/web.png"),
        "settings" => include_bytes!("../icons/tray/settings.png"),
        "language" => include_bytes!("../icons/tray/language.png"),
        "ko" => include_bytes!("../icons/tray/ko.png"),
        "en" => include_bytes!("../icons/tray/en.png"),
        "check" => include_bytes!("../icons/tray/check.png"),
        "guide" => include_bytes!("../icons/tray/guide.png"),
        "about" => include_bytes!("../icons/tray/about.png"),
        "exit" => include_bytes!("../icons/tray/exit.png"),
        _ => return None,
    };
    tauri::image::Image::from_bytes(bytes).ok()
}

fn tray_status(info: &TrayInfo, text: &TrayText, language: &str) -> String {
    if !info.listening {
        return format!("MyNetMeetingServer — {}", text.stopped);
    }
    if language == "ko" {
        format!("MyNetMeetingServer — {} · 회의 {} · {}명", text.running, info.meetings, info.people)
    } else {
        format!("MyNetMeetingServer — {} · {} meetings · {} people", text.running, info.meetings, info.people)
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let s = state(app);
    let language = s.language.lock().unwrap().clone();
    let info = s.tray.lock().unwrap().clone();
    let text = tray_text(&language);
    let item = |id: &str, label: &str, enabled: bool, picture: &str| IconMenuItem::with_id(app, id, label, enabled, tray_picture(picture), None::<&str>);
    let separator = || PredefinedMenuItem::separator(app);
    let status = item("status", &tray_status(&info, &text, &language), false, if info.listening { "running" } else { "stopped" })?;
    let show = item("show", text.show, true, "open")?;
    let toggle = if info.listening { item("stop", text.stop, true, "stop")? } else { item("start", text.start, true, "start")? };
    let web = item("web", text.web, info.listening, "web")?;
    let settings = item("settings", text.settings, true, "settings")?;
    let korean = item("language:ko", "한국어", true, if language == "ko" { "check" } else { "ko" })?;
    let english = item("language:en", "English", true, if language == "ko" { "en" } else { "check" })?;
    let languages = Submenu::with_id_and_items(app, "language", text.language, true, &[&korean, &english])?;
    languages.set_icon(tray_picture("language"))?;
    let guide = item("guide", text.guide, true, "guide")?;
    let about = item("about", text.about, true, "about")?;
    let exit = item("exit", text.exit, true, "exit")?;
    Menu::with_items(app, &[&status, &separator()?, &show, &toggle, &web, &settings, &separator()?, &languages, &guide, &about, &separator()?, &exit])
}

fn tray_key(app: &AppHandle) -> String {
    let s = state(app);
    let info = s.tray.lock().unwrap().clone();
    format!("{}|{}|{}|{}", s.language.lock().unwrap(), info.listening, info.meetings, info.people)
}

/// The tray follows the server: running or not, how many meetings and people.
fn refresh_tray_from_hub(app: &AppHandle) {
    let hub = state(app).hub.clone();
    let status = hub.status();
    let info = TrayInfo {
        listening: status["listening"].as_bool().unwrap_or(false),
        meetings: status["meetings"].as_u64().unwrap_or(0),
        people: status["people"].as_u64().unwrap_or(0),
    };
    *state(app).tray.lock().unwrap() = info;
    refresh_tray(app);
}

fn refresh_tray(app: &AppHandle) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(tray) = app2.tray_by_id(TRAY_ID) else { return };
        let key = tray_key(&app2);
        let s = state(&app2);
        let changed = {
            let mut last = s.tray_key.lock().unwrap();
            if *last == key {
                false
            } else {
                *last = key;
                true
            }
        };
        if changed {
            if let Ok(menu) = tray_menu(&app2) {
                let _ = tray.set_menu(Some(menu));
            }
            let language = s.language.lock().unwrap().clone();
            let info = s.tray.lock().unwrap().clone();
            let _ = tray.set_tooltip(Some(tray_status(&info, &tray_text(&language), &language)));
        }
    });
}

fn tray_action(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main(app),
        "start" | "stop" => {
            let hub = state(app).hub.clone();
            let app2 = app.clone();
            let cmd = id.to_string();
            std::thread::spawn(move || {
                let r = mymeet_server::admin::call(&hub, &cmd, &json!({}), "Tray");
                if let Err(e) = r {
                    show_main(&app2);
                    let _ = app2.emit_to("main", "tray-command", json!({ "error": e }));
                }
                refresh_tray_from_hub(&app2);
                let _ = app2.emit_to("main", "tray-command", json!({ "command": "refresh" }));
            });
        }
        "web" => {
            let port = state(app).hub.cfg().port;
            let _ = open_url(format!("https://localhost:{port}/admin/"));
        }
        "settings" | "guide" | "about" => {
            show_main(app);
            let _ = app.emit_to("main", "tray-command", json!({ "command": id }));
        }
        "language:ko" | "language:en" => {
            let language = &id["language:".len()..];
            *state(app).language.lock().unwrap() = language.to_string();
            refresh_tray(app);
            let _ = app.emit_to("main", "tray-command", json!({ "language": language }));
        }
        "exit" => {
            // Nobody in a meeting: nothing to ask, and no page needed (it may be at the sign-in).
            let people = state(app).hub.status()["people"].as_u64().unwrap_or(0);
            if people == 0 {
                keep_and_quit(app);
                return;
            }
            show_main(app);
            let _ = app.emit_to("main", "tray-command", json!({ "command": "exit", "people": people }));
        }
        _ => {}
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    *state(app).tray_key.lock().unwrap() = tray_key(app);
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&tray_menu(app)?)
        .show_menu_on_left_click(false)
        .tooltip("MyNetMeetingServer")
        .on_menu_event(|app, event| tray_action(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)
}

// ───────── start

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

/// The WebView2 arguments of every window: windows sharing one data folder must all ask for the same ones,
/// or the second one is not made (HRESULT 0x8007139F).
pub(crate) fn browser_args() -> String {
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    // The tests: a port to drive the page.
    if let Some(port) = std::env::var("MYMEET_DEBUG_PORT").ok().filter(|p| p.parse::<u16>().is_ok()) {
        args.push_str(&format!(" --remote-debugging-port={port} --remote-allow-origins=*"));
    }
    args
}

/// A run with its own settings folder (the tests, the document pictures) keeps its own WebView2 folder
/// too: sharing the user's with a running copy would refuse its windows (other browser arguments).
pub(crate) fn webview_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("MYMEET_CONFIG_DIR").map(|d| std::path::PathBuf::from(d).join("webview2"))
}

fn welcome_script() -> &'static str {
    if std::env::var_os("MYMEET_CONFIG_DIR").is_some() {
        "globalThis.__MYMEET_NO_WELCOME__ = true;"
    } else {
        ""
    }
}

/// The window's own settings as they were kept on disk (data.json, beside the page's storage, which the
/// system writes late: a program that ends right after a change would lose it). Put back into the page's
/// storage before the page reads it, once per start.
fn kept_settings_script() -> String {
    let kept = files::data_get("windowSettings");
    if !kept.is_object() {
        return String::new();
    }
    let text = Value::String(kept.to_string());
    format!("try {{ if (!sessionStorage.getItem('mymeet.kept')) {{ sessionStorage.setItem('mymeet.kept', '1'); localStorage.setItem('mynetmeetingserver.settings.v1', {text}); }} }} catch {{ /* no storage here */ }}")
}

const INSTALL_LANGUAGE: &str = "install-language";

fn take_install_language(marker: &std::path::Path) -> Option<&'static str> {
    let text = std::fs::read_to_string(marker).ok()?;
    let _ = std::fs::remove_file(marker);
    match text.trim() {
        "ko" => Some("ko"),
        "en" => Some("en"),
        _ => None,
    }
}

fn install_language_script(language: Option<&str>) -> String {
    let Some(language) = language else { return String::new() };
    let token = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("window.__MYMEET_INSTALL__ = {{ language: '{language}', token: '{token}' }};")
}

/// The meeting server, in this process: its data folder (MYMEET_DATA_DIR, else the user's), opened
/// unless the user turned "start the server with the program" off. A port that is taken does not stop
/// the program: the window shows it, and the settings can change it.
fn start_server() -> Result<Arc<Hub>, String> {
    let data_dir = mymeet_server::config::default_data_dir();
    let running = mymeet_server::start(mymeet_server::Options { data_dir, web_root: None, port: None, quiet: true, ephemeral: false, sip_port: None, h323_port: None, ai_url: None, listen: false })?;
    if files::data_get("startServer").as_bool().unwrap_or(true) {
        if let Err(e) = mymeet_server::bind(&running.hub) {
            running.hub.log.error(format!("The server could not start: {e}"));
        }
    }
    Ok(running.hub)
}

pub fn run() {
    let minimized = std::env::args().any(|a| a == "--minimized");
    let mut builder = tauri::Builder::default();
    // A second start shows the running one's window. A run with its own settings folder (the tests,
    // the document pictures) stands alone: it must never reach the user's program.
    if std::env::var_os("MYMEET_CONFIG_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));
    }
    let hub = match start_server() {
        Ok(hub) => hub,
        Err(e) => {
            eprintln!("MyNetMeetingServer could not start: {e}");
            std::process::exit(1);
        }
    };
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { hub, language: Mutex::new("en".into()), tray: Mutex::new(TrayInfo::default()), tray_key: Mutex::new(String::new()), shown_once: AtomicBool::new(false), minimized })
        .setup(move |app| {
            let handle = app.handle().clone();
            let install_language = take_install_language(&files::config_dir().join(INSTALL_LANGUAGE));
            if let Some(language) = install_language {
                *state(app.handle()).language.lock().unwrap() = language.into();
            }
            let mut main = WebviewWindowBuilder::new(app, "main", WebviewUrl::default());
            if let Some(dir) = webview_dir() {
                main = main.data_directory(dir);
            }
            let window = main
                .title("MyNetMeetingServer")
                .decorations(false)
                .shadow(true)
                .min_inner_size(960.0, 640.0)
                .inner_size(1360.0, 860.0)
                .center()
                .visible(false)
                .additional_browser_args(&browser_args())
                .initialization_script(build_info())
                .initialization_script(kept_settings_script())
                .initialization_script(install_language_script(install_language))
                .initialization_script(welcome_script())
                .build()?;
            helpwin::allow_clipboard(&window);
            // The size and place it was left with (else the size above, in the middle of the screen).
            winstate::restore(&window);
            winstate::follow(&window);
            if !minimized {
                let unshown = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(15));
                    if !unshown.is_visible().unwrap_or(true) {
                        let _ = unshown.show();
                    }
                });
            }
            let held = window.clone();
            let events_handle = handle.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    // Alt+F4 and the taskbar's close: the page decides (to the tray, or exit).
                    api.prevent_close();
                    let _ = events_handle.emit_to("main", "tray-command", json!({ "command": "closeWindow" }));
                }
                tauri::WindowEvent::Destroyed => quit(&events_handle),
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            refresh_tray_from_hub(&handle);
            build_tray(&handle)?;
            // The tray follows meetings that start and end without the window (every 3 s, cheap).
            let ticker = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(3));
                refresh_tray_from_hub(&ticker);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            server_call,
            program_info,
            set_autostart,
            open_path,
            data_all,
            data_set,
            save_text_file,
            read_text_file,
            pick_folder,
            frontend_ready,
            show_window,
            hide_window,
            set_language,
            update_tray,
            app_exit,
            open_url,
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
        .expect("error while running MyNetMeetingServer");
}

#[cfg(test)]
mod tests {
    #[test]
    fn tray_menu_pictures_and_words() {
        for name in ["running", "stopped", "open", "start", "stop", "web", "settings", "language", "ko", "en", "check", "guide", "about", "exit"] {
            let image = super::tray_picture(name).unwrap_or_else(|| panic!("no tray picture {name}"));
            assert_eq!((image.width(), image.height()), (32, 32), "{name}");
            assert!(image.rgba().chunks(4).any(|p| p[3] > 0), "{name} is empty");
        }
        for language in ["ko", "en"] {
            let w = super::tray_text(language);
            for text in [w.show, w.start, w.stop, w.web, w.settings, w.language, w.guide, w.about, w.exit, w.running, w.stopped] {
                assert!(!text.trim().is_empty(), "{language}");
            }
            let busy = super::TrayInfo { listening: true, meetings: 2, people: 5 };
            assert!(super::tray_status(&busy, &w, language).contains('5'));
        }
    }

    #[test]
    fn dates_and_the_install_language() {
        assert_eq!(super::date_of(1_796_860_800), "2026-12-10");
        let dir = std::env::temp_dir().join(format!("mymeet-server-install-language-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let marker = dir.join(super::INSTALL_LANGUAGE);
        std::fs::write(&marker, "ko\r\n").unwrap();
        assert_eq!(super::take_install_language(&marker), Some("ko"));
        assert_eq!(super::take_install_language(&marker), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
