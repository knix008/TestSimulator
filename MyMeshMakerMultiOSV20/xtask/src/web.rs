//! The web build (dist/): the page's modules made ready and without spaces and comments (modules.rs),
//! everything else as it is (site.rs). The desktop app carries dist/ inside (tauri.conf.json), and
//! dist/ on any static web server is the web version.
use crate::util::{self, root};
use crate::{modules, site};
use anyhow::{Context, Result};
use oxc::span::SourceType;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::path::Path;

pub fn build() -> Result<()> {
    let n = build_quiet()?;
    println!("[web] dist/: {n} files");
    Ok(())
}

/// Every file below `dir` as an address ("src/lib/a.js").
fn list(dir: &str, out: &mut Vec<String>) -> Result<()> {
    for entry in std::fs::read_dir(root().join(dir))?.flatten() {
        let address = format!("{dir}/{}", entry.file_name().to_string_lossy());
        if entry.path().is_dir() {
            list(&address, out)?;
        } else {
            out.push(address);
        }
    }
    Ok(())
}

/// What the page loads before it shows anything: told to the browser at once, or it would find the
/// modules one level after the other.
fn first_modules(made: &BTreeMap<String, String>) -> Result<BTreeSet<String>> {
    let mut seen = BTreeSet::new();
    let mut todo = vec!["src/main.js".to_string()];
    while let Some(address) = todo.pop() {
        let code = made.get(&address).with_context(|| format!("{address} is imported but not there"))?;
        if seen.insert(address.clone()) {
            todo.extend(modules::imports(code, SourceType::mjs())?.iter().filter(|i| i.fixed).map(|i| modules::join(&address, &i.name)));
        }
    }
    Ok(seen)
}

/// As build(), saying nothing (the test runner draws its own lines); the number of files.
pub fn build_quiet() -> Result<usize> {
    let dist = root().join("dist");
    if dist.exists() {
        std::fs::remove_dir_all(&dist).context("removing dist/ (is a file in it open?)")?;
    }
    let mut files = Vec::new();
    list("src", &mut files)?;
    list("vendor", &mut files)?;
    let mut made = BTreeMap::from([(site::BUILD_INFO.to_string(), site::build_info()?)]);
    let mut n = 0;
    for address in files.iter().filter(|a| !a.starts_with("vendor/codecs/") && !a.ends_with(".md")) {
        let from = root().join(address);
        if site::is_module(address) {
            let to = address.replace(".jsx", ".js");
            made.insert(to, modules::compile(&std::fs::read_to_string(&from)?, address, true)?);
        } else {
            let to = dist.join(address);
            std::fs::create_dir_all(to.parent().unwrap())?;
            std::fs::copy(from, to)?;
            n += 1;
        }
    }
    for (address, code) in &made {
        let to = dist.join(address);
        std::fs::create_dir_all(to.parent().unwrap())?;
        std::fs::write(to, code)?;
        n += 1;
    }
    let preload: String = first_modules(&made)?.iter().map(|a| format!("    <link rel=\"modulepreload\" href=\"./{a}\" />\n")).collect();
    let page = std::fs::read_to_string(root().join("index.html"))?.replace("  </head>", &format!("{preload}  </head>"));
    std::fs::write(dist.join("index.html"), page)?;
    for name in ["icon.svg", "file-icon.svg"] {
        std::fs::copy(site::file(name, false).unwrap(), dist.join(name))?;
    }
    let words = |p: &Path| p.extension().is_some_and(|e| e == "md");
    n += util::copy_dir(&root().join("vendor/codecs"), &dist.join("codecs"), &words)?;
    n += util::copy_dir(&root().join("doc"), &dist.join("doc"), &words)?;
    n += util::copy_dir(&root().join("samples"), &dist.join("samples"), &words)?;
    Ok(n + 3)
}

/// The web app as one zip (any static web server can serve its contents).
pub fn zip(dir: &Path, out: &Path) -> Result<()> {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(out)?);
    let options = zip::write::SimpleFileOptions::default();
    fn add(zip: &mut zip::ZipWriter<std::fs::File>, base: &Path, dir: &Path, options: zip::write::SimpleFileOptions) -> Result<()> {
        for entry in std::fs::read_dir(dir)?.flatten() {
            let path = entry.path();
            if path.is_dir() {
                add(zip, base, &path, options)?;
            } else {
                zip.start_file(path.strip_prefix(base)?.to_string_lossy().replace('\\', "/"), options)?;
                zip.write_all(&std::fs::read(&path)?)?;
            }
        }
        Ok(())
    }
    add(&mut zip, dir, dir, options)?;
    zip.finish()?;
    Ok(())
}
