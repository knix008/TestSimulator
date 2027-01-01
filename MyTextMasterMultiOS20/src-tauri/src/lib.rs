pub mod diff;
pub mod embedded;
pub mod explorer;
pub mod files;
pub mod filetypes;
pub mod job;
pub mod large;
pub mod printing;
pub mod shell;
pub mod spell;
pub mod tools;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
#[allow(unused_imports)]
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// WebView2 arguments for every window (main, guide, dialogs). They must be identical for all
/// windows sharing the profile, or a later window is never created.
/// - Tauri's own defaults (replaced when arguments are given, so repeated here).
/// - One renderer process for all windows instead of one per window.
/// - The network service and the GPU inside the browser process: the GPU process alone took
///   ~220 MB; in-process it is still hardware rendering and costs a fraction of that.
/// - Nothing fetched in the background (the program loads only its own pages).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AutofillServerCommunication,Translate,OptimizationHints,MediaRouter \
--process-per-site --renderer-process-limit=1 \
--enable-features=NetworkServiceInProcess2,NetworkServiceInProcess \
--in-process-gpu \
--disable-background-networking --disable-component-update";

#[derive(Default)]
struct Shared {
    /// Documents given on the command line ("Open with", a double-clicked .md), handed to the page once.
    startup_files: Vec<PathBuf>,
    /// A folder given on the command line (Explorer › "Open folder in MyTextMaster"), shown in the Explorer panel.
    startup_folder: Option<PathBuf>,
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

/// The first folder among command-line arguments.
pub fn folder_arg<I: IntoIterator<Item = String>>(args: I) -> Option<PathBuf> {
    args.into_iter().filter(|arg| !arg.starts_with('-')).map(PathBuf::from).find(|path| path.is_dir())
}

#[tauri::command]
fn startup_folder(state: tauri::State<'_, AppState>) -> Option<PathBuf> {
    lock(&state).startup_folder.take()
}

fn exe_path() -> Result<String, String> {
    std::env::current_exe().map(|p| p.display().to_string()).map_err(|e| e.to_string())
}

/// Whether "Edit with MyTextMaster" is in the Explorer right-click menu (Windows; src/shell.rs).
#[tauri::command]
fn shell_menu_status() -> shell::Status {
    exe_path().map(|exe| shell::status(&exe)).unwrap_or(shell::Status { available: false, enabled: false })
}

/// Adds or removes the Explorer right-click menu entries (labels in the interface language).
#[tauri::command]
fn shell_menu_set(enable: bool, labels: shell::Labels) -> Result<shell::Status, String> {
    shell::set(&exe_path()?, enable, &labels)
}

/// The file types and their icons in Windows (src/filetypes.rs).
#[tauri::command]
fn file_icons_status() -> filetypes::Status {
    filetypes::status()
}

#[tauri::command]
async fn file_icons_set(enable: bool, korean: bool) -> Result<filetypes::Status, String> {
    blocking(move || filetypes::set(enable, korean)).await
}

#[tauri::command]
fn startup_files(state: tauri::State<'_, AppState>) -> Vec<PathBuf> {
    std::mem::take(&mut lock(&state).startup_files)
}

#[tauri::command]
async fn read_text_file(path: PathBuf, job: Option<u32>) -> Result<files::TextFile, String> {
    blocking(move || files::read_text(&path, &job::of(job))).await
}

/// The file read again as a chosen encoding (Encoding › Reopen with).
#[tauri::command]
async fn read_text_file_as(path: PathBuf, encoding: String) -> Result<files::TextFile, String> {
    blocking(move || files::read_text_as(&path, &encoding)).await
}

/// A Markdown / HTML file with names instead of its embedded pictures; null when its text alone is over `limit`.
#[tauri::command]
async fn read_text_short(path: PathBuf, encoding: Option<String>, limit: u64, job: Option<u32>) -> Result<Option<files::TextFile>, String> {
    blocking(move || files::read_text_short(&path, encoding.as_deref(), limit, &job::of(job))).await
}

/// Text with the embedded pictures' data in it again.
#[tauri::command]
async fn embedded_put_back(text: String) -> Result<String, String> {
    blocking(move || Ok(embedded::put_back(&text).into_owned())).await
}

/// No open document uses an embedded picture any more.
#[tauri::command]
fn embedded_clear() {
    embedded::clear();
}

#[tauri::command]
async fn write_text_file(path: PathBuf, content: String, encoding: Option<String>, job: Option<u32>) -> Result<files::Stat, String> {
    blocking(move || files::write_text_job(&path, &embedded::put_back(&content), encoding.as_deref().unwrap_or("utf-8"), &job::of(job))).await
}

/// A number for a long operation (job.rs); large: what runs for that open big file.
#[tauri::command]
fn job_begin(store: Large<'_>, large: Option<u32>) -> Result<u32, String> {
    Ok(job::begin(match large {
        Some(id) => store.get(id)?.job.clone(),
        None => Default::default(),
    }))
}

/// How far it is (0 – 1000); null when it is over.
#[tauri::command]
fn job_status(id: u32) -> Option<u32> {
    job::get(id).map(|job| job.permille())
}

#[tauri::command]
fn job_cancel(id: u32) {
    if let Some(job) = job::get(id) {
        job.cancel();
    }
}

#[tauri::command]
fn job_end(id: u32) {
    job::end(id);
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
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || lower.starts_with("ms-settings:defaultapps") || Path::new(&target).exists()) {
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
    blocking(move || arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(embedded::put_back(&text))).map_err(|error| error.to_string())).await
}

#[tauri::command]
async fn clipboard_read(short: Option<bool>) -> Result<String, String> {
    blocking(move || {
        let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
        let text = clipboard.get_text().unwrap_or_default();
        // (A picture copied from an open document goes back in by its name.)
        Ok(if short == Some(true) { embedded::take(text, true, &Default::default())? } else { text })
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

/// Replace in files: every match in these files (open documents are replaced in the editor instead).
#[tauri::command]
async fn replace_in_files(paths: Vec<PathBuf>, query: String, replacement: String, case_sensitive: bool, whole_word: bool) -> Result<tools::ReplaceResult, String> {
    blocking(move || Ok(tools::replace_in_files(&paths, &query, &replacement, case_sensitive, whole_word))).await
}

/// Tools › Run: a command line through the system shell (captured output for the log, or started and left running).
#[tauri::command]
async fn run_command(command: String, cwd: Option<PathBuf>, capture: bool) -> Result<tools::RunResult, String> {
    blocking(move || tools::run_command(&command, cwd.as_deref(), capture, 120)).await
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

/// Any file as bytes (base64) for the hex editor (big files: the large_… commands).
#[tauri::command]
async fn read_bytes(path: PathBuf) -> Result<String, String> {
    use base64::Engine;
    blocking(move || {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
}

// ───────── big files (large.rs): the page asks for the rows or bytes it shows

type Large<'a> = tauri::State<'a, std::sync::Arc<large::Store>>;

async fn with_large<T: Send + 'static>(store: &Large<'_>, id: u32, work: impl FnOnce(&large::Entry) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let entry = store.get(id)?;
    blocking(move || work(&entry)).await
}

/// encoding: null = detect, "bytes" = for the hex editor.
#[tauri::command]
async fn large_open(store: Large<'_>, path: PathBuf, encoding: Option<String>) -> Result<large::Opened, String> {
    let store = store.inner().clone();
    blocking(move || store.open(&path, encoding.as_deref())).await
}

#[tauri::command]
fn large_close(store: Large<'_>, id: u32) {
    store.close(id);
}

#[tauri::command]
fn large_cancel(store: Large<'_>, id: u32) -> Result<(), String> {
    store.get(id)?.cancel();
    Ok(())
}

#[tauri::command]
async fn large_status(store: Large<'_>, id: u32) -> Result<large::Reply, String> {
    with_large(&store, id, |e| Ok(e.status())).await
}

#[tauri::command]
async fn large_load(store: Large<'_>, id: u32, at: u64) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.load(at)).await
}

#[tauri::command]
async fn large_load_line(store: Large<'_>, id: u32, line: u64) -> Result<Option<large::Reply>, String> {
    with_large(&store, id, move |e| e.load_line(line)).await
}

#[tauri::command]
async fn large_more(store: Large<'_>, id: u32, up: bool) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.more(up)).await
}

#[tauri::command]
async fn large_trim(store: Large<'_>, id: u32, first: i64, last: i64) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| Ok(e.trim(first, last))).await
}

#[tauri::command]
async fn large_edit(store: Large<'_>, id: u32, edits: Vec<large::RowEdit>) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.edit(&edits)).await
}

#[tauri::command]
async fn large_undo(store: Large<'_>, id: u32, redo: bool) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.step(redo)).await
}

#[tauri::command]
async fn large_find(store: Large<'_>, id: u32, query: large::Query, at: large::At, backward: bool) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.find(&query, at, backward)).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn large_replace(store: Large<'_>, id: u32, query: large::Query, with: String, from: u64, to: u64, group: u64) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.replace(&query, &with, from, to, group)).await
}

#[tauri::command]
async fn large_replace_all(store: Large<'_>, id: u32, query: large::Query, with: String, at: u64, group: u64) -> Result<large::Reply, String> {
    with_large(&store, id, move |e| e.replace_all(&query, &with, at, group)).await
}

#[tauri::command]
async fn large_save(store: Large<'_>, id: u32, path: PathBuf) -> Result<files::Stat, String> {
    with_large(&store, id, move |e| e.save(&path)).await
}

#[tauri::command]
async fn large_bytes(store: Large<'_>, id: u32, at: u64, len: u64) -> Result<tauri::ipc::Response, String> {
    with_large(&store, id, move |e| e.bytes(at, len)).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn large_edit_bytes(store: Large<'_>, id: u32, at: u64, len: u64, data: String, group: u64) -> Result<large::Reply, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    with_large(&store, id, move |e| e.edit_bytes(at, len, &bytes, group)).await
}

#[tauri::command]
async fn large_find_bytes(store: Large<'_>, id: u32, data: String, from: u64) -> Result<Option<(u64, u64)>, String> {
    use base64::Engine;
    let needle = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    with_large(&store, id, move |e| e.find_bytes(&needle, from)).await
}

#[tauri::command]
async fn write_bytes(path: PathBuf, data: String) -> Result<files::Stat, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    blocking(move || files::write_raw(&path, &bytes, &Default::default())).await
}

#[tauri::command]
async fn file_details(path: PathBuf) -> Result<explorer::Details, String> {
    blocking(move || explorer::details(&path)).await
}

#[tauri::command]
async fn file_hashes(path: PathBuf) -> Result<explorer::Hashes, String> {
    blocking(move || explorer::hashes(&path)).await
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
        .title(title)
        .decorations(false)
        .shadow(true)
        .inner_size(1040.0, 780.0)
        .min_inner_size(640.0, 420.0)
        .center()
        .additional_browser_args(BROWSER_ARGS)
        // The page reads this to show the guide instead of the editor.
        .initialization_script("window.__MYTEXTMASTER_VIEW__ = 'guide';")
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// The words of one language the dictionary does not know (spell checking, src/spell.rs). Off the
/// main thread: the first call loads the dictionary (Korean ~0.4 s).
#[tauri::command]
async fn spell_check(speller: tauri::State<'_, std::sync::Arc<spell::Speller>>, language: String, words: Vec<String>) -> Result<Vec<String>, String> {
    let speller = speller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || speller.misspelled(&language, &words)).await.map_err(|error| error.to_string())?
}

/// The line diff of Tools › Compare (src/diff.rs): [op, leftIndex, rightIndex]* flat, op 0 same / 1 deleted / 2 added.
#[tauri::command]
async fn diff_lines(left: String, right: String, ignore_case: bool, ignore_space: bool) -> Result<Vec<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || diff::diff_lines(&left, &right, ignore_case, ignore_space)).await.map_err(|error| error.to_string())
}

/// Suggestions for a misspelled word, best first.
#[tauri::command]
async fn spell_suggest(speller: tauri::State<'_, std::sync::Arc<spell::Speller>>, language: String, word: String) -> Result<Vec<String>, String> {
    let speller = speller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || speller.suggest(&language, &word, 8)).await.map_err(|error| error.to_string())?
}

/// The printers of this computer (none: the print window uses the system dialog).
#[tauri::command]
fn list_printers() -> printing::PrinterList {
    printing::printers()
}

/// Prints the calling window's page straight to a printer, with no dialog.
#[tauri::command]
async fn print_direct(window: WebviewWindow, job: printing::PrintJob) -> Result<(), String> {
    printing::print(&window, job).await
}

/// The calling window's page as a PDF file.
#[tauri::command]
async fn print_to_pdf(window: WebviewWindow, job: printing::PrintJob, path: String) -> Result<(), String> {
    printing::print_to_pdf(&window, job, path).await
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
        "window.__MYTEXTMASTER_VIEW__ = 'dialog'; window.__MYTEXTMASTER_DIALOG__ = JSON.parse({});",
        serde_json::to_string(&init).map_err(|error| error.to_string())?
    );
    let (x, y) = centred_on(&parent, width, height);
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .title(title)
        .decorations(false)
        .shadow(true)
        .resizable(resizable)
        .inner_size(width, height)
        .min_inner_size(width.min(360.0), height.min(160.0))
        .position(x, y)
        .visible(false)
        .additional_browser_args(BROWSER_ARGS)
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

/// Brings a window to the front (a click on the dimmed owner while its dialog waits).
#[tauri::command]
fn focus_window(app: AppHandle, label: String) {
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    // (The installer: the file types in the registry, no window.)
    if filetypes::run_option(&std::env::args().skip(1).collect::<Vec<_>>()) {
        return;
    }
    let startup = document_args(std::env::args().skip(1));
    let folder = folder_arg(std::env::args().skip(1));
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(Shared { startup_files: startup, startup_folder: folder }))
        .manage(std::sync::Arc::new(large::Store::default()))
        // The pictures taken out of the open documents (embedded.rs), by name.
        .register_asynchronous_uri_scheme_protocol("embedded", |_, request, responder| {
            std::thread::spawn(move || {
                let response = tauri::http::Response::builder().header("Access-Control-Allow-Origin", "*");
                let response = match embedded::get(request.uri().path().trim_start_matches('/')) {
                    Some(picture) => response.header("Content-Type", picture.mime()).header("Cache-Control", "no-store").body(picture.bytes.clone()),
                    None => response.status(404).body(Vec::new()),
                };
                responder.respond(response.unwrap_or_default());
            });
        })
        .setup(|app| {
            // The spell checker's dictionaries ship as resources (tauri.conf.json bundle.resources).
            let dictionaries = app.path().resolve("dictionaries", tauri::path::BaseDirectory::Resource).ok();
            app.manage(std::sync::Arc::new(spell::Speller::new(dictionaries)));
            let state_path = window_state::state_file(app.handle());
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            // No system title bar: the menu bar row carries the icon, name, version and the open
            // document (left) and the minimize / maximize / close buttons (right), and moves the window.
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(format!("MyTextMaster v{}", app.package_info().version))
                .decorations(false)
                .shadow(true)
                .min_inner_size(900.0, 560.0)
                .additional_browser_args(BROWSER_ARGS)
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
            startup_folder,
            shell_menu_status,
            shell_menu_set,
            file_icons_status,
            file_icons_set,
            read_text_file,
            read_text_file_as,
            read_text_short,
            embedded_put_back,
            embedded_clear,
            write_text_file,
            job_begin,
            job_status,
            job_cancel,
            job_end,
            file_stat,
            paths_exist,
            allow_directory,
            open_external,
            clipboard_write,
            clipboard_read,
            window_drag,
            set_min_size,
            window_ready,
            quit_app,
            explorer_places,
            list_dir,
            search_files,
            copy_image,
            write_image,
            read_bytes,
            large_open,
            large_close,
            large_cancel,
            large_status,
            large_load,
            large_load_line,
            large_more,
            large_trim,
            large_edit,
            large_undo,
            large_find,
            large_replace,
            large_replace_all,
            large_save,
            large_bytes,
            large_edit_bytes,
            large_find_bytes,
            write_bytes,
            set_always_on_top,
            file_details,
            file_hashes,
            open_guide_window,
            open_dialog_window,
            fit_dialog_window,
            focus_window,
            list_printers,
            print_direct,
            print_to_pdf,
            replace_in_files,
            run_command,
            spell_check,
            diff_lines,
            spell_suggest
        ])
        .build(tauri::generate_context!())
        .expect("error while building MyTextMaster");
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
