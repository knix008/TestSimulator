use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::io::Write;
use std::path::Path;

/// dist/: index.html, src/, assets/, doc/ and buildinfo.js — the pages as they are (ES modules, no
/// bundling). The app carries dist/ inside.
pub fn web() -> Result<()> {
    let root = root();
    if !root.join("assets").join("icon-256.png").exists() {
        crate::icons::icons()?;
    }
    let dist = root.join("dist");
    if dist.exists() {
        std::fs::remove_dir_all(&dist).context("removing dist/ (is a file in it open?)")?;
    }
    std::fs::create_dir_all(&dist)?;
    let none = |_: &Path| false;
    let mut n = 0;
    for page in ["index.html", "login.html", "xwindow.html"] {
        std::fs::copy(root.join(page), dist.join(page))?;
        n += 1;
    }
    n += util::copy_dir(&root.join("src"), &dist.join("src"), &none)?;
    let big = |p: &Path| p.extension().is_some_and(|e| e == "mp4" || e == "webm");
    n += util::copy_dir(&root.join("assets"), &dist.join("assets"), &big)?;
    n += util::copy_dir(&root.join("doc"), &dist.join("doc"), &big)?;
    let info = util::build_info_js();
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(info.as_bytes())?;
    n += 1;
    println!("[web] dist/: {n} files");
    Ok(())
}

/// The app from the sources (debug).
pub fn start() -> Result<()> {
    web()?;
    util::run(util::command("cargo").args(["run", "-p", "myxwindows-app"]))
}

fn host_kind() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

/// The installer for this computer's system, copied to the project root (it is in .gitignore there).
pub fn build(kind: &str) -> Result<()> {
    let root = root();
    let kind = if kind == "all" { host_kind() } else { kind };
    if kind != host_kind() {
        bail!("installers for '{kind}' are made on that system (this one makes '{}')", host_kind());
    }
    if !root.join("src-tauri").join("icons").join("icon.ico").exists() {
        crate::icons::icons()?;
    }
    let bundles = match kind {
        "win" => "nsis",
        "mac" => "app,dmg",
        _ => "deb,rpm,appimage",
    };
    util::run(util::command("cargo").args(["tauri", "build", "--bundles", bundles]).current_dir(root.join("src-tauri")))?;
    let mut copied = Vec::new();
    let bundle = util::target_dir().join("release").join("bundle");
    for dir in ["nsis", "dmg", "deb", "rpm", "appimage"] {
        let Ok(entries) = std::fs::read_dir(bundle.join(dir)) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if ["exe", "dmg", "deb", "rpm", "AppImage"].contains(&ext) {
                let to = root.join(e.file_name());
                std::fs::copy(&p, &to)?;
                copied.push(to);
            }
        }
    }
    for p in &copied {
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("[build] {}  ({:.1} MB)", p.file_name().unwrap().to_string_lossy(), size as f64 / 1_048_576.0);
    }
    Ok(())
}

/// The documents' pictures: the app itself with its own settings folder, in Korean and English.
pub fn shots() -> Result<()> {
    let app = debug_app()?;
    util::run(util::command("node").arg(root().join("test").join("shots.mjs")).env("MYX_APP", app))
}

/// The debug build with the pages of now; its program's path.
pub fn debug_app() -> Result<std::path::PathBuf> {
    web()?;
    util::run(util::command("cargo").args(["build", "-p", "myxwindows-app", "--quiet"]))?;
    Ok(util::target_dir().join("debug").join(if cfg!(windows) { "MyXWindows.exe" } else { "MyXWindows" }))
}
