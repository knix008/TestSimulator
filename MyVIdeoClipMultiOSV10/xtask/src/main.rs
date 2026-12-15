//! MyVideoClip's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]   the desktop app; the page is served from the sources
//!                                           (a reload shows every edit), on a port nobody else uses
//!   cargo xtask serve [--dist] [--open]     the web app in your browser (sources, or the built dist/)
//!   cargo xtask web [--with-video] [--desktop]   the web build → dist/ (--desktop: for the app, no sample media)
//!   cargo xtask build <win|mac|linux|web|all>   installers (release/ and the project folder)
//!   cargo xtask test [--only …] [--skip …] [--quick] [--installer] [--filter text]   every test, with a summary
//!   cargo xtask samples                     the sample projects → samples/
//!   cargo xtask docs                        the Markdown documents → docs/*.html
//!   cargo xtask icons                       assets/*.svg → every icon and installer picture
//!   cargo xtask tutorial <docs|video|check> the tutorial in the real app: pictures + documents, the video, a check
//!   cargo xtask clean [--all] [--dry-run]   what builds and tests leave behind
mod docs;
mod host;
mod pictures;
mod report;
mod runner;
mod serve;
mod spinner;
mod tasks;
mod test;
mod util;
mod web;

const USAGE: &str = "usage: cargo xtask <start | serve [--dist] [--open] | web [--with-video] [--desktop] | build <win|mac|linux|web|all> | test [--only …] [--skip …] [--quick] [--installer] [--filter text] | samples | docs | icons | tutorial <docs|video|check> | clean [--all] [--dry-run]>";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]);
    let flag = |name: &str| rest.iter().any(|a| a == name);
    let result = match args.first().map(String::as_str) {
        Some("start") => tasks::start(rest),
        Some("serve") => tasks::serve_web(flag("--dist"), flag("--open")),
        Some("web") => web::build(flag("--with-video"), flag("--desktop")),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("test") => test::main(rest),
        Some("samples") => tasks::samples(),
        Some("docs") => docs::build().map(|_| ()),
        Some("icons") => pictures::icons(),
        Some("tutorial") => tasks::tutorial(rest.first().map(String::as_str).unwrap_or("docs")),
        Some("clean") => tasks::clean(flag("--all"), flag("--dry-run")),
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
