//! The audience's window of a slide show: the page opens it (`window.open("about:blank#audience")`) and draws
//! the slides into it; here it gets its place — the whole of another screen, when there is one.
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry};

const LABEL: &str = "popup-audience";

/// Answers the page's request for a window. Every other address opens as before.
pub fn answer(app: &AppHandle, url: Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    if url.fragment() != Some("audience") {
        return NewWindowResponse::Allow;
    }
    if let Some(old) = app.get_webview_window(LABEL) {
        let _ = old.destroy();
    }
    let Ok(blank) = "about:blank".parse() else { return NewWindowResponse::Deny };
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(blank))
        .window_features(features)
        .title("MyOmniDocs")
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        });
    let elsewhere = app.get_webview_window("main").and_then(|main| {
        let here = main.current_monitor().ok().flatten()?;
        main.available_monitors().ok()?.into_iter().find(|m| m.position() != here.position())
    });
    match elsewhere {
        Some(screen) => {
            let at = screen.position().to_logical::<f64>(screen.scale_factor());
            builder = builder.position(at.x, at.y).fullscreen(true);
        }
        None => builder = builder.inner_size(960.0, 570.0).center(),
    }
    match builder.build() {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => NewWindowResponse::Deny,
    }
}
