// MSVC link.exe prints "Creating library ….dll.lib" (localized) for the cdylib; that note is not a problem.
#![allow(linker_messages)]
// The core logic is crates/svgcore: the page runs it as WebAssembly; trace uses it here too.
pub mod explorer;
pub mod export;
pub mod files;
pub mod fonts;
pub mod printing;
pub mod launch;
pub mod picture;
pub mod trace;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
#[allow(unused_imports)]
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Default)]
struct Shared {
    /// Documents given on the command line ("Open with", a double-clicked .md), handed to the page once.
    startup_files: Vec<PathBuf>,
}

type AppState = Mutex<Shared>;

fn lock(state: &AppState) -> std::sync::MutexGuard<'_, Shared> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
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

// RGBA pixels in the request body, width / height / quality in its headers, the AVIF file back
// as raw bytes (WebView2's canvas cannot write AVIF).
#[tauri::command]
async fn encode_avif(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalid".into());
    };
    let number = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<usize>().ok())
    };
    let (width, height) = (number("width").unwrap_or(0), number("height").unwrap_or(0));
    let quality = number("quality").unwrap_or(85).clamp(1, 100) as f32;
    if width == 0 || height == 0 || bytes.len() != width * height * 4 {
        return Err("invalid".into());
    }
    let pixels: Vec<ravif::RGBA8> = bytes
        .chunks_exact(4)
        .map(|p| ravif::RGBA8::new(p[0], p[1], p[2], p[3]))
        .collect();
    let encoded = tauri::async_runtime::spawn_blocking(move || {
        ravif::Encoder::new()
            .with_quality(quality)
            .with_alpha_quality(quality)
            .with_speed(6)
            .encode_rgba(ravif::Img::new(&pixels[..], width, height))
            .map(|image| image.avif_file)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())??;
    Ok(tauri::ipc::Response::new(encoded))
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

/// Files among command-line arguments (options start with '-').
pub fn document_args<I: IntoIterator<Item = String>>(args: I) -> Vec<PathBuf> {
    args.into_iter().filter(|arg| !arg.starts_with('-')).map(PathBuf::from).filter(|path| path.is_file()).collect()
}

#[tauri::command]
fn startup_files(state: tauri::State<'_, AppState>) -> Vec<PathBuf> {
    std::mem::take(&mut lock(&state).startup_files)
}

#[tauri::command]
async fn read_text_file(path: PathBuf) -> Result<files::TextFile, String> {
    blocking(move || files::read_text(&path)).await
}

#[tauri::command]
async fn write_text_file(path: PathBuf, content: String, encoding: Option<String>) -> Result<files::Stat, String> {
    blocking(move || files::write_text(&path, &content, encoding.as_deref().unwrap_or("utf-8"))).await
}

/// The file's modification time and size, or null when it is gone (the page checks for outside changes).
#[tauri::command]
fn file_stat(path: PathBuf) -> Option<files::Stat> {
    files::stat(&path).ok()
}

#[tauri::command]
fn paths_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|path| path.exists()).collect()
}

/// The preview shows pictures that sit next to the document: its folder joins the asset scope.
#[tauri::command]
fn allow_directory(app: AppHandle, dir: PathBuf) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("not a folder: {}", dir.display()));
    }
    app.asset_protocol_scope().allow_directory(&dir, true).map_err(|error| error.to_string())
}

/// Opens a web address with the system browser, or a file with its program.
#[tauri::command]
async fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || Path::new(&target).exists()) {
        return Err(format!("열 수 없는 주소입니다 / This address cannot be opened: {target}"));
    }
    blocking(move || {
        #[cfg(windows)]
        let result = std::process::Command::new("explorer.exe").arg(&target).spawn();
        #[cfg(target_os = "macos")]
        let result = std::process::Command::new("open").arg(&target).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let result = std::process::Command::new("xdg-open").arg(&target).spawn();
        result.map(|_| ()).map_err(|error| error.to_string())
    })
    .await
}

/// Clipboard text through the OS (the webview's own API may ask for permission or refuse).
#[tauri::command]
async fn clipboard_write(text: String) -> Result<(), String> {
    blocking(move || arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(text)).map_err(|error| error.to_string())).await
}

#[tauri::command]
async fn clipboard_read() -> Result<String, String> {
    blocking(|| {
        let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
        Ok(clipboard.get_text().unwrap_or_default())
    })
    .await
}

#[tauri::command]
fn explorer_places() -> Vec<explorer::Place> {
    explorer::places()
}

#[tauri::command]
async fn list_dir(dir: PathBuf, hidden: Option<bool>) -> Result<Vec<explorer::Entry>, String> {
    blocking(move || explorer::list_dir(&dir, hidden.unwrap_or(false))).await
}

#[derive(Serialize)]
struct SearchResult {
    hits: Vec<explorer::Hit>,
    files: usize,
    truncated: bool,
}

#[tauri::command]
async fn search_files(dir: PathBuf, query: String, case_sensitive: bool, whole_word: bool, extensions: Vec<String>) -> Result<SearchResult, String> {
    blocking(move || {
        let (hits, files) = explorer::search(&dir, &query, case_sensitive, whole_word, &extensions)?;
        let truncated = hits.len() >= explorer::MAX_HITS;
        Ok(SearchResult { hits, files, truncated })
    })
    .await
}

#[tauri::command]
async fn copy_image(source: PathBuf, doc_dir: PathBuf) -> Result<String, String> {
    blocking(move || explorer::copy_image(&source, &doc_dir)).await
}

#[tauri::command]
async fn write_image(data: String, name: String, doc_dir: PathBuf) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    blocking(move || explorer::write_image(&bytes, &name, &doc_dir)).await
}

/// Any file as bytes (base64) for the hex editor (at most 64 MB).
#[tauri::command]
async fn read_bytes(path: PathBuf) -> Result<String, String> {
    use base64::Engine;
    blocking(move || {
        let info = files::stat(&path)?;
        if info.size > files::MAX_SIZE {
            return Err(format!("파일이 너무 큽니다 / The file is too large ({} MB)", info.size / 1024 / 1024));
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
}

#[tauri::command]
async fn write_bytes(path: PathBuf, data: String) -> Result<files::Stat, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    blocking(move || files::write_raw(&path, &bytes)).await
}

#[tauri::command]
async fn file_details(path: PathBuf) -> Result<explorer::Details, String> {
    blocking(move || explorer::details(&path)).await
}

#[tauri::command]
async fn file_hashes(path: PathBuf) -> Result<explorer::Hashes, String> {
    blocking(move || explorer::hashes(&path)).await
}

/// The system's print dialog for the calling window (the print window, where direct printing is not available).
#[tauri::command]
fn print_window(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

/// The printers of this computer (none: the print window uses the system dialog).
#[tauri::command]
fn list_printers() -> printing::PrinterList {
    printing::printers()
}

/// Prints the calling window's print view straight to a printer, with no dialog.
#[tauri::command]
async fn print_direct(window: WebviewWindow, job: printing::PrintJob) -> Result<(), String> {
    printing::print(&window, job).await
}

/// The same pages as a PDF file (printers that write a file; the tests check pages on no paper).
#[tauri::command]
async fn print_pages_to_pdf(window: WebviewWindow, job: printing::PrintJob, path: String) -> Result<(), String> {
    printing::print_to_pdf(&window, job, path).await
}

#[tauri::command]
fn set_always_on_top(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_always_on_top(on).map_err(|e| e.to_string())
}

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
        use tauri::window::ResizeDirection;
        let direction = match edge.as_deref() {
            None => return window.start_dragging().map_err(|error| error.to_string()),
            Some("West") => ResizeDirection::West,
            Some("East") => ResizeDirection::East,
            Some("North") => ResizeDirection::North,
            Some("NorthWest") => ResizeDirection::NorthWest,
            Some("NorthEast") => ResizeDirection::NorthEast,
            Some("South") => ResizeDirection::South,
            Some("SouthWest") => ResizeDirection::SouthWest,
            Some(_) => ResizeDirection::SouthEast,
        };
        window.start_resize_dragging(direction).map_err(|error| error.to_string())
    }
}

/// The smallest window that still shows the whole toolbar (the page measures it).
/// Without a system frame the limit applies to the outer size, so the invisible border is added.
#[tauri::command]
fn set_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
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
        if logical.width + 0.5 < width && !window.is_maximized().unwrap_or(false) {
            let _ = window.set_size(tauri::LogicalSize::new(width, logical.height.max(height)));
        }
    }
    Ok(())
}

/// Called by the page once it has drawn itself: the window appears without a white flash.
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

/// The user's guide in a window of its own (label "guide"); a second call brings that window back
/// to the front. Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_guide_window(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("guide") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "guide", WebviewUrl::default())
        .additional_browser_args(launch::browser_args(&app))
        .title(title)
        .decorations(false)
        .shadow(true)
        .inner_size(1040.0, 780.0)
        .min_inner_size(640.0, 420.0)
        .center()
        // The page reads this to show the guide instead of the editor.
        .initialization_script("window.__MYSVGEDITOR_VIEW__ = 'guide';")
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// A dialog (settings, about, a question, printing …) as a window of its own, owned by the window
/// that asked for it: it stays above its owner but can be moved anywhere on the screen. It starts
/// hidden; the page measures itself and calls fit_dialog_window, which sizes, centres and shows it.
/// `init` (JSON) tells the page which dialog to draw. Async: windows made from sync commands deadlock.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn open_dialog_window(app: AppHandle, label: String, owner: String, title: String, width: f64, height: f64, resizable: bool, init: String) -> Result<(), String> {
    let parent = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    let script = format!(
        "window.__MYSVGEDITOR_VIEW__ = 'dialog'; window.__MYSVGEDITOR_DIALOG__ = JSON.parse({});",
        serde_json::to_string(&init).map_err(|error| error.to_string())?
    );
    let (x, y) = centred_on(&parent, width, height);
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .additional_browser_args(launch::browser_args(&app))
        .title(title)
        .decorations(false)
        .shadow(true)
        .resizable(resizable)
        .inner_size(width, height)
        .min_inner_size(width.min(360.0), height.min(160.0))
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

/// The font families installed on this computer (the font lists), read here so the page never has to
/// ask the user for access to the local fonts (queryLocalFonts shows a permission prompt each run).
#[tauri::command]
async fn system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(fonts::system_families).await.unwrap_or_default()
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
        .additional_browser_args(launch::browser_args(app))
        .title("MySVGEditor menu")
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
        .initialization_script("window.__MYSVGEDITOR_VIEW__ = 'menu';");
    Ok(builder)
}

/// Menus as a window of their own (ui/menuwindow.js), so a menu and its submenus can reach past the
/// app's window: a transparent window over the work area of the owner's monitor draws the panels.
/// `json` is the menu; the window takes it with take_menu_payload, draws it and shows itself.
/// Async: windows made from sync commands deadlock on Windows.
#[tauri::command]
async fn open_menu_window(app: AppHandle, owner: String, json: String) -> Result<(), String> {
    let owner = app.get_webview_window(&owner).or_else(|| app.get_webview_window("main")).ok_or("no owner window")?;
    let area = work_area_of(&owner).unwrap_or((0.0, 0.0, 1280.0, 800.0));
    *MENU_PAYLOAD.lock().unwrap_or_else(|p| p.into_inner()) = Some(MenuPayload { json, x: area.0, y: area.1 });
    if let Some(window) = app.get_webview_window("menu") {
        // Moved and sized only when the owner went to another monitor (the page keeps its menu either way).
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

/// Export by the Rust side: renders (resvg) or converts (svg2pdf) the drawing, encodes it and writes
/// the file. Returns { bytes, width, height } (0 × 0 for PDF). Runs off the UI thread.
#[tauri::command]
async fn export_document(request: export::ExportRequest, path: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, width, height) = export::export_bytes(&request)?;
        std::fs::write(&path, &bytes).map_err(|error| format!("{path}: {error}"))?;
        Ok(serde_json::json!({ "bytes": bytes.len(), "width": width, "height": height }))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Trace bitmap by the Rust side: decodes the picture, reduces its colours and traces each colour's
/// area into an even-odd path (grid units of the reduced picture). Runs off the UI thread.
#[tauri::command]
async fn trace_image(request: trace::TraceRequest) -> Result<trace::TraceResult, String> {
    tauri::async_runtime::spawn_blocking(move || trace::trace(&request)).await.map_err(|error| error.to_string())?
}

/// Copies the drawing (SVG text sized to the copied area) to the clipboard as a picture, rendered
/// by the Rust side.
#[tauri::command]
async fn copy_drawing(svg: String) -> Result<(), String> {
    blocking(move || {
        let (width, height, rgba) = export::render_rgba(&svg, None, None)?;
        let image = arboard::ImageData { width: width as usize, height: height as usize, bytes: std::borrow::Cow::Owned(rgba) };
        arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_image(image)).map_err(|error| error.to_string())
    })
    .await
}

/// A picture file as a data: URL with its size, scaled down when its longer side is over `max_side`.
#[tauri::command]
async fn embed_picture(path: PathBuf, max_side: u32) -> Result<picture::Embedded, String> {
    blocking(move || picture::embed_file(&path, max_side)).await
}

/// The launch options (GPU rendering) as saved, whether this computer has a hardware GPU, and
/// whether this run draws with it.
#[tauri::command]
fn launch_options(app: AppHandle) -> serde_json::Value {
    let options = launch::load(&app);
    let gpu = launch::has_hardware_gpu();
    serde_json::json!({ "hardwareAcceleration": options.hardware_acceleration, "gpu": gpu, "gpuInUse": options.hardware_acceleration && gpu })
}

/// Saves the launch options; they take effect at the next start (the web views' arguments are fixed per run).
#[tauri::command]
fn set_launch_options(app: AppHandle, options: launch::LaunchOptions) -> Result<(), String> {
    launch::save(&app, options)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    let startup = document_args(std::env::args().skip(1));
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(Shared { startup_files: startup }))
        .setup(|app| {
            let state_path = window_state::state_file(app.handle());
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            // No system title bar: the menu bar row carries the icon, name, version and the open
            // document (left) and the minimize / maximize / close buttons (right), and moves the window.
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .additional_browser_args(launch::browser_args(app.handle()))
                .title(format!("MySVGEditor v{}", app.package_info().version))
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 560.0)
                .visible(false);
            let builder = match placement {
                Some((state, scale)) => builder
                    .position(f64::from(state.x) / scale, f64::from(state.y) / scale)
                    .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
                    .maximized(state.maximized),
                None => builder.inner_size(1360.0, 860.0).center(),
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            startup_files,
            read_text_file,
            write_text_file,
            file_stat,
            paths_exist,
            allow_directory,
            open_external,
            clipboard_write,
            clipboard_read,
            window_drag,
            launch_options,
            export_document,
            trace_image,
            copy_drawing,
            embed_picture,
            set_launch_options,
            set_min_size,
            window_ready,
            quit_app,
            explorer_places,
            list_dir,
            search_files,
            copy_image,
            write_image,
            read_bytes,
            write_bytes,
            encode_avif,
            set_always_on_top,
            file_details,
            file_hashes,
            open_guide_window,
            open_dialog_window,
            fit_dialog_window,
            focus_window,
            print_window,
            list_printers,
            print_direct,
            print_pages_to_pdf,
            open_menu_window,
            system_fonts,
            prepare_menu_window,
            take_menu_payload,
            show_menu_window,
            hide_menu_window
        ])
        .build(tauri::generate_context!())
        .expect("error while building MySVGEditor");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_and_missing_files_are_not_documents() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.md");
        std::fs::write(&file, "# a").unwrap();
        let args = vec!["--flag".to_string(), file.display().to_string(), dir.path().join("none.md").display().to_string()];
        assert_eq!(document_args(args), vec![file]);
    }
}
