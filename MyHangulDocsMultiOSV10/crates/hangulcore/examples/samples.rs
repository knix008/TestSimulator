//! Writes the examples of the start page into a folder: `cargo run --example samples -- <folder>`. Every
//! fifth one is an .hwpx file, so that both forms are there to look at.
use hangulcore::{api::App, samples};
use serde_json::json;

fn main() {
    let folder = std::path::PathBuf::from(std::env::args().nth(1).expect("which folder"));
    std::fs::create_dir_all(&folder).expect("the folder");
    let mut fonts: Vec<_> = std::fs::read_dir(folder.join("../assets/fonts")).map(|d| d.flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "ttf")).collect()).unwrap_or_default();
    fonts.sort();
    for f in fonts { if let Ok(b) = std::fs::read(f) { hangulcore::font::with(|book| book.add(b, None)); } }
    for (n, s) in samples::ALL.iter().enumerate() {
        let format = if n % 5 == 4 { "hwpx" } else { "hwp" };
        let mut app = App::new();
        app.call("sample", &json!({ "n": n, "name": s.0 }), &[]).unwrap_or_else(|e| panic!("{}: {e}", s.0));
        let (_, bytes) = app.call("save", &json!({ "format": format, "copy": true }), &[]).unwrap_or_else(|e| panic!("{}: {e}", s.0));
        std::fs::write(folder.join(format!("{:02}-{}.{format}", n + 1, s.0)), bytes).expect("written");
    }
    println!("{} examples: {}", samples::ALL.len(), folder.display());
}
