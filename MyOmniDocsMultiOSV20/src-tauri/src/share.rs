//! Sending a document by e-mail as an attachment: the system mail program's "new message" with the
//! file attached where the system offers that (the Simple MAPI call on Windows, `xdg-email` on Linux);
//! otherwise the file is shown in its folder so it can be dragged into a message.
//!
//! With MYOMNIDOCS_CONFIG_DIR set (the tests) nothing is started: the answer says what would happen.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn dry_run() -> bool {
    std::env::var_os("MYOMNIDOCS_CONFIG_DIR").is_some()
}

/// Shows the file selected in the system's file manager.
pub fn reveal(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let result = std::process::Command::new("explorer").arg(format!("/select,{}", path.display())).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg("-R").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(path.parent().unwrap_or(path)).spawn();
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn mail_with_attachment(path: &Path, subject: &str) -> Result<(), String> {
    use windows::core::{s, w, PWSTR};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::System::Mapi::{MapiFileDescW, MapiMessageW, MAPI_DIALOG, MAPI_LOGON_UI};
    type SendMail = unsafe extern "system" fn(session: usize, ui: usize, message: *const MapiMessageW, flags: u32, reserved: u32) -> u32;
    let mut file_path: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain(Some(0)).collect();
    let mut file_name: Vec<u16> = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default().encode_utf16().chain(Some(0)).collect();
    let mut subject: Vec<u16> = subject.encode_utf16().chain(Some(0)).collect();
    unsafe {
        let library = LoadLibraryW(w!("mapi32.dll")).map_err(|e| e.to_string())?;
        let address = GetProcAddress(library, s!("MAPISendMailW")).ok_or("no MAPISendMailW")?;
        let send: SendMail = std::mem::transmute(address);
        let mut file = MapiFileDescW { nPosition: u32::MAX, lpszPathName: PWSTR(file_path.as_mut_ptr()), lpszFileName: PWSTR(file_name.as_mut_ptr()), ..Default::default() };
        let message = MapiMessageW { lpszSubject: PWSTR(subject.as_mut_ptr()), nFileCount: 1, lpFiles: &mut file, ..Default::default() };
        match send(0, 0, &message, MAPI_DIALOG | MAPI_LOGON_UI, 0) {
            0 | 1 => Ok(()), // sent, or the person closed the message
            code => Err(format!("MAPI {code}")),
        }
    }
}

#[cfg(target_os = "linux")]
fn mail_with_attachment(path: &Path, subject: &str) -> Result<(), String> {
    let status = std::process::Command::new("xdg-email").arg("--subject").arg(subject).arg("--attach").arg(path).status().map_err(|e| e.to_string())?;
    if status.success() { Ok(()) } else { Err(format!("xdg-email {status}")) }
}

#[cfg(not(any(windows, target_os = "linux")))]
fn mail_with_attachment(_path: &Path, _subject: &str) -> Result<(), String> {
    Err("no system mail call".into())
}

/// Opens a new message with the file attached; `{ via: "mail" | "folder" }` says how it went.
#[tauri::command]
pub async fn share_email(path: PathBuf, subject: String) -> Result<Value, String> {
    crate::blocking(move || {
        if !path.is_file() {
            return Err(crate::tr!("보낼 파일이 없습니다.", "The file to send is missing."));
        }
        if dry_run() {
            return Ok(json!({ "via": "test", "path": path, "subject": subject }));
        }
        match mail_with_attachment(&path, &subject) {
            Ok(()) => Ok(json!({ "via": "mail", "path": path })),
            Err(_) => reveal(&path).map(|()| json!({ "via": "folder", "path": path })),
        }
    })
    .await
}

/// Shows a saved file in its folder.
#[tauri::command]
pub fn share_reveal(path: PathBuf) -> Result<Value, String> {
    if dry_run() {
        return Ok(json!({ "via": "test", "path": path }));
    }
    reveal(&path).map(|()| json!({ "via": "folder", "path": path }))
}

/// A folder for files made only to be sent (the PDF shared from the PDF command).
#[tauri::command]
pub fn share_temp_path(name: String) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("MyOmniDocs-share");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    Ok(dir.join(if safe.is_empty() { "document".into() } else { safe }))
}
