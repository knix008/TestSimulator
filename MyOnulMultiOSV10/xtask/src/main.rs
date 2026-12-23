//! MyOnul's project tool, in Rust. Building and installing needs nothing else.
//!
//!   cargo xtask start                   the desktop program from the sources
//!   cargo xtask web                     the web server from the sources, opened in the browser
//!   cargo xtask build <win|linux|mac>   the installer, copied to the project folder
//!   cargo xtask build web               myonul-web, one file, copied to the project folder
//!   cargo xtask build all               the installer of this system and myonul-web
//!   cargo xtask icons                   draw assets/icon.png, .ico and .icns again
//!   cargo xtask check-sites [en]        ask every site for every area
//!   cargo xtask test [logic,gui,rust,desktop]  every test, or some of the parts
//!   cargo xtask stage                   copy the pages into web-dist/ (the builds do this)
//!
//! clean.cmd and clean.sh remove what builds leave behind; this tool cannot delete itself.

mod icons;

use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;

type Result<T = ()> = std::result::Result<T, String>;

const USAGE: &str = "usage: cargo xtask <start | web | build <win|linux|mac|web|all> | icons | check-sites [en] | test [logic,gui,rust,desktop] | stage>";
const INSTALLERS: [&str; 5] = [".exe", ".msi", ".dmg", ".AppImage", ".deb"];

/// The project folder: the one above xtask/.
pub fn root() -> PathBuf {
  Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("xtask is inside the project").to_path_buf()
}

fn said<T, E: std::fmt::Display>(what: &str, answer: std::result::Result<T, E>) -> Result<T> {
  answer.map_err(|error| format!("{what}: {error}"))
}

fn run(program: &str, args: &[&str]) -> Result {
  let status = said(program, Command::new(program).args(args).current_dir(root()).status())?;
  if status.success() { Ok(()) } else { Err(format!("{program} {} failed", args.join(" "))) }
}

fn copy_folder(from: &Path, to: &Path) -> Result {
  said("create", fs::create_dir_all(to))?;
  for entry in said("read", fs::read_dir(from))?.flatten() {
    let target = to.join(entry.file_name());
    if entry.path().is_dir() {
      copy_folder(&entry.path(), &target)?;
    } else {
      said("copy", fs::copy(entry.path(), target))?;
    }
  }
  Ok(())
}

/// The pages as the programs carry them: src/ as it is and the one picture it shows, in
/// folders placed so that "../assets/icon.png" still leads there.
fn stage() -> Result {
  let out = root().join("web-dist");
  if out.exists() {
    said("clear web-dist", fs::remove_dir_all(&out))?;
  }
  copy_folder(&root().join("src"), &out.join("src"))?;
  said("create", fs::create_dir_all(out.join("assets")))?;
  said("copy the icon", fs::copy(root().join("assets/icon.png"), out.join("assets/icon.png")))?;
  Ok(())
}

/// The Tauri command line is a cargo program too; it is installed the first time.
fn need_tauri() -> Result {
  let there = Command::new("cargo").args(["tauri", "--version"]).output().is_ok_and(|answer| answer.status.success());
  if there {
    return Ok(());
  }
  println!("The Tauri command line is not installed. Installing it now; this happens once.");
  run("cargo", &["install", "tauri-cli", "--version", "^2", "--locked"])
}

/// A port nobody uses, on either loopback address.
fn free_port(from: u16) -> u16 {
  (from..from + 200).find(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok() && TcpListener::bind(("::1", *port)).is_ok()).unwrap_or(from)
}

fn start(options: &[String]) -> Result {
  need_tauri()?;
  let port = free_port(1490).to_string();
  let mut args = vec!["tauri", "dev", "--port", &port];
  args.extend(options.iter().map(String::as_str));
  run("cargo", &args)
}

fn installer_kind(name: &str) -> bool {
  name.starts_with("MyOnul_") && INSTALLERS.iter().any(|ending| name.ends_with(ending))
}

fn find_installers(folder: &Path, found: &mut Vec<PathBuf>) {
  for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
    let path = entry.path();
    if path.is_dir() {
      find_installers(&path, found);
    } else if installer_kind(&entry.file_name().to_string_lossy()) {
      found.push(path);
    }
  }
}

fn build_installer(bundles: &str) -> Result {
  need_tauri()?;
  let bundle = root().join("src-tauri/target/release/bundle");
  let mut old = Vec::new();
  find_installers(&bundle, &mut old);
  for file in old {
    said("remove an old installer", fs::remove_file(file))?;
  }
  run("cargo", &["tauri", "build", "--bundles", bundles])?;
  let mut made = Vec::new();
  find_installers(&bundle, &mut made);
  if made.is_empty() {
    return Err(format!("no installer under {}", bundle.display()));
  }
  // The project folder holds only what this build made.
  for entry in said("read", fs::read_dir(root()))?.flatten() {
    if installer_kind(&entry.file_name().to_string_lossy()) {
      said("remove an old installer", fs::remove_file(entry.path()))?;
    }
  }
  for file in made {
    let copy = root().join(file.file_name().unwrap_or_default());
    said("copy the installer", fs::copy(&file, &copy))?;
    println!("{}", copy.display());
  }
  Ok(())
}

fn build_web() -> Result {
  stage()?;
  run("cargo", &["build", "--release", "-p", "onul-web", "--manifest-path", "src-tauri/Cargo.toml"])?;
  let name = format!("myonul-web{}", std::env::consts::EXE_SUFFIX);
  let copy = root().join(&name);
  said("copy the web server", fs::copy(root().join("src-tauri/target/release").join(&name), &copy))?;
  println!("{}", copy.display());
  Ok(())
}

fn build(what: &str) -> Result {
  match what {
    "win" => build_installer("nsis"),
    "linux" => build_installer("deb,appimage"),
    "mac" => build_installer("dmg"),
    "web" => build_web(),
    "all" => {
      build(if cfg!(windows) { "win" } else if cfg!(target_os = "macos") { "mac" } else { "linux" })?;
      build("web")
    }
    _ => Err(USAGE.into()),
  }
}

fn web() -> Result {
  stage()?;
  let port = free_port(7979).to_string();
  run("cargo", &["run", "-p", "onul-web", "--manifest-path", "src-tauri/Cargo.toml", "--", "--dir", "web-dist", "--port", &port, "--open"])
}

/// The Rust tests need nothing more; the tests of the pages and of the running program are
/// written for Node.js, which only this command uses.
fn test(parts: &str) -> Result {
  let folder = root().join("test");
  let node = Command::new("node").arg("--version").output().is_ok_and(|answer| answer.status.success());
  if !node {
    run("cargo", &["test", "--manifest-path", "src-tauri/Cargo.toml", "--target-dir", "src-tauri/target-test", "--workspace"])?;
    return Err("The Rust tests passed. The tests of the pages and the program did not run: they need Node.js (https://nodejs.org).".into());
  }
  if !folder.join("node_modules").exists() {
    println!("Installing what the page tests need (jsdom); this happens once.");
    let npm = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let done = said("npm", Command::new(npm).args(["ci", "--no-audit", "--no-fund"]).current_dir(&folder).status())?;
    if !done.success() {
      return Err("npm ci failed in test/".into());
    }
  }
  let status = said("node", Command::new("node").arg("run-all.js").env("TEST_ONLY", parts).current_dir(&folder).status())?;
  if status.success() { Ok(()) } else { Err("Some tests failed.".into()) }
}

fn main() {
  let args: Vec<String> = std::env::args().skip(1).collect();
  let rest = args.get(1..).unwrap_or(&[]);
  let result = match args.first().map(String::as_str) {
    Some("start") => start(rest),
    Some("web") => web(),
    Some("build") => build(rest.first().map(String::as_str).unwrap_or("all")),
    Some("icons") => icons::draw(&root().join("assets")),
    Some("check-sites") => {
      let mut command = vec!["run", "-q", "-p", "onul-core", "--example", "check", "--manifest-path", "src-tauri/Cargo.toml", "--"];
      command.extend(rest.iter().map(String::as_str));
      run("cargo", &command)
    }
    Some("test") => test(rest.first().map(String::as_str).unwrap_or_default()),
    Some("stage") => stage(),
    _ => Err(USAGE.into()),
  };
  if let Err(message) = result {
    eprintln!("{message}");
    std::process::exit(1);
  }
}
