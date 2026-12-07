//! Packages MyOpenCAD gets by itself, into a folder of its own (`<data folder>/packages`):
//!
//! - **Solver programs** (Windows) for the FEM workbench's external solver, one per deck format:
//!   the structural deck (.inp), the multiphysics case (.sif) and the bulk data deck (.bdf). Each is
//!   a fixed file from its project's own download address, checked against its SHA-256; only the
//!   files the solver needs to run are kept.
//! - **Python packages** for scripts (numpy, sympy …): the wheels of the Python that is built in
//!   (Pyodide), from its CDN, each checked against the SHA-256 of Pyodide's own lock file. The page
//!   loads them from `myopencadpkg://localhost/python/<file>` (see `serve`).
//!
//! Nothing outside the folder changes (no PATH, no registry). A download goes to a `.part` file or
//! a `.partial` folder and gets its real name only once complete and checked, so an interrupted one
//! never looks installed. Settings › Packages lists, installs again and deletes them; the
//! uninstaller deletes the folder (windows/hooks.nsh).
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use crate::tr;

/// The version of the built-in Python (node_modules/pyodide): its wheels come from the same release.
pub const PYODIDE_VERSION: &str = "314.0.8";
const ATTEMPTS: u32 = 3;
const USER_AGENT: &str = "MyOpenCAD";
const PROGRESS_EVERY: Duration = Duration::from_millis(150);
/// A connection that has gone quiet is given up on and tried again, rather than waited for forever.
const QUIET_LIMIT: Duration = Duration::from_secs(30);

/// How a solver's download becomes its folder.
pub enum Unpack {
    /// The download is the program itself.
    Program,
    /// One file out of a zip.
    One(&'static str),
    /// Every file of a zip below `prefix` whose path (after it) starts with one of `keep`.
    Tree { prefix: &'static str, keep: &'static [&'static str] },
}

/// A solver program the FEM workbench runs on its deck files.
pub struct Solver {
    pub id: &'static str,
    /// The deck format it solves (fem-external.js FORMAT_KEYS).
    pub format: &'static str,
    pub version: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
    pub unpack: Unpack,
    /// The program inside the package folder.
    pub program: &'static str,
    /// The variable that tells the program where its package folder is (its modules and data), if it needs one.
    pub home_var: Option<&'static str>,
}

pub const SOLVERS: [Solver; 3] = [
    // Structural deck (.inp): the static build needs no DLLs.
    Solver {
        id: "solver-inp",
        format: "inp",
        version: "2.24",
        url: "https://www.dhondt.de/calculix_2.24_4win.zip",
        sha256: "8c22c627a2e134b988121a9028a4b0c20fa9aa834448c94040c5cefadee49905",
        bytes: 46_507_937,
        unpack: Unpack::One("calculix_2.24_4win/ccx_i4_static.exe"),
        program: "ccx.exe",
        home_var: None,
    },
    // Multiphysics case (.sif): the solver, its libraries and its module files (not the compiler).
    Solver {
        id: "solver-sif",
        format: "sif",
        version: "2026.08",
        url: "https://www.nic.funet.fi/pub/sci/physics/elmer/bin/windows/ElmerFEM-nogui-nompi-Windows-AMD64.zip",
        sha256: "e9072fe8db3c15ae3bef36e3f6d5ac59241376002b1d78eb171c9242756b1fc8",
        bytes: 128_365_334,
        unpack: Unpack::Tree { prefix: "ElmerFEM-nogui-nompi-Windows-AMD64/", keep: &["bin/", "lib/", "share/"] },
        program: "bin/ElmerSolver.exe",
        // It loads its modules from <home>/lib and <home>/share.
        home_var: Some("ELMER_HOME"),
    },
    // Bulk data deck (.bdf): one program.
    Solver {
        id: "solver-bdf",
        format: "bdf",
        version: "19.0.0",
        url: "https://github.com/MystranSolver/MYSTRANSolver/releases/download/19.0.0/mystran-19.0.0-windows-x86_64.exe",
        sha256: "0180714701e387a735682cdcc7c90c2d9c76a199769440f36052672fd8722e68",
        bytes: 24_497_050,
        unpack: Unpack::Program,
        program: "mystran.exe",
        home_var: None,
    },
];

pub fn solver(id: &str) -> Option<&'static Solver> {
    SOLVERS.iter().find(|s| s.id == id)
}

/// Downloads under way (package id or wheel file): one of each at a time.
static BUSY: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct Busy(String);
impl Busy {
    fn take(key: &str) -> Result<Busy, String> {
        let mut busy = BUSY.lock().map_err(|e| e.to_string())?;
        let set = busy.get_or_insert_with(HashSet::new);
        if !set.insert(key.to_string()) {
            return Err(tr!("이미 내려받는 중입니다: {key}", "Already downloading: {key}"));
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

fn is_busy(key: &str) -> bool {
    BUSY.lock().ok().and_then(|b| b.as_ref().map(|s| s.contains(key))).unwrap_or(false)
}

/// `<data folder>/packages` (MYOPENCAD_DATA_DIR in test runs).
pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    crate::data_dir(app).map(|base| base.join("packages"))
}

/// The installed program of the solver for a deck format, when there is one.
pub fn solver_path(app: &AppHandle, format: &str) -> Option<PathBuf> {
    let s = SOLVERS.iter().find(|s| s.format == format)?;
    let path = dir(app).ok()?.join(s.id).join(s.program);
    path.is_file().then_some(path)
}

/// The variable a solver of the package folder needs, when `exe` is one: (name, its package folder).
pub fn solver_env(exe: &Path) -> Option<(&'static str, PathBuf)> {
    SOLVERS.iter().find_map(|s| {
        let var = s.home_var?;
        let mut home = exe;
        for _ in s.program.split('/') {
            home = home.parent()?;
        }
        let same = home.file_name()?.to_string_lossy() == s.id && home.join(s.program) == exe;
        same.then(|| (var, home.to_path_buf()))
    })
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

/// Test runs set `MYOPENCAD_NO_AUTO_PACKAGES=1`: nothing downloads by itself.
pub fn auto_allowed() -> bool {
    std::env::var("MYOPENCAD_NO_AUTO_PACKAGES").map_or(true, |v| v != "1")
}

/// What is installed: the folder, each solver, the Python wheels (file and size).
pub fn status(app: &AppHandle) -> Result<Value, String> {
    let root = dir(app)?;
    let solvers: Vec<Value> = SOLVERS
        .iter()
        .map(|s| {
            let folder = root.join(s.id);
            let ok = folder.join(s.program).is_file();
            json!({
                "id": s.id,
                "format": s.format,
                "available": cfg!(windows),
                "installed": ok,
                "version": if ok { fs::read_to_string(folder.join("version.txt")).unwrap_or_default().trim().to_string() } else { String::new() },
                "latest": s.version,
                "bytes": if ok { size_of(&folder) } else { 0 },
                "download": s.bytes,
                "path": if ok { folder.join(s.program).to_string_lossy().into_owned() } else { String::new() },
            })
        })
        .collect();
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
        "solvers": solvers,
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
    let response = agent.get(url).set("User-Agent", USER_AGENT).call().map_err(|e| (tr!("내려받지 못했습니다: {e}", "Download failed: {e}"), true))?;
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
        return Err((tr!("받은 파일이 손상되었거나 바뀌었습니다 (SHA-256 {actual})", "The downloaded file is damaged or has changed (SHA-256 {actual})"), false));
    }
    Ok(())
}

/// A path inside an archive as a safe relative path (no root, no `..`).
fn safe_relative(name: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for part in name.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => return None,
            p if p.contains(':') => return None,
            p => out.push(p),
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// Takes the files the solver needs out of its download into `folder`.
fn unpack(download: &Path, how: &Unpack, program: &str, folder: &Path) -> Result<(), String> {
    match how {
        Unpack::Program => fs::rename(download, folder.join(program)).map_err(|e| e.to_string()),
        Unpack::One(member) => {
            let mut zip = zip::ZipArchive::new(fs::File::open(download).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let mut entry = zip.by_name(member).map_err(|e| format!("{member}: {e}"))?;
            let mut out = fs::File::create(folder.join(program)).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            Ok(())
        }
        Unpack::Tree { prefix, keep } => {
            let mut zip = zip::ZipArchive::new(fs::File::open(download).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            for i in 0..zip.len() {
                let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
                if entry.is_dir() {
                    continue;
                }
                let name = entry.name().replace('\\', "/");
                let Some(rest) = name.strip_prefix(prefix) else { continue };
                if !keep.iter().any(|k| rest.starts_with(k)) {
                    continue;
                }
                let rel = safe_relative(rest).ok_or_else(|| format!("{name}: not a plain path"))?;
                let target = folder.join(rel);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            }
            if folder.join(program).is_file() { Ok(()) } else { Err(format!("{program}: not in the download")) }
        }
    }
}

/// Puts a finished folder in the place of an old one: a rename happens or does not, so if the
/// old one is in use it simply stays, whole.
fn swap_in(new: &Path, place: &Path) -> Result<(), String> {
    let name = place.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    let old = place.with_file_name(format!(".old-{name}"));
    let _ = fs::remove_dir_all(&old);
    if place.exists() {
        fs::rename(place, &old).map_err(|e| tr!("사용 중이라 바꿀 수 없습니다: {e}", "In use, could not be replaced: {e}"))?;
    }
    if let Err(error) = fs::rename(new, place) {
        let _ = fs::rename(&old, place);
        return Err(error.to_string());
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Installs (or installs again) a solver program.
pub fn install_solver(app: &AppHandle, id: &str) -> Result<(), String> {
    let s = solver(id).ok_or_else(|| tr!("모르는 패키지입니다: {id}", "Unknown package: {id}"))?;
    if !cfg!(windows) {
        return Err(tr!("이 운영 체제에서는 해석 프로그램을 시스템 패키지로 설치하고 경로를 지정하세요.", "On this system install the solver as a system package and give its path."));
    }
    let _busy = Busy::take(s.id)?;
    let root = dir(app)?;
    let partial = root.join(format!("{}.partial", s.id));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let result = (|| {
        let file = root.join(format!(".{}.download", s.id));
        download(app, s.id, s.url, s.sha256, &file)?;
        progress(app, s.id, "unpack", 0, 1);
        let unpacked = unpack(&file, &s.unpack, s.program, &partial);
        let _ = fs::remove_file(&file);
        unpacked?;
        fs::write(partial.join("version.txt"), s.version).map_err(|e| e.to_string())?;
        swap_in(&partial, &root.join(s.id))
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&partial);
    }
    progress(app, s.id, if result.is_ok() { "done" } else { "error" }, 1, 1);
    result
}

/// Installs (or installs again) one Python wheel of the built-in Python's release.
pub fn install_wheel(app: &AppHandle, file: &str, sha256: &str) -> Result<(), String> {
    if !wheel_name_ok(file) || sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(tr!("패키지 이름이 올바르지 않습니다: {file}", "Not a package file: {file}"));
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

/// Deletes a solver (its id), one wheel (its file name) or every wheel ("python").
pub fn remove(app: &AppHandle, id: &str) -> Result<(), String> {
    let root = dir(app)?;
    let path = if solver(id).is_some() {
        root.join(id)
    } else if id == "python" {
        root.join("python")
    } else if wheel_name_ok(id) {
        root.join("python").join(id)
    } else {
        return Err(tr!("모르는 패키지입니다: {id}", "Unknown package: {id}"));
    };
    if is_busy(id) {
        return Err(tr!("내려받는 중이라 지울 수 없습니다: {id}", "Still downloading, cannot delete: {id}"));
    }
    let result = if path.is_dir() { fs::remove_dir_all(&path) } else if path.is_file() { fs::remove_file(&path) } else { Ok(()) };
    result.map_err(|e| tr!("지우지 못했습니다(사용 중일 수 있음): {e}", "Could not delete (it may be in use): {e}"))
}

/// The `myopencadpkg` scheme: `/python/<wheel>` from the package folder, for the page's Python.
pub fn serve(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let reply = |status: u16, body: Vec<u8>, kind: &str| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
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
    fn archive_paths_stay_inside_the_folder() {
        assert_eq!(safe_relative("bin/a.exe"), Some(PathBuf::from("bin").join("a.exe")));
        assert_eq!(safe_relative("share\\x\\y.txt"), Some(PathBuf::from("share").join("x").join("y.txt")));
        assert_eq!(safe_relative("../a"), None);
        assert_eq!(safe_relative("bin/../../a"), None);
        assert_eq!(safe_relative("C:/a"), None);
        assert_eq!(safe_relative(""), None);
    }

    #[test]
    fn a_new_folder_replaces_the_old_one_whole() {
        let base = std::env::temp_dir().join(format!("myopencad-pkg-test-{}", std::process::id()));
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
    fn a_tree_keeps_only_what_the_solver_needs() {
        let base = std::env::temp_dir().join(format!("myopencad-pkg-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let zip_path = base.join("t.zip");
        {
            let mut z = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
            let o: zip::write::SimpleFileOptions = Default::default();
            for (name, text) in [("P/bin/run.exe", "x"), ("P/share/m/a.txt", "a"), ("P/compiler/huge.bin", "h"), ("other/bin/no.exe", "n")] {
                z.start_file(name, o).unwrap();
                z.write_all(text.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        let out = base.join("out");
        fs::create_dir_all(&out).unwrap();
        unpack(&zip_path, &Unpack::Tree { prefix: "P/", keep: &["bin/", "share/"] }, "bin/run.exe", &out).unwrap();
        assert!(out.join("bin").join("run.exe").is_file());
        assert!(out.join("share").join("m").join("a.txt").is_file());
        assert!(!out.join("compiler").exists() && !out.join("other").exists());
        let _ = fs::remove_dir_all(&base);
    }

    /// The real downloads (MYOPENCAD_PKG_DOWNLOADS: a folder with the solver-inp and solver-sif archives,
    /// named `<id>.zip`) unpack to a working folder. Run by hand: cargo test -- --ignored real_downloads
    #[test]
    #[ignore]
    fn real_downloads_unpack() {
        let Some(dl) = std::env::var_os("MYOPENCAD_PKG_DOWNLOADS").map(PathBuf::from) else { return };
        for s in SOLVERS.iter().filter(|s| !matches!(s.unpack, Unpack::Program)) {
            let zip_path = dl.join(format!("{}.zip", s.id));
            let mut hasher = Sha256::new();
            hasher.update(fs::read(&zip_path).unwrap());
            assert_eq!(hex(&hasher.finalize()), s.sha256, "{}", s.id);
            let out = dl.join(format!("{}.out", s.id));
            let _ = fs::remove_dir_all(&out);
            fs::create_dir_all(&out).unwrap();
            unpack(&zip_path, &s.unpack, s.program, &out).unwrap();
            assert!(out.join(s.program).is_file(), "{}", s.id);
            println!("{}: {} bytes", s.id, size_of(&out));
            let _ = fs::remove_dir_all(&out);
        }
    }

    #[test]
    fn a_packaged_solver_is_told_its_folder() {
        let home = PathBuf::from("C:/data/packages/solver-sif");
        let exe = home.join("bin").join("ElmerSolver.exe");
        assert_eq!(solver_env(&exe), Some(("ELMER_HOME", home.clone())));
        assert_eq!(solver_env(&PathBuf::from("C:/tools/bin/ElmerSolver.exe")), None, "a copy of the user's own is left alone");
        assert_eq!(solver_env(&PathBuf::from("C:/data/packages/solver-inp/ccx.exe")), None);
    }

    #[test]
    fn every_solver_is_pinned() {
        let mut formats = HashSet::new();
        for s in &SOLVERS {
            assert_eq!(s.sha256.len(), 64, "{}", s.id);
            assert!(s.sha256.chars().all(|c| c.is_ascii_hexdigit()), "{}", s.id);
            assert!(s.url.starts_with("https://"), "{}", s.id);
            assert!(s.bytes > 1_000_000, "{}", s.id);
            assert!(formats.insert(s.format), "one solver per format");
        }
        assert_eq!(hex(&[0, 15, 255]), "000fff");
    }
}
