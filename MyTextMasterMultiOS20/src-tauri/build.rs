// Build information shown in the About window (name, version, build date,
// commit, target, profile and compiler).
use std::process::Command;

fn output(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn main() {
    let commit = output("git", &["rev-parse", "--short", "HEAD"]).unwrap_or_else(|| "unknown".into());
    let rustc = output(&std::env::var("RUSTC").unwrap_or_else(|_| "rustc".into()), &["--version"]).unwrap_or_default();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    println!("cargo:rustc-env=BUILD_COMMIT={commit}");
    println!("cargo:rustc-env=BUILD_RUSTC={rustc}");
    println!("cargo:rustc-env=BUILD_UNIX_TIME={now}");
    println!("cargo:rustc-env=BUILD_TARGET={}", std::env::var("TARGET").unwrap_or_default());
    println!("cargo:rustc-env=BUILD_PROFILE={}", std::env::var("PROFILE").unwrap_or_default());
    build_hunspell();
    tauri_build::build()
}

/// The spell checker (src/spell.rs): Hunspell's own C++ library, compiled from vendor/hunspell into
/// a static library. Only its C API is used, declared by hand, so no libclang / bindgen is needed.
fn build_hunspell() {
    const FILES: [&str; 10] = ["affentry", "affixmgr", "csutil", "filemgr", "hashmgr", "hunspell", "hunzip", "phonet", "replist", "suggestmgr"];
    let mut build = cc::Build::new();
    for file in FILES {
        build.file(format!("vendor/hunspell/{file}.cxx"));
    }
    build.cpp(true).define("HUNSPELL_STATIC", None).define("BUILDING_LIBHUNSPELL", None).warnings(false);
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        build.flag("/EHsc").flag("/utf-8");
    } else {
        build.flag_if_supported("-std=c++11");
    }
    build.compile("hunspell");
    println!("cargo:rerun-if-changed=vendor/hunspell");
}
