//! The program on a phone or a tablet (Android, iOS): one screen with the same pages as the browser's
//! narrow layout, and the same connection, files and settings as on a computer. There is no tray, no
//! second window and no printing; saved files go to the phone's downloads (Android) or to the program's
//! folder in Files (iOS). Built by `cargo xtask android` and `cargo xtask ios`.

use super::*;
use tauri::{WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;

/// The page is drawn: a phone shows it by itself.
#[tauri::command]
fn frontend_ready() {}

#[tauri::command]
fn set_language(app: AppHandle, language: String) {
    *state(&app).language.lock().unwrap() = if language.starts_with("ko") { "ko".into() } else { "en".into() };
}

#[tauri::command]
fn app_exit(app: AppHandle) {
    close_link(&app);
    app.exit(0);
}

/// The invitation's link a touch on it started the program with, or sent to it while it runs.
fn is_meeting_link(link: &str) -> bool {
    link.contains('#') || link.starts_with("mynetmeeting:")
}

#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(AppState { language: Mutex::new("en".into()), ..Default::default() })
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            // Android: the phone's own downloads folder, which every file manager shows (a program may make
            // files of its own there); iOS: the program's documents, shown in Files.
            let files = if cfg!(target_os = "android") { std::path::PathBuf::from("/storage/emulated/0/Download") } else { app.path().document_dir()? };
            files::set_folders(data.clone(), files, data.join("files"));
            let link = app.deep_link().get_current().ok().flatten().and_then(|l| l.first().map(|u| u.to_string())).filter(|l| is_meeting_link(l));
            let link_script = link.map(|l| format!("globalThis.__MYMEET_LINK__ = {};", Value::String(l))).unwrap_or_default();
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                if let Some(link) = event.urls().first().map(|u| u.to_string()).filter(|l| is_meeting_link(l)) {
                    let _ = handle.emit_to("main", "tray-command", json!({ "link": link }));
                }
            });
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .initialization_script(build_info())
                .initialization_script("globalThis.__MYMEET_MOBILE__ = true;")
                .initialization_script(&link_script)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            meet_connect,
            meet_send,
            meet_close,
            meet_upload,
            meet_upload_bytes,
            meet_download,
            meet_file_bytes,
            meet_media_piece,
            meet_clip_upload,
            meet_clip_bytes,
            meet_fetch,
            discover_servers,
            record_begin,
            record_chunk,
            record_end,
            write_beside,
            list_recordings,
            delete_recording,
            rename_recording,
            open_path,
            folders,
            data_all,
            data_set,
            save_text_file,
            save_bytes_file,
            save_ics,
            ics_text,
            rc_supported,
            rc_play,
            rc_prepare,
            rc_release,
            slides_key,
            frontend_ready,
            set_language,
            app_exit,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyNetMeetingClient");
}
