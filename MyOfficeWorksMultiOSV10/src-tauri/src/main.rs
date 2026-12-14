#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! MyOfficeWorks: one executable for the start screen and the three programs.
//!
//! Without a program named (MYOFFICEWORKS_MODULE) or a document on the command line, the start screen
//! runs (launcher.rs). Otherwise the program for it runs in this process, exactly as it runs on its
//! own: its pages, windows, commands and settings are its own.
mod launcher;

use officeworks_suite::Module;

/// Tests only: the folder for the programs' WebView2 profiles (scripts/lib/desktop.mjs sets it).
const ENV_PROFILE_ROOT: &str = "MYOFFICEWORKS_PROFILE_ROOT";

fn main() {
    // What the start screen handed over (window place, "new" / "open"), taken out of the environment
    // before anything else runs.
    let _ = officeworks_suite::startup();
    // The language chosen in the installer, once (whichever program starts first after installing).
    let _ = officeworks_suite::take_install_language();
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    let module = officeworks_suite::choose(&args);
    // A program that starts itself again (restart) stays the same program.
    if let Some(module) = module {
        std::env::set_var(officeworks_suite::ENV_MODULE, module.id());
    }
    // Tests: every program's WebView2 profile in a folder of the test's own (never the user's).
    // Each program has a profile of its own, as when installed (its identifier's folder).
    if let Some(root) = std::env::var_os(ENV_PROFILE_ROOT).filter(|root| !root.is_empty()) {
        let name = module.map(|module| module.id()).unwrap_or("home");
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", std::path::PathBuf::from(root).join(name));
    }
    match module {
        Some(Module::Docs) => mydocs_lib::run(),
        Some(Module::Speech) => myspeechmaster_lib::run(),
        Some(Module::Chart) => mychartmaster_lib::run(),
        Some(Module::Diagram) => mydiagram_lib::run(),
        None => launcher::run(),
    }
}
