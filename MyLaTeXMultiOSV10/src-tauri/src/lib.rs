// MSVC link.exe prints "Creating library ….dll.lib" (localized) for the cdylib; that note is not a problem.
#![allow(linker_messages)]
//! MyLaTeX's desktop program: windows, files, fonts, printers, and the connection to AI services and AI
//! programs. Projects are read and typeset by crates/texbuild (`tex`); the page has the engine that
//! reads LaTeX and PDF (crates/latexcore).
pub mod ai;
pub mod files;
pub mod handover;
mod i18n;
pub mod mcp;
pub mod printing;
pub mod tex;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Every webview in the process must share these (WebView2 refuses a second environment with
/// different arguments).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

#[derive(Default)]
struct Shared {
    /// Documents given on the command line ("Open with", a double-clicked file), handed to the page once.
    startup_files: Vec<PathBuf>,
}

type AppState = Mutex<Shared>;

fn lock(state: &AppState) -> std::sync::MutexGuard<'_, Shared> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub type R<T> = Result<T, String>;
pub fn say(error: impl std::fmt::Display) -> String {
    error.to_string()
}
/// Tests keep everything of theirs in a folder of their own.
pub fn test_folder() -> Option<PathBuf> {
    std::env::var_os("MYLATEX_CONFIG_DIR").filter(|v| !v.is_empty()).map(PathBuf::from)
}

pub async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| tr!("작업 실행 실패: {error}", "The task failed: {error}"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: String,
    version: String,
    commit: &'static str,
    rustc: &'static str,
    build_time: u64,
    target: &'static str,
    profile: &'static str,
    tauri: &'static str,
    os: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        commit: env!("BUILD_COMMIT"),
        rustc: env!("BUILD_RUSTC"),
        build_time: env!("BUILD_UNIX_TIME").parse().unwrap_or(0),
        target: env!("BUILD_TARGET"),
        profile: env!("BUILD_PROFILE"),
        tauri: tauri::VERSION,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[tauri::command]
fn set_language(language: String) {
    i18n::set_english(language == "en");
}

#[tauri::command]
fn startup_files(state: tauri::State<'_, AppState>) -> Vec<PathBuf> {
    std::mem::take(&mut lock(&state).startup_files)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    op: String,
    done: u64,
    total: u64,
}

/// Progress of a long file operation (the page shows a progress bar for large files).
fn reporter(app: &AppHandle, op: String) -> impl FnMut(u64, u64) {
    let app = app.clone();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |done, total| {
        // At most ~20 events per second, plus the final one.
        if done == total || last.elapsed().as_millis() >= 50 {
            last = std::time::Instant::now();
            let _ = app.emit("io-progress", Progress { op: op.clone(), done, total });
        }
    }
}

// ───────────────────────── files

/// A file as raw bytes, with progress for large ones.
#[tauri::command]
async fn read_file(app: AppHandle, path: PathBuf, op: String) -> Result<tauri::ipc::Response, String> {
    blocking(move || files::read_with_progress(&path, reporter(&app, op))).await.map(tauri::ipc::Response::new)
}

/// Writes the raw body of the request, whole or not at all. The headers say where (`path`, encoded as in an
/// address) and by which name progress is told (`op`).
#[tauri::command]
async fn write_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let (path, op) = (files::decode_uri(&header("path")).filter(|p| !p.is_empty()).ok_or("no path")?, header("op"));
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no bytes".into()) };
    let bytes = bytes.clone();
    blocking(move || files::write_with_progress(Path::new(&path), &bytes, reporter(&app, op))).await
}

#[tauri::command]
fn paths_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|path| path.exists()).collect()
}

/// Opens a web address with the system browser, or a file with its program.
#[tauri::command]
async fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || Path::new(&target).exists()) {
        return Err(tr!("열 수 없는 주소입니다: {target}", "This address cannot be opened: {target}"));
    }
    blocking(move || files::open_with_system(Path::new(&target))).await
}

/// Clipboard text through the OS (the webview's own API may ask for permission or refuse).
#[tauri::command]
async fn clipboard_write(text: String) -> Result<(), String> {
    blocking(move || arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(text)).map_err(|error| error.to_string())).await
}

/// Everything the clipboard holds that a document can take: { text, html, rtf, image } — image is
/// { width, height, rgba } (RGBA pixels in base64; the page makes a PNG of them) or null; rtf the
/// rich text other programs put there (Windows), or null.
#[tauri::command]
async fn clipboard_read_all() -> Result<serde_json::Value, String> {
    use base64::Engine;
    blocking(|| {
        let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
        let html = clipboard.get().html().ok().filter(|h| !h.trim().is_empty());
        let image = clipboard.get_image().ok().map(|image| {
            serde_json::json!({ "width": image.width, "height": image.height, "rgba": base64::engine::general_purpose::STANDARD.encode(&image.bytes) })
        });
        let text = clipboard.get_text().unwrap_or_default();
        drop(clipboard);
        Ok(serde_json::json!({ "text": text, "html": html, "rtf": clipboard_rtf(), "image": image }))
    })
    .await
}

/// The clipboard's rich text ("Rich Text Format"), read straight from the system's clipboard.
#[cfg(windows)]
fn clipboard_rtf() -> Option<String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    // SAFETY: the clipboard is opened and closed here; the memory it hands out is only read while it is locked.
    unsafe {
        let format = RegisterClipboardFormatW(windows::core::w!("Rich Text Format"));
        if format == 0 || IsClipboardFormatAvailable(format).is_err() || OpenClipboard(None).is_err() {
            return None;
        }
        let out = GetClipboardData(format).ok().and_then(|handle| {
            let global = HGLOBAL(handle.0);
            let at = GlobalLock(global) as *const u8;
            if at.is_null() {
                return None;
            }
            let bytes = std::slice::from_raw_parts(at, GlobalSize(global));
            let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
            let text = String::from_utf8_lossy(&bytes[..end]).into_owned();
            let _ = GlobalUnlock(global);
            Some(text)
        });
        let _ = CloseClipboard();
        out.filter(|t| t.trim_start().starts_with("{\\rtf"))
    }
}

#[cfg(not(windows))]
fn clipboard_rtf() -> Option<String> {
    None
}

/// A picture onto the clipboard (RGBA pixels in base64), for other programs to paste.
#[tauri::command]
async fn clipboard_write_image(width: usize, height: usize, rgba: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(rgba).map_err(|error| error.to_string())?;
    if bytes.len() != width * height * 4 {
        return Err("bad picture size".into());
    }
    blocking(move || {
        let image = arboard::ImageData { width, height, bytes: std::borrow::Cow::Owned(bytes) };
        arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_image(image)).map_err(|error| error.to_string())
    })
    .await
}

/// The font families installed on this computer (the font lists), read here so the page never has to
/// ask for access to the local fonts.
#[tauri::command]
async fn system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(texbuild::fonts::system_families).await.unwrap_or_default()
}

/// The file of the font with this name, for the engine to measure and embed.
#[tauri::command]
async fn font_file(name: String) -> Result<tauri::ipc::Response, String> {
    blocking(move || texbuild::fonts::file_of(&name)).await.map(tauri::ipc::Response::new)
}

// ───────────────────────── windows

/// Moves (edge = None) or resizes the window from a press on the title row or the resize grip.
/// On Windows this asks the system move / size loop directly (WM_SYSCOMMAND SC_MOVE / SC_SIZE),
/// which starts from where the cursor is.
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
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        unsafe {
            ReleaseCapture();
            PostMessageW(hwnd.0 as _, WM_SYSCOMMAND, command, 0);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let Some(edge) = edge else { return window.start_dragging().map_err(|error| error.to_string()) };
        // (The edges have the names the framework reads: West, NorthEast …)
        let direction = serde_json::from_value(serde_json::Value::String(edge)).map_err(|error| error.to_string())?;
        window.as_ref().window().start_resize_dragging(direction).map_err(|error| error.to_string())
    }
}

/// The smallest window that still shows the whole toolbar (the page measures it).
/// Without a system frame the limit applies to the outer size, so the invisible border is added.
#[tauri::command]
fn set_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<bool, String> {
    // A new limit on a maximized window restores it (Windows): the page asks again once it is not.
    if window.is_maximized().unwrap_or(false) {
        return Ok(false);
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let border = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (f64::from(outer.width.saturating_sub(inner.width)) / scale, f64::from(outer.height.saturating_sub(inner.height)) / scale),
        _ => (0.0, 0.0),
    };
    window
        .set_min_size(Some(tauri::LogicalSize::new(width + border.0, height + border.1)))
        .map_err(|error| error.to_string())?;
    // Already smaller (the toolbar grew with a language change): grow the window.
    if let Ok(inner) = window.inner_size() {
        let logical = inner.to_logical::<f64>(scale);
        if (logical.width + 0.5 < width || logical.height + 0.5 < height) && !window.is_maximized().unwrap_or(false) {
            let _ = window.set_size(tauri::LogicalSize::new(logical.width.max(width), logical.height.max(height)));
        }
    }
    Ok(true)
}

/// The size of the interface (src/uizoom.js): the page zoom of this window.
#[tauri::command]
fn set_window_zoom(window: WebviewWindow, zoom: f64) -> Result<(), String> {
    window.set_zoom(zoom.clamp(0.5, 3.0)).map_err(|error| error.to_string())
}

/// Called by the page once it has drawn itself: the window appears without a white flash.
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

/// The user's guide (label "guide") or the tutorial (doc "tutorial", label "tutorial") in a window of
/// its own; a second call brings that window back to the front. Async: creating a window from a
/// synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_guide_window(app: AppHandle, title: String, doc: Option<String>) -> Result<(), String> {
    let label = if doc.as_deref() == Some("tutorial") { "tutorial" } else { "guide" };
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
        .additional_browser_args(BROWSER_ARGS)
        .title(title)
        .decorations(false)
        .shadow(true)
        .inner_size(1040.0, 780.0)
        .min_inner_size(640.0, 420.0)
        .center()
        // The page reads this to show the guide instead of the editor.
        .initialization_script(format!("window.__MYLATEX_VIEW__ = 'guide'; window.__MYLATEX_DOC__ = '{label}';"))
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// A dialog (settings, about, page setup, a question, printing …) as a window of its own, owned by the
/// window that asked for it: it stays above its owner but can be moved anywhere on the screen. It starts
/// hidden; the page measures itself and calls fit_dialog_window, which sizes, centres and shows it.
/// `init` (JSON) tells the page which dialog to draw. Async: windows made from sync commands deadlock.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn open_dialog_window(app: AppHandle, label: String, owner: String, title: String, width: f64, height: f64, resizable: bool, init: String) -> Result<(), String> {
    let parent = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    let script = format!(
        "window.__MYLATEX_VIEW__ = 'dialog'; window.__MYLATEX_DIALOG__ = JSON.parse({});",
        serde_json::to_string(&init).map_err(|error| error.to_string())?
    );
    let (x, y) = centred_on(&parent, width, height);
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .additional_browser_args(BROWSER_ARGS)
        .title(title)
        .decorations(false)
        .shadow(true)
        .resizable(resizable)
        .inner_size(width, height)
        .min_inner_size(if resizable { width * 0.8 } else { width.min(360.0) }, if resizable { height * 0.8 } else { height.min(160.0) })
        .position(x, y)
        .visible(false)
        .parent(&parent)
        .map_err(|error| error.to_string())?
        .initialization_script(&script)
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// The logical position that centres a window of this size on `owner`, kept on the owner's monitor.
fn centred_on(owner: &WebviewWindow, width: f64, height: f64) -> (f64, f64) {
    let scale = owner.scale_factor().unwrap_or(1.0);
    let (Ok(position), Ok(size)) = (owner.outer_position(), owner.outer_size()) else { return (120.0, 120.0) };
    let (ox, oy) = (f64::from(position.x) / scale, f64::from(position.y) / scale);
    let (ow, oh) = (f64::from(size.width) / scale, f64::from(size.height) / scale);
    let mut x = ox + (ow - width) / 2.0;
    let mut y = oy + ((oh - height) / 2.0).max(0.0);
    if let Ok(Some(monitor)) = owner.current_monitor() {
        let area = monitor.work_area();
        let (ax, ay) = (f64::from(area.position.x) / scale, f64::from(area.position.y) / scale);
        let (aw, ah) = (f64::from(area.size.width) / scale, f64::from(area.size.height) / scale);
        x = x.min(ax + aw - width).max(ax);
        y = y.min(ay + ah - height).max(ay);
    }
    (x, y)
}

/// The dialog page has drawn itself: give the window the page's size, centre it on its owner, show it.
#[tauri::command]
fn fit_dialog_window(app: AppHandle, window: WebviewWindow, owner: String, width: f64, height: f64) -> Result<(), String> {
    window.set_size(tauri::LogicalSize::new(width, height)).map_err(|error| error.to_string())?;
    if let Some(parent) = app.get_webview_window(&owner) {
        let (x, y) = centred_on(&parent, width, height);
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    }
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

/// The menu waiting for the menu window: what to draw (JSON from the owner) and where the window is.
static MENU_PAYLOAD: Mutex<Option<MenuPayload>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MenuPayload {
    json: String,
    /// The menu window's top left corner on the screen (logical pixels).
    x: f64,
    y: f64,
}

/// The work area (logical x, y, width, height) of the monitor `owner` is on.
fn work_area_of(owner: &WebviewWindow) -> Option<(f64, f64, f64, f64)> {
    let monitor = owner.current_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    Some((f64::from(area.position.x) / scale, f64::from(area.position.y) / scale, f64::from(area.size.width) / scale, f64::from(area.size.height) / scale))
}

fn menu_builder<'a>(app: &'a AppHandle, owner: &WebviewWindow, area: (f64, f64, f64, f64)) -> Result<WebviewWindowBuilder<'a, tauri::Wry, AppHandle>, String> {
    let builder = WebviewWindowBuilder::new(app, "menu", WebviewUrl::default())
        .additional_browser_args(BROWSER_ARGS)
        .title("MyLaTeX menu")
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .visible(false)
        .position(area.0, area.1)
        .inner_size(area.2, area.3)
        .parent(owner)
        .map_err(|error| error.to_string())?
        .initialization_script("window.__MYLATEX_VIEW__ = 'menu';");
    Ok(builder)
}

/// Menus as a window of their own (src/menuwindow.js), so a menu and its submenus can reach past the
/// app's window: a transparent window over the work area of the owner's monitor draws the panels.
/// `json` is the menu; the window takes it with take_menu_payload, draws it and shows itself.
#[tauri::command]
async fn open_menu_window(app: AppHandle, owner: String, json: String) -> Result<(), String> {
    let owner = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    let area = work_area_of(&owner).unwrap_or((0.0, 0.0, 1280.0, 800.0));
    *MENU_PAYLOAD.lock().unwrap_or_else(|p| p.into_inner()) = Some(MenuPayload { json, x: area.0, y: area.1 });
    if let Some(window) = app.get_webview_window("menu") {
        // Moved and sized only when the owner went to another monitor.
        let scale = window.scale_factor().unwrap_or(1.0);
        let same = match (window.outer_position(), window.inner_size()) {
            (Ok(p), Ok(s)) => (f64::from(p.x) / scale - area.0).abs() < 1.0 && (f64::from(p.y) / scale - area.1).abs() < 1.0 && (f64::from(s.width) / scale - area.2).abs() < 1.0 && (f64::from(s.height) / scale - area.3).abs() < 1.0,
            _ => false,
        };
        if !same {
            let _ = window.set_position(tauri::LogicalPosition::new(area.0, area.1));
            let _ = window.set_size(tauri::LogicalSize::new(area.2, area.3));
        }
        let _ = app.emit_to("menu", "menu-open", ());
        return Ok(());
    }
    menu_builder(&app, &owner, area)?.build().map(|_| ()).map_err(|error| error.to_string())
}

/// Makes the menu window ahead of time (hidden), so the first menu opens at once.
#[tauri::command]
async fn prepare_menu_window(app: AppHandle, owner: String) -> Result<(), String> {
    if app.get_webview_window("menu").is_some() {
        return Ok(());
    }
    let owner = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    let area = work_area_of(&owner).unwrap_or((0.0, 0.0, 1280.0, 800.0));
    menu_builder(&app, &owner, area)?.build().map(|_| ()).map_err(|error| error.to_string())
}

/// The menu to draw, once (None when there is none waiting).
#[tauri::command]
fn take_menu_payload() -> Option<MenuPayload> {
    MENU_PAYLOAD.lock().unwrap_or_else(|p| p.into_inner()).take()
}

/// The menu window has drawn its menu: show it and give it the keyboard.
#[tauri::command]
fn show_menu_window(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

/// Hides the menu window (kept for the next menu). From the owner too (a menu closed by the app).
#[tauri::command]
fn hide_menu_window(app: AppHandle) {
    if let Some(window) = app.get_webview_window("menu") {
        let _ = window.hide();
    }
}

/// Brings a window to the front (a click on the dimmed owner while its dialog waits).
#[tauri::command]
fn focus_window(app: AppHandle, label: String) {
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The preview in a window of its own (src/previewwindow.js), for another screen; a second call brings it
/// back to the front. Async, as above.
#[tauri::command]
async fn open_preview_window(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("preview") {
        let _ = window.unminimize();
        let _ = window.show();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "preview", WebviewUrl::default())
        .additional_browser_args(BROWSER_ARGS)
        .title(title)
        .decorations(false)
        .shadow(true)
        .inner_size(820.0, 980.0)
        .min_inner_size(520.0, 360.0)
        .visible(false)
        .initialization_script("window.__MYLATEX_VIEW__ = 'preview';")
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    // Another program speaks with the open window through this one: no window of its own.
    if std::env::args().any(|a| a == "--mcp") {
        return mcp::stdio();
    }
    let startup = files::document_files(std::env::args().skip(1));
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(Shared { startup_files: startup }))
        .setup(|app| {
            let state_path = window_state::state_file(app.handle());
            // Documents opened from the file manager go to the window that runs, when that is the setting.
            let files = app.state::<AppState>().lock().unwrap_or_else(|p| p.into_inner()).startup_files.clone();
            if handover::handed_over(state_path.as_deref(), &files) {
                std::process::exit(0);
            }
            app.manage(tex::Tex::new(app.handle()));
            // First start after the installer: forget the window place, have the page reset its preferences,
            // and open in the language chosen in the installer.
            let install_reset = state_path.as_deref().and_then(window_state::take_install_reset);
            let install_language = state_path.as_deref().and_then(window_state::take_install_language);
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            // No system title bar: the menu bar row carries the icon, name, version and the open
            // document (left) and the minimize / maximize / close buttons (right), and moves the window.
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .additional_browser_args(BROWSER_ARGS)
                .title(format!("MyLaTeX v{}", app.package_info().version))
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 560.0)
                .visible(false);
            // Tests are asked nothing at the start.
            let builder = if test_folder().is_some() { builder.initialization_script("window.__mylatexQuiet = true;") } else { builder };
            let builder = match install_reset {
                Some(token) => builder.initialization_script(format!("window.__MYLATEX_INSTALL_RESET__ = {};", serde_json::to_string(&token).unwrap_or_default())),
                None => builder,
            };
            let builder = match install_language {
                Some(language) => builder.initialization_script(format!("window.__MYLATEX_INSTALL_LANGUAGE__ = '{language}';")),
                None => builder,
            };
            let builder = match placement {
                Some((state, scale)) => builder
                    .position(f64::from(state.x) / scale, f64::from(state.y) / scale)
                    .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
                    .maximized(state.maximized),
                None => builder.inner_size(1400.0, 900.0).center(),
            };
            let main = builder.build()?;
            // The page shows the window once drawn; if it never runs, show it anyway.
            let unshown = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(12));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            if let Some(path) = state_path {
                window_state::track(&main, path);
            }
            // Closing the main window ends the app: dialogs, menus and the guide go with it.
            let handle = app.handle().clone();
            main.on_window_event(move |event| {
                match event {
                    tauri::WindowEvent::Destroyed => {
                        mcp::close();
                        handle.exit(0);
                    }
                    tauri::WindowEvent::Focused(true) => handover::focused(&handle),
                    _ => {}
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_language,
            startup_files,
            read_file,
            write_file,
            paths_exist,
            open_external,
            clipboard_write,
            clipboard_read_all,
            clipboard_write_image,
            system_fonts,
            font_file,
            window_drag,
            set_min_size,
            set_window_zoom,
            handover::set_open_in,
            window_ready,
            open_guide_window,
            open_preview_window,
            tex::tex,
            tex::projects_folder,
            open_dialog_window,
            fit_dialog_window,
            open_menu_window,
            prepare_menu_window,
            take_menu_payload,
            show_menu_window,
            hide_menu_window,
            focus_window,
            quit_app,
            printing::printers,
            printing::printer_info,
            printing::print_begin,
            printing::print_sheet,
            printing::print_end,
            ai::ai_key,
            ai::ai_has_key,
            ai::ai_ask,
            ai::ai_stop,
            mcp::link_tools,
            mcp::link_set,
            mcp::link_answer,
            mcp::link_enter,
            mcp::link_about
        ])
        .build(tauri::generate_context!())
        .expect("error while building MyLaTeX");
    app.run(|handle, event| {
        // macOS hands double-clicked documents to the running app as an event, not as arguments.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &event {
            let paths: Vec<PathBuf> = urls.iter().filter_map(|url| url.to_file_path().ok()).collect();
            if let Some(state) = handle.try_state::<AppState>() {
                lock(&state).startup_files.extend(paths.clone());
            }
            let _ = handle.emit("open-files", paths);
        }
        let _ = (handle, &event);
    });
}
