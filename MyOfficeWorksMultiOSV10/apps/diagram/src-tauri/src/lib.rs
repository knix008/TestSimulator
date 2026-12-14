pub mod db;
pub mod files;
pub mod fonts;
pub mod i18n;
pub mod instance;
pub mod printing;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Every webview in the process must share these (WebView2 refuses a second
/// environment with different arguments).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Popup windows. Each is an OS window of its own (label `popup-<kind>`), owned
/// by the main window: it can sit outside the main window and closes with it.
const POPUP_KINDS: &[&str] = &[
    "settings", "about", "confirm", "error", "progress", "recent", "print", "menu", "theme", "welcome", "image", "database",
    "shape", "data", "page", "layers", "find", "document", "layout", "hyperlink", "design", "import", "stencil", "color", "prompt",
];

#[derive(Default)]
struct Shared {
    /// Drawing files given on the command line, handed to the UI once.
    startup_files: Vec<PathBuf>,
}

type AppState = Mutex<Shared>;

fn lock(state: &AppState) -> std::sync::MutexGuard<'_, Shared> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| tr!("작업 실행 실패: {error}", "The task failed: {error}"))?
}

/// "MyDiagram v1.0.0" — shown in the title bar of every window.
fn app_title(info: &tauri::PackageInfo) -> String {
    format!("MyOfficeWorks v{}", info.version)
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

/// Progress of a long file operation, for the main window's progress popup.
fn reporter(app: &AppHandle, op: String) -> impl FnMut(u64, u64) {
    let app = app.clone();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |done, total| {
        // At most ~20 events per second, plus the final one.
        if done == total || last.elapsed().as_millis() >= 50 {
            last = std::time::Instant::now();
            let progress = Progress { op: op.clone(), done, total };
            let _ = app.emit("io-progress", progress);
        }
    }
}

#[tauri::command]
async fn read_text_file(app: AppHandle, path: PathBuf, op: String) -> Result<String, String> {
    blocking(move || files::read_text(&path, reporter(&app, op))).await
}

#[tauri::command]
async fn write_text_file(app: AppHandle, path: PathBuf, content: String, op: String) -> Result<(), String> {
    blocking(move || files::write_with_progress(&path, content.as_bytes(), reporter(&app, op))).await
}

/// Reads a binary file as base64 (Visio drawings, pictures).
#[tauri::command]
async fn read_base64_file(app: AppHandle, path: PathBuf, op: String) -> Result<String, String> {
    use base64::Engine;
    blocking(move || {
        let bytes = files::read_with_progress(&path, reporter(&app, op))?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
}

/// Writes binary data given as base64 (exported pictures, PDF, Visio files).
#[tauri::command]
async fn write_base64_file(app: AppHandle, path: PathBuf, data: String, op: String) -> Result<(), String> {
    use base64::Engine;
    blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.as_bytes())
            .map_err(|error| tr!("데이터가 손상되었습니다: {error}", "The data is damaged: {error}"))?;
        files::write_with_progress(&path, &bytes, reporter(&app, op))
    })
    .await
}

#[tauri::command]
fn paths_exist(paths: Vec<PathBuf>) -> Vec<bool> {
    paths.iter().map(|path| path.exists()).collect()
}

/// Where data files live (tests point this elsewhere).
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("MYDIAGRAM_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .app_data_dir()
        .map_err(|error| tr!("데이터 폴더를 찾을 수 없습니다: {error}", "The data folder was not found: {error}"))
}

fn background_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_dir(app).map(|dir| dir.join("background"))
}

fn clear_dir(dir: &Path, keep: Option<&Path>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if Some(entry.path().as_path()) != keep {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Copies an image (any size) into the app's data folder so the background
/// survives the original being moved, and returns the copy's path.
#[tauri::command]
async fn import_background(app: AppHandle, path: PathBuf, op: String) -> Result<PathBuf, String> {
    let dir = background_dir(&app)?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, true);
    let handle = app.clone();
    blocking(move || {
        let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_else(|| "img".into());
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let target = dir.join(format!("background-{stamp}.{extension}"));
        files::copy_with_progress(&path, &target, reporter(&handle, op))?;
        clear_dir(&dir, Some(&target));
        Ok(target)
    })
    .await
}

#[tauri::command]
fn remove_background(app: AppHandle) -> Result<(), String> {
    clear_dir(&background_dir(&app)?, None);
    Ok(())
}

/// Lets the page load a background image kept in the data folder.
#[tauri::command]
fn allow_background(app: AppHandle, path: PathBuf) -> bool {
    path.is_file() && app.asset_protocol_scope().allow_file(&path).is_ok()
}

static FONTS: OnceLock<Vec<String>> = OnceLock::new();

#[tauri::command]
async fn list_fonts() -> Result<Vec<String>, String> {
    if let Some(fonts) = FONTS.get() {
        return Ok(fonts.clone());
    }
    let fonts = blocking(|| Ok(fonts::system_families())).await?;
    Ok(FONTS.get_or_init(|| fonts).clone())
}

/// Clipboard text through the OS (the webview API refuses while another window
/// such as a context menu has focus).
#[tauri::command]
async fn clipboard_write(text: String) -> Result<(), String> {
    blocking(move || {
        arboard::Clipboard::new()
            .and_then(|mut clipboard| clipboard.set_text(text))
            .map_err(|error| tr!("클립보드 복사 실패: {error}", "Copying to the clipboard failed: {error}"))
    })
    .await
}

#[tauri::command]
async fn clipboard_read() -> Result<String, String> {
    blocking(|| {
        let mut clipboard = arboard::Clipboard::new().map_err(|error| tr!("클립보드를 열 수 없습니다: {error}", "Could not open the clipboard: {error}"))?;
        Ok(clipboard.get_text().unwrap_or_default())
    })
    .await
}

/// A document installed with the program (user's guide, tutorial): its path in
/// the resource folder, or in the source tree when running from it (dev).
fn document_path(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let safe = name.replace("..", "");
    let candidates = [
        // MyOfficeWorks installs MyDiagram's documents as diagram-docs/ (docs/ holds MyChartMaster's).
        app.path().resource_dir().ok().map(|dir| dir.join("diagram-docs").join(&safe)),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("docs").join(&safe)),
    ];
    candidates.into_iter().flatten().find(|path| path.is_file())
}

/// Whether this copy is the first one running: only it restores and keeps the session.
struct PrimaryCopy(bool);

#[tauri::command]
fn is_primary_copy(state: tauri::State<'_, PrimaryCopy>) -> bool {
    state.0
}

/// The page of a document window ("guide", "tutorial") in a language, inside the app's pages.
pub fn doc_page(doc: &str, lang: &str) -> Option<String> {
    let file = match doc {
        "guide" => "UsersGuide",
        "tutorial" => "Tutorial",
        _ => return None,
    };
    Some(format!("docs/{file}{}.html", if lang == "en" { ".en" } else { "" }))
}

const DOC_WINDOWS: [&str; 2] = ["guide", "tutorial"];

fn show_doc_page(window: &WebviewWindow, page: &str) -> Result<(), String> {
    let current = window.url().map_err(|error| error.to_string())?;
    let target = current.join(&format!("/{page}")).map_err(|error| error.to_string())?;
    // The fragment (the chapter being read) does not make it another page.
    if current.path() != target.path() {
        window.navigate(target).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Opens the user's guide or the tutorial document in a window of its own, or
/// brings that window back showing the language asked for.
#[tauri::command]
async fn open_doc_window(app: AppHandle, doc: String, lang: String, dark: bool) -> Result<(), String> {
    let page = doc_page(&doc, &lang).ok_or_else(|| format!("unknown document {doc}"))?;
    let theme = if dark { tauri::Theme::Dark } else { tauri::Theme::Light };
    let label = format!("doc-{doc}");
    if let Some(window) = app.get_webview_window(&label) {
        show_doc_page(&window, &page)?;
        let _ = window.set_theme(Some(theme));
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let title_window = label.clone();
    let title_app = app.clone();
    let print_app = app.clone();
    let print_doc = doc.clone();
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(page.into()))
        // The page's Print button opens the program's own print window (in the main window):
        // it navigates to mydiagram-print:, which is stopped here. The page has no access to
        // the program otherwise.
        .initialization_script("window.__MYDIAGRAM_DOC_WINDOW__ = true;")
        .on_navigation(move |url| {
            if url.scheme() == "mydiagram-print" {
                let _ = print_app.emit_to("main", "doc-print", print_doc.clone());
                return false;
            }
            true
        })
        .title(app_title(app.package_info()))
        .inner_size(1120.0, 800.0)
        .min_inner_size(560.0, 420.0)
        .center()
        .theme(Some(theme))
        .additional_browser_args(BROWSER_ARGS)
        .on_document_title_changed(move |_, title| {
            if let Some(window) = title_app.get_webview_window(&title_window) {
                let _ = window.set_title(&title);
            }
        })
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// The main window's language changed: the open document windows follow it.
#[tauri::command]
fn set_doc_windows_language(app: AppHandle, lang: String) -> Result<(), String> {
    for doc in DOC_WINDOWS {
        if let (Some(window), Some(page)) = (app.get_webview_window(&format!("doc-{doc}")), doc_page(doc, &lang)) {
            show_doc_page(&window, &page)?;
        }
    }
    Ok(())
}

/// The theme changed: the title bars and scroll bars of the document windows follow it.
#[tauri::command]
fn set_doc_windows_theme(app: AppHandle, dark: bool) {
    for doc in DOC_WINDOWS {
        if let Some(window) = app.get_webview_window(&format!("doc-{doc}")) {
            let _ = window.set_theme(Some(if dark { tauri::Theme::Dark } else { tauri::Theme::Light }));
        }
    }
}

/// Opens an installed document with the system's viewer (browser for HTML).
#[tauri::command]
async fn open_document(app: AppHandle, name: String) -> Result<PathBuf, String> {
    let path = document_path(&app, &name).ok_or_else(|| tr!("문서를 찾을 수 없습니다: {name}", "The document was not found: {name}"))?;
    let shown = path.clone();
    blocking(move || files::open_with_system(&path)).await?;
    Ok(shown)
}

/// Opens a web address or a file with the system (shape hyperlinks).
#[tauri::command]
async fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || Path::new(&target).exists()) {
        return Err(tr!("열 수 없는 주소입니다: {target}", "This address cannot be opened: {target}"));
    }
    blocking(move || files::open_with_system(Path::new(&target))).await
}

/// Sample drawings installed with the program (start page).
#[tauri::command]
fn sample_files(app: AppHandle) -> Vec<PathBuf> {
    let dirs = [
        // MyOfficeWorks installs MyDiagram's samples as diagram-samples/ (samples/ holds the suite's examples).
        app.path().resource_dir().ok().map(|dir| dir.join("diagram-samples")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("samples")),
    ];
    for dir in dirs.into_iter().flatten() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            let mut list: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).filter(|path| files::is_diagram_file(path)).collect();
            if !list.is_empty() {
                list.sort();
                return list;
            }
        }
    }
    Vec::new()
}

/// Opens a popup window at (x, y) logical screen pixels, or brings it back.
/// It is shown by `popup_ready` / `place_popup` once drawn, so it never flashes
/// empty. Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_popup(app: AppHandle, kind: String, x: f64, y: f64, width: f64, height: f64, show: Option<bool>) -> Result<(), String> {
    if !POPUP_KINDS.contains(&kind.as_str()) {
        return Err(format!("unknown popup {kind}"));
    }
    // One request at a time: two requests for a popup that is still being created
    // would otherwise both try to create it.
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let label = format!("popup-{kind}");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
        let _ = app.emit_to(label.as_str(), "popup-refresh", kind.clone());
        if show.unwrap_or(true) && kind != "menu" {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        return Ok(());
    }
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(app_title(app.package_info()))
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .shadow(true)
        .visible(false)
        .focused(show.unwrap_or(true))
        .position(x, y)
        .inner_size(width, height)
        .additional_browser_args(BROWSER_ARGS);
    if kind == "menu" || kind == "progress" || kind == "theme" {
        builder = builder.always_on_top(true);
    }
    // Menus draw their own panels and shadow in a transparent window: it grows
    // to hold a submenu beside the menu without showing an empty rectangle.
    if kind == "menu" {
        builder = builder.transparent(true).shadow(false);
    }
    if let Some(main) = app.get_webview_window("main") {
        builder = builder.parent(&main).map_err(|error| error.to_string())?;
    }
    builder.build().map_err(|error| error.to_string())?;
    Ok(())
}

/// Called by a popup page once it has drawn itself.
#[tauri::command]
fn popup_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Placement {
    x: f64,
    y: f64,
}

/// Sizes the calling popup to its content and places it at (x, y) — logical
/// screen pixels — so that it is entirely on the monitor's work area, whatever
/// the size of the main window. When there is no room below, it opens above
/// `flip_y` (the top of the button that opened it); when there is no room on
/// the right, its right edge lines up with `flip_x` (the button's right edge).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn place_popup(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64, flip_y: Option<f64>, flip_x: Option<f64>, show: Option<bool>) -> Result<Placement, String> {
    let monitors = window.available_monitors().map_err(|error| error.to_string())?;
    let monitor = monitors
        .iter()
        .find(|m| {
            let scale = m.scale_factor();
            let (p, s) = (m.position(), m.size());
            let (px, py) = (x * scale, y * scale);
            px >= f64::from(p.x) && px < f64::from(p.x) + f64::from(s.width) && py >= f64::from(p.y) && py < f64::from(p.y) + f64::from(s.height)
        })
        .or(monitors.first());
    let (mut px, mut py, pw, ph, scale) = match monitor {
        Some(m) => {
            let scale = m.scale_factor();
            (x * scale, y * scale, width * scale, height * scale, scale)
        }
        None => (x, y, width, height, 1.0),
    };
    if let Some(m) = monitor {
        let area = m.work_area();
        let (left, top) = (f64::from(area.position.x), f64::from(area.position.y));
        let (right, bottom) = (left + f64::from(area.size.width), top + f64::from(area.size.height));
        if px + pw > right {
            px = match flip_x {
                Some(flip) if flip * scale - pw >= left => flip * scale - pw,
                _ => (right - pw).max(left),
            };
        }
        px = px.max(left);
        if py + ph > bottom {
            py = match flip_y {
                Some(flip) if flip * scale - ph >= top => flip * scale - ph,
                _ => (bottom - ph).max(top),
            };
        }
        py = py.max(top);
    }
    window.set_size(PhysicalSize::new(pw.round() as u32, ph.round() as u32)).map_err(|error| error.to_string())?;
    // (x, y) is where the content goes; the position also counts the invisible
    // resize border of a window with a shadow (8 px left on Windows).
    // A hidden window made ahead of time (far off screen) can report anything: only a border counts.
    let border = |d: i32| if (0..=16).contains(&d) { f64::from(d) } else { 0.0 };
    let (bx, by) = match (window.outer_position(), window.inner_position()) {
        (Ok(outer), Ok(inner)) => (border(inner.x - outer.x), border(inner.y - outer.y)),
        _ => (0.0, 0.0),
    };
    window.set_position(PhysicalPosition::new((px - bx).round() as i32, (py - by).round() as i32)).map_err(|error| error.to_string())?;
    if show.unwrap_or(true) {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(Placement { x: px / scale, y: py / scale })
}

/// Hides a popup but keeps it for the next time (menus open instantly that way).
#[tauri::command]
fn hide_popup(app: AppHandle, kind: String) {
    if let Some(window) = app.get_webview_window(&format!("popup-{kind}")) {
        let _ = window.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit_to("main", "popup-hidden", kind);
    }
}

#[tauri::command]
fn close_popup(app: AppHandle, kind: String) {
    if let Some(window) = app.get_webview_window(&format!("popup-{kind}")) {
        let _ = window.destroy();
    }
}

fn doc_window(app: &AppHandle, doc: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(&format!("doc-{doc}")).ok_or_else(|| tr!("문서 창이 닫혔습니다.", "The document window has been closed."))
}

/// Prints an open document window (user's guide, tutorial) straight to the chosen printer.
#[tauri::command]
async fn print_doc_window(app: AppHandle, doc: String, job: printing::PrintJob) -> Result<(), String> {
    printing::print(&doc_window(&app, &doc)?, job).await
}

/// An open document window as a PDF file (file printers).
#[tauri::command]
async fn print_doc_pdf(app: AppHandle, doc: String, job: printing::PrintJob, path: String) -> Result<(), String> {
    printing::print_to_pdf(&doc_window(&app, &doc)?, job, path).await
}

/// The system print dialog for a document window (where printing straight to a printer is not available).
#[tauri::command]
fn print_doc_dialog(app: AppHandle, doc: String) -> Result<(), String> {
    doc_window(&app, &doc)?.print().map_err(|error| tr!("인쇄를 시작할 수 없습니다: {error}", "Could not start printing: {error}"))
}

/// The printers, the default one and those that write a file (Windows; empty elsewhere).
#[tauri::command]
fn list_printers() -> printing::PrinterList {
    printing::printers()
}

/// Prints the calling window (the print preview popup) straight to the chosen printer.
#[tauri::command]
async fn print_direct(window: WebviewWindow, job: printing::PrintJob) -> Result<(), String> {
    printing::print(&window, job).await
}

/// The same pages as a PDF file (file printers such as Microsoft Print to PDF).
#[tauri::command]
async fn print_pdf(window: WebviewWindow, job: printing::PrintJob, path: String) -> Result<(), String> {
    printing::print_to_pdf(&window, job, path).await
}

/// The OS print dialog for the calling window (the print preview popup).
#[tauri::command]
fn print_window(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| tr!("인쇄를 시작할 수 없습니다: {error}", "Could not start printing: {error}"))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FatalError {
    message: String,
    location: String,
    thread: String,
    backtrace: String,
    log: Option<PathBuf>,
}

/// Serious errors (a panic anywhere in the backend) are written to crash.log
/// and shown to the user in the error popup with every detail, ready to copy.
fn install_panic_hook(app: &AppHandle) {
    let handle = app.clone();
    let log_dir = data_dir(app).ok();
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "panic".into());
        let location = info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())).unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        let backtrace = std::backtrace::Backtrace::force_capture().to_string();
        let log = log_dir.as_ref().map(|dir| dir.join("crash.log"));
        if let Some(path) = &log {
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")));
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let entry = format!("[{stamp}] thread '{thread}' panicked at {location}\n{message}\n{backtrace}\n\n");
            let _ = std::fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut file| std::io::Write::write_all(&mut file, entry.as_bytes()));
        }
        let _ = handle.emit_to("main", "fatal-error", FatalError { message, location, thread, backtrace, log });
        default(info);
    }));
}

/// Test hook for the serious-error popup (only with MYDIAGRAM_TEST_COMMANDS set).
#[tauri::command]
async fn raise_test_panic() -> Result<(), String> {
    if std::env::var_os("MYDIAGRAM_TEST_COMMANDS").is_none() {
        return Err("not available".into());
    }
    tauri::async_runtime::spawn(async { panic!("test panic: serious error raised on purpose") });
    Ok(())
}

/// Ends the app after the UI has handled unsaved changes.
#[tauri::command]
fn quit_app(app: AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.destroy();
    }
    app.exit(0);
}

// ───────────────────────── drawings in a database (Settings › Database)

#[tauri::command]
async fn db_test(config: db::DbConfig) -> Result<String, String> {
    db::test(&config).await
}

#[tauri::command]
async fn db_save(config: db::DbConfig, plan: db::PlanRow) -> Result<(), String> {
    db::save(&config, &plan).await
}

#[tauri::command]
async fn db_load(config: db::DbConfig, id: String) -> Result<Option<db::PlanRow>, String> {
    db::load(&config, &id).await
}

#[tauri::command]
async fn db_list(config: db::DbConfig) -> Result<Vec<db::PlanSummary>, String> {
    db::list(&config).await
}

#[tauri::command]
async fn db_delete(config: db::DbConfig, id: String) -> Result<(), String> {
    db::delete(&config, &id).await
}

/// The version shown on the MyOfficeWorks start screen.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn run() {
    // Several copies may run at once. The first holds this lock and is the primary one
    // (session, window place). Tests run independent copies (MYDIAGRAM_MULTI=1): each is primary.
    let instance_lock = instance::acquire();
    let primary = instance_lock.is_some() || std::env::var_os("MYDIAGRAM_MULTI").is_some();
    let _instance = instance_lock;
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(officeworks_suite::init(Some(officeworks_suite::Module::Diagram)))
        .manage(AppState::default())
        .manage(PrimaryCopy(primary))
        .setup(move |app| {
            install_panic_hook(app.handle());
            lock(&app.state::<AppState>()).startup_files = files::diagram_files(std::env::args().skip(1));
            if let Ok(dir) = background_dir(app.handle()) {
                let _ = app.asset_protocol_scope().allow_directory(&dir, true);
            }
            let state_path = window_state::state_file(app.handle());
            // First start after the installer: forget the window place, and have the page reset its preferences.
            let install_reset = state_path.as_deref().and_then(window_state::take_install_reset);
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            // A further copy opens a little aside, so that it does not hide the first one.
            let aside = if primary { 0.0 } else { 36.0 };
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(app_title(app.package_info()))
                // No OS title bar: the menu bar shows the icon, name, version, the drawing's
                // name and the window buttons, and moves the window (app-region: drag).
                .decorations(false)
                .shadow(true)
                .min_inner_size(1000.0, 600.0)
                .visible(false)
                .additional_browser_args(BROWSER_ARGS);
            let builder = match install_reset {
                Some(token) => builder.initialization_script(format!("window.__MYDIAGRAM_INSTALL_RESET__ = {};", serde_json::to_string(&token).unwrap_or_default())),
                None => builder,
            };
            // Started from the MyOfficeWorks start screen or another program: open where that window was.
            let suite = officeworks_suite::placement();
            let builder = match (suite, placement) {
                (Some(suite), _) => suite.apply(builder),
                (None, Some((state, scale))) => builder
                    .position(f64::from(state.x) / scale + aside, f64::from(state.y) / scale + aside)
                    .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
                    .maximized(state.maximized),
                (None, None) => builder.inner_size(officeworks_suite::WINDOW_WIDTH, officeworks_suite::WINDOW_HEIGHT).center(),
            };
            let main = builder.build()?;
            if let (Some(path), true) = (state_path, primary) {
                window_state::track(&main, path);
            }
            // Closing the main window ends the app: the popups go with it.
            let handle = app.handle().clone();
            main.on_window_event(move |event| {
                if let tauri::WindowEvent::Destroyed = event {
                    handle.exit(0);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_language,
            startup_files,
            read_text_file,
            read_base64_file,
            write_text_file,
            write_base64_file,
            paths_exist,
            import_background,
            remove_background,
            allow_background,
            list_fonts,
            clipboard_write,
            clipboard_read,
            open_document,
            open_external,
            sample_files,
            is_primary_copy,
            open_doc_window,
            set_doc_windows_language,
            set_doc_windows_theme,
            open_popup,
            popup_ready,
            place_popup,
            hide_popup,
            close_popup,
            print_window,
            list_printers,
            print_direct,
            print_pdf,
            print_doc_window,
            print_doc_pdf,
            print_doc_dialog,
            quit_app,
            raise_test_panic,
            db_test,
            db_save,
            db_load,
            db_list,
            db_delete
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyDiagram");
}

#[cfg(test)]
mod doc_window_tests {
    use super::doc_page;

    #[test]
    fn a_document_page_follows_the_language() {
        assert_eq!(doc_page("guide", "ko").as_deref(), Some("docs/UsersGuide.html"));
        assert_eq!(doc_page("guide", "en").as_deref(), Some("docs/UsersGuide.en.html"));
        assert_eq!(doc_page("tutorial", "en").as_deref(), Some("docs/Tutorial.en.html"));
        assert_eq!(doc_page("../secret", "ko"), None);
    }
}
