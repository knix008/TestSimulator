//! The program on a computer (Windows, macOS, Linux): the frameless window, the windows of their own and
//! printing. No tray and no single instance: any number of copies run side by side, each with its own window.

use super::*;
use crate::{helpwin, printing, winstate};
use std::sync::atomic::AtomicBool;
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};

// ───────── the window

#[tauri::command]
fn frontend_ready(window: WebviewWindow) {
    let _ = window.show();
    winstate::after_show(&window);
    let _ = window.set_focus();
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
fn set_language(app: AppHandle, language: String) {
    *state(&app).language.lock().unwrap() = if language.starts_with("ko") { "ko".into() } else { "en".into() };
}

#[tauri::command]
fn app_exit(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        winstate::keep(&w);
    }
    quit(&app);
}

fn quit(app: &AppHandle) {
    close_link(app);
    app.exit(0);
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

/// Fullscreen for the meeting stage (the page hides its rows); the minimum size does not apply then.
#[tauri::command]
fn set_fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// The small "always on top" meeting window (mini view) while working in other programs.
#[tauri::command]
fn set_mini(window: WebviewWindow, on: bool, width: f64, height: f64) -> Result<(), String> {
    window.set_always_on_top(on).map_err(|e| e.to_string())?;
    if on {
        winstate::keep(&window);
        winstate::pause(true);
        let _ = window.unmaximize();
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(width, height)));
        *MIN_PAGE_SIZE.lock().unwrap_or_else(|p| p.into_inner()) = None;
        window.set_size(tauri::LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    } else {
        // Back to the size and place before the small view (maximized again, when it was).
        winstate::restore(&window);
        winstate::pause(false);
        if winstate::load(window.label()).is_some_and(|p| p.maximized) {
            let _ = window.maximize();
        }
    }
    Ok(())
}

// ───────── start

/// WebView2 asks the user before a page uses the camera or microphone, every start. This app's own
/// pages are the meeting: they get both (and screen capture goes through the system's own picker).
#[cfg(windows)]
fn allow_media(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::PermissionRequestedEventHandler;
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                if kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA || kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ || kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                }
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}

#[cfg(not(windows))]
fn allow_media(_window: &WebviewWindow) {}

/// The WebView2 arguments of every window: windows sharing one data folder must all ask for the same ones,
/// or the second one is not made (HRESULT 0x8007139F).
pub(crate) fn browser_args() -> String {
    // Tauri's own arguments, then: remote voices play without a click first.
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required");
    // The tests: a fake camera and microphone, and a port to drive the page.
    if std::env::var_os("MYMEET_FAKE_MEDIA").is_some() {
        args.push_str(" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream");
    }
    if let Some(port) = std::env::var("MYMEET_DEBUG_PORT").ok().filter(|p| p.parse::<u16>().is_ok()) {
        args.push_str(&format!(" --remote-debugging-port={port} --remote-allow-origins=*"));
    }
    args
}

/// A run with its own settings folder (the tests, the document pictures) keeps its own WebView2 folder
/// too: in the user's it would mix its servers and sign-ins with theirs, and a running copy would refuse
/// its window (other browser arguments).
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

/// The tests: the phone's page in this window (mobile.rs says the same on a real one).
fn phone_script() -> &'static str {
    if std::env::var_os("MYMEET_MOBILE").is_some() { "globalThis.__MYMEET_MOBILE__ = true;" } else { "" }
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
    format!("try {{ if (!sessionStorage.getItem('mymeet.kept')) {{ sessionStorage.setItem('mymeet.kept', '1'); localStorage.setItem('mynetmeeting.settings.v1', {text}); }} }} catch {{ /* no storage here */ }}")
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

/// Holds the lock of this copy's settings folder while it runs.
static SLOT_LOCK: std::sync::OnceLock<std::fs::File> = std::sync::OnceLock::new();

/// The first settings folder no running copy holds: the usual one, else "<it>-2", "-3", … A copy started
/// while another runs is then a participant of its own (its own name, sign-in and WebView2 profile), not the
/// same person twice. Returns the copy's number (1 for the usual folder).
fn claim_slot() -> u32 {
    let base = files::config_dir();
    for n in 1..=64u32 {
        let dir = if n == 1 { base.clone() } else { std::path::PathBuf::from(format!("{}-{n}", base.display())) };
        if std::fs::create_dir_all(&dir).is_err() {
            continue;
        }
        let Ok(file) = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join(".running")) else { continue };
        if file.try_lock().is_ok() {
            let _ = SLOT_LOCK.set(file);
            if n > 1 {
                // Before any thread starts: config_dir() and webview_dir() follow it from here on.
                std::env::set_var("MYMEET_CONFIG_DIR", &dir);
            }
            return n;
        }
    }
    1
}

pub fn run() {
    // Every start is a program of its own (a second one is a second participant, for one): no single instance.
    // A meeting link given to a start (mynetmeeting://… or https://…#code) opens in that start's own window.
    let slot = claim_slot();
    let title = if slot > 1 { format!("MyNetMeetingClient ({slot})") } else { "MyNetMeetingClient".to_string() };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { language: Mutex::new("en".into()), ..Default::default() })
        .setup(move |app| {
            let handle = app.handle().clone();
            let install_language = take_install_language(&files::config_dir().join(INSTALL_LANGUAGE));
            if let Some(language) = install_language {
                *state(app.handle()).language.lock().unwrap() = language.into();
            }
            let link = std::env::args().skip(1).find(|a| a.contains('#') || a.starts_with("mynetmeeting:"));
            let link_script = link.map(|l| format!("globalThis.__MYMEET_LINK__ = {};", Value::String(l))).unwrap_or_default();
            let mut main = WebviewWindowBuilder::new(app, "main", WebviewUrl::default());
            if let Some(dir) = webview_dir() {
                main = main.data_directory(dir);
            }
            let window = main
                .title(&title)
                .decorations(false)
                .shadow(true)
                .min_inner_size(960.0, 640.0)
                .inner_size(1440.0, 900.0)
                .center()
                .visible(false)
                .additional_browser_args(&browser_args())
                // Files dropped on the page reach it (chat files), not the host.
                .disable_drag_drop_handler()
                .initialization_script(build_info())
                .initialization_script(kept_settings_script())
                .initialization_script(install_language_script(install_language))
                .initialization_script(welcome_script())
                .initialization_script(phone_script())
                .initialization_script(&link_script)
                .build()?;
            allow_media(&window);
            // The size and place it was left with (else the size above, in the middle of the screen).
            winstate::restore(&window);
            winstate::follow(&window);
            let unshown = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(15));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            let held = window.clone();
            let events_handle = handle.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    // Alt+F4 and the taskbar's close: the page decides (in a meeting it asks first, then exits).
                    api.prevent_close();
                    let _ = events_handle.emit_to("main", "tray-command", json!({ "command": "closeWindow" }));
                }
                tauri::WindowEvent::Destroyed => quit(&events_handle),
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            meet_connect,
            meet_send,
            meet_close,
            meet_upload,
            meet_upload_bytes,
            meet_download,
            meet_file_bytes,
            meet_media_piece,
            meet_clip_upload,
            meet_clip_bytes,
            meet_fetch,
            discover_servers,
            record_begin,
            record_chunk,
            record_end,
            write_beside,
            list_recordings,
            delete_recording,
            rename_recording,
            open_path,
            folders,
            data_all,
            data_set,
            save_text_file,
            save_bytes_file,
            save_ics,
            ics_text,
            rc_supported,
            rc_play,
            rc_prepare,
            rc_release,
            slides_key,
            frontend_ready,
            show_window,
            set_language,
            app_exit,
            open_url,
            window_drag,
            set_min_size,
            set_fullscreen,
            set_mini,
            helpwin::open_window,
            helpwin::window_ready,
            helpwin::window_close,
            helpwin::refresh_windows,
            printing::list_printers,
            printing::print_direct,
            printing::print_pages_to_pdf
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyNetMeetingClient");
}

#[cfg(test)]
mod tests {
    #[test]
    fn install_language_is_read_once() {
        let dir = std::env::temp_dir().join(format!("mymeet-install-language-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let marker = dir.join(super::INSTALL_LANGUAGE);
        std::fs::write(&marker, "ko\r\n").unwrap();
        assert_eq!(super::take_install_language(&marker), Some("ko"));
        assert_eq!(super::take_install_language(&marker), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
