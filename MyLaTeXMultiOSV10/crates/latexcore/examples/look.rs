//! `cargo run -p latexcore --example look file.pdf out.png [page] [scale]`: draws a page; also says what the files beside it hold.
use latexcore::api::App;
use serde_json::json;
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut e = App::new();
    let v = e.call("open_pdf", &json!({}), &std::fs::read(&a[0]).unwrap()).unwrap().0;
    println!("{v}");
    let page: usize = a.get(2).map_or(0, |p| p.parse().unwrap());
    let scale: f64 = a.get(3).map_or(1.3, |p| p.parse().unwrap());
    std::fs::write(&a[1], e.call("pdf_page", &json!({"pdf": 1, "page": page, "scale": scale}), &[]).unwrap().1).unwrap();
    println!("{}", e.call("pdf_text", &json!({"pdf": 1, "page": page}), &[]).unwrap().0.as_str().unwrap());
    println!("outline {}\nlinks {}", e.call("pdf_outline", &json!({"pdf": 1}), &[]).unwrap().0, e.call("pdf_links", &json!({"pdf": 1, "page": page}), &[]).unwrap().0);
    let base = a[0].trim_end_matches(".pdf");
    if let Ok(d) = std::fs::read(format!("{base}.synctex.gz")) { println!("sync {:?}", e.call("sync_open", &json!({"project": "x"}), &d).map(|_| ())); for l in [3, 6, 10] { println!("{l} -> {}", e.call("sync_forward", &json!({"project": "x", "path": "a.tex", "line": l}), &[]).unwrap().0) } println!("back {}", e.call("sync_back", &json!({"project": "x", "page": 0, "x": 150, "y": 200}), &[]).unwrap().0) }
    if let Ok(d) = std::fs::read(format!("{base}.log")) { println!("log {:#}", e.call("log", &json!({}), &d).unwrap().0) }
}
