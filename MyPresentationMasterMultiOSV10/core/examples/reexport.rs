//! Developer tool: `cargo run --example reexport -- <in> <out> <format>` — open any supported file and
//! write it again (pptx | ppt | odp | myspeech).
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).expect("read");
    let b = myspeech_core::open_document(&data, None).unwrap_or_else(|e| panic!("{e}"));
    let out = myspeech_core::export_document(&b, &a[3], None, b"").unwrap_or_else(|e| panic!("{e}"));
    std::fs::write(&a[2], out).expect("write");
}
