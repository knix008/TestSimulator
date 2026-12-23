//! Puts the page (index.html, src/, doc/, assets/ pictures, public/) into the program, so the
//! server is one file.
use std::fmt::Write;
use std::path::Path;

fn walk(dir: &Path, name: &str, out: &mut Vec<(String, String)>) {
    let Ok(list) = std::fs::read_dir(dir) else { return };
    println!("cargo:rerun-if-changed={}", dir.display());
    for e in list.flatten() {
        let (path, file) = (e.path(), e.file_name().to_string_lossy().into_owned());
        let served = if name.is_empty() { file } else { format!("{name}/{file}") };
        if path.is_dir() {
            walk(&path, &served, out);
        } else {
            println!("cargo:rerun-if-changed={}", path.display());
            out.push((served, path.to_string_lossy().into_owned()));
        }
    }
}

fn main() {
    let root = Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../..").canonicalize().unwrap();
    let mut files = Vec::new();
    walk(&root.join("src"), "src", &mut files);
    walk(&root.join("doc"), "doc", &mut files);
    walk(&root.join("public"), "", &mut files);
    for one in ["index.html", "assets/icon-256.png", "assets/icon.svg"] {
        let p = root.join(one);
        println!("cargo:rerun-if-changed={}", p.display());
        if p.is_file() {
            files.push((one.into(), p.to_string_lossy().into_owned()));
        }
    }
    files.sort();
    let mut code = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    for (name, path) in &files {
        writeln!(code, "    ({name:?}, include_bytes!({path:?})),").unwrap();
    }
    code.push_str("];\n");
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("files.rs"), code).unwrap();
}
