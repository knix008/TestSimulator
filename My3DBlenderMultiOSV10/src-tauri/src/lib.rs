mod ai;
pub mod files;
pub mod folders;
pub mod fonts;
pub mod i18n;
pub mod instance;
mod packages;
pub mod pyodide;
pub mod popout;
pub mod printing;
pub mod proxies;
pub mod window_icon;
pub mod window_state;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Every webview in the process must share these (WebView2 refuses a second
/// environment with different arguments).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// The narrowest and lowest the main window may get, in logical px: every top-bar button stays visible.
const MIN_HEIGHT: f64 = 600.0;
static MIN_WIDTH: AtomicU32 = AtomicU32::new(1200);

#[derive(Default)]
struct Shared {
    /// Project files given on the command line, handed to the UI once.
    startup_files: Vec<PathBuf>,
    /// Other copies that were running when this one started (instance.rs).
    other_instances: usize,
}

type AppState = Mutex<Shared>;

fn lock<T>(state: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| tr!("작업 실행 실패: {error}", "The task failed: {error}"))?
}

fn app_title(info: &tauri::PackageInfo) -> String {
    format!("My3DBlender v{}", info.version)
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstanceInfo {
    first: bool,
    others: usize,
}

#[tauri::command]
fn instance_info(state: tauri::State<'_, AppState>) -> InstanceInfo {
    let others = lock(&state).other_instances;
    InstanceInfo { first: others == 0, others }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IoProgress {
    op: String,
    done: u64,
    total: u64,
}

/// Progress of a long file operation.
fn reporter(app: &AppHandle, op: String) -> impl FnMut(u64, u64) {
    let app = app.clone();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |done, total| {
        if done == total || last.elapsed().as_millis() >= 50 {
            last = std::time::Instant::now();
            let _ = app.emit("io-progress", IoProgress { op: op.clone(), done, total });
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

/// Deletes a proxy of a movie clip, and refuses everything else (proxies.rs).
#[tauri::command]
async fn delete_proxy_file(folder: PathBuf, path: String) -> Result<bool, String> {
    blocking(move || proxies::delete_proxy(&folder, &path)).await
}

/// The built-in file browser: a folder's contents (home when none is given), and where to start from.
#[tauri::command]
async fn list_folder(path: Option<PathBuf>) -> Result<folders::Folder, String> {
    let dir = match path {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => folders::home().ok_or_else(|| "There is no home folder".to_string())?,
    };
    tauri::async_runtime::spawn_blocking(move || folders::read_folder(&dir)).await.map_err(|e| e.to_string())?
}

/// When a file last changed: libraries linked from it follow it.
#[tauri::command]
async fn file_stamp(path: PathBuf) -> Option<folders::Stamp> {
    tauri::async_runtime::spawn_blocking(move || folders::stamp(&path)).await.ok().flatten()
}

#[tauri::command]
async fn folder_places() -> Vec<folders::Place> {
    tauri::async_runtime::spawn_blocking(folders::places).await.unwrap_or_default()
}

#[tauri::command]
async fn read_base64_file(app: AppHandle, path: PathBuf) -> Result<String, String> {
    use base64::Engine;
    blocking(move || {
        let bytes = files::read_with_progress(&path, reporter(&app, "import".into()))?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    })
    .await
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

/// The user's guide or the tutorial in a window of its own: doc/<name> from the app's pages.
#[derive(serde::Serialize)]
struct FontFile {
    data: String,
    index: u32,
}

/// Loading a font file takes a moment: async, off the window's thread.
#[tauri::command]
async fn read_font(family: String) -> Result<FontFile, String> {
    fonts::read_family(&family).map(|(data, index)| FontFile { data, index })
}

#[tauri::command]
async fn open_doc_window(app: AppHandle, name: String, title: String) -> Result<(), String> {
    let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '_' || *c == '-').collect();
    if !safe.ends_with(".html") {
        return Err(format!("not a document: {name}"));
    }
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(window) = app.get_webview_window("doc-guide") {
        let _ = window.eval(format!("location.replace('/doc/{safe}')"));
        let _ = window.set_title(&title);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let _building = popout::Building::begin();
    let window = WebviewWindowBuilder::new(&app, "doc-guide", WebviewUrl::App(format!("doc/{safe}").into()))
        .title(title)
        .decorations(true)
        .resizable(true)
        .inner_size(1040.0, 820.0)
        .min_inner_size(560.0, 400.0)
        .center()
        .additional_browser_args(BROWSER_ARGS)
        .build()
        .map_err(|error| error.to_string())?;
    window_icon::apply(&window);
    Ok(())
}

#[tauri::command]
async fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || Path::new(&target).exists()) {
        return Err(tr!("열 수 없는 주소입니다: {target}", "This address cannot be opened: {target}"));
    }
    blocking(move || files::open_with_system(Path::new(&target))).await
}

/// The narrowest the main window may get, measured from its top bar by the page. A frameless window's minimum binds the
/// outer rectangle, which has invisible borders round the client area: they are added, or the window stops short.
#[tauri::command]
fn set_window_min_width(window: WebviewWindow, width: f64) -> Result<(), String> {
    let width = width.ceil().max(600.0);
    MIN_WIDTH.store(width as u32, Ordering::Relaxed);
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let extra = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (f64::from(outer.width.saturating_sub(inner.width)) / scale, f64::from(outer.height.saturating_sub(inner.height)) / scale),
        _ => (0.0, 0.0),
    };
    window
        .set_min_size(Some(LogicalSize::new(width + extra.0, MIN_HEIGHT + extra.1)))
        .map_err(|error| error.to_string())?;
    clamp_to_minimum(&window);
    Ok(())
}

/// Windows Snap and other programs' SetWindowPos pass the minimum size by: put the window back.
fn clamp_to_minimum(window: &WebviewWindow) {
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let logical = size.to_logical::<f64>(scale);
    let min_width = f64::from(MIN_WIDTH.load(Ordering::Relaxed));
    if logical.width + 0.5 < min_width || logical.height + 0.5 < MIN_HEIGHT {
        let _ = window.set_size(LogicalSize::new(logical.width.max(min_width), logical.height.max(MIN_HEIGHT)));
    }
}

/// Ends the app after the UI has handled unsaved changes.
#[tauri::command]
fn quit_app(app: AppHandle) {
    popout::when_none_is_built(&app, |app| {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.destroy();
        }
        app.exit(0);
    });
}

/// Shows the main window once the page has drawn (it is created hidden so it never flashes white).
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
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

/// Where crash.log goes (tests point this elsewhere).
fn data_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("MY3DBLENDER_CONFIG_DIR") {
        return Some(PathBuf::from(dir));
    }
    app.path().app_data_dir().ok()
}

/// Serious errors (a panic anywhere in the backend) are written to crash.log and shown in the error dialog.
fn install_panic_hook(app: &AppHandle) {
    let handle = app.clone();
    let log_dir = data_dir(app);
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

pub fn run() {
    let instance = instance::register();
    let others = instance.as_ref().map_or(0, |instance| instance.others);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // CPython for scripts: http://my3dpy.localhost/ on Windows, my3dpy://localhost/ elsewhere (pyodide.rs).
        .register_asynchronous_uri_scheme_protocol("my3dpy", |ctx, request, responder| pyodide::protocol(ctx.app_handle(), request, responder))
        .manage(AppState::default())
        .setup(move |app| {
            install_panic_hook(app.handle());
            {
                let state = app.state::<AppState>();
                let mut shared = lock(&state);
                shared.startup_files = files::model_files(std::env::args().skip(1));
                shared.other_instances = others;
            }
            let state_path = window_state::state_file(app.handle());
            let install_reset = state_path.as_deref().and_then(window_state::take_install_reset);
            // The language chosen in the installer: the page opens in it.
            let install_language = state_path.as_deref().and_then(window_state::take_install_language);
            let placement = state_path.as_deref().and_then(|path| window_state::saved_placement(app.handle(), path));
            let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(app_title(app.package_info()))
                .decorations(false)
                .shadow(true)
                .min_inner_size(1200.0, MIN_HEIGHT)
                .visible(false)
                .additional_browser_args(BROWSER_ARGS);
            // Dialogs open as pop-out windows (popout.rs) so they can reach past this window.
            let popouts = app.handle().clone();
            let builder = builder.on_new_window(move |url, features| {
                if url.scheme() == "about" {
                    return popout::new_window(&popouts, &url, features, BROWSER_ARGS);
                }
                tauri::webview::NewWindowResponse::Deny
            });
            let builder = match install_reset {
                Some(token) => builder.initialization_script(format!("window.__MY3DBLENDER_INSTALL_RESET__ = {};", serde_json::to_string(&token).unwrap_or_default())),
                None => builder,
            };
            let builder = match install_language {
                Some(language) => builder.initialization_script(format!("window.__MY3DBLENDER_INSTALL_LANGUAGE__ = '{language}';")),
                None => builder,
            };
            let builder = match placement {
                Some((state, scale)) => builder
                    .position(f64::from(state.x) / scale, f64::from(state.y) / scale)
                    .inner_size(f64::from(state.width) / scale, f64::from(state.height) / scale)
                    .maximized(state.maximized && others == 0),
                None => builder.inner_size(1560.0, 920.0).center(),
            };
            let main = builder.build()?;
            window_icon::apply(&main);
            // The page shows the window once drawn; if it never runs, the window is shown anyway.
            let unshown = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(15));
                if !unshown.is_visible().unwrap_or(true) {
                    let _ = unshown.show();
                }
            });
            if others > 0 {
                offset_window(&main, others);
            }
            if let Some(path) = state_path {
                window_state::track(&main, path);
            }
            let handle = app.handle().clone();
            let clamped = main.clone();
            main.on_window_event(move |event| match event {
                tauri::WindowEvent::Destroyed => handle.exit(0),
                tauri::WindowEvent::Resized(_) => clamp_to_minimum(&clamped),
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_language,
            startup_files,
            instance_info,
            read_text_file,
            write_text_file,
            write_base64_file,
            read_base64_file,
            list_folder,
            folder_places,
            file_stamp,
            delete_proxy_file,
            list_fonts,
            open_doc_window,
            printing::open_print_window,
            printing::print_list,
            printing::print_sheets,
            printing::print_pdf,
            read_font,
            ai::ai_http,
            ai::ai_stop,
            ai::ai_key_set,
            ai::ai_key_has,
            ai::ai_program,
            ai::ai_program_models,
            ai::ai_ask_program,
            ai::ai_sign_in,
            ai::ai_start_server,
            packages::package_list,
            packages::package_progress,
            packages::package_install,
            packages::package_cancel,
            open_external,
            set_window_min_width,
            window_ready,
            popout::place_popout,
            popout::hide_popout,
            popout::close_popout,
            popout::drag_popout,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running My3DBlender");
    drop(instance);
}

/// Cascades a later copy's window by 32 px for every other copy that runs, kept inside the work area.
fn offset_window(window: &WebviewWindow, copies: usize) {
    let (Ok(position), Ok(size)) = (window.outer_position(), window.outer_size()) else { return };
    let monitor = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let area = monitor.work_area();
    let step = (32.0 * monitor.scale_factor()).round() as i32;
    let (x, y) = instance::cascade(
        (position.x, position.y),
        (size.width, size.height),
        (area.position.x, area.position.y, area.size.width, area.size.height),
        step,
        copies,
    );
    let _ = window.set_position(PhysicalPosition::new(x, y));
}
