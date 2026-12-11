//! The web build (dist/): the sources copied as they are — the browser loads ES modules itself, so
//! nothing is bundled — plus the runtime (vendor/ort), buildinfo.js and the documents. The desktop app
//! carries dist/ inside (tauri.conf.json build.frontendDist), the web app is dist/ on any static web server.
//! The bundled models, sample pictures and datasets (models/, samples/, catalog/) go into the web build
//! only: the desktop app reads them from its resource folder (tauri.conf.json bundle.resources), where
//! Python finds them too, so the installer does not carry them twice.
use crate::util::{self, root};
use anyhow::{Context, Result};
use std::io::Write;
use std::path::Path;

/// dist/: index.html, src/, vendor/ort/, assets/icon-256.png, public/ (icon.png), docs/ (the four HTML
/// pages, the guides' pictures in docs/images/ and the tutorial pictures; with `with_video` also
/// docs/video/), buildinfo.js and, unless `desktop`, models/, samples/ and catalog/.
pub fn build(with_video: bool, desktop: bool) -> Result<()> {
    let n = build_quiet(with_video, desktop)?;
    println!("[web] dist/: {n} files{}{}", if with_video { " (with the tutorial video)" } else { " (the tutorial video only with --with-video)" }, if desktop { ", for the desktop app" } else { "" });
    Ok(())
}

/// As build(), saying nothing (the test runner draws its own lines); the number of files.
pub fn build_quiet(with_video: bool, desktop: bool) -> Result<usize> {
    let root = root();
    let dist = root.join("dist");
    if dist.exists() {
        std::fs::remove_dir_all(&dist).context("removing dist/ (is a file in it open?)")?;
    }
    std::fs::create_dir_all(&dist)?;
    let none = |_: &Path| false;
    let mut n = 0;
    std::fs::copy(root.join("index.html"), dist.join("index.html"))?;
    n += 1;
    n += util::copy_dir(&root.join("src"), &dist.join("src"), &none)?;
    n += util::copy_dir(&root.join("vendor"), &dist.join("vendor"), &none)?;
    if !desktop {
        for dir in ["models", "samples", "catalog"] {
            n += util::copy_dir(&root.join(dir), &dist.join(dir), &none)?;
        }
    }
    std::fs::create_dir_all(dist.join("assets"))?;
    std::fs::copy(root.join("assets").join("icon-256.png"), dist.join("assets").join("icon-256.png"))?;
    n += 1;
    n += util::copy_dir(&root.join("public"), &dist, &none)?;
    // The documents: the pages are made from the Markdown when missing.
    let docs = root.join("docs");
    if !docs.join("UsersGuide.html").exists() {
        crate::docs::build()?;
    }
    std::fs::create_dir_all(dist.join("docs"))?;
    for page in ["UsersGuide.html", "UsersGuide.en.html", "Tutorial.html", "Tutorial.en.html"] {
        if docs.join(page).exists() {
            std::fs::copy(docs.join(page), dist.join("docs").join(page))?;
            n += 1;
        }
    }
    let keep = |p: &Path| p.file_name().is_some_and(|f| f == ".keep" || f == ".gitkeep");
    n += util::copy_dir(&docs.join("tutorial").join("images"), &dist.join("docs").join("tutorial").join("images"), &keep)?;
    // The guides' own pictures (stencils, input tools, the icon window, Settings tabs …).
    n += util::copy_dir(&docs.join("images"), &dist.join("docs").join("images"), &keep)?;
    // The tutorial video goes in only when asked (`--with-video`): it is large, and without it the
    // web player says how to make it. The desktop installer always carries docs/video/.
    if with_video {
        n += util::copy_dir(&docs.join("video"), &dist.join("docs").join("video"), &keep)?;
    }
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(util::build_info_js("production")?.as_bytes())?;
    n += 1;
    Ok(n)
}

/// The web app as one zip (any static web server can serve its contents).
pub fn zip(dir: &Path, out: &Path) -> Result<()> {
    let file = std::fs::File::create(out)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    fn add(zip: &mut zip::ZipWriter<std::fs::File>, base: &Path, dir: &Path, options: zip::write::SimpleFileOptions) -> Result<()> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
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
