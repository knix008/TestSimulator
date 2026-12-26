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

/// The server, under the name Tauri wants for a program that goes along.
fn companion() -> Result<()> {
    util::run("cargo", &["build", "--release", "-p", "station"], &root())?;
    let o = util::command("rustc").arg("-vV").output()?;
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    let triple = text.lines().find_map(|l| l.strip_prefix("host: ")).context("rustc does not say the target")?;
    let to = root().join("src-tauri/binaries");
    // Only what goes into this installer.
    let _ = std::fs::remove_dir_all(&to);
    std::fs::create_dir_all(&to)?;
    let end = std::env::consts::EXE_SUFFIX;
    std::fs::copy(target_dir().join(format!("release/myofficestation-server{end}")), to.join(format!("myofficestation-server-{triple}{end}")))?;
    Ok(())
}

fn host() -> &'static str {
    if cfg!(windows) { "win" } else if cfg!(target_os = "macos") { "mac" } else { "linux" }
}

fn target_dir() -> PathBuf {
    std::env::var_os("CARGO_TARGET_DIR").map_or_else(|| root().join("target"), PathBuf::from)
}

pub fn build(what: &str) -> Result<()> {
    let wanted: &[&str] = match what {
        "main" => &["main"],
        "camera" => &["camera"],
        "web" => &["web"],
        "all" => &["main", "camera", "web"],
        w if w == host() => &["main", "camera"],
        "win" | "mac" | "linux" => bail!("installers for {what} are built on that system"),
        _ => bail!("unknown target {what}: main, camera, web, {} (main and camera) or all", host()),
    };
    let version = util::version()?;
    let release = root().join("release");
    std::fs::create_dir_all(&release)?;
    for part in wanted {
        match *part {
            "main" => {
                crate::main_page()?;
                companion()?;
                installer("src-tauri", NAME, NAME, r#"{"build":{"beforeBuildCommand":null},"bundle":{"externalBin":["binaries/myofficestation-server"]}}"#, &version, &release)?;
            }
            "camera" => {
                crate::camera_page()?;
                installer("camera/app", "MyOfficeStation Camera", &format!("{NAME}-Camera"), "{}", &version, &release)?;
                // The same without an installer, and one without a window.
                programs(&["-p", "camera", "-p", "cameraapp", "--features", "cameraapp/page"], &[("MyOfficeStationCamera", "Camera"), ("myofficestation-camera", "Camera-Headless")], &version, &release)?;
            }
            _ => {
                crate::main_page()?;
                programs(&["-p", "web", "-p", "station", "-p", "terminal", "--features", "web/page"], &[("myofficestation-web", "Web"), ("myofficestation-server", "Server"), ("myofficestation-controller", "Controller")], &version, &release)?;
            }
        }
    }
    Ok(())
}

/// Programs of one file each, for computers without the desktop program.
fn programs(packages: &[&str], parts: &[(&str, &str)], version: &str, release: &Path) -> Result<()> {
    util::run("cargo", &[&["build", "--release"], packages].concat(), &root())?;
    let end = std::env::consts::EXE_SUFFIX;
    for (exe, part) in parts {
        keep(&target_dir().join(format!("release/{exe}{end}")), &format!("{NAME}-{part}-{version}-{}{end}", host()), release)?;
    }
    Ok(())
}

/// The installer of one of the two programs with a window. `product`: as in its tauri.conf.json; `name`: of the file.
fn installer(folder: &str, product: &str, name: &str, config: &str, version: &str, release: &Path) -> Result<()> {
    let bundles = if cfg!(windows) { "nsis" } else if cfg!(target_os = "macos") { "app,dmg" } else { "deb,rpm,appimage" };
    // Nothing of an earlier build, nor of the other program, is taken for this one.
    let _ = std::fs::remove_dir_all(target_dir().join("release/bundle"));
    // The page is there already: Tauri does not make it again.
    let file = root().join("target/build-config.json");
    std::fs::create_dir_all(root().join("target"))?;
    std::fs::write(&file, config)?;
    let file = file.to_string_lossy().into_owned();
    let args = ["tauri", "build", "--config", &file, "--bundles", bundles];
    if let Err(e) = util::run("cargo", &args, &root().join(folder)) {
        // A virus scanner may hold the fresh files for a moment: once more if the program itself was built.
        let exe = target_dir().join("release").join(format!("{}{}", product.replace(' ', ""), std::env::consts::EXE_SUFFIX));
        if !exe.exists() {
            return Err(e);
        }
        println!("Bundling failed; trying once more…");
        std::thread::sleep(std::time::Duration::from_secs(4));
        util::run("cargo", &args, &root().join(folder))?;
    }
    collect(name, version, release)
}

fn keep(from: &Path, name: &str, release: &Path) -> Result<()> {
    for to in [release.join(name), root().join(name)] {
        std::fs::copy(from, &to).with_context(|| format!("copying to {} (is it running?)", to.display()))?;
    }
    println!("  {name}  {:.1} MB", std::fs::metadata(from)?.len() as f64 / 1e6);
    Ok(())
}

/// The fresh installers under names of their own.
fn collect(product: &str, version: &str, release: &Path) -> Result<()> {
    let bundle = target_dir().join("release/bundle");
    let mut n = 0;
    for kind in std::fs::read_dir(&bundle).with_context(|| format!("no {}", bundle.display()))?.flatten().filter(|k| k.path().is_dir()) {
        for f in std::fs::read_dir(kind.path())?.flatten() {
            let name = f.file_name().to_string_lossy().into_owned();
            let arch = if name.contains("aarch64") || name.contains("arm64") { "arm64" } else { "x64" };
            let to = match name.rsplit_once('.').map(|x| x.1) {
                _ if !name.contains(version) => continue,
                Some("exe") => format!("{product}-Setup-{version}.exe"),
                Some(e @ ("dmg" | "deb" | "rpm" | "AppImage")) => format!("{product}-{version}-{arch}.{e}"),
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
