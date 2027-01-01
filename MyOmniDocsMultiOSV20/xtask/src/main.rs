//! MyOmniDocs's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]  the desktop app; the page is served from the sources
//!                                          (a reload shows every edit), on a port nobody else uses
//!   cargo xtask serve [--dist] [--open]    the web app in your browser (sources, or the built dist/);
//!                                          --open opens the browser on it
//!   cargo xtask wasm [--force]             the Rust core for the page → public/docscore.wasm
//!   cargo xtask web                        the web build → dist/
//!   cargo xtask build <win|mac|linux|web|all>  installers (release/ and the project folder)
//!   cargo xtask icons                      assets/icon.svg + assets/odocx.svg → every icon and installer picture
//!   cargo xtask shots                      the user's guide pictures → doc/images/<ko|en>/*.png
//!   cargo xtask thumbs                     the start page's template pictures → public/templates/<ko|en>/*.png
//!   cargo xtask kit [--anew]               the typesetting engine and its files → src-tauri/bin/
//!   cargo xtask latex [names]              typesets the LaTeX examples (public/latex)
//!   cargo xtask latex-thumbs [names]       their pictures → public/latex/thumbs/*.png
//!   cargo xtask clean [--all]              what builds and tests leave behind
//!   cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]  every test, with a summary
mod cdp;
mod english;
mod fake;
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

const USAGE: &str = "usage: cargo xtask <start | serve [--dist] [--open] | wasm [--force] | web | build <win|mac|linux|web|all> | icons | shots | thumbs | kit [--anew] | latex [names] | latex-thumbs [names] | clean [--all] | test [--only …] [--skip …] [--filter …]>";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]);
    let flag = |name: &str| rest.iter().any(|a| a == name);
    let result = match args.first().map(String::as_str) {
        Some("start") => tasks::start(rest),
        Some("serve") => tasks::serve_web(flag("--dist"), flag("--open")),
        Some("wasm") => web::wasm(flag("--force")),
        Some("web") => web::build(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("icons") => pictures::icons(),
        Some("shots") => shots::shots(),
        Some("thumbs") => shots::thumbs(),
        Some("kit") => kit::ready(flag("--anew")),
        Some("latex") => kit::check(rest, false),
        Some("latex-thumbs") => kit::check(rest, true),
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
