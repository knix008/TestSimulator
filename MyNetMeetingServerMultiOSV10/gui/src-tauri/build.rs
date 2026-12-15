// The build's date and commit, shown in the About window.
use std::process::Command;

fn main() {
    let commit = Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    println!("cargo:rustc-env=BUILD_COMMIT={commit}");
    println!("cargo:rustc-env=BUILD_UNIX_TIME={now}");
    // The pages are built into the program: new pages in dist/ (cargo xtask web, run.cmd, build.cmd)
    // must rebuild it, or a run would show the pages of the last compile.
    println!("cargo:rerun-if-changed=../dist");
    // str0m's DTLS brings aws-lc, whose entropy functions are exported: the MSVC linker would make an
    // import library for each program (and say so on a full link, a build warning). Nothing links
    // against these programs: no import library.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/NOIMPLIB");
        println!("cargo:rustc-link-arg=/NOEXP");
    }
    tauri_build::build()
}
