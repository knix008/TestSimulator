//! Packages MyCAD gets by itself, into a folder of its own (`<data folder>/packages`):
//!
//! - **CalculiX** (Windows): the solver the 3D FEM check compares with — one program, `ccx.exe`,
//!   from the official Windows build, fixed version, checked against its SHA-256.
//! - **Python packages** for the script console (numpy, sympy …): the wheels of the Python that
//!   is built in (Pyodide), from its CDN, each checked against the SHA-256 of Pyodide's own lock
//!   file. The page loads them from `mycadpkg://localhost/python/<file>` (see `serve`).
//!
//! Nothing outside the folder changes (no PATH, no registry). A download goes to a `.part`
//! file or a `.partial` folder and gets its real name only once complete and checked, so an
//! interrupted one never looks installed. The settings window lists, installs again and deletes
//! them; the uninstaller deletes the folder (windows/hooks.nsh).
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

/// The version of the built-in Python (node_modules/pyodide): its wheels come from the same release.
pub const PYODIDE_VERSION: &str = "314.0.7";
const ATTEMPTS: u32 = 3;
const USER_AGENT: &str = "MyCAD";
const PROGRESS_EVERY: Duration = Duration::from_millis(150);
/// A connection that has gone quiet is given up on and tried again, rather than waited for forever.
const QUIET_LIMIT: Duration = Duration::from_secs(30);

/// One program out of an archive.
pub struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    pub version: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
    /// The file inside the archive …
    pub member: &'static str,
    /// … and its name in the package folder.
    pub file: &'static str,
}

/// CalculiX 2.24 for Windows (Guido Dhondt's build): the static solver needs no DLLs.
pub const CALCULIX: Tool = Tool {
    id: "calculix",
    name: "CalculiX",
    version: "2.24",
    url: "https://www.dhondt.de/calculix_2.24_4win.zip",
    sha256: "8c22c627a2e134b988121a9028a4b0c20fa9aa834448c94040c5cefadee49905",
    bytes: 46_507_937,
    member: "calculix_2.24_4win/ccx_i4_static.exe",
    file: if cfg!(windows) { "ccx.exe" } else { "ccx" },
};

/// Downloads under way (package id or wheel file): one of each at a time.
static BUSY: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct Busy(String);
impl Busy {
    fn take(key: &str) -> Result<Busy, String> {
        let mut busy = BUSY.lock().map_err(|e| e.to_string())?;
        let set = busy.get_or_insert_with(HashSet::new);
        if !set.insert(key.to_string()) {
            return Err(crate::tr!("이미 내려받는 중입니다: {key}", "Already downloading: {key}"));
        }
        Ok(Busy(key.to_string()))
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut busy) = BUSY.lock() {
            if let Some(set) = busy.as_mut() {
                set.remove(&self.0);
            }
        }
    }
}

/// `<data folder>/packages` (`MYCAD_DATA_DIR` in test runs).
pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = match std::env::var_os("MYCAD_DATA_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_data_dir().map_err(|e| e.to_string())?,
    };
    Ok(base.join("packages"))
}

/// Where the CalculiX of the package folder is, when it is installed.
pub fn calculix_path(app: &AppHandle) -> Option<PathBuf> {
    let path = dir(app).ok()?.join(CALCULIX.id).join(CALCULIX.file);
    path.is_file().then_some(path)
}

/// A wheel's file name as Pyodide's lock file has it: no folders, nothing odd.
pub fn wheel_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() < 200
        && (name.ends_with(".whl") || name.ends_with(".zip"))
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+'))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn progress(app: &AppHandle, id: &str, phase: &str, done: u64, total: u64) {
    let _ = app.emit("packages-progress", json!({ "id": id, "phase": phase, "done": done, "total": total }));
}

fn size_of(path: &Path) -> u64 {
    if path.is_file() {
        return path.metadata().map(|m| m.len()).unwrap_or(0);
    }
    fs::read_dir(path).map(|entries| entries.flatten().map(|entry| size_of(&entry.path())).sum()).unwrap_or(0)
}

/// Test runs set `MYCAD_NO_AUTO_PACKAGES=1`: nothing is downloaded at start.
pub fn auto_allowed() -> bool {
    std::env::var("MYCAD_NO_AUTO_PACKAGES").map_or(true, |v| v != "1")
}

/// What is installed: the folder, CalculiX, the Python wheels (file and size).
pub fn status(app: &AppHandle) -> Result<Value, String> {
    let root = dir(app)?;
    let ccx = root.join(CALCULIX.id);
    let ccx_ok = ccx.join(CALCULIX.file).is_file();
    let mut wheels: Vec<Value> = fs::read_dir(root.join("python"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    wheel_name_ok(&name).then(|| json!({ "file": name, "bytes": size_of(&entry.path()) }))
                })
                .collect()
        })
        .unwrap_or_default();
    wheels.sort_by(|a, b| a["file"].as_str().cmp(&b["file"].as_str()));
    let busy: Vec<String> = BUSY.lock().ok().and_then(|b| b.as_ref().map(|s| s.iter().cloned().collect())).unwrap_or_default();
    Ok(json!({
        "dir": root.to_string_lossy(),
        "auto": auto_allowed(),
        "pyodide": PYODIDE_VERSION,
        "busy": busy,
        "calculix": {
            "available": cfg!(windows),
            "installed": ccx_ok,
            "version": if ccx_ok { fs::read_to_string(ccx.join("version.txt")).unwrap_or_default().trim().to_string() } else { String::new() },
            "bytes": if ccx_ok { size_of(&ccx) } else { 0 },
            "download": CALCULIX.bytes,
            "path": if ccx_ok { ccx.join(CALCULIX.file).to_string_lossy().into_owned() } else { String::new() },
        },
        "python": wheels,
    }))
}

/// Downloads `url` into `target`, checking its SHA-256; tries again when the connection fails.
fn download(app: &AppHandle, id: &str, url: &str, sha256: &str, target: &Path) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..ATTEMPTS {
        match download_once(app, id, url, sha256, target) {
            Ok(()) => return Ok(()),
            Err((message, retry)) => {
                last = message;
                let _ = fs::remove_file(target);
                if !retry {
                    break;
                }
            }
        }
    }
    Err(last)
}

fn download_once(app: &AppHandle, id: &str, url: &str, sha256: &str, target: &Path) -> Result<(), (String, bool)> {
    progress(app, id, "download", 0, 0);
    let agent = ureq::AgentBuilder::new().timeout_connect(QUIET_LIMIT).timeout_read(QUIET_LIMIT).build();
    let response = agent.get(url).set("User-Agent", USER_AGENT).call().map_err(|e| (crate::tr!("내려받지 못했습니다: {e}", "Download failed: {e}"), true))?;
    let total: u64 = response.header("Content-Length").and_then(|value| value.parse().ok()).unwrap_or(0);
    let mut reader = response.into_reader();
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| (e.to_string(), false))?;
    }
    let mut file = fs::File::create(target).map_err(|e| (e.to_string(), false))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    let mut told = Instant::now();
    loop {
        let count = reader.read(&mut buffer).map_err(|e| (e.to_string(), true))?;
        if count == 0 {
            break;
        }
        file.write_all(&buffer[..count]).map_err(|e| (e.to_string(), false))?;
        hasher.update(&buffer[..count]);
        received += count as u64;
        if told.elapsed() >= PROGRESS_EVERY {
            told = Instant::now();
            progress(app, id, "download", received, total);
        }
    }
    progress(app, id, "download", received, total.max(received));
    let actual = hex(&hasher.finalize());
    if !actual.eq_ignore_ascii_case(sha256) {
        // The server's file is not the one this version knows: trying again will not help.
        return Err((crate::tr!("받은 파일이 손상되었거나 바뀌었습니다 (SHA-256 {actual})", "The downloaded file is damaged or has changed (SHA-256 {actual})"), false));
    }
    Ok(())
}

/// Takes `member` out of a zip into `target`.
fn unpack_one(zip_file: &Path, member: &str, target: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(fs::File::open(zip_file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut entry = zip.by_name(member).map_err(|e| format!("{member}: {e}"))?;
    let mut out = fs::File::create(target).map_err(|e| e.to_string())?;
    std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
    Ok(())
}

/// Puts a finished folder in the place of an old one: a rename happens or does not, so if the
/// old one is in use it simply stays, whole.
fn swap_in(new: &Path, place: &Path) -> Result<(), String> {
    let name = place.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    let old = place.with_file_name(format!(".old-{name}"));
    let _ = fs::remove_dir_all(&old);
    if place.exists() {
        fs::rename(place, &old).map_err(|e| crate::tr!("사용 중이라 바꿀 수 없습니다: {e}", "In use, could not be replaced: {e}"))?;
    }
    if let Err(error) = fs::rename(new, place) {
        let _ = fs::rename(&old, place);
        return Err(error.to_string());
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Installs (or installs again) CalculiX.
pub fn install_calculix(app: &AppHandle) -> Result<(), String> {
    if !cfg!(windows) {
        return Err(crate::tr!("이 운영 체제에서는 시스템 패키지로 CalculiX 를 설치하세요 (예: apt install calculix-ccx).", "On this system install CalculiX as a system package (e.g. apt install calculix-ccx)."));
    }
    let _busy = Busy::take(CALCULIX.id)?;
    let root = dir(app)?;
    let partial = root.join(format!("{}.partial", CALCULIX.id));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let result = (|| {
        let zip = partial.join("download.zip");
        download(app, CALCULIX.id, CALCULIX.url, CALCULIX.sha256, &zip)?;
        progress(app, CALCULIX.id, "unpack", 0, 1);
        unpack_one(&zip, CALCULIX.member, &partial.join(CALCULIX.file))?;
        fs::remove_file(&zip).map_err(|e| e.to_string())?;
        fs::write(partial.join("version.txt"), CALCULIX.version).map_err(|e| e.to_string())?;
        swap_in(&partial, &root.join(CALCULIX.id))
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&partial);
    }
    progress(app, CALCULIX.id, if result.is_ok() { "done" } else { "error" }, 1, 1);
    result
}

/// Installs (or installs again) one Python wheel of the built-in Python's release.
pub fn install_wheel(app: &AppHandle, file: &str, sha256: &str) -> Result<(), String> {
    if !wheel_name_ok(file) || sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(crate::tr!("패키지 이름이 올바르지 않습니다: {file}", "Not a package file: {file}"));
    }
    let _busy = Busy::take(file)?;
    let python = dir(app)?.join("python");
    let part = python.join(format!(".{file}.part"));
    let url = format!("https://cdn.jsdelivr.net/pyodide/v{PYODIDE_VERSION}/full/{file}");
    let result = download(app, file, &url, sha256, &part).and_then(|()| {
        let target = python.join(file);
        let _ = fs::remove_file(&target);
        fs::rename(&part, &target).map_err(|e| e.to_string())
    });
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    progress(app, file, if result.is_ok() { "done" } else { "error" }, 1, 1);
    result
}

/// Deletes CalculiX ("calculix"), one wheel (its file name) or every wheel ("python").
pub fn remove(app: &AppHandle, id: &str) -> Result<(), String> {
    let root = dir(app)?;
    let path = if id == CALCULIX.id {
        root.join(CALCULIX.id)
    } else if id == "python" {
        root.join("python")
    } else if wheel_name_ok(id) {
        root.join("python").join(id)
    } else {
        return Err(crate::tr!("모르는 패키지입니다: {id}", "Unknown package: {id}"));
    };
    if BUSY.lock().ok().and_then(|b| b.as_ref().map(|s| s.contains(id))).unwrap_or(false) {
        return Err(crate::tr!("내려받는 중이라 지울 수 없습니다: {id}", "Still downloading, cannot delete: {id}"));
    }
    let result = if path.is_dir() { fs::remove_dir_all(&path) } else if path.is_file() { fs::remove_file(&path) } else { Ok(()) };
    result.map_err(|e| crate::tr!("지우지 못했습니다(사용 중일 수 있음): {e}", "Could not delete (it may be in use): {e}"))
}

/// The `mycadpkg` scheme: `/python/<wheel>` from the package folder, for the page's Python.
pub fn serve(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let reply = |status: u16, body: Vec<u8>, kind: &str| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .body(body)
            .unwrap_or_default()
    };
    let name = path.trim_start_matches('/').strip_prefix("python/").unwrap_or("");
    if !wheel_name_ok(name) {
        return reply(404, Vec::new(), "text/plain");
    }
    match dir(app).and_then(|root| fs::read(root.join("python").join(name)).map_err(|e| e.to_string())) {
        Ok(bytes) => reply(200, bytes, "application/octet-stream"),
        Err(_) => reply(404, Vec::new(), "text/plain"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wheel_names_stay_inside_the_folder() {
        assert!(wheel_name_ok("numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl"));
        assert!(wheel_name_ok("sympy-1.14.0-py3-none-any.whl"));
        assert!(!wheel_name_ok("../evil.whl"));
        assert!(!wheel_name_ok("a/b.whl"));
        assert!(!wheel_name_ok("a\\b.whl"));
        assert!(!wheel_name_ok(".numpy.whl.part"));
        assert!(!wheel_name_ok("numpy.exe"));
        assert!(!wheel_name_ok(""));
    }

    #[test]
    fn a_new_folder_replaces_the_old_one_whole() {
        let base = std::env::temp_dir().join(format!("mycad-pkg-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (new, place) = (base.join("new"), base.join("place"));
        fs::create_dir_all(&new).unwrap();
        fs::create_dir_all(&place).unwrap();
        fs::write(new.join("a.txt"), "new").unwrap();
        fs::write(place.join("b.txt"), "old").unwrap();
        swap_in(&new, &place).unwrap();
        assert_eq!(fs::read_to_string(place.join("a.txt")).unwrap(), "new");
        assert!(!place.join("b.txt").exists() && !new.exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn hashes_are_lowercase_hex() {
        assert_eq!(hex(&[0, 15, 255]), "000fff");
        assert_eq!(CALCULIX.sha256.len(), 64);
    }
}
