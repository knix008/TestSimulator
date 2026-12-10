use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::io::Write;
use std::path::Path;

/// dist/: index.html, src/, assets/, doc/ and buildinfo.js — the pages as they are (ES modules, no
/// bundling). The desktop app carries dist/ inside; the zip of them is the web edition.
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
        let out = root.join(format!("MyVNCClient-Web_{}.zip", util::version()));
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

/// The desktop app from the sources (debug).
pub fn start() -> Result<()> {
    web(false)?;
    util::run(util::command("cargo").args(["run", "-p", "myvncclient-app"]))
}

/// The web edition from the sources on http://localhost:<port>/ (a small file server of the
/// tests), and a test server whose WebSocket port the page can connect to.
pub fn serve(port: u16) -> Result<()> {
    let _ = std::fs::write(root().join("buildinfo.js"), util::build_info_js());
    util::run(util::command("cargo").args(["build", "-p", "vnc-test-server", "--quiet"]))?;
    let ws = port + 1;
    let mut server = util::command(&util::testserver_exe("debug").to_string_lossy())
        .args(["--http-port", &ws.to_string(), "--password", "secret12", "--keep"])
        .stdin(std::process::Stdio::null())
        .spawn()
        .context("starting the test server")?;
    println!("[serve] the web edition: http://localhost:{port}/   a test server: ws://127.0.0.1:{ws}/ (password secret12)");
    let result = util::run(util::command("node").arg(root().join("test").join("static.mjs")).arg(port.to_string()).arg(root()));
    let _ = server.kill();
    result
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

/// Installers for this computer's system (`win`, `mac`, `linux`; `all` = this system and the web
/// edition's zip), copied to the project root (they are in .gitignore there).
pub fn build(kind: &str) -> Result<()> {
    let root = root();
    let kind = if kind == "all" {
        web(true)?;
        host_kind()
    } else {
        kind
    };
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
    for p in &copied {
        let size = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        println!("[build] {}  ({:.1} MB)", p.file_name().unwrap().to_string_lossy(), size as f64 / 1_048_576.0);
    }
    Ok(())
}

/// The documents' pictures: the desktop app's windows against a test server, in Korean and English.
pub fn shots() -> Result<()> {
    web(false)?;
    util::run(util::command("cargo").args(["build", "-p", "myvncclient-app", "-p", "vnc-test-server"]))?;
    util::run(util::command("node").arg(root().join("test").join("shots.mjs")).env("MYVNC_APP", util::app_exe("debug")).env("MYVNC_TEST_SERVER", util::testserver_exe("debug")))
}
