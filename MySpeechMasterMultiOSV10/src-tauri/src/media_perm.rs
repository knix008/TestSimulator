// Media package: camera / microphone for the app's own pages (Live Video, Record Audio,
// Record Slide Show, Screen Recording with microphone) without the Windows webview asking every time.
// Only requests from the app origin are allowed; anything else keeps the Windows webview's default.
// Screen capture (getDisplayMedia) keeps the Windows webview's own picker — the user chooses what to share.

/// True for the app's own pages (Tauri serves them from tauri.localhost on Windows,
/// tauri://localhost on macOS / Linux).
pub fn is_app_origin(uri: &str) -> bool {
    let u = uri.trim().to_ascii_lowercase();
    ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
        .iter()
        .any(|o| u == *o || u.strip_prefix(o).is_some_and(|rest| rest.starts_with('/') || rest.starts_with('?') || rest.starts_with('#')))
}

#[cfg(windows)]
pub fn allow_media(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
    use windows::core::PWSTR;
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            let uri = take_pwstr(uri);
            // clipboard read: Paste from the menu / toolbar reads what other programs copied (no prompt each time)
            if (kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA || kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE || kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ) && is_app_origin(&uri) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(err) = core.add_PermissionRequested(&handler, &mut token) {
            eprintln!("[myspeechmaster] media permission handler: {err}");
        }
    });
}

/// macOS: WKWebView asks the system (the Info.plist usage strings are shown once).
#[cfg(not(any(windows, target_os = "linux")))]
pub fn allow_media(_window: &tauri::WebviewWindow) {}

/// Linux: WebKitGTK ships with getUserMedia (media stream) and MSE switched off.
#[cfg(target_os = "linux")]
pub fn allow_media(window: &tauri::WebviewWindow) {
    use webkit2gtk::{SettingsExt, WebViewExt};
    let _ = window.with_webview(|webview| {
        if let Some(settings) = webview.inner().settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_mediasource(true);
        }
    });
}

/// macOS / Linux (the builder's permission handler): camera and microphone for the app's own
/// pages; anything else gets the webview's default (WebKitGTK denies unhandled requests).
#[cfg(not(windows))]
pub fn decide(webview: &tauri::Webview, kind: tauri::webview::PermissionKind) -> tauri::webview::PermissionResponse {
    use tauri::webview::{PermissionKind, PermissionResponse};
    let ours = webview.url().map(|u| is_app_origin(u.as_str())).unwrap_or(false);
    match kind {
        PermissionKind::Camera | PermissionKind::Microphone | PermissionKind::ClipboardRead if ours => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

#[cfg(test)]
mod tests {
    use super::is_app_origin;

    #[test]
    fn only_the_app_origin_is_trusted() {
        assert!(is_app_origin("http://tauri.localhost/"));
        assert!(is_app_origin("http://tauri.localhost/index.html#x"));
        assert!(is_app_origin("https://tauri.localhost"));
        assert!(is_app_origin("tauri://localhost/show.html"));
        assert!(!is_app_origin("http://tauri.localhost.evil.com/"));
        assert!(!is_app_origin("https://example.com/"));
        assert!(!is_app_origin("about:blank"));
        assert!(!is_app_origin("http://localhost:5280/"));
    }
}
