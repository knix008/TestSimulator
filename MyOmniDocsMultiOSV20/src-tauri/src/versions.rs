//! Named versions of a document (version history), kept in the app's settings folder: one folder
//! per document (by a hash of its path or session), an index and one file per version.

use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = match std::env::var_os("MYOMNIDOCS_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_config_dir().map_err(|e| e.to_string())?,
    };
    Ok(base.join("versions"))
}

/// FNV-1a: a stable folder name for any key.
fn folder(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in key.bytes() {
        hash = (hash ^ u64::from(b)).wrapping_mul(0x100000001b3);
    }
    Ok(root(app)?.join(format!("{hash:016x}")))
}

fn index(dir: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(dir.join("index.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn store(dir: &std::path::Path, list: &[Value]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("index.json"), Value::Array(list.to_vec()).to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn versions_list(app: AppHandle, key: String) -> Result<Vec<Value>, String> {
    Ok(index(&folder(&app, &key)?))
}

/// Keeps a version: `data` is the document as base64 in `ext`'s format.
#[tauri::command]
pub fn versions_add(app: AppHandle, key: String, name: String, ext: String, data: String, author: String, at: u64) -> Result<Value, String> {
    let dir = folder(&app, &key)?;
    let mut list = index(&dir);
    let id = format!("v{at}-{}", list.len() + 1);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("{id}.b64")), data.as_bytes()).map_err(|e| e.to_string())?;
    let entry = json!({ "id": id, "name": name, "ext": ext, "author": author, "at": at, "size": data.len() * 3 / 4 });
    list.push(entry.clone());
    store(&dir, &list)?;
    Ok(entry)
}

#[tauri::command]
pub fn versions_read(app: AppHandle, key: String, id: String) -> Result<String, String> {
    if id.contains(['/', '\\', '.']) {
        return Err("bad version".into());
    }
    std::fs::read_to_string(folder(&app, &key)?.join(format!("{id}.b64"))).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn versions_delete(app: AppHandle, key: String, id: String) -> Result<(), String> {
    let dir = folder(&app, &key)?;
    let mut list = index(&dir);
    list.retain(|v| v["id"] != id.as_str());
    if !id.contains(['/', '\\', '.']) {
        let _ = std::fs::remove_file(dir.join(format!("{id}.b64")));
    }
    store(&dir, &list)
}
