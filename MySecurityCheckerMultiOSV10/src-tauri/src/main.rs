#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = seccore::record::helper(&args) {
        std::process::exit(code);
    }
    mysecuritychecker_lib::run()
}
