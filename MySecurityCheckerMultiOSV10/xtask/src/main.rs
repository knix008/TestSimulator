//! MySecurityChecker's project tool, in Rust (no Node.js anywhere):
//!
//!   cargo xtask start [tauri dev options]  the desktop app; the page is served from the sources
//!                                          (a reload shows every edit), on a port nobody else uses
//!   cargo xtask serve [server options]     the web version, its page from the sources
//!   cargo xtask web                        the page of the desktop app → dist/
//!   cargo xtask build <win|mac|linux|web|all>  installers (release/ and the project folder)
//!   cargo xtask icons                      assets/icon.svg → every icon and installer picture
//!   cargo xtask licenses                   the libraries and their licenses → assets/licenses.json
//!   cargo xtask shots [scene …]            the user's guide pictures → doc/images/<ko|en>/*.png
//!   cargo xtask video [--lang ko|en] [--preview <folder>]  the tutorial video → the project folder (needs ffmpeg)
//!   cargo xtask clean [--all]              what builds and tests leave behind
//!   cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]  every test, with a summary
mod cdp;
mod licenses;
mod pictures;
mod report;
mod serve;
mod shots;
mod spinner;
mod tasks;
mod test;
mod util;
mod video;
mod web;
mod webserver;

const USAGE: &str = "usage: cargo xtask <start | serve | web | build <win|mac|linux|web|all> | icons | licenses | shots [scene …] | video | clean [--all] | test [--only …] [--skip …] [--filter …] [--part n/m]>";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]);
    let flag = |name: &str| rest.iter().any(|a| a == name);
    let result = match args.first().map(String::as_str) {
        Some("start") => tasks::start(rest),
        Some("serve") => tasks::serve_web(rest),
        Some("web") => web::build(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("icons") => pictures::icons(),
        Some("licenses") => licenses::write(),
        Some("shots") => shots::shots(rest),
        Some("video") => video::video(rest),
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
