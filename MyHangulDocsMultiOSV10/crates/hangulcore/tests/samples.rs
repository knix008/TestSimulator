//! The forty examples: each is made, laid out, written and read again. HANGUL_OUT keeps files and pictures.
use hangulcore::{api::App, samples};
use serde_json::json;

#[test]
fn all_examples() {
    let out = std::env::var("HANGUL_OUT").ok();
    if let Some(o) = &out { std::fs::create_dir_all(o).unwrap(); }
    let only: Option<Vec<usize>> = std::env::var("HANGUL_ONLY").ok().map(|s| s.split(',').map(|n| n.parse().unwrap()).collect());
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|s| for _ in 0..8 {
        s.spawn(|| {
            for f in std::env::var("HANGUL_FONTS").unwrap_or_default().split(';').filter(|f| !f.is_empty()) { hangulcore::font::with(|b| b.add(std::fs::read(f).unwrap(), None)); }
            loop {
                let n = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if n >= samples::ALL.len() { break }
                if only.as_ref().is_some_and(|o| !o.contains(&(n + 1))) { continue }
                let mut a = App::new();
                let name = samples::ALL[n].0;
                a.call("sample", &json!({ "n": n, "name": name }), &[]).unwrap_or_else(|e| panic!("{name}: {e}"));
                let pages = a.call("pages", &json!({}), &[]).unwrap().0.as_array().unwrap().len();
                let text = a.call("read", &json!({ "count": 2000 }), &[]).unwrap().0;
                for f in ["hwp", "hwpx"] {
                    let d = a.call("save", &json!({ "format": f, "copy": true }), &[]).unwrap_or_else(|e| panic!("{name}: {e}")).1;
                    if f == "hwp" { if let Some(o) = &out { std::fs::write(format!("{o}/{:02}-{name}.hwp", n + 1), &d).unwrap(); } }
                    let mut b = App::new();
                    b.call("open", &json!({ "name": format!("a.{f}") }), &d).unwrap_or_else(|e| panic!("{name}.{f}: {e}"));
                    let t = b.call("read", &json!({ "count": 2000 }), &[]).unwrap().0;
                    let strip = |v: &serde_json::Value| v["paragraphs"].as_array().unwrap().iter().map(|p| p["text"].to_string()).collect::<Vec<_>>();
                    assert_eq!(strip(&text), strip(&t), "{name}.{f}");
                    let q = b.call("pages", &json!({}), &[]).unwrap().0.as_array().unwrap().len();
                    assert_eq!(pages, q, "{name}.{f}: pages");
                }
                if let Some(o) = &out { for p in 0..pages { std::fs::write(format!("{o}/{:02}-{}.png", n + 1, p + 1), a.call("page_png", &json!({ "page": p, "scale": 0.9 }), &[]).unwrap().1).unwrap(); } }
                println!("{:02} {pages:3} pages  {name}", n + 1);
            }
        });
    });
}
