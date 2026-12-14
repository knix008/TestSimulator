//! MySpeechMaster: presentations. Runs on its own (main.rs) or as a part of MyOfficeWorks.

mod ai;
mod collab;
mod db;
mod designfile; // package designfile: New Window (mirror), Arrange All / Cascade, Swap Displays
mod dnd; // package dnd: web pictures, attached files, EMF / WMF
mod docs;
mod extras; // package extras: Package Presentation (font files, copying linked files)
mod fonts;
mod i18n;
mod live; // show package: Present Live / Remote, open files and programs
mod speech; // show package: live subtitles (WinRT speech recognition, Whisper endpoint)
mod tts; // package tts: read-aloud model downloads (resume / cancel / progress)
mod media_perm; // media package: camera / microphone for the app's own pages
mod place;
mod printing;
mod samples_dir; // package samplesdir: /samples is embedded at ./samples (tests only)
mod screen; // pictures package: Insert › Screenshot / Screen Clipping
mod window_icon;

use base64::Engine as _;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const APP_NAME: &str = "MyOfficeWorks";
/// The data folder under Documents keeps the name it always had (the user's presentations are there).
const DATA_FOLDER: &str = "MySpeechMaster";
const MAIN: &str = "main";
const MENU_OVERLAY: &str = "menu-overlay";
const AUDIENCE: &str = "audience";
const PRESENTER: &str = "presenter";

// ───────────────────────── helpers

/// Runs blocking work (files, core conversions) on the blocking pool, never on the main thread.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// The raw invoke body (the page sends a Uint8Array).
fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err(tr!("바이트 데이터가 필요합니다.", "Expected raw bytes.")),
    }
}

/// A header value, URI-decoded (the page sends encodeURIComponent values).
fn header(request: &Request<'_>, name: &str) -> String {
    request.headers().get(name).and_then(|v| v.to_str().ok()).map(docs::decode_uri).unwrap_or_default()
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Tests run the debug exe with their own data folder (Tauri's app data ignores %APPDATA%)
    if let Some(dir) = std::env::var_os("MYSPEECH_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path().app_data_dir().map_err(|e| tr!("앱 데이터 폴더를 찾을 수 없습니다: {e}", "The app data folder was not found: {e}"))
}

fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join("recovery"))
}

// ───────────────────────── app

/// The files the app was started with ("Open with", double-clicked / several selected files),
/// handed out once. Each one opens in its own document tab.
#[derive(Default)]
struct LaunchFile(Mutex<Vec<String>>);

fn launch_args() -> Vec<String> {
    std::env::args().skip(1).filter(|a| !a.starts_with('-')).filter(|a| std::path::Path::new(a).is_file()).collect()
}

#[tauri::command]
fn app_info(app: AppHandle) -> serde_json::Value {
    serde_json::json!({
        "name": APP_NAME,
        "version": app.package_info().version.to_string(),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "tauri": tauri::VERSION,
        // build information (build.rs), shown in the About window as MyUMLMaker does
        "commit": env!("BUILD_COMMIT"),
        "rustc": env!("BUILD_RUSTC"),
        "buildTime": env!("BUILD_UNIX_TIME").parse::<u64>().unwrap_or(0),
        "target": env!("BUILD_TARGET"),
        "profile": env!("BUILD_PROFILE"),
    })
}

/// Rust messages (errors) follow the UI language.
#[tauri::command]
fn set_language(lang: String) {
    i18n::set_english(lang == "en");
}

#[tauri::command]
fn launch_file(state: tauri::State<'_, LaunchFile>) -> Option<String> {
    let mut list = state.0.lock().unwrap_or_else(|p| p.into_inner());
    let first = list.first().cloned();
    list.clear();
    first
}

/// Every launch file (package tabs), handed out once.
#[tauri::command]
fn launch_files(state: tauri::State<'_, LaunchFile>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap_or_else(|p| p.into_inner()))
}

// ───────────────────────── documents

/// Any presentation the core opens — .myspeech (unpacked), .pptx / .ppsx / .potx, protected
/// PPTX files (with `password`), .odp, .ppt — told apart by content — as a bundle.
#[tauri::command]
async fn doc_open(path: String, password: Option<String>) -> Result<Response, String> {
    let bundle = blocking(move || docs::open_bytes_with(&docs::read_file(std::path::Path::new(&path))?, password.as_deref())).await?;
    Ok(Response::new(bundle))
}

/// Body = bundle; headers `path`, `format` ("myspeech" | "pptx"). Atomic; a replaced .myspeech
/// is kept as `<name>.bak`.
#[tauri::command]
async fn doc_save(request: Request<'_>) -> Result<(), String> {
    let bundle = raw_body(&request)?;
    let (path, format) = (header(&request, "path"), header(&request, "format"));
    let password = header(&request, "password");
    blocking(move || {
        let (bytes, backup) = match format.as_str() {
            "pptx" if password.is_empty() => (myspeech_core::export_pptx(&bundle)?, false),
            // package pptx: .ppsx / .potx / .odp and password-protected PPTX files
            "pptx" | "ppsx" | "potx" | "odp" | "pptm" | "ppsm" | "potm" => (myspeech_core::export_document(&bundle, &format, Some(&password), &docs::random_seed())?, false),
            "ppt" => (myspeech_core::export_document(&bundle, "ppt", None, &[])?, false), // package designfile: PPT 97-2003
            "myspeech" | "" => (myspeech_core::pack_document(&bundle)?, true),
            other => return Err(tr!("지원하지 않는 저장 형식입니다: {other}", "Unsupported save format: {other}")),
        };
        docs::write_atomic(std::path::Path::new(&path), &bytes, backup)
    })
    .await
}

#[tauri::command]
async fn file_read(path: String) -> Result<Response, String> {
    Ok(Response::new(blocking(move || docs::read_file(std::path::Path::new(&path))).await?))
}

/// Body = bytes; header `path`. Atomic (temp file + rename).
#[tauri::command]
async fn file_write(request: Request<'_>) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    let path = header(&request, "path");
    blocking(move || docs::write_atomic(std::path::Path::new(&path), &bytes, false)).await
}

// ───────────────────────── recovery (autosave)

/// Body = bundle; headers `id`, `title`. Stored packed in app data `recovery/`; 20 kept.
#[tauri::command]
async fn recovery_save(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let bundle = raw_body(&request)?;
    let (id, title) = (header(&request, "id"), header(&request, "title"));
    let dir = recovery_dir(&app)?;
    blocking(move || {
        let packed = myspeech_core::pack_document(&bundle)?;
        docs::recovery_save(&dir, &id, &title, &packed, docs::now_ms(), docs::RECOVERY_KEEP)
    })
    .await
}

#[tauri::command]
async fn recovery_list(app: AppHandle) -> Result<Vec<docs::RecoveryEntry>, String> {
    let dir = recovery_dir(&app)?;
    blocking(move || Ok(docs::recovery_list(&dir))).await
}

#[tauri::command]
async fn recovery_load(app: AppHandle, id: String) -> Result<Response, String> {
    let dir = recovery_dir(&app)?;
    let bundle = blocking(move || myspeech_core::unpack_document(&docs::recovery_load(&dir, &id)?)).await?;
    Ok(Response::new(bundle))
}

#[tauri::command]
async fn recovery_delete(app: AppHandle, id: String) -> Result<(), String> {
    let dir = recovery_dir(&app)?;
    blocking(move || docs::recovery_delete(&dir, &id)).await
}

// ───────────────────────── fonts, monitors

#[tauri::command]
async fn list_fonts() -> Result<Vec<String>, String> {
    blocking(|| Ok(fonts::system_families())).await
}

/// Displays in logical px, in the order show_open's `monitor` index refers to.
#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<serde_json::Value> {
    let primary = app.primary_monitor().ok().flatten();
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(index, m)| {
            let s = m.scale_factor();
            let (p, z) = (m.position(), m.size());
            let is_primary = primary.as_ref().is_some_and(|pm| pm.position() == p && pm.name() == m.name());
            serde_json::json!({
                "index": index,
                "name": m.name().cloned().unwrap_or_else(|| format!("Display {}", index + 1)),
                "x": f64::from(p.x) / s,
                "y": f64::from(p.y) / s,
                "w": f64::from(z.width) / s,
                "h": f64::from(z.height) / s,
                "scale": s,
                "primary": is_primary,
            })
        })
        .collect()
}

// ───────────────────────── slide show windows

/// The display chosen in the settings (`index` >= 0), else automatic (-1 / missing): the
/// audience goes to a display other than the primary one when the presenter view is on (the
/// usual way), the presenter view to a display other than the audience's.
fn pick_monitor(app: &AppHandle, index: Option<i64>, avoid: Option<&tauri::Monitor>) -> Option<tauri::Monitor> {
    let all = app.available_monitors().unwrap_or_default();
    if let Some(m) = index.filter(|i| *i >= 0).and_then(|i| all.get(i as usize)) {
        return Some(m.clone());
    }
    let primary = app.primary_monitor().ok().flatten();
    if let Some(avoid) = avoid {
        if let Some(other) = all.iter().find(|m| m.position() != avoid.position()) {
            return Some(other.clone());
        }
    }
    primary.or_else(|| all.into_iter().next())
}

/// Puts a window on a monitor (physical px, so mixed DPI setups land right).
fn move_to(window: &WebviewWindow, monitor: &tauri::Monitor, work_area: bool) {
    let (pos, size) = if work_area { (monitor.work_area().position, monitor.work_area().size) } else { (*monitor.position(), *monitor.size()) };
    let _ = window.set_position(tauri::PhysicalPosition::new(pos.x, pos.y));
    let _ = window.set_size(tauri::PhysicalSize::new(size.width, size.height));
}

fn show_builder<'a>(app: &'a AppHandle, label: &'a str, page: &str, title: &str, monitor: &tauri::Monitor) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let s = monitor.scale_factor();
    let a = monitor.work_area();
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title(title)
        .decorations(false)
        .visible(false)
        .position(f64::from(a.position.x) / s, f64::from(a.position.y) / s)
        .inner_size(f64::from(a.size.width) / s, f64::from(a.size.height) / s)
        .background_color(tauri::window::Color(0, 0, 0, 255))
}

/// Opens the slide show (`monitor` / `presenterMonitor`: list_monitors index, -1 = automatic):
/// `audience` (show.html) full screen on `monitor`, and with `presenter`
/// the presenter view (presenter.html) maximised on `presenterMonitor`. Async: a window created
/// from a sync command deadlocks the Windows webview.
#[tauri::command]
async fn show_open(app: AppHandle, monitor: Option<i64>, presenter: Option<bool>, presenter_monitor: Option<i64>) -> Result<(), String> {
    let with_presenter = presenter.unwrap_or(false);
    let primary = app.primary_monitor().ok().flatten();
    let screen = pick_monitor(&app, monitor, if with_presenter { primary.as_ref() } else { None }).ok_or_else(|| tr!("디스플레이를 찾을 수 없습니다.", "No display was found."))?;
    let audience = match app.get_webview_window(AUDIENCE) {
        Some(w) => {
            // Already running: move it to the chosen display.
            let _ = w.set_fullscreen(false);
            w
        }
        None => {
            let w = show_builder(&app, AUDIENCE, "show.html", APP_NAME, &screen).resizable(true).build().map_err(|e| e.to_string())?;
            window_icon::apply(&w);
            media_perm::allow_media(&w);
            w
        }
    };
    // On the display first, then full screen (full screen takes the display the window is on).
    move_to(&audience, &screen, false);
    let _ = audience.set_fullscreen(true);
    let _ = audience.show();

    let mut focus = audience.clone();
    if with_presenter {
        let second = pick_monitor(&app, presenter_monitor, Some(&screen)).unwrap_or_else(|| screen.clone());
        let view = match app.get_webview_window(PRESENTER) {
            Some(w) => {
                let _ = w.unmaximize();
                w
            }
            None => {
                let w = show_builder(&app, PRESENTER, "presenter.html", &format!("{APP_NAME} — Presenter"), &second)
                    .resizable(true)
                    .min_inner_size(800.0, 500.0)
                    .build()
                    .map_err(|e| e.to_string())?;
                window_icon::apply(&w);
                w
            }
        };
        move_to(&view, &second, true);
        let _ = view.maximize();
        let _ = view.show();
        // The speaker drives the show from the presenter view when it has a display of its own.
        if second.position() != screen.position() {
            focus = view;
        }
    } else if let Some(w) = app.get_webview_window(PRESENTER) {
        let _ = w.destroy();
    }
    let _ = focus.set_focus();
    Ok(())
}

/// Closes both show windows and focuses the main window (`show-ended` follows from the
/// audience window's Destroyed event).
#[tauri::command]
async fn show_close(app: AppHandle) -> Result<(), String> {
    for label in [PRESENTER, AUDIENCE] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
    if let Some(main) = app.get_webview_window(MAIN) {
        let _ = main.set_focus();
    }
    Ok(())
}

// ───────────────────────── main window place

/// The main window's place, plus (optional) the page's background `#rrggbb` and theme kind
/// ("light" | "dark"), so the next start builds the window there and in that colour.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn window_place_save(
    app: AppHandle,
    x: Option<f64>,
    y: Option<f64>,
    width: f64,
    height: f64,
    maximized: Option<bool>,
    background: Option<String>,
    theme: Option<String>,
) -> Result<(), String> {
    let dir = app_data_dir(&app)?;
    blocking(move || {
        place::update(&dir, |cfg| {
            if width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0 {
                let mut w = serde_json::json!({ "width": width.round(), "height": height.round(), "maximized": maximized.unwrap_or(false) });
                if let (Some(x), Some(y)) = (x.filter(|v| v.is_finite()), y.filter(|v| v.is_finite())) {
                    w["x"] = serde_json::json!(x.round());
                    w["y"] = serde_json::json!(y.round());
                }
                cfg.insert("window".into(), w);
            }
            if let Some(hex) = background.filter(|h| place::parse_hex(h).is_some()) {
                cfg.insert("background".into(), serde_json::json!(hex));
            }
            if let Some(kind) = theme.filter(|k| k == "light" || k == "dark") {
                cfg.insert("theme".into(), serde_json::json!(kind));
            }
        })
    })
    .await
}

// ───────────────────────── DB library (db.rs)

/// SQLite with no file → <Documents>/MySpeechMaster/library.db (MYSPEECH_LIBRARY_DIR in tests).
fn resolve(app: &AppHandle, mut config: db::DbConfig) -> Result<db::DbConfig, String> {
    let sqlite = matches!(config.kind.as_str(), "sqlite" | "sqlite3" | "");
    if config.kind.is_empty() {
        config.kind = "sqlite".into();
    }
    if sqlite && config.file.as_deref().map(str::trim).unwrap_or("").is_empty() {
        let dir = match std::env::var_os("MYSPEECH_LIBRARY_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => app
                .path()
                .document_dir()
                .or_else(|_| app.path().home_dir())
                .map_err(|e| tr!("문서 폴더를 찾을 수 없습니다: {e}", "The Documents folder was not found: {e}"))?
                .join(DATA_FOLDER),
        };
        config.file = Some(dir.join("library.db").to_string_lossy().into_owned());
    }
    Ok(config)
}

#[tauri::command]
async fn db_test(app: AppHandle, config: db::DbConfig) -> Result<String, String> {
    db::test(&resolve(&app, config)?).await
}

#[tauri::command]
async fn db_create_database(app: AppHandle, config: db::DbConfig) -> Result<(), String> {
    db::create_database(&resolve(&app, config)?).await
}

#[tauri::command]
async fn db_list(app: AppHandle, config: db::DbConfig, owner: String) -> Result<Vec<db::DeckSummary>, String> {
    db::list(&resolve(&app, config)?, &owner).await
}

#[tauri::command]
async fn db_load(app: AppHandle, config: db::DbConfig, id: String) -> Result<Response, String> {
    let packed = db::load(&resolve(&app, config)?, &id).await?;
    // package collab: a deck encrypted with a password is handed to the page as stored (it decrypts)
    if collab::is_encrypted(&packed) {
        return Ok(Response::new(packed));
    }
    let bundle = blocking(move || myspeech_core::unpack_document(&packed)).await?;
    Ok(Response::new(bundle))
}

/// Body = bundle; header `meta` = JSON { config, id, title, owner, shared, slides, thumb,
/// baseRevision, force }. Error text `conflict:<revision>` when someone else saved meanwhile.
#[tauri::command]
async fn db_save(app: AppHandle, request: Request<'_>) -> Result<db::SaveResult, String> {
    let bundle = raw_body(&request)?;
    let mut meta: db::SaveMeta = serde_json::from_str(&header(&request, "meta")).map_err(|e| tr!("저장 정보가 잘못되었습니다: {e}", "Invalid save information: {e}"))?;
    let config = resolve(&app, std::mem::take(&mut meta.config))?;
    // package collab: an encrypted deck arrives already packed + encrypted (meta.encrypted)
    if meta.encrypted {
        if !collab::is_encrypted(&bundle) {
            return Err(tr!("암호화된 데이터가 아닙니다.", "The data is not encrypted."));
        }
        return db::save(&config, &meta, &bundle).await;
    }
    let (packed, meta) = blocking(move || {
        // No thumbnail in the header: the bundle's `__thumb` media as a data URL.
        if meta.thumb.is_empty() {
            if let Some((mime, bytes)) = docs::bundle_media(&bundle, "__thumb") {
                meta.thumb = format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes));
            }
        }
        Ok((myspeech_core::pack_document(&bundle)?, meta))
    })
    .await?;
    db::save(&config, &meta, &packed).await
}

#[tauri::command]
async fn db_delete(app: AppHandle, config: db::DbConfig, id: String) -> Result<(), String> {
    db::delete(&resolve(&app, config)?, &id).await
}

#[tauri::command]
async fn db_set_shared(app: AppHandle, config: db::DbConfig, id: String, shared: i64) -> Result<(), String> {
    db::set_shared(&resolve(&app, config)?, &id, shared).await
}

/// The default SQLite file (for Settings › Database).
#[tauri::command]
fn db_default_file(app: AppHandle) -> Result<String, String> {
    Ok(resolve(&app, db::DbConfig { kind: "sqlite".into(), ..Default::default() })?.file.unwrap_or_default())
}

/// Drops the cached connection pool of a database (its settings changed).
#[tauri::command]
async fn db_forget(app: AppHandle, config: db::DbConfig) -> Result<(), String> {
    db::forget(&resolve(&app, config)?).await;
    Ok(())
}

// ───────────────────────── menu overlay
// A page cannot draw outside its window, so context menus and drop-downs are drawn by a
// transparent window over the main window's monitor work area that never takes the focus
// (src/popup.html).

#[derive(Default)]
struct MenuState {
    /// The menu on screen (or being drawn): its seq and the message the overlay draws it from.
    open: Mutex<Option<serde_json::Value>>,
}

fn menu_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(MENU_OVERLAY) {
        return Ok(w);
    }
    let mut builder = WebviewWindowBuilder::new(app, MENU_OVERLAY, WebviewUrl::App("popup.html".into()))
        .title(APP_NAME)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focusable(false)
        .focused(false)
        .visible(false)
        .inner_size(16.0, 16.0);
    if let Some(main) = app.get_webview_window(MAIN) {
        builder = builder.parent(&main).map_err(|e| e.to_string())?;
    }
    builder.build().map_err(|e| e.to_string())
}

/// show() would activate the overlay: the main window's blur closes the menu at once and
/// keys would stop reaching it. Shown (and hidden) natively instead, the way menus are;
/// tao never sees that show, so its hide() would be a no-op and leave a click-eating window.
fn show_native(w: &WebviewWindow, visible: bool) {
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        #[link(name = "user32")]
        extern "system" {
            fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
        }
        const SW_HIDE: i32 = 0;
        const SW_SHOWNOACTIVATE: i32 = 4;
        if let Ok(handle) = w.window_handle() {
            if let RawWindowHandle::Win32(raw) = handle.as_raw() {
                unsafe { ShowWindow(raw.hwnd.get() as isize, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
                return;
            }
        }
    }
    let _ = if visible { w.show() } else { w.hide() };
}

/// Open a menu. `payload` is what the page serialised ({ seq, x, y, items, … }) with x / y in
/// CSS px of the main window; the overlay gets the offset to its own coordinates.
#[tauri::command]
fn popup_menu_show(app: AppHandle, payload: serde_json::Value) -> Result<bool, String> {
    let main = app.get_webview_window(MAIN).ok_or("no main window")?;
    let overlay = menu_overlay(&app)?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let inner = main.inner_position().map_err(|e| e.to_string())?;
    let (pos, size) = match main.current_monitor() {
        Ok(Some(m)) => (m.work_area().position, m.work_area().size),
        _ => (main.outer_position().map_err(|e| e.to_string())?, main.outer_size().map_err(|e| e.to_string())?),
    };
    let _ = overlay.set_position(tauri::PhysicalPosition::new(pos.x, pos.y));
    let _ = overlay.set_size(tauri::PhysicalSize::new(size.width, size.height));
    let msg = serde_json::json!({
        "payload": payload,
        "offset": { "x": f64::from(inner.x - pos.x) / scale, "y": f64::from(inner.y - pos.y) / scale },
    });
    *app.state::<MenuState>().open.lock().unwrap() = Some(msg.clone());
    let _ = app.emit_to(MENU_OVERLAY, "popup-show", msg);
    Ok(true)
}

fn open_seq(app: &AppHandle) -> Option<u64> {
    app.state::<MenuState>().open.lock().unwrap().as_ref().and_then(|m| m.pointer("/payload/seq")).and_then(|v| v.as_u64())
}

/// The overlay has drawn menu `seq`: put it on screen, unless that menu was closed meanwhile.
#[tauri::command]
fn popup_menu_shown(app: AppHandle, seq: u64) -> bool {
    if open_seq(&app) != Some(seq) {
        return false;
    }
    if let Some(w) = app.get_webview_window(MENU_OVERLAY) {
        show_native(&w, true);
    }
    true
}

#[tauri::command]
fn popup_menu_hide(app: AppHandle) -> bool {
    let was = app.state::<MenuState>().open.lock().unwrap().take().is_some();
    if let Some(w) = app.get_webview_window(MENU_OVERLAY) {
        show_native(&w, false);
        let _ = app.emit_to(MENU_OVERLAY, "popup-hide", serde_json::Value::Null);
    }
    was
}

/// The open menu's rows changed (check marks, a removed recent entry).
#[tauri::command]
fn popup_menu_refresh(app: AppHandle, payload: serde_json::Value) -> bool {
    if open_seq(&app).is_none() {
        return false;
    }
    app.emit_to(MENU_OVERLAY, "popup-refresh", payload).is_ok()
}

/// The overlay page loaded after a menu was requested: that menu, if any.
#[tauri::command]
fn popup_menu_ready(app: AppHandle) -> Option<serde_json::Value> {
    app.state::<MenuState>().open.lock().unwrap().clone()
}

/// What the user did in the overlay (action / remove / title / closed) goes to the main page,
/// which owns the menus and runs the actions.
#[tauri::command]
fn popup_menu_event(app: AppHandle, ev: serde_json::Value) -> bool {
    let seq = ev.get("seq").and_then(|v| v.as_u64());
    let current = open_seq(&app);
    let closes = matches!(ev.get("type").and_then(|v| v.as_str()), Some("closed") | Some("action"));
    if closes && seq.is_some() && seq == current {
        app.state::<MenuState>().open.lock().unwrap().take();
        if let Some(w) = app.get_webview_window(MENU_OVERLAY) {
            show_native(&w, false);
        }
    }
    app.emit_to(MAIN, "popup-menu-event", ev).is_ok()
}

/// Win32 visibility of the overlay (tao does not track the native show / hide): an overlay
/// left on screen after its menu closed would swallow every click, so the checks read this.
#[tauri::command]
fn popup_menu_visible(app: AppHandle) -> bool {
    let Some(w) = app.get_webview_window(MENU_OVERLAY) else {
        return false;
    };
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        #[link(name = "user32")]
        extern "system" {
            fn IsWindowVisible(hwnd: isize) -> i32;
        }
        if let Ok(handle) = w.window_handle() {
            if let RawWindowHandle::Win32(raw) = handle.as_raw() {
                return unsafe { IsWindowVisible(raw.hwnd.get() as isize) } != 0;
            }
        }
    }
    w.is_visible().unwrap_or(false)
}

// ───────────────────────── main window (built here, not in tauri.conf.json, so it can create
// dialog windows)

fn work_areas(app: &AppHandle) -> Vec<(f64, f64, f64, f64)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let s = m.scale_factor();
            let a = m.work_area();
            (f64::from(a.position.x) / s, f64::from(a.position.y) / s, f64::from(a.size.width) / s, f64::from(a.size.height) / s)
        })
        .collect()
}

fn build_main_window(app: &AppHandle) -> tauri::Result<()> {
    let popups = app.clone();
    // Built where it was last time and in the theme's colour, so the window neither opens
    // white nor jumps when the page starts.
    let cfg = app_data_dir(app).map(|dir| place::read(&dir)).unwrap_or_default();
    let place = place::recall(&cfg, &work_areas(app));
    let num = |k: &str| place.get(k).and_then(serde_json::Value::as_f64);
    // the tool bars' width measured last time: the window starts at least that wide (no growing after the start);
    // set_main_min_size then adds the frameless window's invisible borders to the OS minimum
    let min_w = place::saved_min_width(&cfg);
    if let Ok(mut m) = MAIN_MIN.lock() {
        *m = (min_w, place::MIN_H);
    }
    // the first start (no saved place) opens at the minimum size: the window stays hidden until the page has measured
    // its tool bars (set_main_min_size sizes, centres and shows it; a fallback shows it anyway)
    let first_start = place.is_null();
    // Started from the MyOfficeWorks start screen or another program: open where that window was.
    let suite = officeworks_suite::placement();
    let first_start = first_start && suite.is_none();
    let mut builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::default())
        .title(APP_NAME)
        .visible(!first_start)
        .inner_size(num("width").unwrap_or(officeworks_suite::WINDOW_WIDTH).max(min_w), num("height").unwrap_or(officeworks_suite::WINDOW_HEIGHT))
        .min_inner_size(min_w, place::MIN_H)
        .decorations(false)
        .resizable(true)
        .maximized(place.get("maximized").and_then(serde_json::Value::as_bool).unwrap_or(false));
    builder = match (num("x"), num("y")) {
        (Some(x), Some(y)) => builder.position(x, y),
        _ => builder.center(),
    };
    if let Some(suite) = suite {
        let (x, y, width, height) = suite.logical();
        builder = builder.position(x, y).inner_size(width.max(min_w), height.max(place::MIN_H)).maximized(suite.maximized);
    }
    if let Some((r, g, b)) = place::background(&cfg) {
        builder = builder.background_color(tauri::window::Color(r, g, b, 255));
    }
    // macOS / Linux: camera and microphone for the app's pages (Windows: media_perm::allow_media)
    #[cfg(not(windows))]
    {
        builder = builder.on_permission_request(|webview, kind| media_perm::decide(&webview, kind));
    }
    builder
        // window.open("about:blank#dialog-…") from the page = one of its dialogs; anything
        // else is not ours to open.
        .on_new_window(move |url, features| {
            if url.scheme() == "about" {
                return dialog_window(&popups, &url, features);
            }
            NewWindowResponse::Deny
        })
        // The page handles drops itself (HTML5): with Tauri's file-drop handler on, in-page
        // drag & drop (slide reordering, start page cards) stops working on Windows.
        .disable_drag_drop_handler()
        .build()?;
    // Big + small icon from the exe itself: taskbar / Alt+Tab show the same icon as the
    // shortcuts and the installer (tao only sets a small one)
    if let Some(main) = app.get_webview_window(MAIN) {
        window_icon::apply(&main);
        media_perm::allow_media(&main);
        if first_start {
            let w = main.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if !w.is_visible().unwrap_or(true) {
                    let _ = w.center();
                    let _ = w.show();
                }
            });
        }
    }
    Ok(())
}

// ───────────────────────── dialog windows
// The page's dialogs (Settings, About, Print, …) move into their own window so they can sit past
// the main window's edge. The page opens about:blank#dialog-<id>, moves the dialog's DOM in (same
// origin, listeners and all), measures it and calls fit_dialog, which sizes, centres and shows it.

fn dialog_label(fragment: Option<&str>) -> Option<String> {
    fragment
        .filter(|f| f.starts_with("dialog-") && f.len() < 64 && f.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .map(str::to_string)
}

/// Dialogs whose window stays the size of their content: no resize border, and the page does not
/// re-fit them either (FIXED in src/js/shared/dialogWindow.js). Settings sizes its tab pane once
/// for the tallest tab, so its window keeps one size whichever tab is shown.
fn is_fixed_dialog(label: &str) -> bool {
    matches!(label, "dialog-print-overlay" | "dialog-settings-overlay" | "dialog-about-overlay")
}

/// Dialogs that are windows of their own rather than popups over the main window (the user's
/// guide): on the taskbar, can be minimised and maximised, not owned by the main window.
fn is_standalone_dialog(label: &str) -> bool {
    matches!(label, "dialog-help-overlay" | "dialog-tutorial-overlay")   // User's Guide, Tutorial Document: windows of their own
}

fn dialog_window(app: &AppHandle, url: &tauri::Url, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    let Some(label) = dialog_label(url.fragment()) else {
        return NewWindowResponse::Deny;
    };
    if app.get_webview_window(&label).is_some() {
        return NewWindowResponse::Deny;
    }
    let standalone = is_standalone_dialog(&label);
    let fixed = is_fixed_dialog(&label);
    let title = if standalone { format!("{APP_NAME} — Help") } else { APP_NAME.to_string() };
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().expect("about:blank")))
        .window_features(features)
        .title(title)
        .decorations(false)
        .resizable(!fixed)
        .maximizable(standalone)
        .minimizable(standalone)
        .skip_taskbar(!standalone)
        .visible(false)
        .min_inner_size(if standalone { 560.0 } else { 240.0 }, if standalone { 360.0 } else { 120.0 })
        .disable_drag_drop_handler();
    if !standalone {
        if let Some(main) = app.get_webview_window(MAIN) {
            b = match b.parent(&main) {
                Ok(next) => next,
                Err(_) => return NewWindowResponse::Deny,
            };
        }
    }
    match b.build() {
        Ok(window) => {
            window_icon::apply(&window);
            NewWindowResponse::Create { window }
        }
        Err(_) => NewWindowResponse::Deny,
    }
}

/// The monitor work area of a window, in logical px: (x, y, w, h).
fn work_area(window: &WebviewWindow) -> Option<(f64, f64, f64, f64)> {
    let m = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten())?;
    let s = m.scale_factor();
    let a = m.work_area();
    Some((f64::from(a.position.x) / s, f64::from(a.position.y) / s, f64::from(a.size.width) / s, f64::from(a.size.height) / s))
}

/// Dialog windows shown but held out of sight until their page has painted: label → where they go.
static HELD_DIALOGS: Mutex<Vec<(String, f64, f64)>> = Mutex::new(Vec::new());

/// The main window's minimum client size (logical px), measured by the page from its tool bars (user rule: no
/// tool bar button is ever cut, 2026-12-05: the About button was hidden). The OS minimum binds the OUTER rect of
/// the frameless window (invisible 8 px resize borders included), so the frame is added; Windows Snap and
/// SetWindowPos ignore the OS minimum, so a smaller size is put back on Resized.
static MAIN_MIN: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

#[tauri::command]
fn set_main_min_size(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    if window.label() != MAIN {
        return Ok(());
    }
    let (w, h) = (width.max(place::MIN_W), height.max(place::MIN_H));
    let before = std::mem::replace(&mut *MAIN_MIN.lock().map_err(|e| e.to_string())?, (w, h));
    // kept for the next start (the window is built at this width)
    if (before.0 - w).abs() > 0.5 {
        if let Ok(dir) = app_data_dir(window.app_handle()) {
            std::thread::spawn(move || {
                let _ = place::update(&dir, |cfg| {
                    cfg.insert("minWidth".into(), serde_json::json!(w.ceil()));
                });
            });
        }
    }
    let f = window.scale_factor().map_err(|e| e.to_string())?;
    let (inner, outer) = (window.inner_size().map_err(|e| e.to_string())?, window.outer_size().map_err(|e| e.to_string())?);
    let extra_w = (outer.width as f64 - inner.width as f64).max(0.0) / f;
    let extra_h = (outer.height as f64 - inner.height as f64).max(0.0) / f;
    window.set_min_size(Some(tauri::LogicalSize::new(w + extra_w, h + extra_h))).map_err(|e| e.to_string())?;
    // the first start: the hidden window opens at MyOfficeWorks' window size (wider when the tool bars need it), centred
    if !window.is_visible().unwrap_or(true) {
        let cur = window.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(f);
        let _ = window.set_size(tauri::LogicalSize::new(w.max(officeworks_suite::WINDOW_WIDTH), cur.height.max(h)));
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    keep_main_min(&window);
    Ok(())
}

/// The main window back to its minimum when something made it smaller (not while maximized / minimized).
fn keep_main_min(window: &WebviewWindow) {
    let (mw, mh) = MAIN_MIN.lock().map(|g| *g).unwrap_or((0.0, 0.0));
    if mw <= 0.0 || window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Ok(f) = window.scale_factor() else { return };
    let Ok(size) = window.inner_size() else { return };
    let size = size.to_logical::<f64>(f);
    if size.width + 0.5 < mw || size.height + 0.5 < mh {
        let _ = window.set_size(tauri::LogicalSize::new(size.width.max(mw), size.height.max(mh)));
    }
}
/// Far outside every monitor: a window there is shown (its webview renders) but cannot be seen.
#[cfg(windows)]
const HOLD_AT: f64 = -32000.0;

/// Size a dialog window to its content (CSS px), centre it over the main window inside the
/// work area the first time (`place`), and show it.
///
/// `hold` (Windows, first showing): the window is shown out of sight first and moved into place by
/// `reveal_dialog` once its page has drawn a frame. Shown in place, a new window's webview paints
/// only after it is visible: for a moment it was an empty box (the guide window "blinked" when it
/// opened), and the size set again after showing (see below) moved its content once more.
#[tauri::command]
fn fit_dialog(app: AppHandle, label: String, width: f64, height: f64, place: bool, hold: Option<bool>) -> bool {
    if !label.starts_with("dialog-") {
        return false;
    }
    let Some(dialog) = app.get_webview_window(&label) else {
        return false;
    };
    let main = app.get_webview_window(MAIN);
    let anchor = main.as_ref().unwrap_or(&dialog);
    let (ax, ay, aw, ah) = work_area(anchor).unwrap_or((0.0, 0.0, 1920.0, 1080.0));
    let w = width.round().max(240.0).min(aw);
    let h = height.round().max(120.0).min(ah);
    let _ = dialog.set_size(tauri::LogicalSize::new(w, h));
    if place {
        let scale = anchor.scale_factor().unwrap_or(1.0);
        let (mx, my, mw, mh) = match (anchor.inner_position(), anchor.inner_size()) {
            (Ok(p), Ok(s)) => {
                let p = p.to_logical::<f64>(scale);
                let s = s.to_logical::<f64>(scale);
                (p.x, p.y, s.width, s.height)
            }
            _ => (ax, ay, aw, ah),
        };
        let x = (mx + (mw - w) / 2.0).round().clamp(ax, (ax + aw - w).max(ax));
        let y = (my + ((mh - h) / 2.0).max(24.0)).round().clamp(ay, (ay + ah - h).max(ay));
        // A frameless window's outer rect has an invisible resize border: place the client area
        let ds = dialog.scale_factor().unwrap_or(1.0);
        let (dx, dy) = match (dialog.inner_position(), dialog.outer_position()) {
            (Ok(i), Ok(o)) => (f64::from(i.x - o.x) / ds, f64::from(i.y - o.y) / ds),
            _ => (0.0, 0.0),
        };
        let (px, py) = ((x - dx).round(), (y - dy).round());
        #[cfg(windows)]
        if hold.unwrap_or(false) && !dialog.is_visible().unwrap_or(false) {
            let _ = dialog.set_position(tauri::LogicalPosition::new(HOLD_AT, HOLD_AT));
            let _ = dialog.show();
            let _ = dialog.set_size(tauri::LogicalSize::new(w, h));
            if let Ok(mut held) = HELD_DIALOGS.lock() {
                held.retain(|(l, _, _)| l != &label);
                held.push((label.clone(), px, py));
            }
            if is_fixed_dialog(&label) {
                let size = tauri::LogicalSize::new(w, h);
                let _ = dialog.set_resizable(false);
                let _ = dialog.set_min_size(Some(size));
                let _ = dialog.set_max_size(Some(size));
            }
            // Never left out of sight: revealed anyway if the page does not ask in time
            let app2 = app.clone();
            let label2 = label.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                reveal_dialog(app2, label2);
            });
            return true;
        }
        #[cfg(not(windows))]
        let _ = hold;
        let _ = dialog.set_position(tauri::LogicalPosition::new(px, py));
    }
    if !dialog.is_visible().unwrap_or(false) {
        let _ = dialog.show();
        let _ = dialog.set_focus();
        // Sized while still hidden, an undecorated window comes out a caption's height taller
        // (a blank band under the dialog's buttons); once shown, it takes the size exactly.
        let _ = dialog.set_size(tauri::LogicalSize::new(w, h));
    }
    if is_fixed_dialog(&label) {
        let size = tauri::LogicalSize::new(w, h);
        let _ = dialog.set_resizable(false);
        let _ = dialog.set_min_size(Some(size));
        let _ = dialog.set_max_size(Some(size));
    }
    true
}

/// Move a held dialog window (fit_dialog `hold`) to its place and give it the focus.
#[tauri::command]
fn reveal_dialog(app: AppHandle, label: String) -> bool {
    let spot = HELD_DIALOGS.lock().ok().and_then(|mut held| {
        let i = held.iter().position(|(l, _, _)| l == &label)?;
        Some(held.remove(i))
    });
    let Some((_, x, y)) = spot else {
        return false;
    };
    let Some(dialog) = app.get_webview_window(&label) else {
        return false;
    };
    let _ = dialog.set_position(tauri::LogicalPosition::new(x, y));
    let _ = dialog.set_focus();
    true
}

#[tauri::command]
fn close_dialog(app: AppHandle, label: String) -> bool {
    if let Ok(mut held) = HELD_DIALOGS.lock() {
        held.retain(|(l, _, _)| l != &label);
    }
    if !label.starts_with("dialog-") {
        return false;
    }
    let closed = app.get_webview_window(&label).is_some_and(|w| w.destroy().is_ok());
    if let Some(main) = app.get_webview_window(MAIN) {
        let _ = main.set_focus();
    }
    closed
}

/// Start moving a dialog window by its title row (macOS / Linux; Windows uses app-region).
#[tauri::command]
fn dialog_start_dragging(app: AppHandle, label: String) -> bool {
    app.get_webview_window(&label).is_some_and(|w| w.start_dragging().is_ok())
}

/// Minimise / maximise buttons of a standalone dialog window ("min" | "max").
#[tauri::command]
fn dialog_window_state(app: AppHandle, label: String, action: String) -> bool {
    if !is_standalone_dialog(&label) {
        return false;
    }
    let Some(w) = app.get_webview_window(&label) else {
        return false;
    };
    match action.as_str() {
        "min" => w.minimize().is_ok(),
        "max" => {
            if w.is_maximized().unwrap_or(false) {
                w.unmaximize().is_ok()
            } else {
                w.maximize().is_ok()
            }
        }
        _ => false,
    }
}

/// The version shown on the MyOfficeWorks start screen.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(officeworks_suite::init(Some(officeworks_suite::Module::Speech)))
        .manage(MenuState::default())
        .manage(live::LiveState::default())
        .manage(speech::SpeechState::default())
        .manage(LaunchFile(Mutex::new(launch_args())))
        .invoke_handler(tauri::generate_handler![
            app_info,
            set_main_min_size,
            set_language,
            launch_file,
            launch_files,
            doc_open,
            doc_save,
            file_read,
            file_write,
            recovery_save,
            recovery_list,
            recovery_load,
            recovery_delete,
            list_fonts,
            list_monitors,
            show_open,
            show_close,
            window_place_save,
            db_test,
            db_create_database,
            db_list,
            db_load,
            db_save,
            db_delete,
            db_set_shared,
            db_default_file,
            db_forget,
            collab::db_head,
            collab::db_versions,
            collab::db_version_load,
            collab::db_presence,
            collab::db_users,
            collab::local_version_save,
            collab::local_version_list,
            collab::local_version_load,
            collab::local_version_delete,
            ai::ai_http,
            ai::ai_cancel,
            printing::list_printers,
            printing::print_direct,
            printing::print_pdf,
            popup_menu_show,
            popup_menu_shown,
            popup_menu_hide,
            popup_menu_refresh,
            popup_menu_ready,
            popup_menu_event,
            popup_menu_visible,
            fit_dialog,
            reveal_dialog,
            close_dialog,
            dialog_start_dragging,
            dialog_window_state,
            screen::screen_list_windows,
            screen::screen_capture_window,
            screen::screen_capture_screen,
            live::live_start,
            live::live_stop,
            live::live_info,
            live::live_deck,
            live::live_event,
            live::show_open_path,
            dnd::dnd_fetch,
            extras::extras_font_files,
            extras::extras_copy_file,
            dnd::dnd_open_temp,
            dnd::dnd_metafile,
            speech::speech_start,
            speech::speech_stop,
            speech::speech_check,
            speech::speech_transcribe,
            designfile::df_mirror_open,
            designfile::df_windows_arrange,
            designfile::df_show_swap_displays,
            tts::tts_models_dir,
            tts::tts_model_info,
            tts::tts_download,
            tts::tts_download_cancel,
            tts::tts_mark_installed,
            tts::tts_delete,
            tts::tts_delete_file,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Resized(_) = event {
                if window.label() == MAIN {
                    if let Some(w) = window.app_handle().get_webview_window(MAIN) {
                        keep_main_min(&w);
                    }
                }
                return;
            }
            if !matches!(event, tauri::WindowEvent::Destroyed) {
                return;
            }
            let app = window.app_handle();
            if cfg!(debug_assertions) {
                eprintln!("[window] destroyed: {}", window.label());
            }
            match window.label() {
                // The overlay, dialogs and show windows are more windows: without this the app
                // would outlive its main window.
                MAIN => app.exit(0),
                // The two show windows close together; the page learns the show is over.
                AUDIENCE => {
                    if let Some(w) = app.get_webview_window(PRESENTER) {
                        let _ = w.destroy();
                    }
                    let _ = app.emit_to(MAIN, "show-ended", ());
                    if let Some(main) = app.get_webview_window(MAIN) {
                        let _ = main.set_focus();
                    }
                }
                PRESENTER => {
                    if let Some(w) = app.get_webview_window(AUDIENCE) {
                        let _ = w.destroy();
                    }
                }
                _ => {}
            }
        })
        .setup(|app| {
            build_main_window(app.handle())?;
            // Built up front (hidden) so the first menu does not wait for a webview to start.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = menu_overlay(&handle) {
                    eprintln!("[myspeechmaster] menu overlay: {err}");
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running MySpeechMaster")
        .run(|_app, _event| {
            // macOS hands Finder's "Open" / double-clicked documents over as an event, not as
            // arguments: queued like launch arguments, and the page is told to take them.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths: Vec<String> = urls.iter().filter_map(|u| u.to_file_path().ok()).filter(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned()).collect();
                if !paths.is_empty() {
                    _app.state::<LaunchFile>().0.lock().unwrap_or_else(|p| p.into_inner()).extend(paths);
                    let _ = _app.emit_to(MAIN, "open-files", ());
                }
            }
        });
}
