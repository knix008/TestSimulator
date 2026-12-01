//! The smaller commands: start, serve, samples, clean and the installers.
use crate::serve::{self, Site};
use crate::util::{self, root, NAME};
use crate::web;
use anyhow::{bail, Context, Result};
use std::path::Path;

/// `cargo xtask start`: the desktop app with the development server on a port nobody else uses.
/// The page is served from the sources as they are, so a reload (F5) shows every edit; Rust edits
/// rebuild the app (tauri dev watches src-tauri/).
pub fn start(extra: &[String]) -> Result<()> {
    web::wasm(false)?;
    let port = util::free_port(1496)?;
    let server = serve::start(Site::Sources { tests: false }, port)?;
    println!("{NAME} development server: {}", server.url);
    // The development address goes to tauri dev in a config file (no quoting troubles on any shell).
    let config = root().join("src-tauri").join("target").join("dev-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "devUrl": format!("http://127.0.0.1:{port}"), "beforeDevCommand": "" } }).to_string())?;
    let mut args = vec!["tauri".to_string(), "dev".into(), "--config".into(), config.to_string_lossy().into_owned()];
    args.extend(extra.iter().cloned());
    let status = util::command("cargo").args(&args).current_dir(root()).status().context("cargo tauri (install it with `cargo install tauri-cli --version ^2`)")?;
    std::process::exit(status.code().unwrap_or(0));
}

/// `cargo xtask serve [--dist]`: the web app in your browser (sources, or the built dist/).
pub fn serve_web(dist: bool) -> Result<()> {
    let site = if dist {
        web::build()?;
        Site::Folder(root().join("dist"))
    } else {
        web::wasm(false)?;
        Site::Sources { tests: false }
    };
    let port = util::free_port(1496)?;
    let server = serve::start(site, port)?;
    println!("{NAME} on {}  (Ctrl+C stops)", server.url);
    loop {
        std::thread::park();
    }
}

/// `cargo xtask samples`: the start page's drawings as samples/*.svg (also bundled with the desktop app).
pub fn samples() -> Result<()> {
    let dir = root().join("samples");
    std::fs::create_dir_all(&dir)?;
    for entry in std::fs::read_dir(&dir)?.flatten() {
        if entry.path().extension().is_some_and(|e| e == "svg") {
            std::fs::remove_file(entry.path())?;
        }
    }
    let list = svgcore::samples::list();
    for s in &list {
        std::fs::write(dir.join(s.file), svgcore::samples::make(s.id).unwrap_or_default())?;
    }
    println!("samples/: {} drawings", list.len());
    Ok(())
}

/// `cargo xtask clean [--all]`: what builds and test runs leave, the sources stay.
///   dist/ release/ test-results/ src-tauri/gen/ and the installer copies in the project folder;
///   --all also the Rust build folders (src-tauri/target, crates/*/target) and public/svgcore.wasm.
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
        targets.extend(["src-tauri/target", "crates/svgcore/target", "crates/svgwasm/target", "public/svgcore.wasm", "node_modules"].map(String::from));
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

fn host() -> &'static str {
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
    samples()?;
    for t in wanted {
        if t == "web" {
            web::build()?;
            let zip = release.join(format!("{NAME}-Web-{version}.zip"));
            web::zip(&root().join("dist"), &zip)?;
            std::fs::copy(&zip, root().join(zip.file_name().unwrap()))?;
            println!("\nWeb app: {} (release/ and the project folder) — unzip it onto any web server.", zip.file_name().unwrap().to_string_lossy());
            continue;
        }
        if running_here() {
            bail!("{NAME} started from this folder is running and keeps its exe locked: close it first");
        }
        let bundles = match t {
            "win" => "nsis",
            "mac" => "app,dmg",
            _ => "deb,rpm,appimage",
        };
        println!("> cargo tauri build --bundles {bundles}");
        util::run("cargo", &["tauri", "build", "--bundles", bundles], &root())?;
        collect(&version, &release)?;
    }
    Ok(())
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
    let bundle = root().join("src-tauri").join("target").join("release").join("bundle");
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
