// Pop-out windows: a tab moved or copied out of the main window (src/notes/popout.js).
//
// The page opens them with window.open("about:blank#tab-<id>") and writes the window's document
// itself (same origin, same JavaScript context, same state as the main window), so the host only
// builds the window: the system title bar, resizable, its own taskbar button, not owned by the main
// window (it may go behind it). Anything else window.open asks for is refused.
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const TAB_PREFIX: &str = "tab-";

/// The window label for `about:blank#tab-<id>`, or None for anything the page may not open this way.
pub fn popout_label(url: &Url) -> Option<String> {
    if url.scheme() != "about" || url.path() != "blank" {
        return None;
    }
    let fragment = url.fragment()?;
    let rest = fragment.strip_prefix(TAB_PREFIX)?;
    let ok = !rest.is_empty() && fragment.len() <= 48 && rest.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    ok.then(|| fragment.to_string())
}

/// Builds the window window.open asked for (from the main window's on_new_window).
pub fn new_window(app: &AppHandle, url: &Url, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    let Some(label) = popout_label(url) else {
        return NewWindowResponse::Deny;
    };
    // A window left over from a page reload is replaced.
    if let Some(old) = app.get_webview_window(&label) {
        let _ = old.destroy();
    }
    let Ok(blank) = "about:blank".parse::<Url>() else {
        return NewWindowResponse::Deny;
    };
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(blank))
        .window_features(features)
        .title(crate::app_title(app.package_info()))
        .decorations(true)
        .resizable(true)
        .maximizable(true)
        .minimizable(true)
        .min_inner_size(420.0, 300.0)
        .disable_drag_drop_handler()
        .build();
    match built {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn label(s: &str) -> Option<String> {
        popout_label(&s.parse::<Url>().unwrap())
    }

    #[test]
    fn only_tab_windows_open() {
        assert_eq!(label("about:blank#tab-abc123").as_deref(), Some("tab-abc123"));
        assert_eq!(label("about:blank#tab-"), None);
        assert_eq!(label("about:blank#dialog-1"), None);
        assert_eq!(label("about:blank#tab-A_B"), None);
        assert_eq!(label("about:blank"), None);
        assert_eq!(label("https://example.com/#tab-1"), None);
        assert_eq!(label(&format!("about:blank#tab-{}", "a".repeat(60))), None);
    }
}
