//! The page for the desktop program (dist/): the sources copied as they are — the browser loads ES
//! modules itself, so nothing is bundled — plus buildinfo.js. The web server has them inside.
use crate::util::{self, root};
use anyhow::{Context, Result};
use std::io::Write;
use std::path::Path;

/// dist/: index.html, src/, doc/, assets/ (pictures, licenses), public/ and buildinfo.js.
pub fn build() -> Result<()> {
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
    for optional in ["doc"] {
        if root.join(optional).is_dir() {
            n += util::copy_dir(&root.join(optional), &dist.join(optional), &none)?;
        }
    }
    std::fs::create_dir_all(dist.join("assets"))?;
    for file in ["icon-256.png", "icon.svg", "LICENSE.txt", "licenses.json"] {
        if root.join("assets").join(file).is_file() {
            std::fs::copy(root.join("assets").join(file), dist.join("assets").join(file))?;
            n += 1;
        }
    }
    n += util::copy_dir(&root.join("public"), &dist, &none)?;
    std::fs::File::create(dist.join("buildinfo.js"))?.write_all(util::build_info_js()?.as_bytes())?;
    n += 1;
    println!("[web] dist/: {n} files");
    Ok(())
}
