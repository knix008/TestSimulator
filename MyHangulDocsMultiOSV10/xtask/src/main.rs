//! MyHangulDocs's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]  the desktop app; the page is served from the sources
//!                                          (a reload shows every edit), on a port nobody else uses
//!   cargo xtask serve [--dist] [--open]    the web app in your browser (sources, or the built dist/);
//!                                          --open opens the browser on it
//!   cargo xtask wasm [--force] [--quick]   the engine for the page → public/hangulcore.wasm
//!   cargo xtask web                        the web build → dist/
//!   cargo xtask build [win|mac|linux|web]  the installer for this system (release/ and the project folder)
//!   cargo xtask icons                      assets/icon.svg + assets/document.svg → every icon and installer picture
//!   cargo xtask samples                    the examples of the start page → samples/*.hwp, *.hwpx
//!   cargo xtask thumbs                     their pictures → assets/thumbs/*.png
//!   cargo xtask shots                      the pictures of the guide and the tutorial → doc/images/<ko|en>/*.png
//!   cargo xtask clean [--all]              what builds and tests leave behind
//!   cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]  every test, with a summary
mod cdp;
mod pictures;
mod report;
mod serve;
mod shots;
mod spinner;
mod tasks;
mod term;
mod test;
mod util;
mod web;

const USAGE: &str = "usage: cargo xtask <start | serve [--dist] [--open] | wasm [--force] [--quick] | web | build [win|mac|linux|web] | icons | samples | thumbs | shots | clean [--all] | test [--only …] [--skip …] [--filter …]>";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]);
    let flag = |name: &str| rest.iter().any(|a| a == name);
    let result = match args.first().map(String::as_str) {
        Some("start") => tasks::start(rest),
        Some("serve") => tasks::serve_web(flag("--dist"), flag("--open")),
        Some("wasm") => web::wasm(flag("--force"), flag("--quick")),
        Some("web") => web::build(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or(tasks::host())),
        Some("icons") => pictures::icons(),
        Some("shots") => shots::shots(),
        Some("samples") => shots::samples(),
        Some("thumbs") => shots::thumbs(),
        Some("clean") => tasks::clean(flag("--all")),
        Some("test") => test::main(rest),
        _ => {
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("error: {e:#}");
        std::process::exit(1);
    }
}
