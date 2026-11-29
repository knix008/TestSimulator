//! OAuth 2.0 authorization: in an app window that catches the redirect to the callback, or in the system browser
//! with a one-shot loopback server.

use super::h1::{self, Conn, ConnInfo};
use super::mock::write_response;
use super::util::{err, NetResult};
use super::{NetState, Sink};
use serde::Serialize;
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const TEN_MINUTES: Duration = Duration::from_secs(600);

/// The same as the app's other windows (lib.rs): WebView2 refuses a second environment with different arguments.
#[cfg(windows)]
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Whether a navigation reached the callback (compares as typed and as the webview normalises URLs).
pub fn is_callback(nav: &str, prefix: &str) -> bool {
    if prefix.is_empty() {
        return false;
    }
    if nav.starts_with(prefix) {
        return true;
    }
    match tauri::Url::parse(prefix) {
        Ok(p) => {
            let norm = p.as_str();
            let norm = if !prefix.ends_with('/') && norm.ends_with('/') && p.path() == "/" { &norm[..norm.len() - 1] } else { norm };
            nav.starts_with(norm) || nav.to_ascii_lowercase().starts_with(&norm.to_ascii_lowercase())
        }
        Err(_) => false,
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn window(app: AppHandle, state: Arc<NetState>, url: String, callback_prefix: String, title: Option<String>, width: Option<f64>, height: Option<f64>, incognito: bool) -> NetResult<String> {
    let start: tauri::Url = url.parse().map_err(|_| err("EINVAL", format!("invalid authorization URL: {url}")))?;
    if callback_prefix.trim().is_empty() {
        return Err(err("EINVAL", "the callback URL is empty"));
    }
    let label = format!("oauth-{}", state.next_seq());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<NetResult<String>>();
    let nav_tx = tx.clone();
    let prefix = callback_prefix.clone();
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(start))
        .title(title.filter(|t| !t.is_empty()).unwrap_or_else(|| "Sign in".into()))
        .inner_size(width.filter(|w| *w >= 200.0).unwrap_or(520.0), height.filter(|h| *h >= 200.0).unwrap_or(720.0))
        .center()
        .decorations(true)
        .incognito(incognito)
        .on_navigation(move |nav| {
            let text = nav.as_str();
            if is_callback(text, &prefix) {
                let _ = nav_tx.send(Ok(text.to_string()));
                return false;
            }
            true
        });
    #[cfg(windows)]
    let builder = builder.additional_browser_args(BROWSER_ARGS);
    let win = builder.build().map_err(|e| err("EUNKNOWN", format!("cannot open the sign-in window: {e}")))?;
    let close_tx = tx.clone();
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed) {
            let _ = close_tx.send(Err(err("ECANCELLED", "the sign-in window was closed")));
        }
    });
    drop(tx);
    let result = match tokio::time::timeout(TEN_MINUTES, rx.recv()).await {
        Ok(Some(r)) => r,
        Ok(None) => Err(err("ECANCELLED", "the sign-in window was closed")),
        Err(_) => Err(err("ETIMEDOUT", "no sign-in within 10 minutes")),
    };
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.destroy();
    }
    result
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackStarted {
    pub redirect_uri: String,
}

/// Opens a URL in the system browser.
pub fn open_system_browser(url: &str) -> NetResult<()> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(err("EINVAL", format!("not a web address: {url}")));
    }
    #[cfg(windows)]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32.exe");
        c.arg("url.dll,FileProtocolHandler").arg(url);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| err("EUNKNOWN", format!("cannot open the browser: {e}")))
}

const DONE_PAGE: &str = "<!doctype html><html><head><meta charset=\"utf-8\"><title>MyPostMaster</title></head>\
<body style=\"font-family:system-ui,sans-serif;text-align:center;padding-top:15vh\"><h2>Authorization received</h2>\
<p>You can close this window and return to MyPostMaster.</p></body></html>";

/// Starts the one-shot loopback server; `oauth-callback` follows when the browser comes back.
pub async fn loopback(sink: Sink, url: String, port: u16, path: String, open_browser: bool) -> NetResult<LoopbackStarted> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.map_err(|e| err("EINVAL", format!("cannot listen on 127.0.0.1:{port}: {e}")))?;
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let path = if path.starts_with('/') { path } else { format!("/{path}") };
    let redirect_uri = format!("http://127.0.0.1:{port}{path}");
    let uri = redirect_uri.clone();
    tokio::spawn(async move {
        let serve = async {
            loop {
                let Ok((stream, _)) = listener.accept().await else { continue };
                let mut conn = Conn::new(Box::new(stream), ConnInfo::default(), None);
                let Ok(Some((raw, _))) = conn.read_head().await else { continue };
                let Ok(head) = h1::parse_request_head(&raw) else { continue };
                let target_path = head.target.split(['?', '#']).next().unwrap_or("");
                if target_path != path {
                    let _ = write_response(&mut conn, 404, &[("Content-Type".into(), "text/plain".into())], b"Not found", false, true).await;
                    continue;
                }
                let _ = write_response(&mut conn, 200, &[("Content-Type".into(), "text/html; charset=utf-8".into())], DONE_PAGE.as_bytes(), false, true).await;
                sink("oauth-callback", json!({ "redirectUri": uri, "url": format!("http://127.0.0.1:{port}{}", head.target) }));
                return;
            }
        };
        let _ = tokio::time::timeout(TEN_MINUTES, serve).await;
    });
    if open_browser && !url.trim().is_empty() {
        open_system_browser(url.trim())?;
    }
    Ok(LoopbackStarted { redirect_uri })
}
