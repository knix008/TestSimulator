//! A server for development and the tests: `cargo run -p myx-native --example serve -- <display> [--activate]`.
//! The product is the desktop app; this only starts the same engine without its window.
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let display = args.first().and_then(|a| a.parse().ok()).unwrap_or(20);
    let opt = myx_native::Options { activate: args.iter().any(|a| a == "--activate"), clipboard: false, ime: true, full: false, full_label: "Full screen" };
    let log = std::sync::Arc::new(|l: myx_core::Log| println!("{l:?}"));
    let h = myx_core::start(myx_core::Config { display, ..Default::default() }, log, |h| myx_native::host(h, opt)).expect("start");
    // Runs until its input is closed.
    let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
    h.stop();
}
