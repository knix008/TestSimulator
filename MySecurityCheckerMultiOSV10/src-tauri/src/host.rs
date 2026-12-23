//! The mail engine inside the desktop program: the page's calls, the news for its windows, the
//! system's notices, the tray icon and attachments opened with their programs.
use crate::{files, tr};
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

/// What the engine has to tell goes to every window; new mail also to the system's notices.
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
            if news.iter().any(|n| n["what"] == "mail" || n["what"] == "folders" || n["type"] == "newMail") {
                show_unread(&app, &e);
            }
            let _ = app.emit("core-news", news);
        }
    });
}

fn show_unread(app: &AppHandle, e: &Engine) {
    let unread: i64 = e.store().folders().unwrap_or_default().iter().filter(|f| f.role == "inbox").map(|f| f.unread).sum();
    if let Some(tray) = app.tray_by_id("tray") {
        let _ = tray.set_tooltip(Some(if unread > 0 { tr!("MySecurityChecker — 읽지 않은 메일 {unread}통", "MySecurityChecker — {unread} unread") } else { "MySecurityChecker".to_string() }));
    }
}

fn notice(app: &AppHandle, e: &Engine, n: &Value) {
    use tauri_plugin_notification::NotificationExt;
    if let Some((title, body)) = notice_text(e, n) {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

/// The title and text of the system's notice for a piece of news, if it deserves one.
fn notice_text(e: &Engine, n: &Value) -> Option<(String, String)> {
    let settings = e.settings();
    if settings["notify"] == false {
        return None;
    }
    let text = |m: &Value, k: &str| m[k].as_str().unwrap_or("").to_string();
    match n["type"].as_str()? {
        "newMail" => {
            let list: Vec<&Value> = n["messages"].as_array()?.iter().filter(|m| settings["notifyFocusedOnly"] != true || m["other"] != true).collect();
            match list.as_slice() {
                [] => None,
                [m] if settings["notifyPreview"] == false => Some((text(m, "from"), text(m, "subject"))),
                [m] => Some((text(m, "from"), format!("{}\n{}", text(m, "subject"), text(m, "preview").chars().take(120).collect::<String>()))),
                many => Some((tr!("새 메일 {}통", "{} new messages", many.len()), many.iter().take(4).map(|m| format!("{}: {}", text(m, "from"), text(m, "subject"))).collect::<Vec<_>>().join("\n"))),
            }
        }
        "sendFailed" => Some((tr!("메일을 보내지 못했습니다", "A message could not be sent"), tr!("보낼 편지함을 확인하세요.", "See the outbox."))),
        "reminder" => seccore::pim::reminders(e).ok()?.last().map(|r| (tr!("미리 알림", "Reminder"), text(r, "title"))),
        _ => None,
    }
}

/// Programs and scripts: never started from a message, only saved.
const NEVER_OPENED: &[&str] = &[
    "exe", "com", "bat", "cmd", "msi", "msp", "msix", "appx", "scr", "pif", "lnk", "url", "js", "jse", "vbs", "vbe", "wsf", "wsh", "ps1", "psm1", "hta", "cpl", "jar", "reg", "inf", "sh", "command", "app", "desktop", "msc", "chm", "iso", "img", "vhd", "vhdx",
    "appref-ms", "library-ms", "search-ms", "settingcontent-ms", "application", "gadget", "py", "pyw", "one", "xll",
];

pub fn may_open(name: &str) -> bool {
    let ext = name.trim_end_matches(['.', ' ']).rsplit_once('.').map(|(_, e)| e.trim().to_lowercase()).unwrap_or_default();
    !NEVER_OPENED.contains(&ext.as_str())
}

/// A file from a message, opened with its program: written to a folder of its own under the
/// temporary folder first.
#[tauri::command]
pub async fn open_attachment(name: String, data: String) -> Result<(), String> {
    use base64::Engine;
    crate::blocking(move || {
        let name = seccore::mime::safe_name(&name);
        if !may_open(&name) {
            return Err("blocked-file|".to_string() + &name);
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
        let path = std::env::temp_dir().join("MySecurityChecker").join(seccore::util::random_id()).join(&name);
        files::write(&path, &bytes)?;
        files::open_with_system(&path)
    })
    .await
}

/// The arguments the page can do something with: mailto: addresses and mail, calendar and contact files.
pub fn startup_args(args: impl Iterator<Item = String>) -> Vec<String> {
    let known = |a: &String| Path::new(a).extension().is_some_and(|x| ["eml", "ics", "vcf", "mbox"].iter().any(|e| x.eq_ignore_ascii_case(e))) && Path::new(a).is_file();
    args.filter(|a| a.to_lowercase().starts_with("mailto:") || known(a)).collect()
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
    let (open, compose, sync, quit) = (item("open", tr!("MySecurityChecker 열기", "Open MySecurityChecker"))?, item("compose", tr!("새 메일", "New message"))?, item("sync", tr!("지금 메일 받기", "Get mail now"))?, item("quit", tr!("끝내기", "Quit"))?);
    let menu = MenuBuilder::new(app).items(&[&open, &compose, &sync]).separator().item(&quit).build()?;
    let mut builder = TrayIconBuilder::with_id("tray").tooltip("MySecurityChecker").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "compose" => {
                show_main(app);
                let _ = app.emit_to("main", "app-call", json!({ "method": "run", "args": ["compose"] }));
            }
            "sync" => app.state::<Arc<Engine>>().sync_now(0),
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
    fn only_mail_things_are_taken_from_the_command_line() {
        let dir = tempfile::tempdir().unwrap();
        let eml = dir.path().join("a.EML");
        std::fs::write(&eml, "x").unwrap();
        let eml = eml.to_string_lossy().into_owned();
        let args = ["--flag", "MAILTO:a@b.c?subject=x", "missing.eml", "note.txt", eml.as_str()].map(String::from);
        assert_eq!(startup_args(args.into_iter()), ["MAILTO:a@b.c?subject=x".to_string(), eml]);
    }

    #[test]
    fn programs_and_scripts_are_never_started() {
        for bad in ["a.exe", "invoice.pdf.EXE", "x.js", "x.lnk", "setup.msi ", "x.hta."] {
            assert!(!may_open(bad), "{bad}");
        }
        for good in ["a.pdf", "사진.jpg", "report.docx", "readme"] {
            assert!(may_open(good), "{good}");
        }
    }

    #[test]
    fn notices_follow_the_settings() {
        let dir = tempfile::tempdir().unwrap();
        let e = Engine::open(dir.path(), false, false).unwrap();
        let news = json!({ "type": "newMail", "messages": [{ "from": "Kim", "subject": "Hi", "preview": "text", "other": true }] });
        assert_eq!(notice_text(&e, &news), Some(("Kim".into(), "Hi\ntext".into())));
        seccore::api::call(&e, "setSettings", &json!({ "settings": { "notifyPreview": false } })).unwrap();
        assert_eq!(notice_text(&e, &news).unwrap().1, "Hi");
        seccore::api::call(&e, "setSettings", &json!({ "settings": { "notifyFocusedOnly": true } })).unwrap();
        assert_eq!(notice_text(&e, &news), None);
        seccore::api::call(&e, "setSettings", &json!({ "settings": { "notify": false } })).unwrap();
        assert_eq!(notice_text(&e, &json!({ "type": "sendFailed" })), None);
    }
}
