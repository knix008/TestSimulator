//! With the feature `page` the files of dist/ (made by `cargo xtask web`) go into the program.
use std::fmt::Write;
use std::path::Path;

fn walk(dir: &Path, top: &Path, out: &mut String) {
    let mut all: Vec<_> = std::fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}; run `cargo xtask web` first", dir.display())).flatten().map(|e| e.path()).collect();
    all.sort();
    for p in all {
        if p.is_dir() {
            walk(&p, top, out);
        } else {
            let name = p.strip_prefix(top).unwrap().to_string_lossy().replace('\\', "/");
            writeln!(out, "({name:?}, include_bytes!({:?})),", p.to_string_lossy()).unwrap();
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let mut list = String::new();
    if std::env::var_os("CARGO_FEATURE_PAGE").is_some() {
        let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../dist");
        println!("cargo:rerun-if-changed={}", dist.display());
        walk(&dist, &dist, &mut list);
    }
    let out = std::env::var_os("OUT_DIR").unwrap();
    std::fs::write(Path::new(&out).join("page.rs"), format!("pub static PAGE: &[(&str, &[u8])] = &[\n{list}];\n")).unwrap();
}
