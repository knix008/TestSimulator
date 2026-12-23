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

/// The icon of the program file and of shortcuts to it.
#[cfg(windows)]
fn program_icon(root: &Path) {
    let icon = root.join("assets").join("icon.ico");
    println!("cargo:rerun-if-changed={}", icon.display());
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    // The resource compiler does not take the long form of a path (\\?\C:\…).
    let path = icon.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/");
    let mut resource = tauri_winres::WindowsResource::new();
    resource.set_icon(&path).set("ProductName", "MySecurityChecker").set("FileDescription", "MySecurityChecker Web");
    resource.compile().expect("the program's icon");
}
#[cfg(not(windows))]
fn program_icon(_: &Path) {}

fn main() {
    let root = Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../..").canonicalize().unwrap();
    program_icon(&root);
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
