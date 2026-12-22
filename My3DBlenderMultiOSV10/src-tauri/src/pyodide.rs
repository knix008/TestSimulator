//! CPython for scripts: Pyodide (CPython compiled to WebAssembly) kept in the program's data folder. Preferences › Packages
//! downloads its core files with progress (packages.rs runs it); the page loads them through the my3dpy: protocol, which serves
//! what is kept and fetches what is not (the packages scripts import, numpy and the like) from Pyodide's CDN once, keeping it too.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::http::{Request, Response};
use tauri::{AppHandle, Manager};

pub const VERSION: &str = "314.0.8";
pub const PYTHON: &str = "3.14.2";
const CDN: &str = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
/// What loading CPython needs; packages come when a script asks for them.
pub const CORE: [&str; 5] = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];

/// Debug builds only: tests point the CDN at a local server.
pub fn cdn() -> String {
    if cfg!(debug_assertions) {
        if let Ok(url) = std::env::var("MY3DBLENDER_PY_CDN") {
            return if url.ends_with('/') { url } else { format!("{url}/") };
        }
    }
    CDN.to_string()
}

/// Where this version is kept: <data>/python/pyodide-<version>.
pub fn folder(app: &AppHandle) -> Option<PathBuf> {
    let base = match std::env::var_os("MY3DBLENDER_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_data_dir().ok()?,
    };
    Some(base.join("python").join(format!("pyodide-{VERSION}")))
}

pub fn installed(folder: &Path) -> bool {
    CORE.iter().all(|name| folder.join(name).metadata().map(|m| m.len() > 0).unwrap_or(false))
}

/// A file name the protocol may serve or fetch: no folders, nothing hidden.
pub fn safe_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && name.len() < 200 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-+".contains(c))
}

fn kind_of(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "mjs" | "js" => "text/javascript",
        "wasm" => "application/wasm",
        "json" => "application/json",
        "py" => "text/x-python",
        _ => "application/octet-stream",
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(20)).timeout_read(Duration::from_secs(60)).build()
}

/// Fetches one file of the CDN into `target`, through a part file so a broken download leaves nothing behind.
/// `each(bytes)` hears of every piece; returning false stops.
pub fn fetch(name: &str, target: &Path, mut each: impl FnMut(u64) -> bool) -> Result<(), Option<String>> {
    let fail = |e: String| Some(e);
    let response = agent().get(&format!("{}{name}", cdn())).call().map_err(|e| fail(format!("{name}: {e}")))?;
    let total = response.header("Content-Length").and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(|e| fail(e.to_string()))?;
    }
    let part = target.with_extension(format!("{}.part", target.extension().and_then(|e| e.to_str()).unwrap_or("")));
    let outcome = (|| {
        let mut reader = response.into_reader();
        let mut file = std::fs::File::create(&part).map_err(|e| fail(e.to_string()))?;
        let mut buffer = vec![0u8; 64 * 1024];
        let mut received = 0u64;
        loop {
            let n = reader.read(&mut buffer).map_err(|e| fail(format!("{name}: {e}")))?;
            if n == 0 {
                break;
            }
            std::io::Write::write_all(&mut file, &buffer[..n]).map_err(|e| fail(e.to_string()))?;
            received += n as u64;
            if !each(n as u64) {
                return Err(None);
            }
        }
        if total > 0 && received < total {
            return Err(fail(format!("{name}: the download ended early: {received} of {total} bytes")));
        }
        Ok(())
    })();
    match outcome {
        Ok(()) => std::fs::rename(&part, target).map_err(|e| fail(e.to_string())),
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

/// How big the core is, to show progress against (0 when the CDN does not say).
pub fn core_size() -> u64 {
    CORE.iter()
        .filter_map(|name| agent().head(&format!("{}{name}", cdn())).call().ok())
        .filter_map(|r| r.header("Content-Length").and_then(|v| v.parse::<u64>().ok()))
        .sum()
}

/// Downloads the core into a fresh folder and puts it in place of the old one (installing again starts from nothing).
pub fn install(folder: &Path, mut each: impl FnMut(u64) -> bool) -> Result<(), Option<String>> {
    let fail = |e: String| Some(e);
    let fresh = folder.with_extension("new");
    let _ = std::fs::remove_dir_all(&fresh);
    std::fs::create_dir_all(&fresh).map_err(|e| fail(e.to_string()))?;
    for name in CORE {
        if let Err(e) = fetch(name, &fresh.join(name), &mut each) {
            let _ = std::fs::remove_dir_all(&fresh);
            return Err(e);
        }
    }
    let _ = std::fs::remove_dir_all(folder);
    std::fs::rename(&fresh, folder).map_err(|e| fail(e.to_string()))
}

/// The answer of my3dpy:<name>: the kept file, or the CDN's, kept from now on.
pub fn serve(folder: Option<PathBuf>, path: &str) -> Response<Vec<u8>> {
    let name = path.trim_start_matches('/');
    let answer = |status: u16, kind: &str, body: Vec<u8>| {
        Response::builder()
            .status(status)
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "no-cache")
            .body(body)
            .unwrap_or_default()
    };
    let Some(folder) = folder.filter(|_| safe_name(name)) else {
        return answer(404, "text/plain", format!("not served: {name}").into_bytes());
    };
    let file = folder.join(name);
    if !file.exists() {
        if let Err(e) = fetch(name, &file, |_| true) {
            return answer(502, "text/plain", e.unwrap_or_default().into_bytes());
        }
    }
    match std::fs::read(&file) {
        Ok(bytes) => answer(200, kind_of(name), bytes),
        Err(e) => answer(404, "text/plain", e.to_string().into_bytes()),
    }
}

pub fn protocol(app: &AppHandle, request: Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    let folder = folder(app);
    let path = request.uri().path().to_string();
    std::thread::spawn(move || responder.respond(serve(folder, &path)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_file_names_are_served() {
        for name in ["pyodide.mjs", "numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "pyodide-lock.json"] {
            assert!(safe_name(name), "{name}");
        }
        for name in ["", "../secret", "a/b.js", ".hidden", "a\\b", "x?y"] {
            assert!(!safe_name(name), "{name}");
        }
        let refused = serve(Some(std::env::temp_dir()), "/../x");
        assert_eq!(refused.status(), 404);
        assert_eq!(refused.headers()["Access-Control-Allow-Origin"], "*");
    }

    #[test]
    fn a_kept_file_is_served_with_its_type_and_the_core_decides_what_is_installed() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!installed(dir.path()));
        for name in CORE {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }
        assert!(installed(dir.path()));
        let wasm = serve(Some(dir.path().to_path_buf()), "/pyodide.asm.wasm");
        assert_eq!((wasm.status().as_u16(), wasm.headers()["Content-Type"].to_str().unwrap(), wasm.body().as_slice()), (200, "application/wasm", b"x".as_slice()));
        assert_eq!(serve(Some(dir.path().to_path_buf()), "/pyodide.mjs").headers()["Content-Type"], "text/javascript");
        assert!(CDN.contains(VERSION));
    }
}
