//! `cargo xtask <command>`: MyXWindows's project tool.
//!
//!   icons                  assets/icon.svg → PNG/ICO/ICNS, the app's icons and the installer pictures
//!   web                    dist/: the page files the app carries
//!   start                  the app from the sources (debug build)
//!   build win|mac|linux    the installer for this system, copied to the project root
//!   test [--only a,b] [--skip a,b] [--filter text]   the tests
//!   shots                  the pictures of the documents (doc/images/ko, doc/images/en)

mod icons;
mod tasks;
mod test;
mod util;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]).to_vec();
    let result = match args.first().map(String::as_str) {
        Some("icons") => icons::icons(),
        Some("web") => tasks::web(),
        Some("start") => tasks::start(),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("test") => test::main(&rest),
        Some("shots") => tasks::shots(),
        _ => {
            eprintln!("{}", include_str!("main.rs").lines().take(8).skip(1).map(|l| l.trim_start_matches("//!")).collect::<Vec<_>>().join("\n"));
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("\x1b[31merror:\x1b[0m {e:#}");
        std::process::exit(1);
    }
}
