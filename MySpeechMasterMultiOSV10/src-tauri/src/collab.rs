//! Version History and co-authoring commands (package "collab").
//!
//! * DB library: every save is a version (db.rs `myspeech_versions`); the page lists, previews and
//!   restores them, polls the newest revision (`db_head`) and sends presence heartbeats.
//! * Local files: the desktop keeps autosaved versions of each document in the app data folder,
//!   `versions/<document id>/<time>.spch` + `<time>.json` (LOCAL_KEEP per document; older builds
//!   wrote `.myspeech`, still read).
use crate::db;
use crate::docs;
use crate::tr;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::ipc::{Request, Response};
use tauri::AppHandle;

/// Autosaved versions kept per local document.
pub const LOCAL_KEEP: usize = 30;

/// Magic of a password-encrypted .myspeech (src/js/db/crypto.js): the page encrypts and decrypts it,
/// Rust stores and returns it unchanged.
pub const ENCRYPTED_MAGIC: &[u8; 8] = b"MSPENC1\0";
pub fn is_encrypted(bytes: &[u8]) -> bool {
    bytes.len() > 12 && bytes.starts_with(ENCRYPTED_MAGIC)
}

// ───────────────────────── DB library

#[tauri::command]
pub async fn db_head(app: AppHandle, config: db::DbConfig, id: String) -> Result<db::DeckHead, String> {
    db::head(&crate::resolve(&app, config)?, &id).await
}

#[tauri::command]
pub async fn db_versions(app: AppHandle, config: db::DbConfig, id: String) -> Result<Vec<db::VersionSummary>, String> {
    db::versions(&crate::resolve(&app, config)?, &id).await
}

/// One version as a bundle (unpacked like db_load).
#[tauri::command]
pub async fn db_version_load(app: AppHandle, config: db::DbConfig, id: String, revision: i64) -> Result<Response, String> {
    let packed = db::version_load(&crate::resolve(&app, config)?, &id, revision).await?;
    if is_encrypted(&packed) {
        return Ok(Response::new(packed));
    }
    let bundle = crate::blocking(move || myspeech_core::unpack_document(&packed)).await?;
    Ok(Response::new(bundle))
}

#[tauri::command]
pub async fn db_presence(app: AppHandle, config: db::DbConfig, beat: db::PresenceBeat) -> Result<Vec<db::Presence>, String> {
    db::presence(&crate::resolve(&app, config)?, &beat).await
}

#[tauri::command]
pub async fn db_users(app: AppHandle, config: db::DbConfig) -> Result<Vec<db::UserInfo>, String> {
    db::users(&crate::resolve(&app, config)?).await
}

// ───────────────────────── local autosaved versions

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LocalVersion {
    /// Milliseconds since 1970 as text (also the file name).
    pub id: String,
    pub time: i64,
    pub title: String,
    pub author: String,
    /// "autosave" | "save" | "restore" | "manual"
    pub reason: String,
    pub size: u64,
}

/// App data `versions/` (MYSPEECH_VERSIONS_DIR instead in tests, like MYSPEECH_LIBRARY_DIR: the app
/// data folder comes from the OS known-folder API and ignores %APPDATA%).
fn versions_root(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("MYSPEECH_VERSIONS_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(crate::app_data_dir(app)?.join("versions"))
}

/// The folder of one document (its model id: letters, digits, '-' and '_').
pub fn doc_dir(root: &Path, doc: &str) -> Result<PathBuf, String> {
    Ok(root.join(docs::recovery_id(doc).map_err(|_| tr!("잘못된 문서 ID 입니다: {doc}", "Invalid document id: {doc}"))?))
}

/// Writes a version (an already packed document) and prunes the folder to `keep`. Returns it.
pub fn local_save(dir: &Path, packed: &[u8], time: i64, title: &str, author: &str, reason: &str, keep: usize) -> Result<LocalVersion, String> {
    std::fs::create_dir_all(dir).map_err(|e| tr!("버전 폴더를 만들 수 없습니다: {e}", "Could not create the versions folder: {e}"))?;
    // two saves in the same millisecond get different names
    let mut stamp = time;
    while docs::doc_file(dir, &stamp.to_string()).exists() {
        stamp += 1;
    }
    let id = stamp.to_string();
    docs::write_atomic(&dir.join(format!("{id}.{}", docs::NATIVE_EXT)), packed, false)?;
    let meta = LocalVersion { id: id.clone(), time: stamp, title: title.to_string(), author: author.to_string(), reason: reason.to_string(), size: packed.len() as u64 };
    docs::write_atomic(&dir.join(format!("{id}.json")), serde_json::to_string(&meta).unwrap_or_default().as_bytes(), false)?;
    for old in local_list(dir).into_iter().skip(keep) {
        let _ = local_delete(dir, &old.id);
    }
    Ok(meta)
}

/// Newest first; a meta file without its document is skipped.
pub fn local_list(dir: &Path) -> Vec<LocalVersion> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut list: Vec<LocalVersion> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| std::fs::read_to_string(&p).ok())
        .filter_map(|s| serde_json::from_str::<LocalVersion>(&s).ok())
        .filter(|v| v.id.chars().all(|c| c.is_ascii_digit()) && docs::doc_file(dir, &v.id).is_file())
        .collect();
    list.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| b.id.cmp(&a.id)));
    list
}

fn version_id(id: &str) -> Result<&str, String> {
    if id.is_empty() || id.len() > 20 || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err(tr!("잘못된 버전 ID 입니다: {id}", "Invalid version id: {id}"));
    }
    Ok(id)
}

pub fn local_load(dir: &Path, id: &str) -> Result<Vec<u8>, String> {
    let id = version_id(id)?;
    std::fs::read(docs::doc_file(dir, id)).map_err(|e| tr!("버전 파일을 읽을 수 없습니다: {e}", "Could not read the version file: {e}"))
}

pub fn local_delete(dir: &Path, id: &str) -> Result<(), String> {
    let id = version_id(id)?;
    for ext in [docs::NATIVE_EXT, docs::OLD_EXT, "json"] {
        let path = dir.join(format!("{id}.{ext}"));
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| tr!("버전 파일을 지울 수 없습니다: {e}", "Could not delete the version file: {e}"))?;
        }
    }
    Ok(())
}

/// Body = bundle; headers `doc`, `title`, `author`, `reason`.
#[tauri::command]
pub async fn local_version_save(app: AppHandle, request: Request<'_>) -> Result<LocalVersion, String> {
    let bundle = crate::raw_body(&request)?;
    let (doc, title, author, reason) = (crate::header(&request, "doc"), crate::header(&request, "title"), crate::header(&request, "author"), crate::header(&request, "reason"));
    let dir = doc_dir(&versions_root(&app)?, &doc)?;
    crate::blocking(move || {
        let packed = myspeech_core::pack_document(&bundle)?;
        local_save(&dir, &packed, docs::now_ms(), &title, &author, &reason, LOCAL_KEEP)
    })
    .await
}

#[tauri::command]
pub async fn local_version_list(app: AppHandle, doc: String) -> Result<Vec<LocalVersion>, String> {
    let dir = doc_dir(&versions_root(&app)?, &doc)?;
    crate::blocking(move || Ok(local_list(&dir))).await
}

#[tauri::command]
pub async fn local_version_load(app: AppHandle, doc: String, id: String) -> Result<Response, String> {
    let dir = doc_dir(&versions_root(&app)?, &doc)?;
    let bundle = crate::blocking(move || myspeech_core::unpack_document(&local_load(&dir, &id)?)).await?;
    Ok(Response::new(bundle))
}

#[tauri::command]
pub async fn local_version_delete(app: AppHandle, doc: String, id: String) -> Result<(), String> {
    let dir = doc_dir(&versions_root(&app)?, &doc)?;
    crate::blocking(move || local_delete(&dir, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_decks_are_recognised_and_stored_as_is() {
        assert!(is_encrypted(b"MSPENC1\0\x05\0\0\0{\"v\":1}xyz"));
        assert!(!is_encrypted(b"PK\x03\x04 a zip file"));
        assert!(!is_encrypted(b"MSPENC1\0"));
        let dir = tempfile::tempdir().unwrap();
        let config = db::DbConfig { kind: "sqlite".into(), file: Some(dir.path().join("e.db").to_string_lossy().into_owned()), ..Default::default() };
        let body = b"MSPENC1\0\x05\0\0\0{\"v\":1}ciphertext".to_vec();
        tauri::async_runtime::block_on(async {
            let meta = db::SaveMeta { id: "enc1".into(), title: "Secret".into(), owner: "kim".into(), encrypted: true, ..Default::default() };
            let r = db::save(&config, &meta, &body).await.unwrap().revision;
            assert_eq!(db::load(&config, "enc1").await.unwrap(), body);
            assert_eq!(db::version_load(&config, "enc1", r).await.unwrap(), body);
        });
    }

    #[test]
    fn local_versions_save_list_load_prune_delete() {
        let root = tempfile::tempdir().unwrap();
        let dir = doc_dir(root.path(), "d_abc-1").unwrap();
        assert!(doc_dir(root.path(), "../x").is_err());
        assert!(local_list(&dir).is_empty(), "no folder yet");
        let a = local_save(&dir, b"one", 1000, "발표", "kim", "save", 3).unwrap();
        let b = local_save(&dir, b"two", 1000, "발표", "kim", "autosave", 3).unwrap();
        assert_ne!(a.id, b.id, "same millisecond, different files");
        local_save(&dir, b"three", 2000, "발표", "lee", "autosave", 3).unwrap();
        let list = local_list(&dir);
        assert_eq!(list.iter().map(|v| v.time).collect::<Vec<_>>(), vec![2000, 1001, 1000]);
        assert_eq!((list[0].author.as_str(), list[0].reason.as_str(), list[0].size), ("lee", "autosave", 5));
        assert_eq!(local_load(&dir, &b.id).unwrap(), b"two");
        local_save(&dir, b"four", 3000, "t", "kim", "manual", 3).unwrap();
        let list = local_list(&dir);
        assert_eq!(list.len(), 3, "pruned to keep");
        assert!(local_load(&dir, &a.id).is_err(), "the oldest went");
        assert!(dir.join(format!("{}.spch", list[0].id)).is_file(), "new versions are .spch files");
        // a version an older build wrote as .myspeech is still listed and read
        std::fs::write(dir.join("500.myspeech"), b"old").unwrap();
        std::fs::write(dir.join("500.json"), r#"{"id":"500","time":500,"title":"t","author":"a","reason":"save","size":3}"#).unwrap();
        assert_eq!(local_load(&dir, "500").unwrap(), b"old");
        assert!(local_list(&dir).iter().any(|v| v.id == "500"));
        local_delete(&dir, "500").unwrap();
        assert!(!dir.join("500.myspeech").exists());
        local_delete(&dir, "2000").unwrap();
        assert_eq!(local_list(&dir).len(), 2);
        assert!(local_load(&dir, "../../x").is_err());
        assert!(local_delete(&dir, "abc").is_err());
    }
}
