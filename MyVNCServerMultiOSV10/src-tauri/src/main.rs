#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The same program is also the service and its agent in the signed-in session (service mode).
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = myvnc_core::service::handle(&args) {
        std::process::exit(code);
    }
    myvncserver_app::run()
}
