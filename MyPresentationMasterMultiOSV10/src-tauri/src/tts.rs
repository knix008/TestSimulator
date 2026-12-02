//! Package tts: on-demand download of the read-aloud (TTS) models into
//! `<app data>/tts-models/<model id>/` (MYSPEECH_DATA_DIR moves the app data folder in tests).
//! Files are fetched one after another with HTTP Range resume (`<name>.part` keeps what arrived),
//! progress goes out as the event `tts-download` { model, file, index, received, total } and a
//! running download stops with `tts_download_cancel`. The page checks the SHA-256 of each file
//! and then marks the model installed (`.manifest.json`); it reads the files with `file_read`.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use crate::tr;

const MANIFEST: &str = ".manifest.json";

static RUNNING: Mutex<Option<HashMap<String, Arc<AtomicBool>>>> = Mutex::new(None);

/// A model id is a plain folder name (no separators, no dots at the start).
pub fn safe_id(id: &str) -> Result<String, String> {
    let ok = !id.is_empty() && id.len() <= 80 && !id.starts_with('.') && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
    if ok { Ok(id.to_string()) } else { Err(format!("bad model id: {id}")) }
}

/// A model file name: no folders.
pub fn safe_name(name: &str) -> Result<String, String> {
    let ok = !name.is_empty() && name.len() <= 200 && !name.starts_with('.') && !name.contains(['/', '\\', ':']) && name != "..";
    if ok { Ok(name.to_string()) } else { Err(format!("bad file name: {name}")) }
}

pub fn models_root(data_dir: &Path) -> PathBuf {
    data_dir.join("tts-models")
}

fn model_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(models_root(&crate::app_data_dir(app)?).join(safe_id(id)?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub dir: String,
    pub installed: bool,
    /// bytes already on disk (whole files and .part files)
    pub partial: u64,
}

pub fn info_of(dir: &Path) -> ModelInfo {
    let mut partial = 0;
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n == MANIFEST {
                continue;
            }
            partial += e.metadata().map(|m| m.len()).unwrap_or(0);
        }
    }
    ModelInfo { dir: dir.to_string_lossy().into_owned(), installed: dir.join(MANIFEST).is_file(), partial }
}

#[tauri::command]
pub fn tts_models_dir(app: AppHandle) -> Result<String, String> {
    let root = models_root(&crate::app_data_dir(&app)?);
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn tts_model_info(app: AppHandle, model: String) -> Result<ModelInfo, String> {
    let dir = model_dir(&app, &model)?;
    let _ = fs::create_dir_all(&dir);
    Ok(info_of(&dir))
}

#[derive(Deserialize, Clone)]
pub struct FileSpec {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Progress {
    model: String,
    file: String,
    index: usize,
    received: u64,
    total: u64,
    done: bool,
    canceled: bool,
    error: Option<String>,
}

/// Download every file of a model; resumes `.part` files. Progress → `on(received_total, file_index)`.
pub fn download_files(dir: &Path, files: &[FileSpec], cancel: &AtomicBool, on: &mut dyn FnMut(u64, usize)) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(60)).redirects(8).build();
    let mut done: u64 = 0;
    for (i, f) in files.iter().enumerate() {
        let name = safe_name(&f.name)?;
        crate::ai::check_url(&f.url)?;
        let target = dir.join(&name);
        if target.is_file() && (f.size == 0 || fs::metadata(&target).map(|m| m.len()).unwrap_or(0) == f.size) {
            done += f.size.max(fs::metadata(&target).map(|m| m.len()).unwrap_or(0));
            on(done, i);
            continue;
        }
        let part = dir.join(format!("{name}.part"));
        let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        if f.size > 0 && have > f.size {
            let _ = fs::remove_file(&part);
            have = 0;
        }
        if f.size == 0 || have < f.size {
            let mut req = agent.get(f.url.trim());
            if have > 0 {
                req = req.set("Range", &format!("bytes={have}-"));
            }
            let resp = match req.call() {
                Ok(r) => r,
                Err(ureq::Error::Status(416, _)) if f.size > 0 && have == f.size => {
                    on(done + have, i);
                    fs::rename(&part, &target).map_err(|e| e.to_string())?;
                    done += f.size;
                    continue;
                }
                Err(ureq::Error::Status(code, _)) => return Err(format!("HTTP {code} — {name}")),
                Err(ureq::Error::Transport(e)) => return Err(e.to_string()),
            };
            let append = have > 0 && resp.status() == 206;
            if !append {
                have = 0;
            }
            let mut out = fs::OpenOptions::new().create(true).write(true).append(append).truncate(!append).open(&part).map_err(|e| e.to_string())?;
            let mut reader = resp.into_reader();
            let mut buf = vec![0u8; 256 * 1024];
            let mut last = Instant::now();
            loop {
                if cancel.load(Ordering::SeqCst) {
                    let _ = out.flush();
                    return Err("canceled".into());
                }
                let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                have += n as u64;
                if last.elapsed() >= Duration::from_millis(120) {
                    on(done + have, i);
                    last = Instant::now();
                }
            }
            out.flush().map_err(|e| e.to_string())?;
        }
        if f.size > 0 && have != f.size {
            return Err(format!("size mismatch — {name} ({have} / {})", f.size));
        }
        fs::rename(&part, &target).map_err(|e| e.to_string())?;
        done += if f.size > 0 { f.size } else { have };
        on(done, i);
    }
    Ok(())
}

#[tauri::command]
pub async fn tts_download(app: AppHandle, model: String, files: Vec<FileSpec>) -> Result<(), String> {
    let dir = model_dir(&app, &model)?;
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = RUNNING.lock().map_err(|e| e.to_string())?;
        let m = map.get_or_insert_with(HashMap::new);
        if m.contains_key(&model) {
            return Err(tr!("이미 내려받는 중입니다.", "Already downloading."));
        }
        m.insert(model.clone(), flag.clone());
    }
    let total: u64 = files.iter().map(|f| f.size).sum();
    let app2 = app.clone();
    let id = model.clone();
    let names: Vec<String> = files.iter().map(|f| f.name.clone()).collect();
    let result = tauri::async_runtime::spawn_blocking(move || {
        download_files(&dir, &files, &flag, &mut |received, index| {
            let _ = app2.emit("tts-download", Progress { model: id.clone(), file: names.get(index).cloned().unwrap_or_default(), index, received, total, ..Default::default() });
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Ok(mut map) = RUNNING.lock() {
        if let Some(m) = map.as_mut() {
            m.remove(&model);
        }
    }
    let end = match &result {
        Ok(()) => Progress { model: model.clone(), received: total, total, done: true, ..Default::default() },
        Err(e) => Progress { model: model.clone(), total, canceled: e == "canceled", error: Some(e.clone()), ..Default::default() },
    };
    let _ = app.emit("tts-download", end);
    result
}

#[tauri::command]
pub fn tts_download_cancel(model: String) -> bool {
    RUNNING.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(&model).cloned())).map(|f| f.store(true, Ordering::SeqCst)).is_some()
}

#[tauri::command]
pub fn tts_mark_installed(app: AppHandle, model: String, manifest: String) -> Result<(), String> {
    let dir = model_dir(&app, &model)?;
    fs::write(dir.join(MANIFEST), manifest).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tts_delete(app: AppHandle, model: String) -> Result<(), String> {
    tts_download_cancel(model.clone());
    let dir = model_dir(&app, &model)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn tts_delete_file(app: AppHandle, model: String, name: String) -> Result<(), String> {
    let dir = model_dir(&app, &model)?;
    let _ = fs::remove_file(dir.join(MANIFEST));
    let p = dir.join(safe_name(&name)?);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufRead;
    use std::net::TcpListener;

    /// A tiny HTTP server: serves `body` with Range support; drops the connection after `cut` bytes once.
    fn serve(body: Vec<u8>, cut: Option<usize>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            let mut cut = cut;
            for s in l.incoming().flatten() {
                let mut s = s;
                let mut r = std::io::BufReader::new(s.try_clone().unwrap());
                let mut start = 0usize;
                loop {
                    let mut line = String::new();
                    if r.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    let lower = line.to_ascii_lowercase();
                    if let Some(v) = lower.strip_prefix("range: bytes=") {
                        start = v.trim().trim_end_matches('-').parse().unwrap_or(0);
                    }
                }
                let slice = &body[start.min(body.len())..];
                let head = if start > 0 {
                    format!("HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n", slice.len(), start, body.len() - 1, body.len())
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", slice.len())
                };
                let _ = s.write_all(head.as_bytes());
                match cut.take() {
                    Some(n) => {
                        let _ = s.write_all(&slice[..n.min(slice.len())]);
                    }
                    None => {
                        let _ = s.write_all(slice);
                    }
                }
                let _ = s.flush();
            }
        });
        format!("http://{addr}/file.bin")
    }

    #[test]
    fn ids_and_names_are_checked() {
        assert!(safe_id("supertonic3-int8").is_ok());
        assert!(safe_id("../x").is_err());
        assert!(safe_name("voice.bin").is_ok());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("..").is_err());
    }

    #[test]
    fn downloads_and_resumes_after_a_broken_connection() {
        let body: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let url = serve(body.clone(), Some(100_000));
        let dir = tempfile::tempdir().unwrap();
        let files = vec![FileSpec { name: "file.bin".into(), url, size: body.len() as u64 }];
        let flag = AtomicBool::new(false);
        let mut last = 0;
        // the first attempt is cut short: size mismatch, the .part file keeps the bytes
        let first = download_files(dir.path(), &files, &flag, &mut |r, _| last = r);
        assert!(first.is_err());
        let part = fs::metadata(dir.path().join("file.bin.part")).unwrap().len();
        assert_eq!(part, 100_000);
        // the second one resumes with Range and completes
        download_files(dir.path(), &files, &flag, &mut |r, _| last = r).unwrap();
        assert_eq!(fs::read(dir.path().join("file.bin")).unwrap(), body);
        assert_eq!(last, body.len() as u64);
        assert!(!dir.path().join("file.bin.part").exists());
        let info = info_of(dir.path());
        assert!(!info.installed);
        assert_eq!(info.partial, body.len() as u64);
    }

    #[test]
    fn a_cancelled_download_stops() {
        let body: Vec<u8> = vec![7u8; 2_000_000];
        let url = serve(body, None);
        let dir = tempfile::tempdir().unwrap();
        let files = vec![FileSpec { name: "file.bin".into(), url, size: 2_000_000 }];
        let flag = AtomicBool::new(true);
        let r = download_files(dir.path(), &files, &flag, &mut |_, _| {});
        assert_eq!(r.unwrap_err(), "canceled");
        assert!(!dir.path().join("file.bin").exists());
    }
}
