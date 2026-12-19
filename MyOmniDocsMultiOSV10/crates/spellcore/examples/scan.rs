//! Marks a text file's words: `cargo run -p spellcore --example scan -- file.txt` (words, count).
use serde_json::json;
fn main() {
    use base64::Engine;
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../public/spell");
    let b = |n: String| base64::engine::general_purpose::STANDARD.encode(std::fs::read(root.join(n)).unwrap());
    for l in ["ko", "en"] { spellcore::api::call("spell.load", &json!({ "lang": l, "aff": b(format!("{l}.aff.gz")), "dic": b(format!("{l}.dic.gz")) })).unwrap(); }
    let text = std::fs::read_to_string(std::env::args().nth(1).expect("file")).unwrap();
    let t = std::time::Instant::now();
    let out = spellcore::api::call("spell.check", &json!({ "texts": [text] })).unwrap();
    let mut n = std::collections::BTreeMap::new();
    for i in out[0].as_array().unwrap() { *n.entry(format!("{} [{}]{}", i["word"].as_str().unwrap(), i["kind"].as_str().unwrap(), i["write"][0].as_str().unwrap_or(""))).or_insert(0) += 1; }
    let mut v: Vec<_> = n.into_iter().collect();
    v.sort_by_key(|x| std::cmp::Reverse(x.1));
    println!("{} words, {} marked, {} different, {:?}", text.split_whitespace().filter(|w| w.chars().any(char::is_alphabetic)).count(), out[0].as_array().unwrap().len(), v.len(), t.elapsed());
    for (w, c) in v { println!("{c}\t{w}"); }
}
