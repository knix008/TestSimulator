//! `cargo xtask android` and `cargo xtask ios`: the program for phones and tablets.
//!
//! Tauri makes the Android Studio or Xcode project (src-tauri/gen/…) and builds it; the tools for that
//! (the Android SDK and NDK with a JDK, or Xcode) are not part of this project. When one is missing the
//! command says which and how to get it, and changes nothing: their licences are the user's to accept.

use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::Command;

/// What a meeting needs on Android (Tauri's own manifest only has INTERNET).
const PERMISSIONS: &[&str] =
    &["CAMERA", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "ACCESS_NETWORK_STATE", "ACCESS_WIFI_STATE", "BLUETOOTH_CONNECT"];

fn works(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    out.status.success().then(|| format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
}

/// The Android SDK: ANDROID_HOME, or where Android Studio puts it.
fn android_sdk() -> Option<PathBuf> {
    let named = ["ANDROID_HOME", "ANDROID_SDK_ROOT"].iter().filter_map(std::env::var_os).map(PathBuf::from);
    let home = std::env::var_os(if cfg!(windows) { "LOCALAPPDATA" } else { "HOME" }).map(PathBuf::from);
    let usual = home.map(|h| h.join(if cfg!(windows) { "Android/Sdk" } else if cfg!(target_os = "macos") { "Library/Android/sdk" } else { "Android/Sdk" }));
    named.chain(usual).find(|p| p.join("platforms").is_dir())
}

/// The newest NDK: NDK_HOME, or the one in the SDK.
fn android_ndk(sdk: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("NDK_HOME").map(PathBuf::from).filter(|p| p.is_dir()) {
        return Some(p);
    }
    let mut all: Vec<PathBuf> = std::fs::read_dir(sdk?.join("ndk")).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    all.sort();
    all.pop()
}

fn java_home() -> Option<PathBuf> {
    let named = std::env::var_os("JAVA_HOME").map(PathBuf::from);
    let studio: &[&str] = if cfg!(windows) {
        &[r"C:\Program Files\Android\Android Studio\jbr"]
    } else if cfg!(target_os = "macos") {
        &["/Applications/Android Studio.app/Contents/jbr/Contents/Home"]
    } else {
        &["/opt/android-studio/jbr", "/usr/lib/jvm/java-17-openjdk-amd64", "/usr/lib/jvm/java-21-openjdk-amd64"]
    };
    named.into_iter().chain(studio.iter().map(PathBuf::from)).find(|p| p.join("bin").join(if cfg!(windows) { "javac.exe" } else { "javac" }).exists())
}

fn rust_targets(wanted: &[&str]) -> Result<()> {
    let have = works("rustup", &["target", "list", "--installed"]).unwrap_or_default();
    let missing: Vec<&str> = wanted.iter().copied().filter(|t| !have.lines().any(|l| l == *t)).collect();
    if !missing.is_empty() {
        println!("[mobile] adding the Rust targets {}", missing.join(", "));
        util::run(util::command("rustup").args(["target", "add"]).args(&missing))?;
    }
    Ok(())
}

/// Says what is missing, each with how to get it; Ok when nothing is.
fn need(system: &str, missing: &[(&str, &str)]) -> Result<()> {
    if missing.is_empty() {
        return Ok(());
    }
    let list = missing.iter().map(|(what, how)| format!("  - {what}\n      {how}")).collect::<Vec<_>>().join("\n");
    bail!("the {system} program cannot be built here yet. Missing:\n{list}\nInstall these, then run the command again.")
}

/// Adds what the manifest of a fresh project lacks; the same text again when nothing does.
fn with_permissions(manifest: &str) -> String {
    let lines: String = PERMISSIONS
        .iter()
        .filter(|p| !manifest.contains(&format!("android.permission.{p}\"")))
        .map(|p| format!("    <uses-permission android:name=\"android.permission.{p}\" />\n"))
        .collect();
    let features = if manifest.contains("android.hardware.camera\"") {
        ""
    } else {
        // A tablet without a camera can still join.
        "    <uses-feature android:name=\"android.hardware.camera\" android:required=\"false\" />\n    <uses-feature android:name=\"android.hardware.microphone\" android:required=\"false\" />\n"
    };
    match manifest.find("<application") {
        Some(at) => {
            let start = manifest[..at].rfind('\n').map_or(at, |i| i + 1);
            format!("{}{lines}{features}{}", &manifest[..start], &manifest[start..])
        }
        None => manifest.to_string(),
    }
}

fn find_files(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            find_files(&p, ext, out);
        } else if p.extension().is_some_and(|x| x == ext) {
            out.push(p);
        }
    }
}

/// The newest file of a kind under `dir`, copied to the project's root as `name`.
fn bring(dir: &Path, ext: &str, name: &str) -> Result<()> {
    let mut found = Vec::new();
    find_files(dir, ext, &mut found);
    found.sort_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());
    let newest = found.pop().with_context(|| format!("no .{ext} file under {}", dir.display()))?;
    let to = root().join(name);
    std::fs::copy(&newest, &to)?;
    println!("[build] {name}  ({:.1} MB)", std::fs::metadata(&to)?.len() as f64 / 1_048_576.0);
    Ok(())
}

/// An .apk in the project's root. Without `release` it is signed with the debug key, ready to be put on a
/// phone; with it, the key of the project's own signing settings is used (for a shop).
pub fn android(release: bool) -> Result<()> {
    let (sdk, java) = (android_sdk(), java_home());
    let ndk = android_ndk(sdk.as_deref());
    let mut missing = Vec::new();
    if sdk.is_none() {
        missing.push(("the Android SDK (platform, build tools, command-line tools)", "Android Studio → More Actions → SDK Manager; then set ANDROID_HOME if it is in an unusual place"));
    }
    if ndk.is_none() {
        missing.push(("the Android NDK", "Android Studio → SDK Manager → SDK Tools → NDK (Side by side); or set NDK_HOME"));
    }
    if java.is_none() {
        missing.push(("a JDK (17 or newer)", "it comes with Android Studio; or set JAVA_HOME to one"));
    }
    if works("cargo", &["tauri", "--version"]).is_none() {
        missing.push(("the Tauri command", "cargo install tauri-cli"));
    }
    need("Android", &missing)?;
    rust_targets(&["aarch64-linux-android", "armv7-linux-androideabi", "x86_64-linux-android"])?;
    let app = root().join("src-tauri");
    let project = app.join("gen").join("android");
    let tauri = |args: &[&str]| {
        let mut c = util::command("cargo");
        c.args(["tauri", "android"]).args(args).current_dir(&app);
        c.env("ANDROID_HOME", sdk.as_ref().unwrap()).env("NDK_HOME", ndk.as_ref().unwrap()).env("JAVA_HOME", java.as_ref().unwrap());
        util::run(&mut c)
    };
    if !project.is_dir() {
        tauri(&["init", "--ci"])?;
    }
    let manifest = project.join("app/src/main/AndroidManifest.xml");
    let text = std::fs::read_to_string(&manifest).with_context(|| format!("reading {}", manifest.display()))?;
    std::fs::write(&manifest, with_permissions(&text))?;
    if release { tauri(&["build", "--apk"])? } else { tauri(&["build", "--apk", "--debug"])? }
    bring(&project.join("app/build/outputs/apk"), "apk", &format!("MyNetMeetingClient_{}_android.apk", util::version()))
}

/// An .ipa in the project's root (on a Mac, with the developer team set in Xcode or APPLE_DEVELOPMENT_TEAM).
pub fn ios() -> Result<()> {
    if !cfg!(target_os = "macos") {
        bail!("the iPhone and iPad program is built on a Mac with Xcode (Apple's tools run nowhere else)");
    }
    let mut missing = Vec::new();
    if works("xcodebuild", &["-version"]).is_none() {
        missing.push(("Xcode", "from the App Store; open it once so that it installs its parts"));
    }
    if works("pod", &["--version"]).is_none() {
        missing.push(("CocoaPods", "brew install cocoapods"));
    }
    if works("cargo", &["tauri", "--version"]).is_none() {
        missing.push(("the Tauri command", "cargo install tauri-cli"));
    }
    need("iOS", &missing)?;
    rust_targets(&["aarch64-apple-ios", "aarch64-apple-ios-sim"])?;
    let app = root().join("src-tauri");
    let project = app.join("gen").join("apple");
    if !project.is_dir() {
        util::run(util::command("cargo").args(["tauri", "ios", "init", "--ci"]).current_dir(&app))?;
    }
    util::run(util::command("cargo").args(["tauri", "ios", "build"]).current_dir(&app))?;
    bring(&project.join("build"), "ipa", &format!("MyNetMeetingClient_{}_ios.ipa", util::version()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRESH: &str = "<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\">\n    <uses-permission android:name=\"android.permission.INTERNET\" />\n\n    <application\n        android:label=\"x\">\n    </application>\n</manifest>\n";

    #[test]
    fn the_manifest_gets_each_permission_once() {
        let once = with_permissions(FRESH);
        for p in PERMISSIONS {
            assert_eq!(once.matches(&format!("android.permission.{p}\"")).count(), 1, "{p}");
        }
        assert!(once.find("RECORD_AUDIO").unwrap() < once.find("<application").unwrap());
        assert!(once.contains("android:required=\"false\""));
        assert_eq!(with_permissions(&once), once);
    }

    #[test]
    fn what_is_missing_is_said_with_how_to_get_it() {
        assert!(need("Android", &[]).is_ok());
        let text = need("Android", &[("the NDK", "SDK Manager")]).unwrap_err().to_string();
        assert!(text.contains("the NDK") && text.contains("SDK Manager"), "{text}");
    }
}
