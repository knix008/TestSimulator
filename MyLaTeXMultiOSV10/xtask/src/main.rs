//! MyLaTeX's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]  the desktop app; the page is served from the sources
//!                                          (a reload shows every edit), on a port nobody else uses
//!   cargo xtask serve [--dist] [--open]    the server for yourself (no accounts) on the sources, or on dist/;
//!                                          --open opens the browser on it
//!   cargo xtask wasm [--force] [--quick]   the engine for the page → public/latexcore.wasm
//!   cargo xtask web                        the page → dist/
//!   cargo xtask build [win|mac|linux|web]  the installer for this system (release/ and the project folder)
//!   cargo xtask icons                      assets/icon.svg + assets/document.svg → every icon and installer picture
//!   cargo xtask kit [--anew]               the typesetting engine and its files → src-tauri/bin/
//!   cargo xtask samples [names]            typesets the samples of the start page and says what is wrong
//!   cargo xtask thumbs [names]             the same, with their pictures → assets/thumbs/*.png
//!   cargo xtask guides                     the guide and the tutorial, typeset with their pictures → doc/*.pdf
//!   cargo xtask shots                      the pictures of the guide and the tutorial → doc/images/<ko|en>/*.png
//!   cargo xtask clean [--all]              what builds and tests leave behind
//!   cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]  every test, with a summary
mod cdp;
mod kit;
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

const USAGE: &str = "usage: cargo xtask <start | serve [--dist] [--open] | wasm [--force] [--quick] | web | build [win|mac|linux|web] | icons | kit [--anew] | samples | thumbs | shots | guides | clean [--all] | test [--only …] [--skip …] [--filter …]>";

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
        Some("kit") => kit::ready(flag("--anew")),
        Some("icons") => pictures::icons(),
        Some("shots") => shots::shots(),
        Some("guides") => kit::guides(),
        Some("samples") => kit::check(rest, false),
        Some("thumbs") => kit::check(rest, true),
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
