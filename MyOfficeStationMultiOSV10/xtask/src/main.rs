//! The project tool, in Rust (no Node.js):
//!   cargo xtask serve [port]   server, camera (test picture) and page from the sources
//!   cargo xtask start          the desktop program with its page from the sources
//!   cargo xtask web            the page as files → dist/
//!   cargo xtask build <main|camera|web|all>   what users get → the project folder and release/
//!     main: the installer of the main program; camera: that of the camera program, and it as a single file;
//!     web: web server, server and controller; win, mac or linux: main and camera
//!   cargo xtask shots [views]  the pictures of the guide and the tutorial → doc/images/{ko,en}/
//!   cargo xtask video [--lang ko|en] [--preview folder]   the tutorial video (ffmpeg) → the project folder
//!   cargo xtask art [icon|hall]   the 3D pictures of the camera program
//!   cargo xtask test [--only net,terminal,face,camera,server,web,page,desktop] [--shots]   every test
#![allow(dead_code)]
mod art;
mod cdp;
mod desktop;
mod serve;
mod shots;
mod tasks;
mod test;
mod util;
mod video;
use anyhow::Result;

/// The pages as they are delivered.
pub fn web() -> Result<()> { main_page()?; camera_page() }

/// Of the main program: the front end's files and the documents.
pub fn main_page() -> Result<()> {
    let (root, dist) = (util::root(), util::root().join("dist"));
    if dist.exists() {
        std::fs::remove_dir_all(&dist)?;
    }
    std::fs::create_dir_all(&dist)?;
    std::fs::copy(root.join("frontend/index.html"), dist.join("index.html"))?;
    let mut n = 1;
    for dir in ["src", "assets"] {
        n += util::copy_dir(&root.join("frontend").join(dir), &dist.join(dir), &|f| f.ends_with("assets/camera.png") || f.ends_with("assets/hall.jpg"))?;
    }
    n += util::copy_dir(&root.join("doc"), &dist.join("doc"), &|_| false)?;
    println!("dist/: {n} files");
    Ok(())
}

/// Of the camera program: its own window, the same pieces.
pub fn camera_page() -> Result<()> {
    let root = util::root();
    let dist = root.join("dist-camera");
    if dist.exists() {
        std::fs::remove_dir_all(&dist)?;
    }
    std::fs::create_dir_all(dist.join("assets"))?;
    for f in ["camera.html", "assets/camera.png", "assets/hall.jpg"] {
        std::fs::copy(root.join("frontend").join(f), dist.join(f))?;
    }
    util::copy_dir(&root.join("frontend/src"), &dist.join("src"), &|_| false)?;
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let r = match args.first().map(String::as_str) {
        Some("art") => art::run(args.get(1).map(String::as_str)),
        Some("web") => web(),
        Some("start") => tasks::start(&args[1..]),
        Some("build") => tasks::build(args.get(1).map_or("all", String::as_str)),
        Some("serve") => serve::forever(args.get(1).and_then(|p| p.parse().ok())),
        Some("shots") => shots::run(&args[1..]),
        Some("video") => video::video(&args[1..]),
        Some("test") => test::run(&args[1..]),
        _ => {
            eprintln!("usage: cargo xtask <serve [port] | start | web | art [icon|hall] | build <main|camera|web|all> | shots [views] | video [--lang ko|en] [--preview folder] | test [--only net,terminal,face,camera,server,web,page,desktop] [--shots]>");
            std::process::exit(2);
        }
    };
    if let Err(e) = r {
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}
