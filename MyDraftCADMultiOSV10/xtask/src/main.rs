//! The project tool, in Rust (no Node.js):
//!   cargo xtask serve [port]   the web version from the sources
//!   cargo xtask start [file]   the desktop program with its page from the sources
//!   cargo xtask solid [--fast]  the 3D engine → public/solid.bin (the first time: half an hour)
//!   cargo xtask web            the web version as files → dist/
//!   cargo xtask build <win|mac|linux|web|all>   what users get → the project folder and release/
//!   cargo xtask samples [ids]  the example drawings and the parts → samples/
//!   cargo xtask shots [scenes] the pictures of the guide and the tutorial → doc/images/{ko,en}/
//!   cargo xtask video [--lang ko|en] [--preview folder]   the tutorial videos → the project folder
//!   cargo xtask test [--only engine,cli,server,page,desktop] [--shots]   every test
#![allow(dead_code)]
mod licences;
mod cdp;
mod desktop;
mod samples;
mod serve;
mod shots;
mod solid;
mod tasks;
mod test;
mod util;
mod video;
use anyhow::{bail, Result};

/// The engine as WebAssembly → public/engine.wasm, where the page looks for it.
pub fn wasm(profile: &str) -> Result<()> {
    let root = util::root();
    let target = root.join("target").join("wasm-build");
    let out = util::command("cargo").args(["build", "--quiet", "--profile", profile, "-p", "draftwasm", "--target", "wasm32-unknown-unknown", "--target-dir"]).arg(&target).current_dir(&root).status()?;
    if !out.success() {
        bail!("the engine does not build");
    }
    std::fs::create_dir_all(root.join("public"))?;
    std::fs::copy(target.join(format!("wasm32-unknown-unknown/{profile}/draftwasm.wasm")), root.join("public/engine.wasm"))?;
    Ok(())
}

pub fn web() -> Result<()> {
    wasm("release")?;
    solid::need()?;
    let (root, dist) = (util::root(), util::root().join("dist"));
    if dist.exists() {
        std::fs::remove_dir_all(&dist)?;
    }
    std::fs::create_dir_all(&dist)?;
    for page in ["index.html", "print.html", "guide.html"] {
        std::fs::copy(root.join(page), dist.join(page))?;
    }
    let mut n = 3;
    for dir in ["src", "assets", "doc", "samples"] {
        n += util::copy_dir(&root.join(dir), &dist.join(dir), &|_| false)?;
    }
    n += util::copy_dir(&root.join("public"), &dist, &|_| false)?;
    println!("dist/: {n} files");
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let r = match args.first().map(String::as_str) {
        Some("web") => web(),
        Some("start") => tasks::start(&args[1..]),
        Some("build") => tasks::build(args.get(1).map_or("all", String::as_str)),
        Some("serve") => wasm("quick").and_then(|_| {
            let port = args.get(1).and_then(|p| p.parse().ok()).map_or_else(|| util::free_port(1560), Ok)?;
            println!("MyDraftCAD: {}  (Ctrl+C ends)", serve::start(port)?.url);
            loop {
                std::thread::park();
            }
        }),
        Some("solid") => solid::run(&args[1..]),
        Some("licences") => licences::run(),
        Some("samples") => samples::run(&args[1..]),
        Some("shots") => shots::run(&args[1..]),
        Some("video") => video::video(&args[1..]),
        Some("test") => test::run(&args[1..]),
        _ => {
            eprintln!("usage: cargo xtask <serve [port] | start [file] | solid [--fast] | web | build <win|mac|linux|web|all> | licences | samples [ids] | shots [scenes] | video [--lang ko|en] [--preview folder] | test [--only engine,cli,server,page,desktop] [--shots]>");
            std::process::exit(2);
        }
    };
    if let Err(e) = r {
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}
