//! Camera and microphone for recording (Record › Camera / Microphone / Screen).
//!
//! The webview would ask the user every time a page calls getUserMedia. The app's own pages are
//! trusted, so their requests are granted here without a prompt; a request from any other origin
//! keeps the webview's default behaviour.
//!
//! - Windows (WebView2): the PermissionRequested event, for the camera and microphone kinds. Screen
//!   capture has no permission kind: getDisplayMedia shows the system's own picker of what to share.
//! - Linux (WebKitGTK): the `permission-request` signal, for user media requests (camera,
//!   microphone, display); media streams and media source extensions are also switched on in the
//!   WebKit settings (WebKitGTK leaves them off by default).
//! - macOS: WKWebView asks once per run; Info.plist carries the reasons it shows.
use tauri::{Manager, WebviewWindow};

/// Origins of the app's own pages: the bundled app (custom protocol) and the development server.
fn own_origins(window: &WebviewWindow) -> Vec<String> {
    let mut list = vec!["http://tauri.localhost".to_string(), "https://tauri.localhost".to_string(), "tauri://localhost".to_string()];
    // A development build shows the page from the development server (build.devUrl).
    let dev = if tauri::is_dev() { window.app_handle().config().build.dev_url.clone() } else { None };
    for url in dev.into_iter().chain(window.url().ok()) {
        let origin = url.origin().ascii_serialization();
        if origin != "null" && !list.contains(&origin) {
            list.push(origin);
        }
    }
    list
}

/// The origin of `uri` ("scheme://host[:port]"), or "" when it has none.
pub fn origin_of(uri: &str) -> String {
    let Some((scheme, rest)) = uri.split_once("://") else { return String::new() };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    format!("{}://{}", scheme.to_ascii_lowercase(), host.to_ascii_lowercase())
}

/// Whether `uri` belongs to one of `origins`.
pub fn is_own(uri: &str, origins: &[String]) -> bool {
    let origin = origin_of(uri);
    !origin.is_empty() && origins.iter().any(|o| o.eq_ignore_ascii_case(&origin))
}

/// Grants camera and microphone requests of the app's own pages in `window`.
pub fn grant_media(window: &WebviewWindow) {
    let origins = own_origins(window);
    #[cfg(windows)]
    let _ = window.with_webview(move |webview| windows_grant(webview, origins));
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(move |webview| linux_grant(webview, origins));
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = origins;
}

#[cfg(windows)]
fn windows_grant(webview: tauri::webview::PlatformWebview, origins: Vec<String>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::PermissionRequestedEventHandler;
    // SAFETY: COM calls on the webview's own thread (with_webview runs there); every out pointer is a
    // local that lives through the call, and the URI string is freed by take_pwstr.
    unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind != COREWEBVIEW2_PERMISSION_KIND_CAMERA && kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                return Ok(());
            }
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            let uri = webview2_com::take_pwstr(uri);
            if is_own(&uri, &origins) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            if std::env::var_os("MYVIDEOEDITOR_LOG_PERMISSIONS").is_some() {
                eprintln!("permission request: kind {} from {uri}: {}", kind.0, if is_own(&uri, &origins) { "allowed" } else { "default" });
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    }
}

#[cfg(target_os = "linux")]
fn linux_grant(webview: tauri::webview::PlatformWebview, origins: Vec<String>) {
    use webkit2gtk::glib::prelude::*;
    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};
    let view = webview.inner();
    if let Some(settings) = WebViewExt::settings(&view) {
        settings.set_enable_media_stream(true);
        settings.set_enable_mediasource(true);
    }
    view.connect_permission_request(move |view, request| {
        if !request.is::<UserMediaPermissionRequest>() {
            return false; // the default behaviour
        }
        let uri = view.uri().map(|u| u.to_string()).unwrap_or_default();
        if is_own(&uri, &origins) {
            request.allow();
            return true;
        }
        false
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_compare_scheme_host_and_port() {
        let own = vec!["http://tauri.localhost".to_string(), "http://127.0.0.1:1450".to_string()];
        assert!(is_own("http://tauri.localhost/index.html", &own));
        assert!(is_own("HTTP://Tauri.Localhost/", &own));
        assert!(is_own("http://127.0.0.1:1450/index.html?nowelcome", &own));
        assert!(!is_own("http://127.0.0.1:1451/", &own));
        assert!(!is_own("https://tauri.localhost.example.com/", &own));
        assert!(!is_own("https://example.com/?http://tauri.localhost", &own));
        assert!(!is_own("", &own));
    }
}
