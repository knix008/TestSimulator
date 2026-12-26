fn main() {
    println!("cargo:rerun-if-changed=icons");
    // The page goes into the program: a new page, a new program.
    if std::path::Path::new("../../dist-camera").exists() { println!("cargo:rerun-if-changed=../../dist-camera"); }
    tauri_build::build()
}
