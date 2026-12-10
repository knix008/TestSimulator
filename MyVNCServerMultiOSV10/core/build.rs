//! Builds the list of web files (index.html, src/, assets/, doc/) into the program, so the web port
//! can serve the viewer and the admin console without files beside the executable.
use std::path::{Path, PathBuf};

fn walk(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.path());
    for e in entries {
        let p = e.path();
        if p.is_dir() {
            walk(root, &p, out);
        } else {
            out.push(p);
        }
    }
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let root = manifest.parent().unwrap().to_path_buf();
    let mut files = Vec::new();
    for dir in ["src", "assets", "doc"] {
        let d = root.join(dir);
        println!("cargo:rerun-if-changed={}", d.display());
        walk(&root, &d, &mut files);
    }
    let index = root.join("index.html");
    println!("cargo:rerun-if-changed={}", index.display());
    if index.exists() {
        files.push(index);
    }
    let mut code = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    for f in files {
        let rel = f.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
        // Large pictures and videos of the documents stay out of the program.
        let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if ["mp4", "webm", "psd"].contains(&ext.as_str()) {
            continue;
        }
        code.push_str(&format!("    ({:?}, include_bytes!({:?})),\n", rel, f.to_string_lossy()));
    }
    code.push_str("];\n");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("webfiles.rs");
    std::fs::write(out, code).unwrap();
}
