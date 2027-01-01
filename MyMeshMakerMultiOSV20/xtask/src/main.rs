//! MyMeshMaker's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]   the desktop app; the page is served from the sources
//!   cargo xtask serve [--dist] [--open] [--no-engine] [engine options]   the web version and its engine
//!   cargo xtask engine [--home …] [--port …] [--host …]   the engine alone
//!   cargo xtask web                         the web build → dist/
//!   cargo xtask build <win|mac|linux|web>   installers (or the web app as a zip) → the project folder
//!   cargo xtask test [--only …] [--skip …] [--all] [--filter text]   the tests, with a summary
//!   cargo xtask icons                       assets/*.svg → src-tauri/icons/
//!   cargo xtask samples <plain|make|thumbs|index>   the examples → samples/
//!   cargo xtask guide [print3d]             the user's guide's pictures → doc/images/
//!   cargo xtask vendor                      the page's libraries → vendor/
//!   cargo xtask catalog                     the engine's downloads, pinned → engine/mymeshmaker/catalog.json
//!   cargo xtask trellis                     the TRELLIS.2 program for Windows → engine/runtimes/trellis-win
//!   cargo xtask clean [--dry-run]           what builds and tests leave behind
mod catalog;
mod engine;
mod host;
mod modules;
mod pictures;
mod report;
mod runner;
mod serve;
mod site;
mod spinner;
mod tasks;
mod test;
mod trellis;
mod util;
mod vendor;
mod web;

const USAGE: &str = "usage: cargo xtask <start | serve [--dist] [--open] [--no-engine] | engine [--home …] [--port …] [--host …] | web | build <win|mac|linux|web> | test [--only …] [--skip …] [--all] [--filter text] | icons | samples <plain|make|thumbs|index> | guide [print3d] | vendor | catalog | trellis | clean [--dry-run]>";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]);
    let result = match args.first().map(String::as_str) {
        Some("start") => tasks::start(rest),
        Some("serve") => tasks::serve(rest),
        Some("engine") => engine::options(rest).and_then(|o| engine::run(&o)).map(|code| std::process::exit(code)),
        Some("web") => web::build(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or(tasks::host_os())),
        Some("test") => test::main(rest),
        Some("icons") => pictures::icons(),
        Some("samples") => tasks::samples(rest.first().map(String::as_str).unwrap_or("")),
        Some("guide") => tasks::guide(rest.first().map(String::as_str).unwrap_or("")),
        Some("vendor") => vendor::run(),
        Some("catalog") => catalog::run(),
        Some("trellis") => trellis::run(),
        Some("clean") => tasks::clean(rest.iter().any(|a| a == "--dry-run")),
        _ => {
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    };
    host::kill_all();
    if let Err(e) = result {
        eprintln!("error: {e:#}");
        std::process::exit(1);
    }
}
