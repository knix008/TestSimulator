//! Builds the server's web pages into the program, so the server is one file:
//! - PAGE_FILES: src/pages/ (the join page without the browser client, the live stream page, the icon), at /pages/;
//! - CONSOLE_FILES: the server's GUI (gui/: index.html, src/, assets/, doc/), the browser admin console at /admin/,
//!   with a buildinfo.js made here (version, build date, commit).
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    // str0m's DTLS brings aws-lc, whose entropy functions are exported: the MSVC linker would make an
    // import library for each program (and say so on a full link, a build warning). Nothing links
    // against these programs: no import library.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/NOIMPLIB");
        println!("cargo:rustc-link-arg=/NOEXP");
    }
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());

    let pages = manifest.join("src").join("pages");
    println!("cargo:rerun-if-changed={}", pages.display());
    let mut code = String::from("pub static PAGE_FILES: &[(&str, &[u8])] = &[\n");
    for (name, path) in files_under(&pages) {
        code.push_str(&format!("    ({name:?}, include_bytes!({:?})),\n", path.to_string_lossy()));
    }
    code.push_str("];\n");

    let gui = manifest.join("gui");
    let mut console = vec![("index.html".to_string(), gui.join("index.html"))];
    println!("cargo:rerun-if-changed={}", gui.join("index.html").display());
    for dir in ["src", "assets", "doc"] {
        let root = gui.join(dir);
        println!("cargo:rerun-if-changed={}", root.display());
        for (name, path) in files_under(&root) {
            console.push((format!("{dir}/{name}"), path));
        }
    }
    let info = out.join("buildinfo.js");
    std::fs::write(&info, buildinfo()).unwrap();
    console.push(("buildinfo.js".to_string(), info));
    console.sort();
    code.push_str("pub static CONSOLE_FILES: &[(&str, &[u8])] = &[\n");
    for (name, path) in console {
        code.push_str(&format!("    ({name:?}, include_bytes!({:?})),\n", path.to_string_lossy()));
    }
    code.push_str("];\n");
    std::fs::write(out.join("web_files.rs"), code).unwrap();
}

/// Every file under a folder (recursively): (its path from the folder with '/', the file), sorted.
fn files_under(root: &Path) -> Vec<(String, PathBuf)> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.is_file() {
                let rel = path.strip_prefix(root).unwrap().components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
                found.push((rel, path));
            }
        }
    }
    found.sort();
    found
}

/// The console's globalThis.__MYMEET_BUILD__ (the About window shows it).
fn buildinfo() -> String {
    let commit = Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (y, m, d) = civil_date((secs / 86_400) as i64);
    let version = std::env::var("CARGO_PKG_VERSION").unwrap_or_default();
    format!("globalThis.__MYMEET_BUILD__ = {{ ...{{\"commit\":\"{commit}\",\"date\":\"{y:04}-{m:02}-{d:02}\",\"version\":\"{version}\"}}, ...(globalThis.__MYMEET_BUILD__ ?? {{}}) }};\n")
}

/// Days since 1970-01-01 → (year, month, day) in the proleptic Gregorian calendar.
fn civil_date(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}
