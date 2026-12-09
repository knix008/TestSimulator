//! The smaller commands: start, serve, samples, tutorial, clean and the installers.
use crate::report::{c, line};
use crate::runner::{self, Limits};
use crate::serve::{self, Site};
use crate::util::{self, root, NAME};
use crate::{docs, web};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

/// `cargo xtask start`: the desktop app with the development server on a port nobody else uses.
/// The page is served from the sources as they are, so a reload (F5) shows every edit; Rust edits
/// rebuild the app (tauri dev watches src-tauri/). Several copies may run at once; this one is not
/// counted against an installed MyAppDesigner that is open (MYAPPDESIGNER_MULTI=1).
pub fn start(extra: &[String]) -> Result<()> {
    let port = util::free_port(1450)?;
    let server = serve::start(Site::Sources { tests: false }, port, None)?;
    println!("{NAME} development server: {}", server.url);
    // The development address goes to tauri dev in a config file (no quoting troubles on any shell).
    let config = root().join("src-tauri").join("target").join("dev-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "devUrl": format!("http://127.0.0.1:{port}"), "beforeDevCommand": "" } }).to_string())?;
    let mut args = vec!["tauri".to_string(), "dev".into(), "--config".into(), config.to_string_lossy().into_owned()];
    args.extend(extra.iter().cloned());
    let status = util::command("cargo").args(&args).env("MYAPPDESIGNER_MULTI", "1").current_dir(root()).status().context("cargo tauri (install it with `cargo install tauri-cli --version ^2`)")?;
    std::process::exit(status.code().unwrap_or(0));
}

/// `cargo xtask serve [--dist] [--open]`: the web app in your browser (sources, or the built dist/).
pub fn serve_web(dist: bool, open: bool) -> Result<()> {
    let site = if dist {
        web::build(false)?;
        Site::Folder(root().join("dist"))
    } else {
        Site::Sources { tests: false }
    };
    let port = util::free_port(1450)?;
    let server = serve::start(site, port, None)?;
    println!("{NAME} on {}  (Ctrl+C stops)", server.url);
    if open {
        let opener = if cfg!(windows) { ("cmd", vec!["/c", "start", "", server.url.as_str()]) } else if cfg!(target_os = "macos") { ("open", vec![server.url.as_str()]) } else { ("xdg-open", vec![server.url.as_str()]) };
        let _ = util::command(opener.0).args(&opener.1).status();
    }
    loop {
        std::thread::park();
    }
}

/// Prints a job page's log lines and progress (samples, tutorial).
fn show(message: &Value) {
    match message.get("type").and_then(Value::as_str) {
        Some("log") => line(message.get("text").and_then(Value::as_str).unwrap_or("")),
        Some("spin") => crate::spinner::spin(message.get("text").and_then(Value::as_str).unwrap_or("")),
        Some("result") if message.get("ok").and_then(Value::as_bool) == Some(false) => line(&c::red(&format!("✖ {}", message.get("name").and_then(Value::as_str).unwrap_or("")))),
        _ => {}
    }
}

fn finish(done: Value) -> Result<()> {
    crate::spinner::stop();
    if let Some(error) = done.get("error").and_then(Value::as_str) {
        bail!("{error}");
    }
    Ok(())
}

/// `cargo xtask samples`: the sample projects (made by the app's own model code in a headless
/// browser) → samples/ (also bundled with the desktop app).
pub fn samples() -> Result<()> {
    let done = runner::run("samples", "", Limits::default(), &mut show)?;
    finish(done)
}

/// `cargo xtask tutorial <docs|video|check>`: the tutorial in the real desktop app (built first).
pub fn tutorial(mode: &str) -> Result<()> {
    if !["docs", "video", "check"].contains(&mode) {
        bail!("cargo xtask tutorial <docs|video|check>");
    }
    let exe = crate::test::desktop_app(&mut |text| crate::spinner::spin(text))?;
    std::env::set_var("MYAPPDESIGNER_E2E_EXE", &exe);
    // The video job is silent while it records the whole tour on auto play.
    let limits = Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(45 * 60) };
    let done = runner::run("tutorial", &format!("&mode={mode}"), limits, &mut show)?;
    finish(done)?;
    if mode == "docs" {
        docs::build()?;
    }
    Ok(())
}

/// `cargo xtask clean [--all] [--dry-run]`: what builds and test runs leave, the sources stay.
///   dist/ src-tauri/gen/ test-results/ *.log at the project root;
///   --all also src-tauri/target/ (the next start or build recompiles it), release/ and the installer
///   copies in the project folder.
pub fn clean(all: bool, dry_run: bool) -> Result<()> {
    let root = root();
    let mut targets: Vec<String> = vec!["dist".into(), "src-tauri/gen".into(), "test-results".into()];
    let root_files = |test: &dyn Fn(&str) -> bool| -> Vec<String> {
        std::fs::read_dir(&root).map(|d| d.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| test(n)).collect()).unwrap_or_default()
    };
    targets.extend(root_files(&|n| n.ends_with(".log")));
    if all {
        targets.push("src-tauri/target".into());
        targets.push("release".into());
        targets.extend(root_files(&|n| (n.starts_with(&format!("{NAME}-")) || n.starts_with(&format!("{NAME}_"))) && [".exe", ".msi", ".dmg", ".deb", ".rpm", ".AppImage", ".zip"].iter().any(|e| n.ends_with(e))));
    }
    let mut removed = 0;
    let mut failed = false;
    for rel in &targets {
        let p = root.join(rel);
        if !p.exists() {
            continue;
        }
        if dry_run {
            println!("[clean] would remove {rel}");
            removed += 1;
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
                eprintln!("[clean]   a file is in use — close MyAppDesigner (and any dev server or test run) and try again.");
                failed = true;
            }
        }
    }
    if all && !dry_run {
        println!("[clean] xtask/target is in use by this command: remove it yourself if you want it gone.");
    }
    let verb = if dry_run { "would be removed" } else { "removed" };
    println!("{}", if removed > 0 { format!("[clean] {removed} item(s) {verb}.") } else { "[clean] Nothing to remove.".into() });
    if failed {
        bail!("some items could not be removed");
    }
    Ok(())
}

pub fn host_os() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

/// Stops copies of the app started from this project folder (they keep the exe locked); an
/// installed MyAppDesigner keeps running.
pub fn stop_copies_here(folder: &Path) {
    if !cfg!(windows) {
        return;
    }
    let script = format!("Get-Process -Name '{NAME}','myappdesigner' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -and $_.Path.StartsWith('{}', 'OrdinalIgnoreCase') }} | Stop-Process -Force", folder.to_string_lossy().replace('\'', "''"));
    let _ = util::command("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script]).output();
}

/// `cargo xtask build <win|mac|linux|web|all>`: installers with the Tauri bundler, collected in
/// release/ under fixed names and copied to the project folder.
pub fn build(target: &str) -> Result<()> {
    let wanted: Vec<&str> = if target == "all" { vec![host_os(), "web"] } else { vec![target] };
    for t in &wanted {
        if !["win", "mac", "linux", "web"].contains(t) {
            bail!("unknown target: {t} (win | mac | linux | web | all)");
        }
        if *t != "web" && *t != host_os() {
            bail!("{t} installers are built on {} (Tauri does not cross-build)", match *t { "win" => "Windows", "mac" => "macOS", _ => "Linux" });
        }
    }
    let version = util::version()?;
    let release = root().join("release");
    std::fs::create_dir_all(&release)?;
    for t in wanted {
        if t == "web" {
            web::build(false)?;
            let zip = release.join(format!("{NAME}-Web-{version}.zip"));
            web::zip(&root().join("dist"), &zip)?;
            std::fs::copy(&zip, root().join(zip.file_name().unwrap()))?;
            println!("\nWeb app: {} (release/ and the project folder) — unzip it onto any web server.", zip.file_name().unwrap().to_string_lossy());
            continue;
        }
        stop_copies_here(&root().join("src-tauri").join("target").join("release"));
        let bundles = match t {
            "win" => "nsis",
            "mac" => "app,dmg",
            _ => "deb,rpm,appimage",
        };
        println!("> cargo tauri build --bundles {bundles}");
        util::run("cargo", &["tauri", "build", "--bundles", bundles], &root())?;
        check_embedded()?;
        collect(&version, &release)?;
    }
    Ok(())
}

/// The page is put into the program when Rust compiles. If dist/ was being rebuilt at that moment,
/// the program has no page ("asset not found: index.html"): every page file must be in the binary.
fn check_embedded() -> Result<()> {
    let dir = root().join("src-tauri").join("target").join("release");
    let binary = [format!("{NAME}.exe"), "myappdesigner.exe".into(), NAME.into(), "myappdesigner".into()]
        .iter()
        .map(|f| dir.join(f))
        .filter(|p| p.is_file())
        .max_by_key(|p| p.metadata().and_then(|m| m.modified()).ok())
        .context("no program in src-tauri/target/release")?;
    let bytes = std::fs::read(&binary)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut missing = Vec::new();
    for file in ["/index.html", "/buildinfo.js", "/src/main.js", "/src/app.js", "/src/styles.css", "/docs/UsersGuide.html"] {
        if !text.contains(file) {
            missing.push(file);
        }
    }
    if !missing.is_empty() {
        bail!("the program has no page inside ({}: missing {}) — was dist/ rebuilt during the build? Build again.", binary.display(), missing.join(", "));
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
