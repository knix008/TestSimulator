//! Windows of their own besides the main window (src/helpwin.js), each a separate OS window:
//!
//! - `about`, `shortcuts`, `preferences`: fixed windows owned by the main window (no taskbar button);
//! - `guide`, `tutorial`: the documents, resizable, with their own taskbar button;
//! - `print`: the print window of a document (printer, page setup, preview), opened over that document's
//!   window; like the documents it has a taskbar button of its own and can be minimized.
//!
//! All are frameless like the main window: the page draws the title row and the window buttons. A window
//! is shown by its page once drawn (`window_ready`), so it never flashes empty; asked for again while
//! open, it comes to the front and its page is told to refresh (`win-refresh`).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The kinds of window; the label of each is `win-<kind>`.
pub const KINDS: &[&str] = &["about", "shortcuts", "preferences", "guide", "tutorial", "print"];

fn is_document(kind: &str) -> bool {
    matches!(kind, "guide" | "tutorial")
}

/// The logical top-left that centres a `width` × `height` window over `over` (never above its top).
fn centred_over(over: &WebviewWindow, width: f64, height: f64) -> Option<(f64, f64)> {
    let scale = over.scale_factor().ok()?;
    let position = over.outer_position().ok()?.to_logical::<f64>(scale);
    let size = over.outer_size().ok()?.to_logical::<f64>(scale);
    Some((position.x + (size.width - width) / 2.0, (position.y + (size.height - height) / 2.0).max(position.y)))
}

/// Opens the window of `kind`, or brings it back when it is open. `owner`: the label of the window that
/// asks (the print window belongs to the document it prints); the others belong to the main window.
#[tauri::command]
pub async fn open_window(app: AppHandle, kind: String, title: String, width: f64, height: f64, owner: Option<String>, dark: Option<bool>) -> Result<(), String> {
    if !KINDS.contains(&kind.as_str()) {
        return Err(format!("unknown window {kind}"));
    }
    // One request at a time: two quick requests would otherwise both create the window.
    static CREATING: Mutex<()> = Mutex::new(());
    let _guard = CREATING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let label = format!("win-{kind}");
    if let Some(window) = app.get_webview_window(&label) {
        if kind == "print" {
            // A window's owner cannot change: the print window is made anew for the document that asks.
            let _ = window.destroy();
            for _ in 0..100 {
                if app.get_webview_window(&label).is_none() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        } else {
            let _ = window.set_title(&title);
            let _ = app.emit_to(label.as_str(), "win-refresh", kind.clone());
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return Ok(());
        }
    }
    let document = is_document(&kind);
    let resizable = document || kind == "print";
    // The documents and the print window stand alone (a taskbar button, minimizable); the others belong to
    // the window that asked.
    let standalone = document || kind == "print";
    let asked = owner.as_deref().and_then(|o| app.get_webview_window(o)).or_else(|| app.get_webview_window("main"));
    let owner_window = if standalone { None } else { asked.clone() };
    let (width, height) = (width.clamp(320.0, 4000.0), height.clamp(200.0, 3000.0));
    let script = format!("{}\nglobalThis.__MYMEET_WIN__ = {};", crate::build_info(), serde_json::Value::String(kind.clone()));
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(title)
        .decorations(false)
        .shadow(true)
        .resizable(resizable)
        .maximizable(resizable)
        .minimizable(standalone)
        .skip_taskbar(!standalone)
        .visible(false)
        .inner_size(width, height)
        .theme(dark.map(|dark| if dark { tauri::Theme::Dark } else { tauri::Theme::Light }))
        .additional_browser_args(&crate::browser_args())
        .initialization_script(script);
    if let Some(dir) = crate::webview_dir() {
        builder = builder.data_directory(dir);
    }
    if document {
        builder = builder.min_inner_size(720.0, 480.0);
    } else if kind == "print" {
        builder = builder.min_inner_size(980.0, 640.0);
    }
    let over = asked;
    builder = match over.as_ref().and_then(|w| centred_over(w, width, height)) {
        Some((x, y)) => builder.position(x, y),
        None => builder.center(),
    };
    if let Some(parent) = owner_window.as_ref() {
        builder = builder.parent(parent).map_err(|error| error.to_string())?;
    }
    let window = builder.build().map_err(|error| error.to_string())?;
    allow_clipboard(&window);
    // The windows that can be sized open as they were left.
    if resizable {
        crate::winstate::restore(&window);
        crate::winstate::follow(&window);
    }
    // Shown by the page once drawn; if the page never says so (a load error), shown anyway.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if !window.is_visible().unwrap_or(true) {
            let _ = window.show();
        }
    });
    Ok(())
}

/// Called by a window's page once drawn: shows it. With a size (the small windows measure their content),
/// it is sized to it first and centred again over the main window (they belong to it).
#[tauri::command]
pub fn window_ready(app: AppHandle, window: WebviewWindow, width: Option<f64>, height: Option<f64>) {
    if let (Some(width), Some(height)) = (width, height) {
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        if let Some((x, y)) = app.get_webview_window("main").as_ref().and_then(|w| centred_over(w, width, height)) {
            let _ = window.set_position(tauri::LogicalPosition::new(x, y));
        }
    }
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// Closes the calling window (its title row's close button, Esc).
#[tauri::command]
pub fn window_close(window: WebviewWindow) {
    if window.is_resizable().unwrap_or(false) {
        crate::winstate::keep(&window);
    }
    let _ = window.destroy();
}

/// Sends the windows of their own a refresh (the main window's language or theme changed).
#[tauri::command]
pub fn refresh_windows(app: AppHandle) {
    for kind in KINDS {
        let label = format!("win-{kind}");
        if app.get_webview_window(&label).is_some() {
            let _ = app.emit_to(label.as_str(), "win-refresh", (*kind).to_string());
        }
    }
}

/// Paste in this app's own right-click menu reads the clipboard: WebView2 would ask the user each start.
#[cfg(windows)]
pub fn allow_clipboard(window: &WebviewWindow) {
    // SAFETY: WebView2 calls on the window's own webview, on its thread.
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::PermissionRequestedEventHandler;
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                if kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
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
pub fn allow_clipboard(_window: &WebviewWindow) {}
#[cfg(test)]
mod tests {
    #[test]
    fn documents_are_the_guide_and_the_tutorial() {
        assert!(super::is_document("guide") && super::is_document("tutorial"));
        assert!(!super::is_document("about") && !super::is_document("print"));
        assert!(super::KINDS.iter().all(|k| !k.is_empty() && k.chars().all(|c| c.is_ascii_lowercase())));
    }
}
