//! The smaller commands: start, serve, clean and the installers.
use crate::serve::{self, Site};
use crate::util::{self, root, NAME};
use crate::web;
use anyhow::{bail, Context, Result};
use std::path::Path;

/// `cargo xtask start`: the desktop app with the development server on a port nobody else uses.
/// The page is served from the sources as they are, so a reload (F5) shows every edit; Rust edits
/// rebuild the app (tauri dev watches src-tauri/).
pub fn start(extra: &[String]) -> Result<()> {
    crate::kit::ready(false)?;
    web::wasm(false, true)?;
    let port = util::free_port(1547)?;
    let server = serve::start(Site::Sources { tests: false }, port)?;
    println!("{NAME} development server: {}", server.url);
    // The development address goes to tauri dev in a config file (no quoting troubles on any shell).
    let config = util::target_dir().join("dev-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "devUrl": format!("http://127.0.0.1:{port}"), "beforeDevCommand": "" } }).to_string())?;
    let mut args = vec!["tauri".to_string(), "dev".into(), "--config".into(), config.to_string_lossy().into_owned()];
    args.extend(extra.iter().cloned());
    let status = util::command("cargo").args(&args).current_dir(root()).status().context("cargo tauri (install it with `cargo install tauri-cli --version ^2`)")?;
    std::process::exit(status.code().unwrap_or(0));
}

/// `cargo xtask serve [--dist]`: the server for one person on this computer, with the sources (a reload shows
/// every edit) or the built dist/. Its projects are in target/serve-data.
pub fn serve_web(dist: bool, open: bool) -> Result<()> {
    let site = if dist { web::build()?; root().join("dist") } else { web::wasm(false, true)?; root() };
    let cache = crate::kit::unpacked()?;
    util::run("cargo", &["build", "-p", "mylatex-server"], &root())?;
    let port = util::free_port(1547)?;
    let url = format!("http://127.0.0.1:{port}/");
    let mut server = util::command(&util::target_dir().join("debug").join("mylatex-server").to_string_lossy())
        .args(["--local", "--port", &port.to_string(), "--site", &site.to_string_lossy(), "--data", &util::target_dir().join("serve-data").to_string_lossy()])
        .env("MYLATEX_TECTONIC", crate::kit::tectonic()?)
        .env("MYLATEX_TEST_CACHE", cache)
        .spawn()
        .context("starting the server")?;
    if open {
        for _ in 0..100 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() { break }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        open_browser(&url);
    }
    println!("{NAME} on {url}  (Ctrl+C stops)");
    server.wait()?;
    Ok(())
}

/// The system's browser on `url` (a failure only says so: the address is printed above).
fn open_browser(url: &str) {
    let status = if cfg!(windows) {
        std::process::Command::new("cmd").args(["/C", "start", "", url]).status()
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).status()
    } else {
        std::process::Command::new("xdg-open").arg(url).status()
    };
    if !status.is_ok_and(|s| s.success()) {
        eprintln!("Could not open a browser: open {url} yourself.");
    }
}

/// `cargo xtask clean [--all]`: what builds and test runs leave, the sources stay.
///   dist/ release/ test-results/ src-tauri/gen/ and the installer copies in the project folder;
///   --all also the Rust build folders (target, src-tauri/target) and public/*.wasm.
pub fn clean(all: bool) -> Result<()> {
    let root = root();
    let mut targets: Vec<String> = vec!["dist".into(), "release".into(), "test-results".into(), "src-tauri/gen".into()];
    for entry in std::fs::read_dir(&root)?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let artifact = name.starts_with(&format!("{NAME}-")) && [".exe", ".msi", ".dmg", ".deb", ".rpm", ".AppImage", ".zip"].iter().any(|e| name.ends_with(e));
        if artifact && entry.path().is_file() {
            targets.push(name);
        }
    }
    if all {
        targets.extend(["target", "src-tauri/target", "public/latexcore.wasm"].map(String::from));
    }
    let mut removed = 0;
    let mut failed = false;
    for rel in &targets {
        let p = root.join(rel);
        if !p.exists() {
            continue;
        }
        let r = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
        match r {
            Ok(()) => {
                println!("[clean] removed {rel}");
                removed += 1;
            }
            Err(e) => {
                eprintln!("[clean] could not remove {rel}: {e}");
                failed = true;
            }
        }
    }
    if all {
        println!("[clean] xtask/target is in use by this command: remove it yourself if you want it gone.");
    }
    println!("{}", if removed > 0 { format!("[clean] {removed} item(s) removed.") } else { "[clean] Nothing to remove.".into() });
    if failed {
        bail!("some items could not be removed");
    }
    Ok(())
}

pub fn host() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

/// Is a copy of the app started from this project folder running? (Its exe would be locked.)
fn running_here() -> bool {
    if !cfg!(windows) {
        return false;
    }
    let script = format!("@(Get-Process -Name '{NAME}' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -and $_.Path.StartsWith('{}', 'OrdinalIgnoreCase') }}).Count", root().to_string_lossy().replace('\'', "''"));
    util::command("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).is_some_and(|n| n != "0" && !n.is_empty())
}

/// `cargo xtask build <win|mac|linux|web|all>`: installers with the Tauri bundler, collected in
/// release/ under fixed names and copied to the project folder.
pub fn build(target: &str) -> Result<()> {
    let wanted: Vec<&str> = if target == "all" { vec![host(), "web"] } else { vec![target] };
    for t in &wanted {
        if !["win", "mac", "linux", "web"].contains(t) {
            bail!("unknown target: {t} (win | mac | linux | web | all)");
        }
        if *t != "web" && *t != host() {
            bail!("{t} installers are built on {} (Tauri does not cross-build)", match *t { "win" => "Windows", "mac" => "macOS", _ => "Linux" });
        }
    }
    let version = util::version()?;
    let release = root().join("release");
    std::fs::create_dir_all(&release)?;
    for t in wanted {
        if t == "web" {
            let folder = util::target_dir().join("server");
            web::server(&folder)?;
            let zip = release.join(format!("{NAME}-Web-{version}.zip"));
            web::zip(&folder, &zip)?;
            std::fs::copy(&zip, root().join(zip.file_name().unwrap()))?;
            println!("\nWeb app: {} (release/ and the project folder) — unzip it on the computer that shall serve it and start mylatex-server.", zip.file_name().unwrap().to_string_lossy());
            continue;
        }
        if running_here() {
            bail!("{NAME} started from this folder is running and keeps its exe locked: close it first");
        }
        crate::kit::ready(false)?;
        let bundles = match t {
            "win" => "nsis",
            "mac" => "app,dmg",
            _ => "deb,rpm,appimage",
        };
        println!("> cargo tauri build --bundles {bundles}");
        let started = std::time::SystemTime::now();
        if let Err(error) = util::run("cargo", &["tauri", "build", "--bundles", bundles], &root()) {
            // The app compiled but bundling failed: on Windows that is nearly always the virus scanner
            // holding the fresh exe or installer open for a moment (os error 1224 / 32). Try once more.
            if !compiled_since(started) {
                return Err(error);
            }
            println!("\nBundling failed after the app was built (a file was still open, often by the virus scanner): trying again…\n");
            std::thread::sleep(std::time::Duration::from_secs(4));
            util::run("cargo", &["tauri", "build", "--bundles", bundles], &root())?;
        }
        collect(&version, &release)?;
    }
    Ok(())
}

/// Whether the app's exe was written after `since` (the compile finished; a failure came later).
fn compiled_since(since: std::time::SystemTime) -> bool {
    let target_dir = util::target_dir();
    let exe = if cfg!(windows) { format!("{NAME}.exe") } else { NAME.to_string() };
    [target_dir, root().join("src-tauri").join("target")]
        .into_iter()
        .filter_map(|t| std::fs::metadata(t.join("release").join(&exe)).ok()?.modified().ok())
        .any(|m| m >= since)
}

fn arch_of(file: &str) -> &'static str {
    let f = file.to_ascii_lowercase();
    if f.contains("aarch64") || f.contains("arm64") {
        "arm64"
    } else {
        "x64"
    }
}

fn collect(version: &str, release: &Path) -> Result<()> {
    // The project is one Cargo workspace, so the bundles land in its target/ (or CARGO_TARGET_DIR).
    let target_dir = util::target_dir();
    let bundle = [target_dir, root().join("src-tauri").join("target")]
        .into_iter()
        .map(|t| t.join("release").join("bundle"))
        .find(|b| b.is_dir())
        .with_context(|| format!("no bundle folder in {}", root().join("target").display()))?;
    // Installers of other versions are taken away, so the folders hold the current ones only.
    for dir in [release.to_path_buf(), root()] {
        for file in std::fs::read_dir(&dir)?.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            let installer = name.starts_with(&format!("{NAME}-")) && [".exe", ".msi", ".dmg", ".deb", ".rpm", ".AppImage"].iter().any(|e| name.ends_with(e));
            if installer && !name.contains(&format!("-{version}")) && file.path().is_file() {
                std::fs::remove_file(file.path())?;
            }
        }
    }
    let mut collected = Vec::new();
    for kind in std::fs::read_dir(&bundle).with_context(|| format!("no {}", bundle.display()))?.flatten() {
        if !kind.path().is_dir() {
            continue;
        }
        for file in std::fs::read_dir(kind.path())?.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            if !name.contains(version) {
                continue;
            }
            let lower = name.to_ascii_lowercase();
            let target = if lower.ends_with(".exe") {
                format!("{NAME}-Setup-{version}.exe")
            } else if let Some(ext) = ["msi", "dmg", "deb", "rpm"].iter().find(|e| lower.ends_with(&format!(".{e}"))) {
                format!("{NAME}-{version}-{}.{ext}", arch_of(&name))
            } else if name.ends_with(".AppImage") {
                format!("{NAME}-{version}-{}.AppImage", arch_of(&name))
            } else {
                continue;
            };
            std::fs::copy(file.path(), release.join(&target))?;
            std::fs::copy(file.path(), root().join(&target))?;
            collected.push(target);
        }
    }
    if collected.is_empty() {
        bail!("no installer found: see the Tauri build log above");
    }
    println!("\nInstallers (release/ and the project folder):");
    for c in collected {
        println!("  {c}");
    }
    Ok(())
}
