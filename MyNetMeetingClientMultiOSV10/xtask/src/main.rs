//! `cargo xtask <command>`: MyNetMeetingClient's project tool.
//!
//!   icons                  assets/icon.svg → PNG/ICO/ICNS, the app's icons and the installer pictures
//!   web [--zip]            dist/: the page files the desktop app carries (and a zip of them)
//!   start [--fake-media]   the desktop app from the sources (debug build)
//!   serve                  the meeting server (../MyNetMeetingServerMultiOSV10) with these pages (https://localhost:47800/)
//!   build win|mac|linux|all  installers, copied to the project root
//!   android [--release]    the program for Android phones and tablets (.apk); ios: for iPhones and iPads (on a Mac)
//!   test [--only a,b] [--skip a,b] [--filter regex]   the tests
//!   shots                  the pictures of the documents (doc/images/ko, doc/images/en)

mod guard;
mod icons;
mod mobile;
mod tasks;
mod test;
mod util;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]).to_vec();
    let flag = |f: &str| rest.iter().any(|a| a == f);
    let result = match args.first().map(String::as_str) {
        Some("icons") => icons::icons(),
        Some("web") => tasks::web(flag("--zip")).map(|_| ()),
        Some("start") => tasks::start(flag("--fake-media")),
        Some("serve") => tasks::serve(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("android") => mobile::android(flag("--release")),
        Some("ios") => mobile::ios(),
        Some("test") => test::main(&rest),
        Some("shots") => tasks::shots(),
        _ => {
            eprintln!("{}", include_str!("main.rs").lines().take(11).skip(1).map(|l| l.trim_start_matches("//!")).collect::<Vec<_>>().join("\n"));
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("\x1b[31merror:\x1b[0m {e:#}");
        std::process::exit(1);
    }
}
