//! Gives the program file its icon on Windows.
fn main() {
    const ICON: &str = "../src-tauri/icons/icon.ico";
    println!("cargo:rerun-if-changed={ICON}");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        if let Err(e) = tauri_winres::WindowsResource::new().set_icon(ICON).compile() { println!("cargo:warning=no icon: {e}") }
    }
}
