//! The Rust cores for the page (crates/docscore-wasm → public/docscore.wasm, crates/speech-wasm →
//! public/speech.wasm, crates/latexcore-wasm → public/latexcore.wasm) and the web build (dist/):
//! the sources copied as they are — the browser loads ES modules itself, so nothing is bundled — plus
//! buildinfo.js.
use crate::util::{self, root};
use anyhow::{Context, Result};
use std::io::Write;
use std::path::Path;

/// Builds public/docscore.wasm and public/speech.wasm when a Rust source of theirs is newer (or always with `force`).
pub fn wasm(force: bool) -> Result<()> {
    wasm_build(force, true)
}

/// The same without a word on the console (the test runner draws its own lines); cargo's errors
/// come back in the error.
pub fn wasm_quiet() -> Result<()> {
    wasm_build(false, false)
}

fn wasm_build(force: bool, verbose: bool) -> Result<()> {
    let crates = root().join("crates");
    // Both read with networks (scanned pages, dictation): they use the vector instructions every browser
    // has had since 2023.
    let flags = "target.wasm32-unknown-unknown.rustflags=[\"-C\",\"target-feature=+simd128\"]";
    module(force, verbose, &[crates.clone()], "docscore", &["-p", "docscore-wasm", "--profile", "wasm", "--config", flags], "target", "wasm")?;
    // Dictation is built for speed, in a folder of its own.
    let args = ["-p", "speech-wasm", "--release", "--config", flags, "--target-dir", "target/speech"];
    module(force, verbose, &[crates.join("speechcore"), crates.join("speech-wasm")], "speech", &args, "target/speech", "release")?;
    // LaTeX: reads and checks the source, and draws the typeset pages.
    let args = ["-p", "latexcore-wasm", "--profile", "wasm", "--config", flags];
    module(force, verbose, &[crates.join("latexcore"), crates.join("latexcore-wasm")], "latexcore", &args, "target", "wasm")
}

/// One module: crate `<name>-wasm` → public/<name>.wasm when one of its sources is newer.
fn module(force: bool, verbose: bool, sources: &[std::path::PathBuf], name: &str, with: &[&str], target: &str, profile: &str) -> Result<()> {
    let file = format!("{name}.wasm");
    let out = root().join("public").join(&file);
    let newest = sources.iter().map(|s| util::newest(s)).max();
    let fresh = out.metadata().and_then(|m| m.modified()).ok().is_some_and(|t| newest.is_some_and(|n| t > n));
    if fresh && !force {
        if verbose {
            println!("[wasm] public/{file} is up to date");
        }
        return Ok(());
    }
    let args: Vec<&str> = ["build"].iter().chain(with).chain(&["--target", "wasm32-unknown-unknown"]).copied().collect();
    if verbose {
        println!("[wasm] cargo {}", args.join(" "));
        util::run("cargo", &args, &root()).context("the WebAssembly build needs `rustup target add wasm32-unknown-unknown`")?;
    } else {
        let output = util::command("cargo").args(&args).current_dir(root()).output()?;
        if !output.status.success() {
            let text = String::from_utf8_lossy(&output.stderr);
            let errors: Vec<&str> = text.lines().filter(|l| l.starts_with("error")).take(8).collect();
            anyhow::bail!("{}", if errors.is_empty() { text.lines().rev().take(8).collect::<Vec<_>>().join("\n") } else { errors.join("\n") });
        }
    }
    std::fs::create_dir_all(out.parent().unwrap())?;
    std::fs::copy(root().join(target).join("wasm32-unknown-unknown").join(profile).join(format!("{name}_wasm.wasm")), &out)?;
    if verbose {
        println!("[wasm] public/{file} {} KB", out.metadata()?.len() / 1024);
    }
    Ok(())
}

/// dist/: index.html, src/, vendor/, doc/, assets/ pictures, public/ and buildinfo.js — any static
/// web server can serve it, and the desktop app has it inside.
pub fn build() -> Result<()> {
    wasm(false)?;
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
    for optional in ["vendor", "doc"] {
        if root.join(optional).is_dir() {
            n += util::copy_dir(&root.join(optional), &dist.join(optional), &none)?;
        }
    }
    std::fs::create_dir_all(dist.join("assets"))?;
    for picture in ["icon-256.png", "icon.svg", "odocx.svg"] {
        if root.join("assets").join(picture).is_file() {
            std::fs::copy(root.join("assets").join(picture), dist.join("assets").join(picture))?;
            n += 1;
        }
    }
    n += util::copy_dir(&root.join("public"), &dist, &none)?;
    // The built web app opens without a connection too (sw.js keeps the files of offline.json).
    let info = format!("{}globalThis.__MYOMNIDOCS_OFFLINE__ = true;\n", util::build_info_js()?);
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(info.as_bytes())?;
    n += 1;
    let mut files = Vec::new();
    offline_files(&dist, &dist, &mut files)?;
    files.sort();
    std::fs::write(dist.join("offline.json"), serde_json::json!({ "files": files }).to_string())?;
    n += 1;
    println!("[web] dist/: {n} files");
    Ok(())
}

/// What the web app keeps for use without a connection: everything but the guide's pictures and videos
/// (kept once they were looked at), the service worker and its own list.
fn offline_files(base: &Path, dir: &Path, out: &mut Vec<String>) -> Result<()> {
    for e in std::fs::read_dir(dir)?.flatten() {
        let path = e.path();
        if path.is_dir() {
            offline_files(base, &path, out)?;
            continue;
        }
        let name = path.strip_prefix(base)?.to_string_lossy().replace('\\', "/");
        let picture = name.starts_with("doc/") && !name.ends_with(".md");
        if !picture && !matches!(name.as_str(), "sw.js" | "offline.json") {
            out.push(name);
        }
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
