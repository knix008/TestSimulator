//! Packs: large files the app works with but does not carry — speech models —
//! downloaded when the user asks for one. The page has the list (src/extras/packs.js: address,
//! size, SHA-256, licence) and has shown size and licence before; here a file is fetched, checked,
//! kept in the app's folder, checked again on request and deleted.

use crate::blocking;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

/// Downloads under way; a pack taken out of the set stops.
static RUNNING: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn running<T>(f: impl FnOnce(&mut HashSet<String>) -> T) -> T {
    f(RUNNING.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashSet::new))
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = match std::env::var_os("MYOMNIDOCS_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_local_data_dir().map_err(|e| e.to_string())?,
    };
    Ok(base.join("packs"))
}

fn named(dir: &Path, id: &str) -> Result<PathBuf, String> {
    let fine = !id.is_empty() && id.len() < 80 && !id.starts_with('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    if fine { Ok(dir.join(id)) } else { Err(format!("invalid: pack {id}")) }
}

/// Where the pack `id` lies, when it is there.
pub fn file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let path = named(&dir(app)?, id)?;
    if path.is_file() { Ok(path) } else { Err(format!("missing: pack {id}")) }
}

fn hex(hash: impl AsRef<[u8]>) -> String {
    hash.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// Copies `from` to `to` by way of a part file; only a file of the right size and checksum stays.
/// `go(done)` is asked along the way whether to go on.
fn keep(mut from: impl Read, to: &Path, size: u64, sha256: &str, mut go: impl FnMut(u64) -> bool) -> Result<(), String> {
    let part = to.with_extension("part");
    std::fs::create_dir_all(to.parent().ok_or("invalid: path")?).map_err(|e| e.to_string())?;
    let result = (|| {
        let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        let (mut hash, mut done, mut buffer) = (Sha256::new(), 0u64, vec![0u8; 1 << 17]);
        loop {
            if !go(done) {
                return Err("cancelled".into());
            }
            let n = from.read(&mut buffer).map_err(|e| format!("network: {e}"))?;
            if n == 0 {
                break;
            }
            done += n as u64;
            if done > size {
                return Err("checksum: the file is larger than announced".into());
            }
            hash.update(&buffer[..n]);
            out.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
        }
        if done != size || !hex(hash.finalize()).eq_ignore_ascii_case(sha256) {
            return Err(format!("checksum: the file is not what was announced ({done} of {size} bytes)"));
        }
        out.sync_all().map_err(|e| e.to_string())?;
        drop(out);
        std::fs::rename(&part, to).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

fn get(url: &str) -> Result<impl Read, String> {
    let local = ["http://127.0.0.1:", "http://localhost:"].iter().any(|p| url.starts_with(p));
    if !url.starts_with("https://") && !local {
        return Err("invalid: packs come from https addresses only".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder().https_only(!local).timeout_connect(Some(Duration::from_secs(20))).timeout_recv_response(Some(Duration::from_secs(30))).build().into();
    let response = agent.get(url).call().map_err(|e| format!("network: {e}"))?;
    Ok(response.into_body().into_reader())
}

#[derive(Serialize)]
pub struct Pack {
    id: String,
    size: u64,
}

#[tauri::command]
pub fn pack_list(app: AppHandle) -> Result<Vec<Pack>, String> {
    let Ok(entries) = std::fs::read_dir(dir(&app)?) else { return Ok(Vec::new()) };
    Ok(entries
        .flatten()
        .filter(|e| e.path().extension().is_none_or(|x| x != "part"))
        .filter_map(|e| Some(Pack { id: e.file_name().into_string().ok()?, size: e.metadata().ok()?.len() }))
        .collect())
}

/// Downloads a pack; `progress` gets the number of bytes so far.
#[tauri::command]
pub async fn pack_download(app: AppHandle, id: String, url: String, size: u64, sha256: String, progress: Channel<u64>) -> Result<(), String> {
    let to = named(&dir(&app)?, &id)?;
    if !running(|r| r.insert(id.clone())) {
        return Err("busy: this pack is being downloaded".into());
    }
    let key = id.clone();
    let result = blocking(move || {
        let mut told = 0;
        keep(get(&url)?, &to, size, &sha256, |done| {
            if done - told > size / 200 {
                told = done;
                let _ = progress.send(done);
            }
            running(|r| r.contains(&key))
        })
    })
    .await;
    running(|r| r.remove(&id));
    result
}

#[tauri::command]
pub fn pack_cancel(id: String) {
    running(|r| r.remove(&id));
}

/// Takes a pack from a file the user has (a computer without a connection).
#[tauri::command]
pub async fn pack_import(app: AppHandle, id: String, path: PathBuf, size: u64, sha256: String) -> Result<(), String> {
    let to = named(&dir(&app)?, &id)?;
    blocking(move || keep(std::fs::File::open(&path).map_err(|e| e.to_string())?, &to, size, &sha256, |_| true)).await
}

/// Reads a pack again and compares its checksum.
#[tauri::command]
pub async fn pack_verify(app: AppHandle, id: String, sha256: String) -> Result<bool, String> {
    let path = file(&app, &id)?;
    blocking(move || {
        let mut hash = Sha256::new();
        std::io::copy(&mut std::fs::File::open(&path).map_err(|e| e.to_string())?, &mut hash).map_err(|e| e.to_string())?;
        Ok(hex(hash.finalize()).eq_ignore_ascii_case(&sha256))
    })
    .await
}

#[tauri::command]
pub fn pack_delete(app: AppHandle, id: String) -> Result<(), String> {
    crate::speech::release();
    std::fs::remove_file(file(&app, &id)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_announced_file_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("packs").join("a.bin");
        let sum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(keep(&b"abd"[..], &to, 3, sum, |_| true).unwrap_err().starts_with("checksum"));
        assert!(keep(&b"abcd"[..], &to, 3, sum, |_| true).unwrap_err().starts_with("checksum"));
        assert!(keep(&b"ab"[..], &to, 3, sum, |_| true).unwrap_err().starts_with("checksum"));
        assert_eq!(keep(&b"abc"[..], &to, 3, sum, |done| done < 3).unwrap_err(), "cancelled");
        assert_eq!(std::fs::read_dir(to.parent().unwrap()).unwrap().count(), 0, "nothing is left behind");
        keep(&b"abc"[..], &to, 3, sum, |_| true).unwrap();
        assert_eq!(std::fs::read(&to).unwrap(), b"abc");
    }

    #[test]
    fn names_and_addresses_are_checked() {
        let dir = Path::new("x");
        assert!(named(dir, "ggml-base-q5_1.bin").is_ok());
        for bad in ["", "../a", "a/b", "a\\b", ".hidden", "c:x"] {
            assert!(named(dir, bad).is_err(), "{bad}");
        }
        for bad in ["http://example.com/a", "file:///a", "ftp://a", "http://127.0.0.1.example.com:80/a"] {
            assert!(get(bad).is_err(), "{bad}");
        }
    }
}
