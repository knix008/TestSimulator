use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::io::Write;
use std::path::Path;

/// dist/: index.html, src/, assets/, doc/ and buildinfo.js — the pages as they are (ES modules, no
/// bundling). The desktop app carries dist/ inside; the server builds the same files into itself.
pub fn web(zip: bool) -> Result<usize> {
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
    std::fs::copy(root.join("index.html"), dist.join("index.html"))?;
    let mut n = 1;
    n += util::copy_dir(&root.join("src"), &dist.join("src"), &none)?;
    let big = |p: &Path| p.extension().is_some_and(|e| e == "mp4" || e == "webm");
    n += util::copy_dir(&root.join("assets"), &dist.join("assets"), &big)?;
    n += util::copy_dir(&root.join("doc"), &dist.join("doc"), &big)?;
    let info = util::build_info_js();
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(info.as_bytes())?;
    // The development pages (served from the sources) get one too.
    std::fs::write(root.join("buildinfo.js"), &info)?;
    n += 1;
    println!("[web] dist/: {n} files");
    if zip {
        let out = root.join(format!("MyVNCServer-Web_{}.zip", util::version()));
        zip_dir(&dist, &out)?;
        println!("[web] {}", out.display());
    }
    Ok(n)
}

fn zip_dir(dir: &Path, out: &Path) -> Result<()> {
    let file = std::fs::File::create(out)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    fn add(zip: &mut zip::ZipWriter<std::fs::File>, base: &Path, dir: &Path, options: zip::write::SimpleFileOptions) -> Result<()> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let name = path.strip_prefix(base)?.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                zip.add_directory(format!("{name}/"), options)?;
                add(zip, base, &path, options)?;
            } else {
                zip.start_file(name, options)?;
                zip.write_all(&std::fs::read(&path)?)?;
            }
        }
        Ok(())
    }
    add(&mut zip, dir, dir, options)?;
    zip.finish()?;
    Ok(())
}

/// The desktop app from the sources (debug). Its web port serves the pages from the sources too.
pub fn start(test_pattern: bool) -> Result<()> {
    web(false)?;
    let mut cmd = util::command("cargo");
    cmd.args(["run", "-p", "myvncserver-app"]).env("MYVNC_WEB_ROOT", root());
    if test_pattern {
        cmd.env("MYVNC_TEST_PATTERN", "1");
    }
    util::run(&mut cmd)
}

/// The headless server with the pages from the sources and the admin console on; opens the browser.
pub fn serve(test_pattern: bool) -> Result<()> {
    let _ = std::fs::write(root().join("buildinfo.js"), util::build_info_js());
    let root = root();
    let mut cmd = util::command("cargo");
    cmd.args(["run", "-p", "myvncserver", "--", "--web-root"]).arg(&root).args(["--web-admin", "--open"]);
    if test_pattern {
        cmd.arg("--test-pattern");
    }
    util::run(&mut cmd)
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

/// Installers for this computer's system (`win`, `mac`, `linux`; `all` = this system + web), the
/// headless server, copied to the project root (they are in .gitignore there).
pub fn build(kind: &str) -> Result<()> {
    let root = root();
    let kind = if kind == "all" { host_kind() } else { kind };
    if kind == "web" {
        web(true)?;
        return Ok(());
    }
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
    util::run(util::command("cargo").args(["build", "--release", "-p", "myvncserver"]))?;
    let mut copied = Vec::new();
    let bundle = root.join("target").join("release").join("bundle");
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
    let headless = util::server_exe("release");
    let os = match kind {
        "win" => "windows",
        "mac" => "macos",
        _ => "linux",
    };
    let to = root.join(format!("myvncserver-headless_{}_{os}_{}{}", util::version(), std::env::consts::ARCH, if cfg!(windows) { ".exe" } else { "" }));
    std::fs::copy(&headless, &to)?;
    copied.push(to);
    for p in &copied {
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("[build] {}  ({:.1} MB)", p.file_name().unwrap().to_string_lossy(), size as f64 / 1_048_576.0);
    }
    Ok(())
}

/// The documents' pictures: the admin console and the viewer, in Korean and English.
pub fn shots() -> Result<()> {
    web(false)?;
    util::run(util::command("cargo").args(["build", "-p", "myvncserver-app"]))?;
    let browser = util::browser().context("no Edge or Chrome found (set MYVNC_BROWSER)")?;
    let app = root().join("target").join("debug").join(if cfg!(windows) { "MyVNCServer.exe" } else { "MyVNCServer" });
    util::run(util::command("node").arg(root().join("test").join("shots.mjs")).env("MYVNC_BROWSER", &browser).env("MYVNC_APP", app))
}
