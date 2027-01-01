// MSVC link.exe prints "Creating library ….dll.lib" (localized) for the cdylib; that note is not a problem.
#![allow(linker_messages)]
//! MyGeography's desktop program: a window for the page, and what a page cannot do itself:
//! files with a place of their own, printing without a dialog, keeping the tiles it was given.
pub mod files;
pub mod net;
pub mod printing;
pub mod window_state;

use files::Files;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Every webview in the process must share these (WebView2 refuses a second environment with
/// different arguments).
fn browser_args() -> String {
    let own = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
    // Debug builds can be driven by the desktop tests.
    match std::env::var("MYGEOGRAPHY_DEBUG_PORT").ok().filter(|p| cfg!(debug_assertions) && p.parse::<u16>().is_ok()) {
        Some(p) => format!("{own} --remote-debugging-port={p}"),
        None => own.into(),
    }
}
/// Tests keep the browser's data and the program's own away from the user's.
fn test_folder() -> Option<PathBuf> {
    std::env::var_os("MYGEOGRAPHY_CONFIG_DIR").map(PathBuf::from)
}

type R<T> = Result<T, String>;
fn say(e: impl std::fmt::Display) -> String {
    e.to_string()
}
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(say)?
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The files the program was started with, handed to the page once.
#[derive(Default)]
struct Startup(Mutex<Vec<PathBuf>>);
/// When closing was asked for and the page has not answered yet; 0: nothing asked.
#[derive(Default)]
struct Closing(AtomicU64);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    commit: &'static str,
    rustc: &'static str,
    build_time: u64,
    target: &'static str,
    tauri: &'static str,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo { version: app.package_info().version.to_string(), commit: env!("BUILD_COMMIT"), rustc: env!("BUILD_RUSTC"), build_time: env!("BUILD_UNIX_TIME").parse().unwrap_or(0), target: env!("BUILD_TARGET"), tauri: tauri::VERSION }
}

// ───────────── files

#[tauri::command]
fn startup_files(start: State<'_, Startup>) -> Vec<PathBuf> {
    std::mem::take(&mut *start.0.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Lets the user choose a file to open, beginning in `folder`; none: they changed their mind.
#[tauri::command]
async fn pick_file(app: AppHandle, window: WebviewWindow, label: String, kinds: Vec<String>, folder: Option<PathBuf>) -> R<Option<PathBuf>> {
    let kinds: Vec<&str> = kinds.iter().map(String::as_str).collect();
    let mut ask = app.dialog().file().set_parent(&window).add_filter(label, &kinds);
    if let Some(f) = folder.filter(|f| f.is_dir()) {
        ask = ask.set_directory(f);
    }
    let Some(p) = ask.blocking_pick_file() else { return Ok(None) };
    let p = p.into_path().map_err(say)?;
    app.state::<Files>().allow(&p);
    Ok(Some(p))
}

#[tauri::command]
async fn read_file(app: AppHandle, path: PathBuf) -> R<Response> {
    blocking(move || app.state::<Files>().read(&path)).await.map(Response::new)
}

/// The content is the body; `name` is what the dialog offers, or `path` a file chosen before.
/// Answers where it was written; none: the user changed their mind.
#[tauri::command]
async fn save_file(app: AppHandle, window: WebviewWindow, request: Request<'_>) -> R<Option<PathBuf>> {
    let InvokeBody::Raw(data) = request.body() else { return Err("no content".into()) };
    let data = data.clone();
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(files::decode);
    let path = match (head("path"), head("name")) {
        (Some(p), _) => PathBuf::from(p),
        (None, Some(n)) => {
            let end = n.rsplit_once('.').map_or("", |x| x.1).to_string();
            let Some(p) = app.dialog().file().set_parent(&window).set_file_name(&n).add_filter(end.to_uppercase(), &[&end]).blocking_save_file() else { return Ok(None) };
            let p = p.into_path().map_err(say)?;
            app.state::<Files>().allow(&p);
            p
        }
        _ => return Err("no name".into()),
    };
    blocking(move || app.state::<Files>().write(&path, &data).map(|_| Some(path))).await
}

#[tauri::command]
async fn recent_files(app: AppHandle) -> R<Vec<files::Recent>> {
    // A file on a sleeping network drive takes its time.
    blocking(move || Ok(app.state::<Files>().recent())).await
}
#[tauri::command]
fn remember_file(files: State<'_, Files>, path: PathBuf, keep: bool) {
    if keep { files.remember(&path) } else { files.forget(&path) }
}

// ───────────── maps and heights

/// What a service gave, kept for a while so that the same tile is not asked for twice.
#[tauri::command]
async fn fetch_bytes(app: AppHandle, url: String, keep: bool, part: Option<(u64, u64)>) -> R<Response> {
    blocking(move || app.state::<net::Net>().part(&url, part, keep)).await.map(Response::new)
}
#[derive(Serialize)]
struct Answer {
    status: u16,
    text: String,
}
/// One question to the AI service the user set up. Redirects are not followed: the key goes nowhere else.
#[tauri::command]
async fn ask_service(url: String, headers: Vec<(String, String)>, body: Option<String>) -> R<Answer> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("the address starts with http:// or https://".into());
    }
    blocking(move || {
        let tls = ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
        let agent: ureq::Agent = ureq::Agent::config_builder().tls_config(tls).http_status_as_error(false).max_redirects(0).timeout_connect(Some(Duration::from_secs(15))).timeout_global(Some(Duration::from_secs(900))).build().into();
        let r = match body {
            Some(b) => headers.iter().fold(agent.post(&url), |q, (k, v)| q.header(k, v)).send(b),
            None => headers.iter().fold(agent.get(&url), |q, (k, v)| q.header(k, v)).call(),
        };
        let mut r = r.map_err(|e| format!("cannot be reached: {e}"))?;
        let status = r.status().as_u16();
        let text = r.body_mut().with_config().limit(64 << 20).read_to_string().map_err(say)?;
        Ok(Answer { status, text })
    })
    .await
}
#[tauri::command]
async fn store_info(app: AppHandle) -> R<net::Info> {
    blocking(move || Ok(app.state::<net::Net>().info())).await
}
#[tauri::command]
async fn store_clear(app: AppHandle) -> R<()> {
    blocking(move || app.state::<net::Net>().clear()).await
}
#[tauri::command]
fn store_limit(net: State<'_, net::Net>, megabytes: u64) {
    net.limit(megabytes << 20);
}

// ───────────── printing

#[tauri::command]
async fn list_printers() -> R<printing::PrinterList> {
    blocking(|| Ok(printing::printers())).await
}
/// Prints the calling window straight to a printer, with no dialog.
#[tauri::command]
async fn print_page(window: WebviewWindow, job: printing::PrintJob) -> R<()> {
    printing::print(&window, job).await
}
/// The system's dialog, where printing without one is not to be had.
#[tauri::command]
fn print_dialog(window: WebviewWindow) -> R<()> {
    window.print().map_err(say)
}
/// The same pages as a PDF file.
#[tauri::command]
async fn print_pdf(app: AppHandle, window: WebviewWindow, job: printing::PrintJob, name: String) -> R<Option<PathBuf>> {
    let Some(p) = app.dialog().file().set_parent(&window).set_file_name(name).add_filter("PDF", &["pdf"]).blocking_save_file() else { return Ok(None) };
    let p = p.into_path().map_err(say)?;
    printing::print_to_pdf(&window, job, p.to_string_lossy().into_owned()).await?;
    Ok(Some(p))
}
/// Tests look at the pages without a dialog or a printer.
#[cfg(debug_assertions)]
#[tauri::command]
async fn print_test(window: WebviewWindow, job: printing::PrintJob, path: String) -> R<()> {
    printing::print_to_pdf(&window, job, path).await
}
#[cfg(not(debug_assertions))]
#[tauri::command]
async fn print_test() -> R<()> {
    Err("only for tests".into())
}

// ───────────── windows

fn window<'a>(app: &'a AppHandle, label: &str, page: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let b = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into())).additional_browser_args(&browser_args());
    match test_folder() {
        Some(d) => b.data_directory(d.join("browser")),
        None => b,
    }
}

/// The print window, the user's guide or the tutorial, each in a window of its own. A second call
/// shows it again with what is new. Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_window(app: AppHandle, name: String, title: String, dark: bool) -> R<()> {
    let (page, w, h) = match name.as_str() {
        "print" => ("print.html", 1200.0, 840.0),
        "guide" => ("guide.html", 1060.0, 800.0),
        "tutorial" => ("guide.html#tutorial", 1060.0, 800.0),
        _ => return Err("unknown window".into()),
    };
    let theme = Some(if dark { tauri::Theme::Dark } else { tauri::Theme::Light });
    if let Some(old) = app.get_webview_window(&name) {
        let _ = old.set_title(&title);
        let _ = old.set_theme(theme);
        old.eval("location.reload()").map_err(say)?;
        let _ = old.unminimize();
        return old.set_focus().map_err(say);
    }
    window(&app, &name, page).title(title).theme(theme).inner_size(w, h).min_inner_size(860.0, 520.0).center().build().map(|_| ()).map_err(say)
}

/// A page of a map service in the user's own browser.
#[tauri::command]
fn open_link(url: String) -> R<()> {
    let fine = (url.starts_with("https://") || url.starts_with("http://")) && url.len() < 2000 && url.chars().all(|c| c.is_ascii_graphic() && !"\"'<>^`|\\".contains(c));
    if !fine {
        return Err("not a web address".into());
    }
    #[cfg(windows)]
    let mut c = { let mut c = std::process::Command::new("rundll32.exe"); c.arg("url.dll,FileProtocolHandler"); c };
    #[cfg(target_os = "macos")]
    let mut c = std::process::Command::new("open");
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut c = std::process::Command::new("xdg-open");
    c.arg(url).spawn().map(|_| ()).map_err(say)
}

/// The smallest window that still shows the whole toolbar (the page measures it).
/// Without a system frame the limit applies to the outer size, so the invisible border is added.
#[tauri::command]
fn set_min_size(window: WebviewWindow, width: f64, height: f64) -> R<()> {
    let scale = window.scale_factor().unwrap_or(1.0);
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else { return Ok(()) };
    let border = |o: u32, i: u32| f64::from(o.saturating_sub(i)) / scale;
    let big = window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false);
    // Setting it undoes a maximized window; the page asks again when the window is itself again.
    if big {
        return Ok(());
    }
    window.set_min_size(Some(tauri::LogicalSize::new(width + border(outer.width, inner.width), height + border(outer.height, inner.height)))).map_err(say)?;
    let now = inner.to_logical::<f64>(scale);
    if now.width + 0.5 < width || now.height + 0.5 < height {
        let _ = window.set_size(tauri::LogicalSize::new(now.width.max(width), now.height.max(height)));
    }
    Ok(())
}

/// Called by the page once it has drawn itself: the window appears without a white flash.
#[tauri::command]
fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    // Tests must not take the keyboard from whoever is typing.
    if test_folder().is_none() {
        let _ = window.set_focus();
    }
}

/// The page has heard that the window should close, and asks about unsaved work.
#[tauri::command]
fn close_heard(closing: State<'_, Closing>) {
    closing.0.store(0, Ordering::SeqCst);
}
/// Nothing is left to ask.
#[tauri::command]
fn close_now(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    let start = files::from_arguments(std::env::args().skip(1));
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // While developing the page comes from `cargo xtask serve`, wherever that found a free port.
    #[cfg(debug_assertions)]
    if let Some(url) = std::env::var("MYGEOGRAPHY_PAGE").ok().and_then(|u| u.parse().ok()) {
        context.config_mut().build.dev_url = Some(url);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Closing::default())
        .setup(move |app| {
            let state_path = window_state::state_file(app.handle());
            let files = Files::new(state_path.as_ref().map(|p| p.with_file_name("recent.json")));
            start.iter().for_each(|p| files.allow(p));
            app.manage(files);
            app.manage(net::Net::new(test_folder().or_else(|| app.path().app_local_data_dir().ok()).map(|d| d.join("tiles"))));
            app.manage(Startup(Mutex::new(start)));
            // First start after the installer: forget the window place, have the page reset its
            // preferences, and open in the language chosen in the installer.
            let reset = state_path.as_deref().and_then(window_state::take_install_reset);
            let language = state_path.as_deref().and_then(window_state::take_install_language);
            let place = state_path.as_deref().and_then(|p| window_state::saved_placement(app.handle(), p));
            // No system title bar: the menu row carries the icon, the document and the window
            // buttons, and moves the window.
            let mut b = window(app.handle(), "main", "index.html").title("MyGeography").decorations(false).shadow(true).min_inner_size(900.0, 600.0).disable_drag_drop_handler().visible(false).focused(test_folder().is_none());
            if reset.is_some() || language.is_some() {
                b = b.initialization_script(format!("window.__INSTALLED__ = {};", serde_json::json!({ "reset": reset, "language": language })));
            }
            // The desktop tests take their maps from the server of the page, and nobody is greeted.
            if cfg!(debug_assertions) && std::env::var_os("MYGEOGRAPHY_TEST_LAND").is_some() {
                b = b.initialization_script("globalThis.__MYGEO_FAKE__ = `${location.origin}/`; globalThis.__MYGEO_NO_WELCOME__ = true;");
            }
            b = match place {
                Some((s, scale)) => b.position(f64::from(s.x) / scale, f64::from(s.y) / scale).inner_size(f64::from(s.width) / scale, f64::from(s.height) / scale).maximized(s.maximized),
                None => b.inner_size(1440.0, 900.0).center(),
            };
            let main = b.build()?;
            // The page shows the window once drawn; if it never runs, show it anyway.
            let late = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(12));
                if !late.is_visible().unwrap_or(true) {
                    let _ = late.show();
                }
            });
            if let Some(p) = state_path {
                window_state::track(&main, p);
            }
            let handle = app.handle().clone();
            main.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    // The page asks about unsaved work. One that has not answered for a while is let go.
                    let asked = &handle.state::<Closing>().0;
                    let was = asked.load(Ordering::SeqCst);
                    if was != 0 && now().saturating_sub(was) > 5000 {
                        return;
                    }
                    api.prevent_close();
                    if was == 0 {
                        asked.store(now(), Ordering::SeqCst);
                    }
                    let _ = handle.emit_to("main", "close-asked", ());
                }
                // Closing the main window ends the program: the guide and the print window go with it.
                tauri::WindowEvent::Destroyed => handle.exit(0),
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![app_info, startup_files, pick_file, read_file, save_file, recent_files, remember_file, fetch_bytes, ask_service, store_info, store_clear, store_limit, list_printers, print_page, print_dialog, print_pdf, print_test, open_window, open_link, set_min_size, window_ready, close_heard, close_now])
        .build(context)
        .expect("error while starting MyGeography")
        .run(|_app, _event| {
            // macOS hands opened files to the running program as an event.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                let list: Vec<PathBuf> = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                if let (Some(f), Some(s)) = (_app.try_state::<Files>(), _app.try_state::<Startup>()) {
                    list.iter().for_each(|p| f.allow(p));
                    s.0.lock().unwrap_or_else(|e| e.into_inner()).extend(list);
                }
                let _ = _app.emit_to("main", "files-given", ());
            }
        });
}
