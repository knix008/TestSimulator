// Build information shown in Settings → About: when it was built, from which commit, debug or release, for which target.
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn git(args: &[&str]) -> Option<String> {
    let out = Command::new("git").args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn main() {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    println!("cargo:rustc-env=MYFACETALK_BUILD_TIME={secs}");

    // The commit, with "+" when this app's folder has changes that are not committed yet.
    let commit = git(&["rev-parse", "--short=9", "HEAD"]).unwrap_or_default();
    let app_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dirty = git(&["-C", &app_dir.to_string_lossy(), "status", "--porcelain", "--", "."]).is_some_and(|s| !s.is_empty());
    println!("cargo:rustc-env=MYFACETALK_BUILD_COMMIT={commit}{}", if dirty && !commit.is_empty() { "+" } else { "" });
    println!("cargo:rustc-env=MYFACETALK_BUILD_PROFILE={}", std::env::var("PROFILE").unwrap_or_default());
    println!("cargo:rustc-env=MYFACETALK_BUILD_TARGET={}", std::env::var("TARGET").unwrap_or_default());

    // Built again (new time and commit) when the app's sources change or a commit is made.
    for dir in ["src", "../../src", "../../src-tauri/src", "../../index.html", "../../package.json"] {
        println!("cargo:rerun-if-changed={dir}");
    }
    if let Some(head) = git(&["rev-parse", "--git-path", "HEAD"]) {
        println!("cargo:rerun-if-changed={head}");
    }
    if let Some(log) = git(&["rev-parse", "--git-path", "logs/HEAD"]) {
        println!("cargo:rerun-if-changed={log}");
    }
}
