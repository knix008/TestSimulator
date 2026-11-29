//! The workspace store on the desktop: collections, environments, globals, history, cookies, mock servers,
//! monitors, the vault — each a JSON document kept as one file under `<data dir>/store/<key>.json`
//! (src/domain/store.js; the web build keeps the same documents in IndexedDB). Writes go to a temporary file
//! that replaces the old one, so a crash never leaves half a document. Keys are `[A-Za-z0-9._-]` only.
use crate::tr;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

fn store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::data_dir(app)?.join("store");
    std::fs::create_dir_all(&dir).map_err(|error| tr!("저장 폴더를 만들 수 없습니다: {error}", "Could not create the store folder: {error}"))?;
    Ok(dir)
}

/// A key may only name a file inside the store folder.
pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 200 && !key.starts_with('.') && key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn key_path(dir: &Path, key: &str) -> Result<PathBuf, String> {
    if !valid_key(key) {
        return Err(tr!("잘못된 저장 키: {key}", "Invalid store key: {key}"));
    }
    Ok(dir.join(format!("{key}.json")))
}

pub fn read_in(dir: &Path, key: &str) -> Result<Option<String>, String> {
    let path = key_path(dir, key)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(tr!("읽을 수 없습니다 ({key}): {error}", "Could not read {key}: {error}")),
    }
}

pub fn write_in(dir: &Path, key: &str, text: &str) -> Result<(), String> {
    let path = key_path(dir, key)?;
    let tmp = dir.join(format!(".{key}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, text.as_bytes()).map_err(|error| tr!("쓸 수 없습니다 ({key}): {error}", "Could not write {key}: {error}"))?;
    std::fs::rename(&tmp, &path).map_err(|error| {
        let _ = std::fs::remove_file(&tmp);
        tr!("쓸 수 없습니다 ({key}): {error}", "Could not write {key}: {error}")
    })
}

pub fn list_in(dir: &Path, prefix: &str) -> Vec<String> {
    let mut keys: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.file_name().to_str().and_then(|name| name.strip_suffix(".json")).map(str::to_string))
                .filter(|key| valid_key(key) && key.starts_with(prefix))
                .collect()
        })
        .unwrap_or_default();
    keys.sort();
    keys
}

#[tauri::command]
pub async fn store_read(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let dir = store_dir(&app)?;
    crate::blocking(move || read_in(&dir, &key)).await
}

#[tauri::command]
pub async fn store_write(app: AppHandle, key: String, text: String) -> Result<(), String> {
    let dir = store_dir(&app)?;
    crate::blocking(move || write_in(&dir, &key, &text)).await
}

#[tauri::command]
pub async fn store_delete(app: AppHandle, key: String) -> Result<(), String> {
    let dir = store_dir(&app)?;
    let path = key_path(&dir, &key)?;
    crate::blocking(move || match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    })
    .await
}

#[tauri::command]
pub async fn store_list(app: AppHandle, prefix: Option<String>) -> Result<Vec<String>, String> {
    let dir = store_dir(&app)?;
    Ok(list_in(&dir, prefix.as_deref().unwrap_or("")))
}

/// The folder itself, for "Show data folder" (Settings).
#[tauri::command]
pub fn store_folder(app: AppHandle) -> Result<PathBuf, String> {
    store_dir(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_cannot_leave_the_folder() {
        assert!(valid_key("collections.ws-1"));
        assert!(valid_key("history_2026-11"));
        for bad in ["", "../x", "a/b", "a\\b", ".hidden", "a b", "c:x"] {
            assert!(!valid_key(bad), "{bad}");
        }
    }

    #[test]
    fn write_read_list_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_in(dir.path(), "a.one").unwrap(), None);
        write_in(dir.path(), "a.one", "{\"x\":1}").unwrap();
        write_in(dir.path(), "a.two", "[]").unwrap();
        write_in(dir.path(), "b", "null").unwrap();
        write_in(dir.path(), "a.one", "{\"x\":2}").unwrap();
        assert_eq!(read_in(dir.path(), "a.one").unwrap().as_deref(), Some("{\"x\":2}"));
        assert_eq!(list_in(dir.path(), "a."), vec!["a.one".to_string(), "a.two".to_string()]);
        assert!(read_in(dir.path(), "../etc").is_err());
    }
}
