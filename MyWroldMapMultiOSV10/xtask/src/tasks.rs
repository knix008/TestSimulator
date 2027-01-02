//! What users get: installers with the Tauri bundler, and the web version as one program.
use crate::util::{self, root, NAME};
use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};

/// The desktop program with its page from the sources: a reload shows every edit of the page.
pub fn start(extra: &[String]) -> Result<()> {
    crate::wasm("quick")?;
    let server = crate::serve::start(util::free_port(1590)?)?;
    let status = util::command("cargo").args(["run", "-p", "myworldmap", "--"]).args(extra).env("MYWORLDMAP_PAGE", &server.url).current_dir(root()).status()?;
    std::process::exit(status.code().unwrap_or(0));
}

fn host() -> &'static str {
    if cfg!(windows) { "win" } else if cfg!(target_os = "macos") { "mac" } else { "linux" }
}

pub fn target_dir() -> PathBuf {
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
            util::run("cargo", &["build", "--release", "-p", "worldserver", "--features", "page", "--bin", "myworldmap-web"], &root())?;
            let end = std::env::consts::EXE_SUFFIX;
            keep(&target_dir().join(format!("release/myworldmap-web{end}")), &format!("{NAME}-Web-{version}-{}{end}", host()), &release)?;
            continue;
        }
        let bundles = match t { "win" => "nsis", "mac" => "app,dmg", _ => "deb,rpm,appimage" };
        // The page is there already: Tauri does not make it again.
        let config = root().join("target/build-config.json");
        std::fs::write(&config, r#"{"build":{"beforeBuildCommand":null}}"#)?;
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

/// The atlas inside the program, from the files of Natural Earth (public domain). They are fetched into
/// target/natural-earth when they are not there.
pub fn atlas(folder: Option<&String>) -> Result<()> {
    const FROM: &str = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
    let dir = folder.map_or_else(|| root().join("target/natural-earth"), PathBuf::from);
    std::fs::create_dir_all(&dir)?;
    let read = |name: &str| -> Result<serde_json::Value> {
        let file = dir.join(format!("{name}.geojson"));
        if !file.exists() {
            println!("fetching {name}…");
            util::run("curl", &["-sfL", "-o", &file.to_string_lossy(), &format!("{FROM}/{name}.geojson")], &root())?;
        }
        Ok(serde_json::from_slice(&std::fs::read(&file)?)?)
    };
    let b = worldcore::atlas::make(&read("ne_50m_admin_0_countries")?, &read("ne_10m_populated_places")?, &read("ne_50m_lakes")?, &read("ne_50m_rivers_lake_centerlines")?, &read("ne_110m_geography_marine_polys")?).map_err(anyhow::Error::msg)?;
    std::fs::write(root().join("crates/worldcore/data/atlas.bin"), &b)?;
    println!("atlas.bin: {} KB", b.len() / 1024);
    Ok(())
}
