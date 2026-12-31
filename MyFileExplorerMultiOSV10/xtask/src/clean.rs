//! `clean` takes away what builds and tests made: installers in the project folder, their
//! parts, and the programs. `--all` also takes the compiler's cache, so the next build is slow.

use crate::build::is_installer;
use crate::{root, target, text_of, Done};
use std::fs;
use std::path::PathBuf;

fn made(all: bool) -> Vec<PathBuf> {
  let inside = |dir: PathBuf| fs::read_dir(dir).into_iter().flatten().flatten().map(|item| item.path());
  let name = |path: &PathBuf| path.file_name().unwrap_or_default().to_string_lossy().into_owned();
  let mut list: Vec<PathBuf> = inside(root()).filter(|path| path.is_file() && is_installer(&name(path))).collect();
  if all {
    list.push(target());
    return list;
  }
  list.push(target().join("installer"));
  for dir in ["debug", "release"] {
    // The copies the compiler links from count too.
    list.extend([target().join(dir), target().join(dir).join("deps")].into_iter().flat_map(inside).filter(|path| path.is_file() && name(path).starts_with("myfileexplorer")));
  }
  list
}

pub fn run(all: bool) -> Done {
  let (mut removed, mut held) = (0, Vec::new());
  for path in made(all).into_iter().filter(|path| path.exists()) {
    let shown = path.strip_prefix(root()).unwrap_or(&path).display().to_string();
    let done = if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
    match done {
      Ok(()) => {
        println!("removed  {shown}");
        removed += 1;
      }
      // This very program runs from there and cannot delete itself on Windows.
      Err(_) if all && path == target() => {
        println!("removed  {shown}, except the file of this running command");
        removed += 1;
      }
      Err(error) => held.push(format!("in use   {shown}: {}", text_of(error))),
    }
  }
  println!("{}", if removed == 0 { "Nothing to clean.".into() } else { format!("{removed} removed.") });
  if held.is_empty() { Ok(()) } else { Err(held.join("\n")) }
}
