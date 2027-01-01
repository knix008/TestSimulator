//! The smaller commands: start, serve, samples, guide, clean and the installers.
use crate::report::line;
use crate::runner::{self, Limits};
use crate::serve::{self, Site};
use crate::util::{self, root, NAME};
use crate::{engine, web};
use anyhow::{bail, Context, Result};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The web version's port; the next free one when another program has it.
const PORT: u16 = 5197;

/// `cargo xtask start`: the desktop app, its page served from the sources (F5 shows every edit);
/// Rust edits rebuild the app. It makes its own engine ready.
pub fn start(extra: &[String]) -> Result<()> {
    let port = util::free_port(PORT)?;
    let server = serve::start(Site::Sources { tests: false }, port, None)?;
    println!("{NAME} development server: {}", server.url);
    // The address goes to tauri dev in a config file (no quoting troubles on any shell).
    let config = root().join("src-tauri/target/dev-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "devUrl": format!("http://localhost:{port}"), "beforeDevCommand": "" } }).to_string())?;
    let status = util::command("cargo").args(["tauri", "dev", "--config"]).arg(&config).args(extra).current_dir(root()).status().context("cargo tauri (install it with `cargo install tauri-cli --version ^2`)")?;
    std::process::exit(status.code().unwrap_or(0));
}

/// `cargo xtask serve`: the page (from the sources, or with --dist the web build) and the engine.
pub fn serve(args: &[String]) -> Result<()> {
    let flag = |name: &str| args.iter().any(|a| a == name);
    let rest: Vec<String> = args.iter().filter(|a| !["--dist", "--open", "--no-engine"].contains(&a.as_str())).cloned().collect();
    let options = engine::options(&rest)?;
    let site = if flag("--dist") {
        web::build()?;
        Site::Folder(root().join("dist"))
    } else {
        Site::Sources { tests: false }
    };
    let port = util::free_port(PORT)?;
    serve::start(site, port, None)?;
    let url = format!("http://localhost:{port}/");
    println!("{NAME}: {url}  (Ctrl+C stops)");
    if flag("--open") {
        let (program, before): (&str, &[&str]) = if cfg!(windows) { ("cmd", &["/c", "start", ""]) } else if cfg!(target_os = "macos") { ("open", &[]) } else { ("xdg-open", &[]) };
        let _ = util::command(program).args(before).arg(&url).status();
    }
    if !flag("--no-engine") {
        if util::port_open("127.0.0.1", options.port) {
            println!("[engine] Port {} is taken: the engine there is used.", options.port);
        } else {
            let code = engine::run(&options)?;
            println!("[engine] The engine ended ({code}); the page is still served.");
        }
    }
    loop {
        std::thread::park();
    }
}

/// Runs a job page and prints its log lines and progress.
fn job(name: &str, params: &str) -> Result<()> {
    let limits = Limits { start: Duration::from_secs(60), quiet: Duration::from_secs(20 * 60) };
    let done = runner::run(name, params, limits, &mut |m| match m["type"].as_str() {
        Some("log") => line(m["text"].as_str().unwrap_or("")),
        Some("spin") => crate::spinner::spin(m["text"].as_str().unwrap_or("")),
        _ => {}
    })?;
    crate::spinner::stop();
    match done.get("error").and_then(Value::as_str) {
        Some(error) => bail!("{error}"),
        None => Ok(()),
    }
}

/// `cargo xtask samples …`: the examples (xtask/page/jobs/samples.js). `make` needs an engine.
pub fn samples(what: &str) -> Result<()> {
    if !["plain", "make", "thumbs", "index"].contains(&what) {
        bail!("cargo xtask samples <plain | make | thumbs | index>");
    }
    let engine = if what == "make" { Some(engine::for_tests().map_err(|e| anyhow::anyhow!(e))?) } else { None };
    job("samples", &format!("&what={what}&engine={}", engine.as_ref().map(|e| e.url.as_str()).unwrap_or("")))
}

/// `cargo xtask guide [print3d]`: the guide's pictures from the web version; print3d needs no engine.
pub fn guide(only: &str) -> Result<()> {
    web::build()?;
    let app = serve::start(Site::Folder(root().join("dist")), 0, None)?;
    let engine = if only == "print3d" { None } else { Some(engine::for_tests().map_err(|e| anyhow::anyhow!(e))?) };
    job("guide", &format!("&only={only}&app={}&engine={}", app.url, engine.as_ref().map(|e| e.url.as_str()).unwrap_or("")))
}

const INSTALLERS: [&str; 6] = [".exe", ".msi", ".dmg", ".AppImage", ".deb", ".rpm"];

fn ends_with_any(name: &str, ends: &[&str]) -> bool {
    ends.iter().any(|e| name.to_ascii_lowercase().ends_with(&e.to_ascii_lowercase()))
}

/// The installers and web zips of ours in the project folder.
fn our_packages() -> Vec<PathBuf> {
    let Ok(list) = std::fs::read_dir(root()) else { return Vec::new() };
    list.flatten()
        .filter(|e| e.path().is_file())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.to_ascii_lowercase().starts_with(&format!("{NAME}_").to_ascii_lowercase()) && (ends_with_any(&name, &INSTALLERS) || name.ends_with(".zip"))
        })
        .map(|e| e.path())
        .collect()
}

fn size_of(path: &Path) -> u64 {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => std::fs::read_dir(path).map(|d| d.flatten().map(|e| size_of(&e.path())).sum()).unwrap_or(0),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

fn pycache(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
        if entry.file_name() == "__pycache__" {
            out.push(entry.path());
        } else {
            pycache(&entry.path(), out);
        }
    }
}

/// `cargo xtask clean [--dry-run]`: everything builds, tests and the makers leave; the sources, the
/// engine folder and the TRELLIS.2 program (engine/runtimes/trellis-win) stay.
pub fn clean(dry_run: bool) -> Result<()> {
    let mut targets: Vec<PathBuf> = ["dist", "build", "test-results", "src-tauri/gen", "src-tauri/target"].iter().map(|t| root().join(t)).filter(|p| p.exists()).collect();
    targets.extend(our_packages());
    pycache(&root().join("engine"), &mut targets);
    let mut failed = false;
    let mut total = 0;
    for path in &targets {
        let size = size_of(path);
        let name = path.strip_prefix(root())?.to_string_lossy().replace('\\', "/");
        let done = if dry_run {
            Ok(())
        } else if path.is_dir() {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path)
        };
        match done {
            Ok(()) => {
                total += size;
                println!("[clean] {} {name} ({:.1} MB)", if dry_run { "would remove" } else { "removed" }, size as f64 / 1e6);
            }
            Err(e) => {
                eprintln!("[clean] could not remove {name}: {e} (is {NAME} or a build still running?)");
                failed = true;
            }
        }
    }
    println!("[clean] {:.1} MB{}", total as f64 / 1e6, if dry_run { " would be freed" } else { " freed (xtask/target, in use by this command, stays; clean.cmd / clean.sh remove it too)" });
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

/// `cargo tauri build` with the page already made here: Tauri's own step for it (`cargo xtask web`,
/// for a plain `cargo tauri build`) could ask cargo to compile this very program while it runs.
pub fn tauri_build(options: &[&str]) -> Result<std::process::Command> {
    web::build_quiet()?;
    let config = root().join("src-tauri/target/build-config.json");
    std::fs::create_dir_all(config.parent().unwrap())?;
    std::fs::write(&config, serde_json::json!({ "build": { "beforeBuildCommand": "" } }).to_string())?;
    let mut command = util::command("cargo");
    command.args(["tauri", "build", "--config"]).arg(&config).args(options).current_dir(root());
    Ok(command)
}

/// `cargo xtask build <win|mac|linux|web>`: the installer(s) for this system, or the web app as a
/// zip, in the project folder; those of earlier builds are taken away.
pub fn build(target: &str) -> Result<()> {
    let version = util::version()?;
    let made = match target {
        "web" => {
            web::build()?;
            let zip = root().join(format!("{NAME}_{version}_web.zip"));
            web::zip(&root().join("dist"), &zip)?;
            vec![zip]
        }
        t if t == host_os() => {
            let bundles = match t {
                "win" => "nsis",
                "mac" => "dmg",
                _ => "appimage,deb",
            };
            if t == "win" && !root().join("engine/runtimes/trellis-win/trellis-cli.exe").is_file() {
                println!("note: engine/runtimes/trellis-win/trellis-cli.exe is not there: the installer is made without giving finished models new textures (cargo xtask trellis builds it).");
            }
            let status = tauri_build(&["--bundles", bundles])?.status().context("cargo tauri (install it with `cargo install tauri-cli --version ^2`)")?;
            if !status.success() {
                bail!("cargo tauri build failed ({status})");
            }
            check_embedded()?;
            collect(&version)?
        }
        "win" | "mac" | "linux" => bail!("{target} installers are built on that system (Tauri does not cross-build)"),
        other => bail!("unknown target: {other} (win | mac | linux | web)"),
    };
    let web = target == "web";
    for old in our_packages().iter().filter(|p| !made.contains(p) && (p.extension().is_some_and(|e| e == "zip") == web)) {
        std::fs::remove_file(old)?;
        println!("Removed the earlier {}", old.file_name().unwrap().to_string_lossy());
    }
    for path in made {
        println!("Made {} ({:.1} MB)", path.file_name().unwrap().to_string_lossy(), size_of(&path) as f64 / 1e6);
    }
    Ok(())
}

/// The page is put into the program when Rust compiles: every kind of page file must be in it.
fn check_embedded() -> Result<()> {
    let exe = root().join("src-tauri/target/release").join(format!("{NAME}{}", std::env::consts::EXE_SUFFIX));
    let program = std::fs::read(&exe).with_context(|| exe.display().to_string())?;
    let missing: Vec<&str> = ["/index.html", "/src/main.js", "/src/build-info.js", "/vendor/three/three.module.min.js", "/codecs/draco/draco_decoder.wasm", "/doc/UsersGuide.html", "/samples/index.json"]
        .into_iter()
        .filter(|f| !program.windows(f.len()).any(|w| w == f.as_bytes()))
        .collect();
    if !missing.is_empty() {
        bail!("the program has no page inside (missing {}): was dist/ changed during the build? Build again.", missing.join(", "));
    }
    Ok(())
}

/// This version's installers out of Tauri's folder into the project folder.
fn collect(version: &str) -> Result<Vec<PathBuf>> {
    let mut made = Vec::new();
    for kind in std::fs::read_dir(root().join("src-tauri/target/release/bundle"))?.flatten().filter(|k| k.path().is_dir()) {
        for file in std::fs::read_dir(kind.path())?.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            if file.path().is_file() && ends_with_any(&name, &INSTALLERS) && name.to_ascii_lowercase().starts_with(&format!("{NAME}_{version}_").to_ascii_lowercase()) {
                let to = root().join(&name);
                std::fs::copy(file.path(), &to)?;
                made.push(to);
            }
        }
    }
    if made.is_empty() {
        bail!("no installer found: see the Tauri build log above");
    }
    Ok(made)
}
