//! MyVNCServer desktop app: runs the VNC server (myvnc-core) inside the app and shows its window
//! (the same page as the browser admin console, src/) with a tray icon.
//!
//! The page talks to the server through one command, `vnc_api` (the same commands as POST /api/<cmd>
//! of the web port), and hears the server's events as `vnc-event`. The other commands are the window's
//! and the tray's: the title row is drawn by the page (no system title bar), so moving, resizing and
//! the minimum size are done here.

use myvnc_core::config::{config_dir, default_path, Config};
use myvnc_core::events::Event;
use myvnc_core::identity::Identity;
use myvnc_core::Server;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TRAY_ID: &str = "main-tray";

struct AppState {
    server: Arc<Server>,
    close_to_tray: AtomicBool,
    language: Mutex<String>,
    /// Started with --minimized (the login autostart): the window stays hidden.
    minimized: bool,
    shown_once: AtomicBool,
}

fn state(app: &AppHandle) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

// ───────── the server

/// Every admin command of the server (core/src/api.rs), the same as the web port's /api/<command>.
#[tauri::command]
async fn vnc_api(app: AppHandle, command: String, args: Option<Value>) -> Result<Value, String> {
    let server = state(&app).server.clone();
    let result = tauri::async_runtime::spawn_blocking(move || myvnc_core::api::call(&server, &command, args.unwrap_or(Value::Null)))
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
        let _ = window.show();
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
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn hide_window(window: WebviewWindow) {
    let _ = window.hide();
}

#[tauri::command]
fn set_close_to_tray(app: AppHandle, enabled: bool) {
    state(&app).close_to_tray.store(enabled, Ordering::Relaxed);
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
    state(app).server.stop();
    app.exit(0);
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("vnc://") || url.starts_with("mailto:")) {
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

/// Installs, removes, starts or stops the service (service mode). The system asks the user for
/// administrator rights; the answer is the command's message.
#[tauri::command]
async fn service_action(action: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || myvnc_core::service::run_elevated(&action)).await.map_err(|e| e.to_string())?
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
    start: &'static str,
    stop: &'static str,
    exit: &'static str,
    running: &'static str,
    stopped: &'static str,
    viewers: &'static str,
}

fn tray_text(language: &str) -> TrayText {
    if language == "ko" {
        TrayText { show: "창 열기", start: "서버 시작", stop: "서버 중지", exit: "끝내기", running: "실행 중", stopped: "중지됨", viewers: "뷰어" }
    } else {
        TrayText { show: "Open window", start: "Start server", stop: "Stop server", exit: "Exit", running: "running", stopped: "stopped", viewers: "viewers" }
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let s = state(app);
    let text = tray_text(&s.language.lock().unwrap());
    let running = s.server.is_running();
    let show = MenuItem::with_id(app, "show", text.show, true, None::<&str>)?;
    let start = MenuItem::with_id(app, "start", text.start, !running, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", text.stop, running, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", text.exit, true, None::<&str>)?;
    Menu::with_items(app, &[&show, &PredefinedMenuItem::separator(app)?, &start, &stop, &PredefinedMenuItem::separator(app)?, &exit])
}

fn tray_tooltip(app: &AppHandle) -> String {
    let s = state(app);
    let text = tray_text(&s.language.lock().unwrap());
    let running = s.server.is_running();
    let viewers = s.server.shared.active_count();
    let port = s.server.shared.bound.lock().unwrap().rfb_port;
    if running {
        format!("MyVNCServer — {} · :{port} · {viewers} {}", text.running, text.viewers)
    } else {
        format!("MyVNCServer — {}", text.stopped)
    }
}

/// The tray's menu (start / stop enabled by the state) and tooltip, after any change.
fn refresh_tray(app: &AppHandle) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(tray) = app2.tray_by_id(TRAY_ID) else { return };
        if let Ok(menu) = tray_menu(&app2) {
            let _ = tray.set_menu(Some(menu));
        }
        let _ = tray.set_tooltip(Some(tray_tooltip(&app2)));
    });
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&tray_menu(app)?)
        .show_menu_on_left_click(false)
        .tooltip(tray_tooltip(app))
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "start" => {
                let server = state(app).server.clone();
                let app = app.clone();
                std::thread::spawn(move || {
                    if let Err(e) = server.start() {
                        server.shared.events.error("log.startFailed", serde_json::json!({ "error": e }), format!("Could not start: {e}"));
                    }
                    refresh_tray(&app);
                });
            }
            "stop" => {
                state(app).server.stop();
                refresh_tray(app);
            }
            "exit" => quit(app),
            _ => {}
        })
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
    format!("globalThis.__MYVNC_BUILD__ = {info};")
}

pub fn run() {
    let minimized = std::env::args().any(|a| a == "--minimized");
    let path = std::env::var_os("MYVNC_CONFIG").map(std::path::PathBuf::from).unwrap_or_else(default_path);
    let mut cfg = Config::load(&path);
    if std::env::var_os("MYVNC_TEST_PATTERN").is_some() {
        cfg.capture = "test".into();
    }
    let identity = match Identity::load_or_create(path.parent().map(|p| p.to_path_buf()).as_deref().unwrap_or(&config_dir())) {
        Ok(id) => id,
        Err(e) => {
            eprintln!("Could not create the server identity: {e}");
            std::process::exit(1);
        }
    };
    let web_root = std::env::var_os("MYVNC_WEB_ROOT").map(std::path::PathBuf::from);
    let start_listening = cfg.start_listening;
    let server = Server::new(Some(path), cfg, identity, web_root);

    tauri::Builder::default()
        // A second start shows the running one's window instead (one server per user).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { server: server.clone(), close_to_tray: AtomicBool::new(true), language: Mutex::new("en".into()), minimized, shown_once: AtomicBool::new(false) })
        .setup(move |app| {
            let handle = app.handle().clone();
            // With the service running, it is the server: this window would only collide on the ports.
            let service_runs = myvnc_core::service::status().state == "running";
            if service_runs {
                server.shared.events.info("log.serviceRuns", serde_json::json!({ "config": myvnc_core::service::service_config().to_string_lossy() }), "The service is running and shares this computer; this window does not start a second server");
            }
            if start_listening && !service_runs {
                if let Err(e) = server.start() {
                    server.shared.events.error("log.startFailed", serde_json::json!({ "error": e }), format!("Could not start: {e}"));
                }
            }
            // No system title bar: the page's title row carries the icon, name, menus and the
            // window buttons, and is the drag area (src/app.js renderMenubar).
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("MyVNCServer")
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 600.0)
                .inner_size(1400.0, 880.0)
                .center()
                .visible(false)
                .initialization_script(build_info())
                .build()?;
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
                    if state(&events_handle).close_to_tray.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = held.hide();
                    }
                }
                tauri::WindowEvent::Destroyed => quit(&events_handle),
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            build_tray(&handle)?;
            // The server's events go to the page as "vnc-event"; status changes also to the tray.
            let rx = server.shared.events.subscribe();
            std::thread::spawn(move || {
                for event in rx {
                    if matches!(event, Event::Status { .. } | Event::Clients { .. }) {
                        refresh_tray(&handle);
                    }
                    let _ = handle.emit("vnc-event", &event);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vnc_api,
            service_action,
            frontend_ready,
            show_window,
            hide_window,
            set_close_to_tray,
            set_language,
            app_exit,
            open_url,
            save_text_file,
            window_drag,
            set_min_size
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyVNCServer");
}

#[cfg(test)]
mod tests {
    #[test]
    fn dates() {
        assert_eq!(super::date_of(0), "1970-01-01");
        assert_eq!(super::date_of(1_796_860_800), "2026-12-10");
    }
}
