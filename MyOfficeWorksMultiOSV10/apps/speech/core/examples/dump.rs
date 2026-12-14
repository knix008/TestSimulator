//! Developer tool: `cargo run --example dump -- <file> [password]` — any supported format →
//! a one-line-per-element summary of the imported document.
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1]).expect("read");
    let b = myspeech_core::open_document(&data, a.get(2).map(|s| s.as_str())).unwrap_or_else(|e| panic!("{e}"));
    let bun = myspeech_core::bundle::decode(&b).unwrap();
    let d: serde_json::Value = serde_json::from_str(&bun.json).unwrap();
    println!("size {} source {} media {}", d["size"], d["_source"], bun.media.len());
    for (i, s) in d["slides"].as_array().unwrap().iter().enumerate() {
        println!("slide {} hidden={} notes={:?} comments={}", i + 1, s["hidden"], s["notes"], s["comments"].as_array().map(|c| c.len()).unwrap_or(0));
        fn walk(e: &serde_json::Value, depth: usize) {
            let txt: String = e["text"]["paragraphs"].as_array().map(|p| p.iter().flat_map(|p| p["runs"].as_array().cloned().unwrap_or_default()).map(|r| r["text"].as_str().unwrap_or("").to_string()).collect::<Vec<_>>().join("|")).unwrap_or_default();
            println!("{}{} {} ph={} x={} y={} w={} h={} rot={} {} {}", "  ".repeat(depth + 1), e["type"], e["shape"], e["placeholder"], e["x"], e["y"], e["w"], e["h"], e["rot"], txt.chars().take(40).collect::<String>(), e["fill"]);
            for c in e["children"].as_array().cloned().unwrap_or_default() { walk(&c, depth + 1); }
        }
        for e in s["elements"].as_array().unwrap() { walk(e, 0); }
    }
}
