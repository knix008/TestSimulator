//! How often the checker is right: wrong words that must be found (and corrected), right text that must
//! stay unmarked, in both languages. Prints the rates; fails when they fall under what was measured.

use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Once;

fn root() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..") }
fn b64(name: &str) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(std::fs::read(root().join("public/spell").join(name)).unwrap())
}
fn load() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let t = std::time::Instant::now();
        for l in ["ko", "en"] { spellcore::api::call("spell.load", &json!({ "lang": l, "aff": b64(&format!("{l}.aff.gz")), "dic": b64(&format!("{l}.dic.gz")) })).unwrap(); }
        println!("both dictionaries read in {:?}", t.elapsed());
    });
}
fn data(name: &str) -> String { std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data").join(name)).unwrap() }
fn check(text: &str) -> Vec<Value> {
    spellcore::api::call("spell.check", &json!({ "texts": [text] })).unwrap()[0].as_array().unwrap().clone()
}

/// (found, corrected first, corrected at all, of)
fn wrong(name: &str) -> (usize, usize, usize, usize) {
    load();
    let text = data(name);
    let (mut found, mut first, mut any, mut of) = (0, 0, 0, 0);
    for line in text.lines().filter(|l| !l.starts_with('#')) {
        let (bad, good) = line.split_once(" = ").unwrap();
        of += 1;
        let issues = check(bad);
        let Some(i) = issues.first() else { println!("  not found: {bad}"); continue };
        found += 1;
        let list: Vec<String> = match i["write"].as_array() {
            Some(w) => w.iter().map(|w| w.as_str().unwrap().to_string()).collect(),
            None => spellcore::api::call("spell.suggest", &json!({ "word": i["word"] })).unwrap().as_array().unwrap().iter().map(|w| w.as_str().unwrap().to_string()).collect(),
        };
        if list.first().is_some_and(|w| good.split(" | ").any(|g| g == w)) { first += 1; } else { println!("  (not first) {bad}: {list:?}"); }
        if list.iter().any(|w| good.split(" | ").any(|g| g == w)) { any += 1 } else { println!("  {bad}: {list:?}, not {good}"); }
    }
    println!("{name}: found {found}/{of}, corrected {any}, first choice {first}");
    (found, first, any, of)
}
/// (words marked, words)
fn right(name: &str, text: &str, show: usize) -> (usize, usize) {
    load();
    let words = text.split_whitespace().filter(|w| w.chars().any(char::is_alphabetic)).count();
    let t = std::time::Instant::now();
    let issues = check(text);
    let took = t.elapsed();
    let seen: HashSet<String> = issues.iter().map(|i| format!("{}{}", i["word"].as_str().unwrap(), if i["kind"] == "word" { String::new() } else { format!("({} → {})", i["kind"].as_str().unwrap(), i["write"][0].as_str().unwrap()) })).collect();
    let mut seen: Vec<_> = seen.into_iter().collect();
    seen.sort();
    println!("{name}: {} of {words} words marked ({:.2} %), {} different, {took:?}: {}", issues.len(), issues.len() as f64 * 100.0 / words as f64, seen.len(), seen.iter().take(show).cloned().collect::<Vec<_>>().join(" "));
    (issues.len(), words)
}
fn share(a: usize, b: usize) -> f64 { a as f64 / b as f64 }

#[test]
fn korean_mistakes() {
    let (found, first, any, of) = wrong("ko-wrong.txt");
    assert!(share(found, of) >= 0.95 && share(any, of) >= 0.9 && share(first, of) >= 0.8);
    let (found, _, any, of) = wrong("ko-context.txt");
    assert_eq!((found, any), (of, of));
}
/// Lists written after the rules and the dictionaries were settled, and not used to adjust them.
#[test]
fn unseen_mistakes() {
    let (found, _, any, of) = wrong("ko-unseen.txt");
    assert!(share(found, of) >= 0.9 && share(any, of) >= 0.75);
    let (found, _, any, of) = wrong("en-unseen.txt");
    assert!(share(found, of) >= 0.95 && share(any, of) >= 0.85);
}
#[test]
fn korean_right_text() {
    let (marked, _) = right("ko-right.txt", &data("ko-right.txt"), 60);
    assert_eq!(marked, 0);
}
#[test]
fn english_mistakes() {
    let (found, first, any, of) = wrong("en-wrong.txt");
    assert!(share(found, of) >= 0.97 && share(any, of) >= 0.95 && share(first, of) >= 0.8);
}
#[test]
fn english_right_text() {
    assert_eq!(right("en-right.txt", &data("en-right.txt"), 60).0, 0);
}
/// Real prose nobody wrote for this test: the app's own guides.
#[test]
fn guides() {
    let strip = |s: String| -> String { s.split('`').step_by(2).collect::<Vec<_>>().join(" x ").lines().filter(|l| !l.starts_with("![")).collect::<Vec<_>>().join("\n") };
    for (f, most) in [("doc/UsersGuide.md", 0.03), ("doc/UsersGuide.en.md", 0.03)] {
        let (marked, words) = right(f, &strip(std::fs::read_to_string(root().join(f)).unwrap()), 400);
        assert!(share(marked, words) <= most, "{f}");
    }
}

/// Settings → Korean dictionary: the published ZIP file is read and tried, anything else is refused.
#[test]
fn installs_a_published_dictionary() {
    use base64::Engine;
    use std::io::{Read, Write};
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let plain = |name: &str| {
        let mut out = String::new();
        flate2::read::GzDecoder::new(std::fs::File::open(root().join("public/spell").join(name)).unwrap()).read_to_string(&mut out).unwrap();
        out
    };
    let zip = |files: &[(&str, &str)]| {
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        for (name, text) in files { z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(text.as_bytes()).unwrap(); }
        b64(&z.finish().unwrap().into_inner())
    };
    let call = |zip: String| spellcore::api::call("spell.unpack", &json!({ "zip": zip }));
    let (aff, dic) = (plain("ko.aff.gz"), plain("ko.dic.gz"));
    let got = call(zip(&[("ko-aff-dic/LICENSE", "x"), ("ko-aff-dic/ko.aff", &aff), ("ko-aff-dic/ko.dic", &dic)])).unwrap();
    let version = got["version"].as_str().unwrap().to_string();
    assert!(std::fs::read_to_string(root().join("src/ui/spelldict.js")).unwrap().contains(&format!("BUNDLED = '{version}'")), "spelldict.js names another version than {version}");
    load();
    spellcore::api::call("spell.load", &json!({ "lang": "ko", "aff": got["aff"], "dic": got["dic"] })).unwrap();
    assert!(check("학교에서 공부했습니다").is_empty());
    let english = (plain("en.aff.gz"), plain("en.dic.gz"));
    for (what, file) in [
        ("no archive", b64(b"not a zip")), ("not base64", "%%".into()), ("no dictionary", zip(&[("a.txt", "x")])),
        ("only one file", zip(&[("ko.aff", &aff)])), ("English", zip(&[("en.aff", &english.0), ("en.dic", &english.1)])),
        ("half the words", zip(&[("ko.aff", &aff), ("ko.dic", "1\n나무/2\n")])),
    ] {
        let error = call(file).expect_err(what);
        assert!(error.starts_with("dictionary:"), "{what}: {error}");
    }
}

/// Grammar and punctuation over the guides (the style group points at taste, not mistakes, and is left
/// out): few false alarms in real prose.
#[test]
fn grammar_on_the_guides() {
    load();
    let strip = |s: String| -> String { s.split("```").step_by(2).collect::<Vec<_>>().join("\n").split('`').step_by(2).collect::<Vec<_>>().join("Code").lines().filter(|l| !l.starts_with("![") && !l.starts_with('|') && !l.starts_with('#')).collect::<Vec<_>>().join("\n") };
    for f in ["doc/UsersGuide.md", "doc/UsersGuide.en.md"] {
        let text = strip(std::fs::read_to_string(root().join(f)).unwrap());
        let words = text.split_whitespace().count();
        let found = spellcore::api::call("spell.grammar", &json!({ "texts": text.lines().collect::<Vec<_>>(), "groups": ["grammar", "confused", "punct", "korean"] })).unwrap();
        let hits: Vec<String> = found.as_array().unwrap().iter().flat_map(|l| l.as_array().unwrap().iter().map(|h| format!("{}:{}", h["kind"].as_str().unwrap(), h["word"].as_str().unwrap()))).collect();
        println!("{f}: {} grammar issues in {words} words: {}", hits.len(), hits.iter().take(80).cloned().collect::<Vec<_>>().join(" | "));
        assert!(hits.len() * 1000 <= words * 2, "{f}: {} issues in {words} words", hits.len());
    }
}
