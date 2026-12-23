//! The smaller commands: start, serve, clean and the installers.
use crate::serve;
use crate::util::{self, root, NAME};
use anyhow::{bail, Context, Result};
use std::path::Path;

/// `cargo xtask start`: the desktop app with the development server on a port nobody else uses.
/// The page is served from the sources as they are, so a reload (F5) shows every edit; Rust edits
/// rebuild the app (tauri dev watches src-tauri/).
pub fn start(extra: &[String]) -> Result<()> {
    let port = util::free_port(1530)?;
    let server = serve::start(port)?;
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

/// `cargo xtask serve [options]`: the web version with its page from the sources (a reload shows
/// every edit). The options go to the server: --port, --data, --no-login …
pub fn serve_web(extra: &[String]) -> Result<()> {
    let project = root().to_string_lossy().into_owned();
    let mut args: Vec<String> = ["run", "-p", "secserver", "--", "--source", &project].map(String::from).to_vec();
    args.extend(extra.iter().cloned());
    let status = util::command("cargo").args(&args).current_dir(root()).status().context("cargo run -p secserver")?;
    std::process::exit(status.code().unwrap_or(0));
}

/// `cargo xtask clean [--all]`: what builds and test runs leave, the sources stay.
///   dist/ release/ test-results/ src-tauri/gen/ and the installer copies in the project folder;
///   --all also the Rust build folders (target, src-tauri/target).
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
        targets.extend(["target", "src-tauri/target", "node_modules"].map(String::from));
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

/// Is the built program itself (target/release) running? Its exe would be locked; a debug copy (`run`) is no hindrance.
fn running_here() -> bool {
    if !cfg!(windows) {
        return false;
    }
    let script = format!("@(Get-Process -Name '{NAME}' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -and $_.Path.StartsWith('{}', 'OrdinalIgnoreCase') }}).Count", std::env::var_os("CARGO_TARGET_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| root().join("target")).join("release").to_string_lossy().replace('\'', "''"));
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
            println!("> cargo build --release -p secserver");
            util::run("cargo", &["build", "--release", "-p", "secserver"], &root())?;
            let target_dir = std::env::var_os("CARGO_TARGET_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| root().join("target"));
            let suffix = std::env::consts::EXE_SUFFIX;
            let name = format!("{NAME}-Web-{version}-{}{suffix}", host());
            let built = target_dir.join("release").join(format!("mysecuritychecker-web{suffix}"));
            std::fs::copy(&built, release.join(&name)).with_context(|| format!("copying {}", built.display()))?;
            std::fs::copy(&built, root().join(&name)).context("copying to the project folder (is the old server running?)")?;
            println!("\nWeb version: {name} (release/ and the project folder) — one program: start it and open the address it prints.");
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
        // The page is made here, not by Tauri's beforeBuildCommand: that would be `cargo xtask web`, which
        // cannot replace this very program while another copy of it runs (`cargo xtask start`).
        crate::web::build()?;
        let config = root().join("target").join("build-config.json");
        std::fs::create_dir_all(root().join("target"))?;
        std::fs::write(&config, r#"{"build":{"beforeBuildCommand":null}}"#)?;
        let config = config.to_string_lossy().into_owned();
        println!("> cargo tauri build --bundles {bundles}");
        let started = std::time::SystemTime::now();
        if let Err(error) = util::run("cargo", &["tauri", "build", "--config", &config, "--bundles", bundles], &root()) {
            // The app compiled but bundling failed: on Windows that is nearly always the virus scanner
            // holding the fresh exe or installer open for a moment (os error 1224 / 32). Try once more.
            if !compiled_since(started) {
                return Err(error);
            }
            println!("
Bundling failed after the app was built (a file was still open, often by the virus scanner): trying again…
");
            std::thread::sleep(std::time::Duration::from_secs(4));
            util::run("cargo", &["tauri", "build", "--config", &config, "--bundles", bundles], &root())?;
        }
        collect(&version, &release)?;
    }
    Ok(())
}

/// Whether the app's exe was written after `since` (the compile finished; a failure came later).
fn compiled_since(since: std::time::SystemTime) -> bool {
    let target_dir = std::env::var_os("CARGO_TARGET_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| root().join("target"));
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
    let target_dir = std::env::var_os("CARGO_TARGET_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| root().join("target"));
    let bundle = [target_dir, root().join("src-tauri").join("target")]
        .into_iter()
        .map(|t| t.join("release").join("bundle"))
        .find(|b| b.is_dir())
        .with_context(|| format!("no bundle folder in {}", root().join("target").display()))?;
    // Installers of other versions are taken away, so the folders hold the current ones only.
    for dir in [release.to_path_buf(), root()] {
        for file in std::fs::read_dir(&dir)?.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            let installer = name.starts_with(&format!("{NAME}-")) && [".exe", ".msi", ".dmg", ".deb", ".rpm", ".AppImage"].iter().any(|e| name.ends_with(e)) && !name.starts_with(&format!("{NAME}-Web-"));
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
