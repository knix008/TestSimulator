//! Draws the pages of any file: `render FILE OUT_PREFIX [SCALE] [PAGES]`.
use hangulcore::api::App;
use serde_json::json;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    for f in std::env::var("HANGUL_FONTS").unwrap_or("C:/Windows/Fonts/malgun.ttf;C:/Windows/Fonts/malgunbd.ttf;C:/Windows/Fonts/batang.ttc;C:/Windows/Fonts/times.ttf".into()).split(';') { if let Ok(d) = std::fs::read(f) { hangulcore::font::with(|b| b.add(d, None)); } }
    let mut p = App::new();
    let name = a[1].replace('\\', "/");
    let d = std::fs::read(&name).unwrap();
    let r = p.call("open", &json!({ "name": name.rsplit('/').next() }), &d).unwrap().0;
    let n = if r["pdf"].is_null() { p.call("pages", &json!({}), &[]).unwrap().0.as_array().unwrap().len() } else { r["pages"].as_array().unwrap().len() };
    let scale: f64 = a.get(3).and_then(|s| s.parse().ok()).unwrap_or(1.0);
    for i in hangulcore::api::pick(a.get(4).map_or("", |s| s), n).unwrap() {
        let m = if r["pdf"].is_null() { "page_png" } else { "pdf_page" };
        std::fs::write(format!("{}-{:03}.png", a[2], i + 1), p.call(m, &json!({ "page": i, "scale": scale }), &[]).unwrap().1).unwrap();
    }
    println!("{n} pages");
}
