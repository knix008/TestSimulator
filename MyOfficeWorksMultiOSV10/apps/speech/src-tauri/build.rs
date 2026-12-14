use std::path::{Path, PathBuf};

/// A command's trimmed output (None when it cannot run or fails).
fn output(program: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(program).args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn main() {
    // Build information for the About window (as MyUMLMaker): commit, compiler, time, target, profile.
    let commit = output("git", &["rev-parse", "--short", "HEAD"]).unwrap_or_else(|| "unknown".into());
    let rustc = output(&std::env::var("RUSTC").unwrap_or_else(|_| "rustc".into()), &["--version"]).unwrap_or_default();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    println!("cargo:rustc-env=BUILD_COMMIT={commit}");
    println!("cargo:rustc-env=BUILD_RUSTC={rustc}");
    println!("cargo:rustc-env=BUILD_UNIX_TIME={now}");
    println!("cargo:rustc-env=BUILD_TARGET={}", std::env::var("TARGET").unwrap_or_default());
    println!("cargo:rustc-env=BUILD_PROFILE={}", std::env::var("PROFILE").unwrap_or_default());
    // The page asks for ./assets/icon.png and ./samples/index.json. Both folders live at the
    // project root, not under src/. Links named frontend-extra/assets and frontend-extra/samples
    // are walked with src/ and embedded at those same URLs.
    link_root_folder("assets", "app icons");
    link_root_folder("samples", "sample presentations (npm run samples)");
    tauri_build::build()
}

fn link_root_folder(name: &str, what: &str) {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let target = manifest
        .parent()
        .expect("src-tauri parent")
        .join(name);
    if !target.is_dir() {
        panic!(
            "the {what} are missing at {} — they belong at the project root, not under src/",
            target.display()
        );
    }

    let extra = manifest.join("frontend-extra");
    let link = extra.join(name);
    std::fs::create_dir_all(&extra).expect("create frontend-extra");
    remove_link_only(&link);

    // Node creates a Windows junction (no admin) or a directory symlink elsewhere.
    // cmd mklink quoting breaks when the path is handed over as one argument.
    let status = std::process::Command::new("node")
        .arg("-e")
        .arg("require('fs').symlinkSync(process.argv[1], process.argv[2], process.platform === 'win32' ? 'junction' : 'dir')")
        .arg(&target)
        .arg(&link)
        .status()
        .unwrap_or_else(|e| panic!("run node to link {name}: {e}"));
    if !status.success() {
        panic!("could not link {} to {}", link.display(), target.display());
    }

    println!("cargo:rerun-if-changed={}", target.display());
}

/// Remove a previous junction or symlink. Never walk into it: that would delete the real assets/ or samples/.
fn remove_link_only(path: &Path) {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(_) => return,
    };
    if meta.file_type().is_symlink() {
        // A Windows junction is a directory link: remove the link, not the folder it points at.
        #[cfg(windows)]
        let result = std::fs::remove_dir(path);
        #[cfg(unix)]
        let result = std::fs::remove_file(path);
        result.unwrap_or_else(|e| {
            panic!(
                "could not remove the old link at {} ({e}). It was left in place so the real folder is not deleted.",
                path.display()
            )
        });
        return;
    }
    if meta.is_dir() {
        std::fs::remove_dir(path).unwrap_or_else(|e| {
            panic!(
                "could not remove {} ({e}). Refusing to delete its contents.",
                path.display()
            )
        });
        return;
    }
    std::fs::remove_file(path).unwrap_or_else(|e| panic!("could not remove {} ({e})", path.display()));
}
