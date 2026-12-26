//! What users get: installers with the Tauri bundler, and the web version as one program.
use crate::util::{self, root, NAME};
use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};

/// The desktop program with its page from the sources: a reload shows every edit of the page.
pub fn start(extra: &[String]) -> Result<()> {
    // The server and the camera lie beside the desktop program, as they do when installed.
    crate::serve::build(&["station", "cameraapp", "web", "myofficestation"])?;
    let page = util::free_port(8790)?;
    let root = root();
    let _w = crate::serve::run("myofficestation-web", &["--port", &page.to_string(), "--page", &root.join("frontend").to_string_lossy()])?;
    crate::serve::wait(page)?;
    let status = util::command("cargo").args(["run", "-p", "myofficestation", "--"]).args(extra).env("MYOFFICESTATION_PAGE", format!("http://127.0.0.1:{page}/")).current_dir(&root).status()?;
    if !status.success() {
        bail!("ended with {status}");
    }
    Ok(())
}

/// The server and the camera, under the names Tauri wants for programs that go along.
fn companions() -> Result<()> {
    util::run("cargo", &["build", "--release", "-p", "station", "-p", "cameraapp", "--features", "cameraapp/page"], &root())?;
    let o = util::command("rustc").arg("-vV").output()?;
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let triple = text.lines().find_map(|l| l.strip_prefix("host: ")).context("rustc does not say the target")?;
    let to = root().join("src-tauri/binaries");
    std::fs::create_dir_all(&to)?;
    let end = std::env::consts::EXE_SUFFIX;
    for n in ["myofficestation-server", "MyOfficeStationCamera"] {
        std::fs::copy(target_dir().join(format!("release/{n}{end}")), to.join(format!("{n}-{triple}{end}")))?;
    }
    Ok(())
}

fn host() -> &'static str {
    if cfg!(windows) { "win" } else if cfg!(target_os = "macos") { "mac" } else { "linux" }
}

fn target_dir() -> PathBuf {
    std::env::var_os("CARGO_TARGET_DIR").map_or_else(|| root().join("target"), PathBuf::from)
}

pub fn build(what: &str) -> Result<()> {
    let wanted = if what == "all" { vec![host(), "web"] } else { vec![what] };
    for t in &wanted {
        if !["win", "mac", "linux", "web"].contains(t) {
            bail!("unknown target {t}: win, mac, linux, web or all");
        }
        if *t != "web" && *t != host() {
            bail!("installers for {t} are built on that system");
        }
    }
    let version = util::version()?;
    let release = root().join("release");
    std::fs::create_dir_all(&release)?;
    crate::web()?;
    for t in wanted {
        if t == "web" {
            // The parts, each a program of its own, for computers without the desktop program.
            util::run("cargo", &["build", "--release", "-p", "web", "-p", "station", "-p", "camera", "-p", "cameraapp", "--features", "web/page,cameraapp/page"], &root())?;
            let end = std::env::consts::EXE_SUFFIX;
            for (exe, part) in [("myofficestation-web", "Web"), ("myofficestation-server", "Server"), ("MyOfficeStationCamera", "Camera"), ("myofficestation-camera", "Camera-Headless")] {
                keep(&target_dir().join(format!("release/{exe}{end}")), &format!("{NAME}-{part}-{version}-{}{end}", host()), &release)?;
            }
            continue;
        }
        let bundles = match t { "win" => "nsis", "mac" => "app,dmg", _ => "deb,rpm,appimage" };
        // The page is there already: Tauri does not make it again.
        let config = root().join("target/build-config.json");
        companions()?;
        std::fs::write(&config, r#"{"build":{"beforeBuildCommand":null},"bundle":{"externalBin":["binaries/myofficestation-server","binaries/MyOfficeStationCamera"]}}"#)?;
        let config = config.to_string_lossy().into_owned();
        let args = ["tauri", "build", "--config", &config, "--bundles", bundles];
        if let Err(e) = util::run("cargo", &args, &root()) {
            // A virus scanner may hold the fresh files for a moment: once more if the program itself was built.
            let exe = target_dir().join("release").join(format!("{NAME}{}", std::env::consts::EXE_SUFFIX));
            if !exe.exists() {
                return Err(e);
            }
            println!("Bundling failed; trying once more…");
            std::thread::sleep(std::time::Duration::from_secs(4));
            util::run("cargo", &args, &root())?;
        }
        collect(&version, &release)?;
    }
    Ok(())
}

fn keep(from: &Path, name: &str, release: &Path) -> Result<()> {
    for to in [release.join(name), root().join(name)] {
        std::fs::copy(from, &to).with_context(|| format!("copying to {} (is it running?)", to.display()))?;
    }
    println!("  {name}  {:.1} MB", std::fs::metadata(from)?.len() as f64 / 1e6);
    Ok(())
}

/// The fresh installers under names of their own.
fn collect(version: &str, release: &Path) -> Result<()> {
    let bundle = target_dir().join("release/bundle");
    let mut n = 0;
    for kind in std::fs::read_dir(&bundle).with_context(|| format!("no {}", bundle.display()))?.flatten().filter(|k| k.path().is_dir()) {
        for f in std::fs::read_dir(kind.path())?.flatten() {
            let name = f.file_name().to_string_lossy().into_owned();
            let arch = if name.contains("aarch64") || name.contains("arm64") { "arm64" } else { "x64" };
            let to = match name.rsplit_once('.').map(|x| x.1) {
                _ if !name.contains(version) => continue,
                Some("exe") => format!("{NAME}-Setup-{version}.exe"),
                Some(e @ ("dmg" | "deb" | "rpm" | "AppImage")) => format!("{NAME}-{version}-{arch}.{e}"),
                _ => continue,
            };
            keep(&f.path(), &to, release)?;
            n += 1;
        }
    }
    if n == 0 {
        bail!("no installer found: see above");
    }
    Ok(())
}
