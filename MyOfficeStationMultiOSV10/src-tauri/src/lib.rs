// MSVC link.exe prints "Creating library ….dll.lib" (localized) for the cdylib; that note is not a problem.
#![allow(linker_messages)]
//! MyOfficeStation's desktop program: a window for the page, and the way from it to the server.
pub mod parts;
pub mod window_state;

use parts::{Choice, Parts};
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

type R<T> = Result<T, String>;
fn say(e: impl std::fmt::Display) -> String {
    e.to_string()
}
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(say)?
}
/// Tests keep the program's data away from the user's.
fn test_folder() -> Option<PathBuf> {
    std::env::var_os("MYOFFICESTATION_CONFIG_DIR").map(PathBuf::from)
}
fn debug(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|_| cfg!(debug_assertions))
}

#[derive(Serialize)]
struct Answer {
    status: u16,
    body: String,
}
#[tauri::command]
async fn api(app: AppHandle, method: String, path: String, body: String, token: String) -> R<Answer> {
    blocking(move || app.state::<Parts>().ask(&method, &path, &body, &token).map(|(status, body)| Answer { status, body })).await
}

/// Which server, and whether the webcam is offered.
#[tauri::command]
fn choice(parts: State<'_, Parts>) -> Choice {
    parts.choice.lock().unwrap_or_else(|e| e.into_inner()).clone()
}
#[tauri::command]
async fn choose_server(app: AppHandle, server: String, certificate: Option<String>) -> R<()> {
    let server = server.trim().trim_end_matches('/').to_string();
    if !server.is_empty() && !server.starts_with("http://") && !server.starts_with("https://") {
        return Err("bad-address".into());
    }
    let certificate = certificate.unwrap_or_default().trim().to_string();
    if !certificate.is_empty() && !certificate.starts_with("-----BEGIN CERTIFICATE-----") {
        return Err("bad-certificate".into());
    }
    blocking(move || {
        let parts = app.state::<Parts>();
        parts.keep(|c| (c.server, c.certificate) = (server, certificate))?;
        parts.start_server()
    })
    .await
}

#[derive(Serialize)]
struct Webcam {
    address: &'static str,
    login: String,
    password: String,
}
#[tauri::command]
async fn webcam(app: AppHandle, on: bool) -> R<Option<Webcam>> {
    blocking(move || {
        let parts = app.state::<Parts>();
        if !on {
            parts.stop_camera();
            parts.keep(|c| c.webcam = false)?;
            return Ok(None);
        }
        let (login, password) = parts.start_camera()?;
        parts.keep(|c| c.webcam = true)?;
        Ok(Some(Webcam { address: parts::CAMERA, login, password }))
    })
    .await
}

/// Brings the window of the camera program to the front.
#[tauri::command]
async fn show_camera(app: AppHandle) -> R<()> {
    blocking(move || app.state::<Parts>().show_camera()).await
}

/// Writes a file where the user says; false: they changed their mind.
#[tauri::command]
async fn save_file(app: AppHandle, window: WebviewWindow, name: String, text: String, bytes: Option<bool>) -> R<bool> {
    // Films come as Base64.
    let all = if bytes == Some(true) { base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &text).map_err(say)? } else { text.into_bytes() };
    let end = name.rsplit_once('.').map_or("", |x| x.1).to_string();
    let Some(p) = app.dialog().file().set_parent(&window).set_file_name(&name).add_filter(end.to_uppercase(), &[&end]).blocking_save_file() else { return Ok(false) };
    std::fs::write(p.into_path().map_err(say)?, all).map_err(say)?;
    Ok(true)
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

pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    if let Some(url) = debug("MYOFFICESTATION_PAGE").and_then(|u| u.parse().ok()) {
        context.config_mut().build.dev_url = Some(url);
    }
    let mut builder = tauri::Builder::default();
    // Tests run beside the user's own copy.
    if test_folder().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state_path = window_state::state_file(app.handle());
            let folder = test_folder().map_or_else(|| app.path().app_data_dir(), Ok)?;
            let ports = debug("MYOFFICESTATION_PORTS").and_then(|p| { let (a, b) = p.split_once(',')?; Some((a.parse().ok()?, b.parse().ok()?)) }).unwrap_or((8717, 8718));
            app.manage(Parts::new(folder, ports));
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let parts = handle.state::<Parts>();
                if let Err(e) = parts.start_server() {
                    eprintln!("{e}");
                }
                if parts.choice.lock().unwrap_or_else(|e| e.into_inner()).webcam {
                    let _ = parts.start_camera();
                }
            });
            let mut b = WebviewWindowBuilder::new(app.handle(), "main", WebviewUrl::App("index.html".into())).title("MyOfficeStation").decorations(false).shadow(true).min_inner_size(1010.0, 640.0).visible(false).focused(test_folder().is_none());
            // Every webview must share these arguments. Debug builds can be driven by the desktop tests.
            let own = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
            b = b.additional_browser_args(&debug("MYOFFICESTATION_DEBUG_PORT").filter(|p| p.parse::<u16>().is_ok()).map_or_else(|| own.to_string(), |p| format!("{own} --remote-debugging-port={p}")));
            if let Some(d) = test_folder() {
                b = b.data_directory(d.join("browser"));
            }
            b = match state_path.as_deref().and_then(|p| window_state::saved_placement(app.handle(), p)) {
                Some((s, scale)) => b.position(f64::from(s.x) / scale, f64::from(s.y) / scale).inner_size(f64::from(s.width) / scale, f64::from(s.height) / scale).maximized(s.maximized),
                None => b.inner_size(1360.0, 860.0).center(),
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![api, choice, choose_server, webcam, show_camera, save_file, window_ready])
        .build(context)
        .expect("error while starting MyOfficeStation")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Parts>().end();
            }
        });
}
