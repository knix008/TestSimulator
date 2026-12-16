//! `cargo xtask <command>`: MyNetMeetingServer's project tool.
//!
//!   icons                  gui/assets/icon.svg → PNG/ICO/ICNS, the app's icons and the installer pictures
//!   web                    gui/dist/: the GUI's pages the desktop app carries
//!   start                  the server with its window, from the sources (debug build)
//!   serve [args]           the headless server from the sources (args: see mymeetserver --help)
//!   build win|mac|linux|all  the installer and the headless server, copied to the project root
//!   test [--only a,b] [--skip a,b] [--filter text] [--quick]   the tests
//!   shots                  the pictures of the documents (gui/doc/images/ko, gui/doc/images/en)

mod guard;
mod icons;
mod tasks;
mod test;
mod util;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = args.get(1..).unwrap_or(&[]).to_vec();
    let result = match args.first().map(String::as_str) {
        Some("icons") => icons::icons(),
        Some("web") => tasks::web().map(|_| ()),
        Some("start") => tasks::start(),
        Some("serve") => tasks::serve(&rest),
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
