//! `cargo xtask <command>`: MyVNCClient's project tool.
//!
//!   icons                  assets/icon.svg → PNG/ICO/ICNS, the app's icons and the installer pictures
//!   web [--zip]            dist/: the page files (the desktop app carries them; the zip is the web edition)
//!   start                  the desktop app from the sources (debug build)
//!   serve [--port N]       the web edition from the sources and a test server to connect to
//!   build win|mac|linux|web|all  installers (or the web edition's zip), copied to the project root
//!   test [--only a,b] [--skip a,b] [--filter text] [--quick]   the tests
//!   shots                  the pictures of the documents (doc/images/ko, doc/images/en)

mod icons;
mod tasks;
mod test;
mod util;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]).to_vec();
    let flag = |f: &str| rest.iter().any(|a| a == f);
    let value = |f: &str| rest.iter().position(|a| a == f).and_then(|i| rest.get(i + 1)).cloned();
    let result = match args.first().map(String::as_str) {
        Some("icons") => icons::icons(),
        Some("web") => tasks::web(flag("--zip")).map(|_| ()),
        Some("start") => tasks::start(),
        Some("serve") => tasks::serve(value("--port").and_then(|p| p.parse().ok()).unwrap_or(5810)),
        Some("build") => tasks::build(rest.first().map(String::as_str).unwrap_or("all")),
        Some("test") => test::main(&rest),
        Some("shots") => tasks::shots(),
        _ => {
            eprintln!("{}", include_str!("main.rs").lines().take(10).skip(1).map(|l| l.trim_start_matches("//!")).collect::<Vec<_>>().join("\n"));
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("\x1b[31merror:\x1b[0m {e:#}");
        std::process::exit(1);
    }
}
