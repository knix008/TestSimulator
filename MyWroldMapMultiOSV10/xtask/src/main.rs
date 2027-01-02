//! The project tool, in Rust (no Node.js):
//!   cargo xtask serve [port]   the web version from the sources
//!   cargo xtask start [file]   the desktop program with its page from the sources
//!   cargo xtask web            the web version as files → dist/
//!   cargo xtask build <win|mac|linux|web|all>   what users get → the project folder and release/
//!   cargo xtask pictures [ids] the pictures of the places → assets/
//!   cargo xtask atlas [folder] the atlas inside the engine, from Natural Earth
//!   cargo xtask shots [scenes] the pictures of the guide and the tutorial → doc/images/{ko,en}/
//!   cargo xtask test [--only engine,server,page,desktop,live] [--shots]   every test (live: the real map services)
#![allow(dead_code)]
mod cdp;
mod desktop;
mod pictures;
mod serve;
mod shots;
mod tasks;
mod test;
mod util;
use anyhow::{bail, Result};

/// The engine as WebAssembly → public/engine.wasm, where the page looks for it.
pub fn wasm(profile: &str) -> Result<()> {
    let root = util::root();
    let target = root.join("target").join("wasm-build");
    let out = util::command("cargo").args(["build", "--quiet", "--profile", profile, "-p", "worldwasm", "--target", "wasm32-unknown-unknown", "--target-dir"]).arg(&target).current_dir(&root).status()?;
    if !out.success() {
        bail!("the engine does not build");
    }
    std::fs::create_dir_all(root.join("public"))?;
    std::fs::copy(target.join(format!("wasm32-unknown-unknown/{profile}/worldwasm.wasm")), root.join("public/engine.wasm"))?;
    Ok(())
}

pub fn web() -> Result<()> {
    wasm("release")?;
    let (root, dist) = (util::root(), util::root().join("dist"));
    if dist.exists() {
        std::fs::remove_dir_all(&dist)?;
    }
    std::fs::create_dir_all(&dist)?;
    for page in ["index.html", "print.html", "guide.html"] {
        std::fs::copy(root.join(page), dist.join(page))?;
    }
    let mut n = 3;
    for dir in ["src", "assets", "doc"] {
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
            let port = args.get(1).and_then(|p| p.parse().ok()).map_or_else(|| util::free_port(1590), Ok)?;
            println!("MyWorldMap: {}  (Ctrl+C ends)", serve::start(port)?.url);
            loop {
                std::thread::park();
            }
        }),
        Some("atlas") => tasks::atlas(args.get(1)),
        Some("pictures") => pictures::run(&args[1..]),
        Some("shots") => shots::run(&args[1..]),
        Some("test") => test::run(&args[1..]),
        _ => {
            eprintln!("usage: cargo xtask <serve [port] | start [file] | web | build <win|mac|linux|web|all> | atlas [folder] | pictures [ids] | shots [scenes] | test [--only engine,server,page,desktop,live] [--shots]>");
            std::process::exit(2);
        }
    };
    if let Err(e) = r {
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}
