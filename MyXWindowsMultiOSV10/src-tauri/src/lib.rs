//! MyXWindows: the X server (myx-core), its windows (myx-native) and the managing window in one program.
//!
//! The page talks to the server through one command, `x_api` (engine.rs `Engine::call`), and hears the
//! server's events as `x-event`. The other commands are the window's and the tray's: the title row is drawn
//! by the page (no system title bar), so moving, resizing and the minimum size are done here.

mod access;
mod desk;
mod engine;
mod reach;
mod helpwin;
mod printing;
mod system;
mod xwin;

use engine::{Engine, Event, Show};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{IconMenuItem, Menu, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TRAY_ID: &str = "main-tray";

struct AppState {
    engine: Arc<Engine>,
    language: Mutex<String>,
    /// Started with --minimized (the login autostart): the window stays hidden.
    minimized: bool,
    shown_once: AtomicBool,
    /// What the tray menu last showed (tray_key): the menu is made anew only when that changes.
    tray_key: Mutex<String>,
    /// The programs connected, for the tray.
    programs: AtomicUsize,
}

fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

// ───────── the server

/// Every command of the server (engine.rs).
#[tauri::command]
async fn x_api(app: AppHandle, command: String, args: Option<Value>) -> Result<Value, String> {
    let engine = state(&app).engine.clone();
    let result = tauri::async_runtime::spawn_blocking(move || engine.call(&command, args.unwrap_or(Value::Null)))
        .await
        .map_err(|e| e.to_string())?;
    refresh_tray(&app);
    result
}

// ───────── the window

#[tauri::command]
fn frontend_ready(app: AppHandle, window: WebviewWindow) {
    let s = state(&app);
    if !s.minimized || s.shown_once.load(Ordering::Relaxed) {
        present(&window);
    }
    s.shown_once.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

/// Shows a window and gives it the keyboard. A quiet run (the tests) leaves the keyboard where it is.
fn present(window: &WebviewWindow) {
    #[cfg(windows)]
    if system::quiet() {
        #[link(name = "user32")]
        extern "system" {
            fn ShowWindow(hwnd: *mut std::ffi::c_void, command: i32) -> i32;
        }
        const SW_SHOWNOACTIVATE: i32 = 4;
        if let Ok(hwnd) = window.hwnd() {
            // SAFETY: a plain Win32 call on this window's own handle.
            unsafe { ShowWindow(hwnd.0 as _, SW_SHOWNOACTIVATE) };
        }
        return;
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        present(&w);
    }
}

#[tauri::command]
fn hide_window(window: WebviewWindow) {
    let _ = window.hide();
}

#[tauri::command]
fn set_language(app: AppHandle, language: String) {
    *state(&app).language.lock().unwrap() = if language.starts_with("ko") { "ko".into() } else { "en".into() };
    refresh_tray(&app);
}

#[tauri::command]
fn app_exit(app: AppHandle) {
    quit(&app);
}

fn quit(app: &AppHandle) {
    state(app).engine.close_web();
    state(app).engine.close_desks();
    state(app).engine.reach.close_all();
    state(app).engine.stop();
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

/// Moves (no edge) or resizes (edge = "SouthEast", …) the frameless window from where the pointer is.
/// On Windows the system's own move / size loop is asked for (WM_SYSCOMMAND), which starts from the
/// cursor; elsewhere Tauri's dragging.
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
        use tauri_runtime::ResizeDirection;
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
        window.as_ref().window().start_resize_dragging(direction).map_err(|e| e.to_string())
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
    if !window.is_maximized().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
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

// ───────── the tray

struct TrayText {
    show: &'static str,
    settings: &'static str,
    start: &'static str,
    stop: &'static str,
    restart: &'static str,
    disconnect_all: &'static str,
    language: &'static str,
    autostart: &'static str,
    on: &'static str,
    off: &'static str,
    guide: &'static str,
    tutorial: &'static str,
    about: &'static str,
    exit: &'static str,
    running: &'static str,
    stopped: &'static str,
    display: &'static str,
    programs: &'static str,
}

fn tray_text(language: &str) -> TrayText {
    if language == "ko" {
        TrayText {
            show: "창 열기",
            settings: "환경 설정…",
            start: "서버 시작",
            stop: "서버 중지",
            restart: "서버 다시 시작",
            disconnect_all: "모든 프로그램 연결 끊기",
            language: "언어",
            autostart: "로그인할 때 시작",
            on: "켜짐",
            off: "꺼짐",
            guide: "사용 설명서",
            tutorial: "튜토리얼",
            about: "정보",
            exit: "종료",
            running: "실행 중",
            stopped: "중지됨",
            display: "디스플레이",
            programs: "프로그램",
        }
    } else {
        TrayText {
            show: "Open window",
            settings: "Preferences…",
            start: "Start server",
            stop: "Stop server",
            restart: "Restart server",
            disconnect_all: "Disconnect all programs",
            language: "Language",
            autostart: "Start at login",
            on: "on",
            off: "off",
            guide: "User's guide",
            tutorial: "Tutorial",
            about: "About",
            exit: "Exit",
            running: "running",
            stopped: "stopped",
            display: "display",
            programs: "programs",
        }
    }
}

/// The tray menu's pictures, made from the app's own icons by test/tray-icons.mjs (32 × 32, drawn at 16 × 16).
fn tray_picture(name: &str) -> Option<tauri::image::Image<'static>> {
    let bytes: &'static [u8] = match name {
        "running" => include_bytes!("../icons/tray/running.png"),
        "stopped" => include_bytes!("../icons/tray/stopped.png"),
        "open" => include_bytes!("../icons/tray/open.png"),
        "settings" => include_bytes!("../icons/tray/settings.png"),
        "start" => include_bytes!("../icons/tray/start.png"),
        "stop" => include_bytes!("../icons/tray/stop.png"),
        "restart" => include_bytes!("../icons/tray/restart.png"),
        "disconnectAll" => include_bytes!("../icons/tray/disconnectAll.png"),
        "language" => include_bytes!("../icons/tray/language.png"),
        "ko" => include_bytes!("../icons/tray/ko.png"),
        "en" => include_bytes!("../icons/tray/en.png"),
        "check" => include_bytes!("../icons/tray/check.png"),
        "autostart" => include_bytes!("../icons/tray/autostart.png"),
        "guide" => include_bytes!("../icons/tray/guide.png"),
        "tutorial" => include_bytes!("../icons/tray/tutorial.png"),
        "about" => include_bytes!("../icons/tray/about.png"),
        "exit" => include_bytes!("../icons/tray/exit.png"),
        _ => return None,
    };
    tauri::image::Image::from_bytes(bytes).ok()
}

/// "실행 중 · 디스플레이 :0 · 프로그램 1" / "중지됨".
fn tray_status(app: &AppHandle) -> String {
    let s = state(app);
    let text = tray_text(&s.language.lock().unwrap());
    match s.engine.display() {
        Some(n) => format!("{} · {} :{n} · {} {}", text.running, text.display, text.programs, s.programs.load(Ordering::Relaxed)),
        None => text.stopped.to_string(),
    }
}

/// The tray menu: the state, the window, the server, language and start at login, help, exit. Every item has
/// a picture; the chosen language and the start-at-login state are shown by a check picture.
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let s = state(app);
    let language = s.language.lock().unwrap().clone();
    let text = tray_text(&language);
    let running = s.engine.is_running();
    let programs = s.programs.load(Ordering::Relaxed);
    let autostart = system::autostart_enabled();
    let item = |id: &str, label: &str, enabled: bool, picture: &str| IconMenuItem::with_id(app, id, label, enabled, tray_picture(picture), None::<&str>);
    let separator = || PredefinedMenuItem::separator(app);
    let status = item("status", &format!("MyXWindows — {}", tray_status(app)), false, if running { "running" } else { "stopped" })?;
    let show = item("show", text.show, true, "open")?;
    let settings = item("preferences", text.settings, true, "settings")?;
    let start = item("start", text.start, !running, "start")?;
    let stop = item("stop", text.stop, running, "stop")?;
    let restart = item("restart", text.restart, running, "restart")?;
    let disconnect = item("disconnectAll", text.disconnect_all, programs > 0, "disconnectAll")?;
    let korean = item("language:ko", "한국어", true, if language == "ko" { "check" } else { "ko" })?;
    let english = item("language:en", "English", true, if language == "ko" { "en" } else { "check" })?;
    let languages = Submenu::with_id_and_items(app, "language", text.language, true, &[&korean, &english])?;
    languages.set_icon(tray_picture("language"))?;
    let login = item("autostart", &format!("{} ({})", text.autostart, if autostart { text.on } else { text.off }), true, if autostart { "check" } else { "autostart" })?;
    let guide = item("guide", text.guide, true, "guide")?;
    let tutorial = item("tutorial", text.tutorial, true, "tutorial")?;
    let about = item("about", text.about, true, "about")?;
    let exit = item("exit", text.exit, true, "exit")?;
    Menu::with_items(
        app,
        &[
            &status,
            &separator()?,
            &show,
            &settings,
            &separator()?,
            &start,
            &stop,
            &restart,
            &disconnect,
            &separator()?,
            &languages,
            &login,
            &separator()?,
            &guide,
            &tutorial,
            &about,
            &separator()?,
            &exit,
        ],
    )
}

fn tray_tooltip(app: &AppHandle) -> String {
    format!("MyXWindows — {}", tray_status(app))
}

/// Everything the tray menu shows: language, running, port, programs, start at login.
fn tray_key(app: &AppHandle) -> String {
    let s = state(app);
    let language = s.language.lock().unwrap().clone();
    format!("{language}|{:?}|{}|{}", s.engine.display(), s.programs.load(Ordering::Relaxed), system::autostart_enabled())
}

/// The tray's menu (what is enabled, the state line, the checks) and tooltip, after any change. The menu
/// is replaced only when what it shows has changed: replacing it closes it if it is open, and the page's
/// calls (the preview, the status) come every few seconds.
fn refresh_tray(app: &AppHandle) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(tray) = app2.tray_by_id(TRAY_ID) else { return };
        let key = tray_key(&app2);
        let s = state(&app2);
        let changed = {
            let mut last = s.tray_key.lock().unwrap();
            if *last == key { false } else { *last = key; true }
        };
        if changed {
            if let Ok(menu) = tray_menu(&app2) {
                let _ = tray.set_menu(Some(menu));
            }
            let _ = tray.set_tooltip(Some(tray_tooltip(&app2)));
        }
    });
}

/// A server command from the tray, through the same calls as the window's, off the menu's thread.
fn tray_server_call(app: &AppHandle, command: &'static str, args: serde_json::Value) {
    let engine = state(app).engine.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        // A start that fails says so in the log itself.
        let _ = engine.call(command, args);
        refresh_tray(&app);
        let _ = app.emit_to("main", "tray-command", serde_json::json!({ "refresh": true }));
    });
}

/// What a tray menu item does. The window's own commands (preferences, help, about) are run by its page.
fn tray_action(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main(app),
        "preferences" | "guide" | "tutorial" | "about" => {
            let _ = app.emit_to("main", "tray-command", serde_json::json!({ "command": id }));
        }
        "start" => tray_server_call(app, "start", serde_json::json!({})),
        "stop" => tray_server_call(app, "stop", serde_json::json!({})),
        "restart" => tray_server_call(app, "restart", serde_json::json!({})),
        "disconnectAll" => tray_server_call(app, "disconnectAll", serde_json::json!({})),
        "autostart" => tray_server_call(app, "setAutostart", serde_json::json!({ "enabled": !system::autostart_enabled() })),
        "language:ko" | "language:en" => {
            let language = &id["language:".len()..];
            *state(app).language.lock().unwrap() = language.to_string();
            refresh_tray(app);
            let _ = app.emit_to("main", "tray-command", serde_json::json!({ "language": language }));
        }
        "exit" => quit(app),
        _ => {}
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    let key = tray_key(app);
    *state(app).tray_key.lock().unwrap() = key;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&tray_menu(app)?)
        .show_menu_on_left_click(false)
        .tooltip(tray_tooltip(app))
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
    let info = serde_json::json!({ "version": env!("CARGO_PKG_VERSION"), "date": date_of(unix), "commit": env!("BUILD_COMMIT") });
    format!("globalThis.__MYX_BUILD__ = {info};")
}

/// The program's own files (dist/), in it. The one place of `generate_context!`: each carries them all.
fn context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

fn files() -> access::Files {
    let c = std::sync::Mutex::new(context());
    Arc::new(move |path| c.lock().unwrap_or_else(|p| p.into_inner()).assets().get(&path.into()).map(|b| b.into_owned()))
}

pub fn run() {
    if std::env::args().any(|a| a == "--web") {
        std::process::exit(access::run(files()));
    }
    // Windows can be put to a place only by way of X11: a Wayland system has that as well (a menu must open
    // beside its button). Nothing else runs yet, so the environment may be changed.
    #[cfg(target_os = "linux")]
    if std::env::var_os("DISPLAY").is_some() && std::env::var_os("GDK_BACKEND").is_none() {
        unsafe { std::env::set_var("GDK_BACKEND", "x11") };
    }
    let minimized = std::env::args().any(|a| a == "--minimized");
    // A quiet run draws no program's window on this screen.
    let windows = if system::no_windows() || !xwin::wanted() { None } else { xwin::start(files()).inspect_err(|e| eprintln!("no way to the X windows: {e}")).ok() };
    let show = match &windows {
        _ if system::no_windows() => Show::Nothing,
        Some(w) => Show::Stage(w.stage()),
        None => Show::Native,
    };
    let (engine, events) = Engine::new(system::config_dir().join("config.json"), show);
    *engine::lock(&engine.files) = Some(files());
    let start_listening = engine.settings().start_listening;

    let mut builder = tauri::Builder::default();
    // A second start shows the running one's window instead (one server per user). A run with its own
    // settings file (the tests, the document pictures) stands alone: it must never reach the user's app.
    if !system::standalone() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { engine: engine.clone(), language: Mutex::new("en".into()), minimized, shown_once: AtomicBool::new(false), tray_key: Mutex::new(String::new()), programs: AtomicUsize::new(0) })
        .setup(move |app| {
            let handle = app.handle().clone();
            if start_listening {
                // Off this thread: looking for a free display can take a moment. A failure is in the log and the status.
                let engine = engine.clone();
                std::thread::spawn(move || drop(engine.start()));
            }
            std::thread::spawn(move || engine.follow_web());
            if let Some(w) = windows {
                w.open(handle.clone());
            }
            // The first start after installing opens in the installer's language (windows/hooks.nsh).
            let install_language = take_install_language(&system::config_dir().join(INSTALL_LANGUAGE));
            if let Some(language) = install_language {
                *state(app.handle()).language.lock().unwrap() = language.into();
            }
            // No system title bar: the page's title row carries the icon, name, menus and the
            // window buttons, and is the drag area (src/app.js renderMenubar).
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("MyXWindows")
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 600.0)
                .inner_size(1400.0, 880.0)
                .center()
                .visible(false)
                .initialization_script(build_info())
                .initialization_script(install_language_script(install_language))
                .initialization_script(welcome_script());
            if system::quiet() {
                builder = builder.focused(false).position(-6000.0, 0.0);
            }
            let window = builder.build()?;
            // The page shows the window once drawn; if it never does, it is shown anyway (not when
            // started minimized, where the tray is the way in).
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
                    // Alt+F4 and the taskbar's close act like the title row's close button.
                    // The server keeps running in the tray: only the tray's Exit ends the program.
                    api.prevent_close();
                    let _ = held.hide();
                }
                tauri::WindowEvent::Destroyed => quit(&events_handle),
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            build_tray(&handle)?;
            // The server's events go to the page as "x-event"; status changes also to the tray.
            std::thread::spawn(move || {
                for event in events {
                    if let Event::Clients { clients } = &event {
                        state(&handle).programs.store(clients.as_array().map_or(0, Vec::len), Ordering::Relaxed);
                    }
                    if !matches!(event, Event::Log(_)) {
                        refresh_tray(&handle);
                    }
                    let _ = handle.emit("x-event", &event);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            x_api,
            frontend_ready,
            show_window,
            hide_window,
            set_language,
            app_exit,
            open_url,
            save_text_file,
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
        .run(context())
        .expect("error while running MyXWindows");
}

/// A run with its own settings (the tests, the document pictures: MYX_CONFIG_DIR) does
/// not offer the tutorial over the start page (src/app.js boot): it would cover what they look at.
fn welcome_script() -> &'static str {
    if system::standalone() {
        "globalThis.__MYX_NO_WELCOME__ = true;"
    } else {
        ""
    }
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

/// Hands the installer's language to the page (src/settings.js applyInstallLanguage). The token
/// tells a reload of the page from a new installation, so a reload does not undo a later choice.
fn install_language_script(language: Option<&str>) -> String {
    let Some(language) = language else { return String::new() };
    let token = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("window.__MYX_INSTALL__ = {{ language: '{language}', token: '{token}' }};")
}

#[cfg(test)]
mod tests {
    /// Every picture of the tray menu is there and decodes, and every item has its words in both languages.
    #[test]
    fn tray_menu_pictures_and_words() {
        for name in ["running", "stopped", "open", "settings", "start", "stop", "restart", "disconnectAll", "language", "ko", "en", "check", "autostart", "guide", "tutorial", "about", "exit"] {
            let image = super::tray_picture(name).unwrap_or_else(|| panic!("no tray picture {name}"));
            assert_eq!((image.width(), image.height()), (32, 32), "{name}");
            assert!(image.rgba().chunks(4).any(|p| p[3] > 0), "{name} is empty");
        }
        assert!(super::tray_picture("nothing").is_none());
        for language in ["ko", "en"] {
            let w = super::tray_text(language);
            for text in [w.show, w.settings, w.start, w.stop, w.restart, w.disconnect_all, w.language, w.autostart, w.on, w.off, w.guide, w.tutorial, w.about, w.exit, w.running, w.stopped, w.display, w.programs] {
                assert!(!text.trim().is_empty(), "{language}");
            }
        }
        assert_eq!(super::tray_text("ko").exit, "종료");
        assert_eq!(super::tray_text("en").show, "Open window");
    }

    #[test]
    fn install_language_is_read_once() {
        let dir = std::env::temp_dir().join(format!("myx-install-language-{}", std::process::id()));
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
    fn dates() {
        assert_eq!(super::date_of(0), "1970-01-01");
        assert_eq!(super::date_of(1_796_860_800), "2026-12-10");
    }
}
