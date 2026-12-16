//! The program on a computer (Windows, macOS, Linux): the frameless window, the tray, the second start,
//! the windows of their own and printing.

use super::*;
use crate::{helpwin, printing, winstate};
use std::sync::atomic::AtomicBool;
use tauri::menu::{IconMenuItem, Menu, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const TRAY_ID: &str = "main-tray";

/// What the tray shows of the meeting (the page tells it: update_tray).
#[derive(Clone, Default, PartialEq)]
struct TrayInfo {
    in_meeting: bool,
    title: String,
    audio: bool,
    video: bool,
}

struct DeskState {
    tray: Mutex<TrayInfo>,
    tray_key: Mutex<String>,
    shown_once: AtomicBool,
    minimized: bool,
}

fn desk(app: &AppHandle) -> tauri::State<'_, DeskState> {
    app.state::<DeskState>()
}

// ───────── the window

#[tauri::command]
fn frontend_ready(app: AppHandle, window: WebviewWindow) {
    let s = desk(&app);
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
fn update_tray(app: AppHandle, in_meeting: bool, title: String, audio: bool, video: bool) {
    *desk(&app).tray.lock().unwrap() = TrayInfo { in_meeting, title, audio, video };
    refresh_tray(&app);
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

// ───────── the tray

struct TrayText {
    show: &'static str,
    settings: &'static str,
    new_meeting: &'static str,
    join: &'static str,
    mute: &'static str,
    unmute: &'static str,
    video_on: &'static str,
    video_off: &'static str,
    leave: &'static str,
    language: &'static str,
    guide: &'static str,
    about: &'static str,
    exit: &'static str,
    idle: &'static str,
}

fn tray_text(language: &str) -> TrayText {
    if language == "ko" {
        TrayText { show: "창 열기", settings: "설정…", new_meeting: "새 회의", join: "참가…", mute: "음소거", unmute: "음소거 해제", video_on: "비디오 시작", video_off: "비디오 중지", leave: "회의 나가기", language: "언어", guide: "사용 설명서", about: "정보", exit: "종료", idle: "회의 중이 아님" }
    } else {
        TrayText { show: "Open window", settings: "Preferences…", new_meeting: "New meeting", join: "Join…", mute: "Mute", unmute: "Unmute", video_on: "Start video", video_off: "Stop video", leave: "Leave meeting", language: "Language", guide: "User's guide", about: "About", exit: "Exit", idle: "Not in a meeting" }
    }
}

/// The tray menu's pictures (32 × 32), made from the app's icons by test/tray-icons.mjs.
fn tray_picture(name: &str) -> Option<tauri::image::Image<'static>> {
    let bytes: &'static [u8] = match name {
        "meeting" => include_bytes!("../icons/tray/meeting.png"),
        "idle" => include_bytes!("../icons/tray/idle.png"),
        "open" => include_bytes!("../icons/tray/open.png"),
        "settings" => include_bytes!("../icons/tray/settings.png"),
        "newMeeting" => include_bytes!("../icons/tray/newMeeting.png"),
        "join" => include_bytes!("../icons/tray/join.png"),
        "mic" => include_bytes!("../icons/tray/mic.png"),
        "micOff" => include_bytes!("../icons/tray/micOff.png"),
        "camera" => include_bytes!("../icons/tray/camera.png"),
        "cameraOff" => include_bytes!("../icons/tray/cameraOff.png"),
        "leave" => include_bytes!("../icons/tray/leave.png"),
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

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let s = state(app);
    let language = s.language.lock().unwrap().clone();
    let info = desk(app).tray.lock().unwrap().clone();
    let text = tray_text(&language);
    let item = |id: &str, label: &str, enabled: bool, picture: &str| IconMenuItem::with_id(app, id, label, enabled, tray_picture(picture), None::<&str>);
    let separator = || PredefinedMenuItem::separator(app);
    let status_text = if info.in_meeting { format!("MyNetMeetingClient — {}", info.title) } else { format!("MyNetMeetingClient — {}", text.idle) };
    let status = item("status", &status_text, false, if info.in_meeting { "meeting" } else { "idle" })?;
    let show = item("show", text.show, true, "open")?;
    let settings = item("preferences", text.settings, true, "settings")?;
    let new_meeting = item("newMeeting", text.new_meeting, !info.in_meeting, "newMeeting")?;
    let join = item("join", text.join, !info.in_meeting, "join")?;
    let mic = item("toggleAudio", if info.audio { text.mute } else { text.unmute }, info.in_meeting, if info.audio { "micOff" } else { "mic" })?;
    let cam = item("toggleVideo", if info.video { text.video_off } else { text.video_on }, info.in_meeting, if info.video { "cameraOff" } else { "camera" })?;
    let leave = item("leave", text.leave, info.in_meeting, "leave")?;
    let korean = item("language:ko", "한국어", true, if language == "ko" { "check" } else { "ko" })?;
    let english = item("language:en", "English", true, if language == "ko" { "en" } else { "check" })?;
    let languages = Submenu::with_id_and_items(app, "language", text.language, true, &[&korean, &english])?;
    languages.set_icon(tray_picture("language"))?;
    let guide = item("guide", text.guide, true, "guide")?;
    let about = item("about", text.about, true, "about")?;
    let exit = item("exit", text.exit, true, "exit")?;
    Menu::with_items(app, &[&status, &separator()?, &show, &settings, &separator()?, &new_meeting, &join, &mic, &cam, &leave, &separator()?, &languages, &guide, &about, &separator()?, &exit])
}

fn tray_key(app: &AppHandle) -> String {
    let s = state(app);
    let info = desk(app).tray.lock().unwrap().clone();
    format!("{}|{}|{}|{}|{}", s.language.lock().unwrap(), info.in_meeting, info.title, info.audio, info.video)
}

fn refresh_tray(app: &AppHandle) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(tray) = app2.tray_by_id(TRAY_ID) else { return };
        let key = tray_key(&app2);
        let s = desk(&app2);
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
            let info = s.tray.lock().unwrap().clone();
            let tip = if info.in_meeting { format!("MyNetMeetingClient — {}", info.title) } else { "MyNetMeetingClient".to_string() };
            let _ = tray.set_tooltip(Some(tip));
        }
    });
}

fn tray_action(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main(app),
        "preferences" | "guide" | "about" | "newMeeting" | "join" | "toggleAudio" | "toggleVideo" | "leave" => {
            if matches!(id, "newMeeting" | "join" | "leave") {
                show_main(app);
            }
            let _ = app.emit_to("main", "tray-command", json!({ "command": id }));
        }
        "language:ko" | "language:en" => {
            let language = &id["language:".len()..];
            *state(app).language.lock().unwrap() = language.to_string();
            refresh_tray(app);
            let _ = app.emit_to("main", "tray-command", json!({ "language": language }));
        }
        "exit" => {
            show_main(app);
            let _ = app.emit_to("main", "tray-command", json!({ "command": "exit" }));
        }
        _ => {}
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    *desk(app).tray_key.lock().unwrap() = tray_key(app);
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&tray_menu(app)?)
        .show_menu_on_left_click(false)
        .tooltip("MyNetMeetingClient")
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

pub fn run() {
    let minimized = std::env::args().any(|a| a == "--minimized");
    let mut builder = tauri::Builder::default();
    // A second start shows the running one's window. A run with its own settings folder (the tests,
    // the document pictures) stands alone: it must never reach the user's app.
    if std::env::var_os("MYMEET_CONFIG_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show_main(app);
            // A meeting link given to the second start (mynetmeeting://… or https://…#code) goes to the page.
            if let Some(link) = args.iter().skip(1).find(|a| a.contains('#') || a.starts_with("mynetmeeting:")) {
                let _ = app.emit_to("main", "tray-command", json!({ "link": link }));
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { language: Mutex::new("en".into()), ..Default::default() })
        .manage(DeskState { tray: Mutex::default(), tray_key: Mutex::default(), shown_once: AtomicBool::new(false), minimized })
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
                .title("MyNetMeetingClient")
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
                    // Alt+F4 and the taskbar's close: the page decides (leave the meeting, keep in the tray, or exit).
                    api.prevent_close();
                    let _ = events_handle.emit_to("main", "tray-command", json!({ "command": "closeWindow" }));
                }
                tauri::WindowEvent::Destroyed => quit(&events_handle),
                tauri::WindowEvent::Resized(_) => hold_min_size(&held),
                _ => {}
            });
            build_tray(&handle)?;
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
            hide_window,
            set_language,
            update_tray,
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
    fn tray_menu_pictures_and_words() {
        for name in ["meeting", "idle", "open", "settings", "newMeeting", "join", "mic", "micOff", "camera", "cameraOff", "leave", "language", "ko", "en", "check", "guide", "about", "exit"] {
            let image = super::tray_picture(name).unwrap_or_else(|| panic!("no tray picture {name}"));
            assert_eq!((image.width(), image.height()), (32, 32), "{name}");
            assert!(image.rgba().chunks(4).any(|p| p[3] > 0), "{name} is empty");
        }
        for language in ["ko", "en"] {
            let w = super::tray_text(language);
            for text in [w.show, w.settings, w.new_meeting, w.join, w.mute, w.unmute, w.video_on, w.video_off, w.leave, w.language, w.guide, w.about, w.exit, w.idle] {
                assert!(!text.trim().is_empty(), "{language}");
            }
        }
    }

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
