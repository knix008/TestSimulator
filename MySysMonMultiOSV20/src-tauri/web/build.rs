//! Embeds the staged pages (web-dist/, written by scripts/stage-web.js) so the
//! server is a single file. Without web-dist the server still builds and
//! answers the API; it then says how to stage the pages.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, PathBuf)>) {
  let Ok(entries) = fs::read_dir(dir) else { return };
  let mut entries: Vec<_> = entries.flatten().collect();
  entries.sort_by_key(|entry| entry.path());
  for entry in entries {
    let path = entry.path();
    if path.is_dir() {
      walk(&path, root, out);
    } else if let Ok(relative) = path.strip_prefix(root) {
      let url = format!("/{}", relative.to_string_lossy().replace('\\', "/"));
      out.push((url, path));
    }
  }
}

fn main() {
  let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
  let root = env::var("SYSMON_WEB_DIST").map(PathBuf::from).unwrap_or_else(|_| manifest.join("../../web-dist"));
  println!("cargo:rerun-if-env-changed=SYSMON_WEB_DIST");
  println!("cargo:rerun-if-changed={}", root.display());
  let mut files = Vec::new();
  if root.is_dir() {
    walk(&root, &root, &mut files);
  }
  let mut code = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
  for (url, path) in &files {
    println!("cargo:rerun-if-changed={}", path.display());
    let absolute = fs::canonicalize(path).unwrap_or_else(|_| path.clone());
    let shown = absolute.to_string_lossy().replace('\\', "/");
    let shown = shown.strip_prefix("//?/").unwrap_or(&shown).to_string();
    code.push_str(&format!("  ({url:?}, include_bytes!({shown:?})),\n"));
  }
  code.push_str("];\n");
  let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("assets.rs");
  fs::write(out, code).unwrap();
}
