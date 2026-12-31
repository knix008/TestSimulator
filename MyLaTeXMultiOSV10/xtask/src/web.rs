//! The engine for the page (crates/latexcore-wasm → public/latexcore.wasm) and the web build (dist/): the
//! sources copied as they are — the browser loads ES modules itself, so nothing is bundled — plus buildinfo.js.
use crate::util::{self, root};
use anyhow::{Context, Result};
use std::io::Write;
use std::path::Path;

/// Builds public/latexcore.wasm when a source of the engine is newer (or always with `force`). `quick`: built
/// in a fraction of the time, a little slower and larger.
pub fn wasm(force: bool, quick: bool) -> Result<()> {
    build_engine(force, quick, true)
}

/// The same without a word on the console (the test runner draws its own lines); cargo's errors
/// come back in the error.
pub fn wasm_quiet() -> Result<()> {
    build_engine(false, true, false)
}

fn build_engine(force: bool, quick: bool, verbose: bool) -> Result<()> {
    let out = root().join("public").join("latexcore.wasm");
    // What it was built with stands beside it: the quick one is not good enough for an installer.
    let mark = util::target_dir().join("engine-profile");
    let profile = if quick { "wasmdev" } else { "wasm" };
    let good = quick || std::fs::read_to_string(&mark).is_ok_and(|m| m == "wasm");
    let fresh = good && out.metadata().and_then(|m| m.modified()).is_ok_and(|t| ["latexcore", "latexcore-wasm"].iter().all(|c| t > util::newest(&root().join("crates").join(c).join("src"))));
    if fresh && !force {
        if verbose {
            println!("[wasm] public/latexcore.wasm is up to date");
        }
        return Ok(());
    }
    let begun = std::time::SystemTime::now();
    let args = ["build", "-p", "latexcore-wasm", "--profile", profile, "--target", "wasm32-unknown-unknown"];
    if verbose {
        println!("[wasm] cargo {}", args.join(" "));
        util::run("cargo", &args, &root()).context("the WebAssembly build needs `rustup target add wasm32-unknown-unknown`")?;
    } else {
        let output = util::command("cargo").args(args).current_dir(root()).output()?;
        if !output.status.success() {
            let text = String::from_utf8_lossy(&output.stderr);
            let errors: Vec<&str> = text.lines().filter(|l| l.starts_with("error")).take(8).collect();
            anyhow::bail!("{}", if errors.is_empty() { text.lines().rev().take(8).collect::<Vec<_>>().join("\n") } else { errors.join("\n") });
        }
    }
    std::fs::create_dir_all(out.parent().unwrap())?;
    std::fs::copy(util::target_dir().join("wasm32-unknown-unknown").join(profile).join("latexcore_wasm.wasm"), &out)?;
    // As old as the sources it was made of: what is changed while it is built counts as newer.
    std::fs::File::options().write(true).open(&out)?.set_modified(begun)?;
    std::fs::write(&mark, profile)?;
    if verbose {
        println!("[wasm] public/latexcore.wasm {} KB", out.metadata()?.len() / 1024);
    }
    Ok(())
}

/// dist/: index.html, src/, vendor/, doc/, samples/, assets/, public/ and buildinfo.js: what the desktop program has
/// inside and the server gives out.
pub fn build() -> Result<()> {
    wasm(false, false)?;
    let root = root();
    let dist = root.join("dist");
    if dist.exists() {
        std::fs::remove_dir_all(&dist).context("removing dist/")?;
    }
    std::fs::create_dir_all(&dist)?;
    let none = |_: &Path| false;
    let mut n = 0;
    std::fs::copy(root.join("index.html"), dist.join("index.html"))?;
    n += 1;
    n += util::copy_dir(&root.join("src"), &dist.join("src"), &none)?;
    // doc/ goes along whole: the user's guide (UsersGuide*.md) is read by the page itself.
    for optional in ["vendor", "doc", "samples"] {
        if root.join(optional).is_dir() {
            n += util::copy_dir(&root.join(optional), &dist.join(optional), &none)?;
        }
    }
    // Of the pictures only what the page shows: the program's icon in other sizes is for the installers.
    let other = |p: &Path| p.is_file() && p.extension().is_some_and(|e| e == "ico" || e == "icns") || p.file_name().is_some_and(|f| f == "icon.png" || f == "texdoc.png");
    n += util::copy_dir(&root.join("assets"), &dist.join("assets"), &other)?;
    n += util::copy_dir(&root.join("public"), &dist, &none)?;
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(util::build_info_js()?.as_bytes())?;
    println!("[web] dist/: {n} files");
    Ok(())
}

/// The server for this system, ready to be started: the program, the page (site/), the engine and its files.
pub fn server(to: &Path) -> Result<()> {
    build()?;
    util::run("cargo", &["build", "--release", "-p", "mylatex-server"], &root())?;
    if to.exists() { std::fs::remove_dir_all(to).with_context(|| format!("removing {}", to.display()))? }
    std::fs::create_dir_all(to)?;
    let exe = format!("mylatex-server{}", std::env::consts::EXE_SUFFIX);
    std::fs::copy(util::target_dir().join("release").join(&exe), to.join(&exe))?;
    util::copy_dir(&root().join("dist"), &to.join("site"), &|_| false)?;
    util::copy_dir(&root().join("doc").join("licenses"), &to.join("licenses"), &|_| false)?;
    for l in ["ko", "en"] { std::fs::copy(root().join("doc").join(format!("Server.{l}.md")), to.join(format!("README.{l}.md")))?; }
    crate::kit::beside(to)
}

/// A folder as a zip.
pub fn zip(dir: &Path, file: &Path) -> Result<()> {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(file)?);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    fn add(zip: &mut zip::ZipWriter<std::fs::File>, base: &Path, dir: &Path, options: zip::write::SimpleFileOptions) -> Result<()> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let path = e.path();
            let name = path.strip_prefix(base)?.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                zip.add_directory(format!("{name}/"), options)?;
                add(zip, base, &path, options)?;
            } else {
                // A program stays one on Linux and macOS.
                let options = if name.starts_with("mylatex-server") || name.starts_with("tectonic") { options.unix_permissions(0o755) } else { options };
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
