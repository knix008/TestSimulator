//! Packs the examples (samples/) into the program: one compressed block, so that the deliberately
//! weak settings and code in them do not lie about in the program file as they are.
use std::io::Write;
use std::path::{Path, PathBuf};

fn walk(at: &Path, out: &mut Vec<PathBuf>) {
    let mut l: Vec<PathBuf> = std::fs::read_dir(at).expect("samples").map(|e| e.expect("samples").path()).collect();
    l.sort();
    for p in l { if p.is_dir() { walk(&p, out) } else { out.push(p) } }
}
fn main() {
    let root = Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../samples");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut files = vec![];
    walk(&root, &mut files);
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
    for f in files {
        println!("cargo:rerun-if-changed={}", f.display());
        let name = f.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
        let bytes = std::fs::read(&f).unwrap();
        for part in [name.as_bytes(), &bytes] {
            z.write_all(&(part.len() as u32).to_le_bytes()).unwrap();
            z.write_all(part).unwrap();
        }
    }
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("samples.bin"), z.finish().unwrap()).unwrap();
}
