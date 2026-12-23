//! The checking engine inside the desktop program: the page's calls, the news for its windows, the
//! system's notices and the tray icon.
use crate::tr;
use seccore::engine::Engine;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

/// One call into the engine: the same methods the web server answers (seccore::api).
#[tauri::command]
pub async fn core_call(app: AppHandle, method: String, args: Value) -> Result<Value, String> {
    let engine = app.state::<Arc<Engine>>().inner().clone();
    crate::blocking(move || seccore::api::call(&engine, &method, &args).map_err(|e| e.to_string())).await
}

/// What the engine has to tell goes to every window; a finished scan also to the system's notices.
pub fn listen(app: &AppHandle, engine: &Arc<Engine>) {
    let (app, engine) = (app.clone(), Arc::downgrade(engine));
    std::thread::spawn(move || {
        let mut since = 0;
        loop {
            let Some(e) = engine.upgrade() else { return };
            if e.closing() {
                return;
            }
            let (last, news) = e.bus.after(since, std::time::Duration::from_secs(1));
            since = last;
            if news.is_empty() {
                continue;
            }
            for n in &news {
                notice(&app, &e, n);
            }
            let _ = app.emit("core-news", news);
        }
    });
}

fn notice(app: &AppHandle, e: &Engine, n: &Value) {
    use tauri_plugin_notification::NotificationExt;
    // The page tells it itself while the user is looking at it.
    if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) {
        return;
    }
    if let Some((title, body)) = notice_text(e, n) {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

/// The title and text of the system's notice for a piece of news, if it deserves one.
fn notice_text(e: &Engine, n: &Value) -> Option<(String, String)> {
    if e.settings()["notify"] == false || n["type"] != "finished" {
        return None;
    }
    let name = n["name"].as_str().unwrap_or("").to_string();
    match n["state"].as_str()? {
        "done" => {
            let of = |k: &str| n["counts"][k].as_i64().unwrap_or(0);
            let (critical, high, medium, low) = (of("critical"), of("high"), of("medium"), of("low"));
            Some((
                tr!("검사 완료: {name}", "Check finished: {name}"),
                tr!("심각 {critical} · 높음 {high} · 보통 {medium} · 낮음 {low}", "Critical {critical} · High {high} · Medium {medium} · Low {low}"),
            ))
        }
        "failed" => Some((tr!("검사 실패: {name}", "Check failed: {name}"), tr!("프로그램에서 이유를 확인하세요.", "See the reason in the program."))),
        _ => None,
    }
}

/// The arguments the page can do something with: folders to check.
pub fn startup_args(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| Path::new(a).is_dir()).collect()
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn hide_main(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.state::<Arc<Engine>>().close();
    app.exit(0);
}

pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let item = |id: &str, text: String| MenuItemBuilder::with_id(id, text).build(app);
    let (open, scan, quit) = (item("open", tr!("MySecurityChecker 열기", "Open MySecurityChecker"))?, item("scan", tr!("이 컴퓨터 검사", "Check this computer"))?, item("quit", tr!("끝내기", "Quit"))?);
    let menu = MenuBuilder::new(app).items(&[&open, &scan]).separator().item(&quit).build()?;
    let mut builder = TrayIconBuilder::with_id("tray").tooltip("MySecurityChecker").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "scan" => {
                show_main(app);
                let _ = app.emit_to("main", "app-call", json!({ "method": "run", "args": ["scanHost"] }));
            }
            "quit" => quit_app(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_folders_are_taken_from_the_command_line() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let args = ["--flag".to_string(), "no-such-folder".to_string(), folder.clone()];
        assert_eq!(startup_args(args.into_iter()), [folder]);
    }

    #[test]
    fn notices_follow_the_settings() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        crate::i18n::set_english(true);
        let news = json!({ "type": "finished", "name": "PC", "state": "done", "counts": { "critical": 1, "high": 2 } });
        assert_eq!(notice_text(&e, &news), Some(("Check finished: PC".into(), "Critical 1 · High 2 · Medium 0 · Low 0".into())));
        assert_eq!(notice_text(&e, &json!({ "type": "finished", "name": "PC", "state": "stopped" })), None);
        assert_eq!(notice_text(&e, &json!({ "type": "progress" })), None);
        seccore::api::call(&e, "saveSettings", &json!({ "settings": { "notify": false } })).unwrap();
        assert_eq!(notice_text(&e, &news), None);
    }
}
