//! The Rust core for the page (crates/svgwasm → public/svgcore.wasm) and the web build (dist/): the
//! sources copied as they are — the browser loads ES modules itself, so nothing is bundled — plus
//! buildinfo.js.
use crate::util::{self, root};
use anyhow::{Context, Result};
use std::io::Write;
use std::path::Path;

/// Builds public/svgcore.wasm when a Rust source of the core is newer (or always with `force`).
pub fn wasm(force: bool) -> Result<()> {
    wasm_build(force, false)
}

/// As wasm(), saying nothing unless the build fails (the test runner draws its own lines).
pub fn wasm_quiet() -> Result<()> {
    wasm_build(false, true)
}

fn wasm_build(force: bool, quiet: bool) -> Result<()> {
    let crates = root().join("crates");
    let out = root().join("public").join("svgcore.wasm");
    let fresh = out.metadata().and_then(|m| m.modified()).ok().is_some_and(|t| t > util::newest(&crates));
    if fresh && !force {
        if !quiet {
            println!("[wasm] public/svgcore.wasm is up to date");
        }
        return Ok(());
    }
    let args = ["build", "--release", "--target", "wasm32-unknown-unknown"];
    if quiet {
        let out = util::command("cargo").args(args).current_dir(crates.join("svgwasm")).output()?;
        if !out.status.success() {
            let errors: Vec<String> = String::from_utf8_lossy(&out.stderr).lines().filter(|l| l.starts_with("error")).map(String::from).collect();
            anyhow::bail!("{}\n(the WebAssembly build needs `rustup target add wasm32-unknown-unknown`)", errors.join("\n"));
        }
    } else {
        println!("[wasm] cargo build --release --target wasm32-unknown-unknown (crates/svgwasm)");
        util::run("cargo", &args, &crates.join("svgwasm")).context("the WebAssembly build needs `rustup target add wasm32-unknown-unknown`")?;
    }
    std::fs::create_dir_all(out.parent().unwrap())?;
    std::fs::copy(crates.join("svgwasm").join("target").join("wasm32-unknown-unknown").join("release").join("svgwasm.wasm"), &out)?;
    if !quiet {
        println!("[wasm] public/svgcore.wasm {} KB", out.metadata()?.len() / 1024);
    }
    Ok(())
}

/// dist/: index.html, src/, vendor/, doc/ (the guide and its pictures), assets/icon-256.png, public/
/// and buildinfo.js — any static web server can serve it, and the desktop app has it inside.
pub fn build() -> Result<()> {
    build_web(false)
}

/// As build(), quietly (the test runner).
pub fn build_quiet() -> Result<()> {
    build_web(true)
}

fn build_web(quiet: bool) -> Result<()> {
    wasm_build(false, quiet)?;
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
    n += util::copy_dir(&root.join("vendor"), &dist.join("vendor"), &|p| p.file_name().is_some_and(|f| f == "codemirror-entry.js"))?;
    n += util::copy_dir(&root.join("doc"), &dist.join("doc"), &|p| p.is_file() && !p.extension().is_some_and(|e| e == "md" || e == "webp"))?;
    std::fs::create_dir_all(dist.join("assets"))?;
    std::fs::copy(root.join("assets").join("icon-256.png"), dist.join("assets").join("icon-256.png"))?;
    n += 1;
    n += util::copy_dir(&root.join("public"), &dist, &none)?;
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(util::build_info_js()?.as_bytes())?;
    n += 1;
    if !quiet {
        println!("[web] dist/: {n} files");
    }
    Ok(())
}

/// dist/ as a zip.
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
