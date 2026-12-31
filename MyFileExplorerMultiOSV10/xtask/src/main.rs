//! `cargo xtask <task>`: tests, installers, pictures, and cleaning up. Needs only Rust (and
//! on Windows the installer compiler), no other language.

mod build;
mod clean;
mod desktop;
mod docs;
mod drive;
mod icons;
mod memory;
mod project;
mod report;
mod run;
mod test;

use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

const HELP: &str = "cargo xtask <task>

  test [unit|project|desktop]...   every test, or only these groups
  build [win|linux|mac]            the installer for this system, into the project folder
  run [folder]                     builds the program and starts it in place of a running copy
  memory                           starts the program by itself and says what it takes
  docs                             retakes the pictures in doc/images
  icons [size file]                renders assets/icon.*, or one quick preview
  clean [--all]                    removes what builds made; --all also the compiler's cache";

pub type Done<T = ()> = Result<T, String>;

pub fn root() -> PathBuf {
  Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("xtask is inside the project").to_path_buf()
}

pub fn text_of(error: impl std::fmt::Display) -> String {
  error.to_string()
}

/// The version in Cargo.toml, which is the only place it is written.
pub fn version() -> Done<String> {
  let text = std::fs::read_to_string(root().join("Cargo.toml")).map_err(text_of)?;
  let line = text.lines().find_map(|line| line.strip_prefix("version = \"")).ok_or("Cargo.toml has no version")?;
  Ok(line.trim_end().trim_end_matches('"').to_string())
}

/// Builds the program and says where it is.
pub fn program(release: bool) -> Done<PathBuf> {
  let mut cargo = Command::new(env!("CARGO"));
  cargo.args(["build", "--package", "myfileexplorer"]).current_dir(root());
  if release {
    cargo.arg("--release");
  }
  if !cargo.status().map_err(text_of)?.success() {
    return Err("the program does not build".into());
  }
  Ok(target().join(if release { "release" } else { "debug" }).join(format!("myfileexplorer{}", std::env::consts::EXE_SUFFIX)))
}

pub fn target() -> PathBuf {
  std::env::var_os("CARGO_TARGET_DIR").map_or_else(|| root().join("target"), |dir| root().join(dir))
}

fn main() -> ExitCode {
  let args: Vec<String> = std::env::args().skip(1).collect();
  let rest: Vec<&str> = args.iter().skip(1).map(String::as_str).collect();
  let done = match args.first().map(String::as_str) {
    Some("test") => test::run(&rest),
    Some("build") => build::run(&rest),
    Some("run") => run::run(&rest),
    Some("memory") => memory::run(),
    Some("docs") => docs::run(),
    Some("icons") => icons::run(&rest),
    Some("clean") => clean::run(rest.contains(&"--all")),
    _ => Err(HELP.into()),
  };
  match done {
    Ok(()) => ExitCode::SUCCESS,
    Err(message) => {
      eprintln!("{message}");
      ExitCode::FAILURE
    }
  }
}
