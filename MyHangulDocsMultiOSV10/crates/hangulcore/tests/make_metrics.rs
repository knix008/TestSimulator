//! Writes src/metrics.rs from the fonts of this computer: `HANGUL_METRICS=1 cargo test --test make_metrics`.
use std::fmt::Write;
const SYMBOLS: &str = "·‘’“”…―‥※○●◎◇◆□■△▲▽▼→←↑↓↔★☆◈▣♡♥☎☞①②③④⑤⑥⑦⑧⑨⑩ⅠⅡⅢⅣⅤ①°′″℃％＋－×÷≠≤≥∞∴±「」『』｢｣〈〉《》【】〔〕（）、。，．：；？！～－ㆍ•–—￦￭►▶◀▷◁";
#[test]
fn make() {
    if std::env::var("HANGUL_METRICS").is_err() { return }
    let list = [("함초롬바탕", "HANBatang.ttf", 0), ("함초롬바탕*", "HANBatangB.ttf", 0), ("함초롬돋움", "HANDotum.ttf", 0), ("함초롬돋움*", "HANDotumB.ttf", 0), ("맑은 고딕", "malgun.ttf", 0), ("맑은 고딕*", "malgunbd.ttf", 0),
        ("바탕", "batang.ttc", 0), ("바탕체", "batang.ttc", 1), ("궁서", "batang.ttc", 2), ("굴림", "gulim.ttc", 0), ("굴림체", "gulim.ttc", 1), ("돋움", "gulim.ttc", 2),
        ("Times New Roman", "times.ttf", 0), ("Times New Roman*", "timesbd.ttf", 0), ("Arial", "arial.ttf", 0), ("Arial*", "arialbd.ttf", 0)];
    let mut syms: Vec<char> = SYMBOLS.chars().collect();
    syms.sort();
    syms.dedup();
    let mut o = String::from("//! Letter widths of common fonts in thousandths of the size, so that lines end in the same place on a computer\n//! without those fonts. Made by tests/make_metrics.rs.\n\npub struct Metric {\n    /// The name; \"*\" marks the bold cut.\n    pub name: &'static str,\n    pub hangul: u16,\n    pub hanja: u16,\n    /// Letters 32 to 126.\n    pub ascii: [u16; 95],\n    /// The letters of `SYMBOLS`; 0 = the font does not have it.\n    pub symbols: [u16; SYMBOL_COUNT],\n}\n");
    let _ = writeln!(o, "pub const SYMBOL_COUNT: usize = {};\npub const SYMBOLS: [char; SYMBOL_COUNT] = {:?};\npub static METRICS: [Metric; {}] = [", syms.len(), syms, list.len());
    for (name, file, idx) in list {
        let d = std::fs::read(format!("C:/Windows/Fonts/{file}")).unwrap();
        let f = ttf_parser::Face::parse(&d, idx).unwrap();
        let w = |c: char| f.glyph_index(c).and_then(|g| f.glyph_hor_advance(g)).map_or(0, |a| (a as f32 * 1000.0 / f.units_per_em() as f32).round() as u16);
        let a: Vec<u16> = (32u8..127).map(|c| w(c as char)).collect();
        let s: Vec<u16> = syms.iter().map(|c| w(*c)).collect();
        println!("{name} hangul {} hanja {} space {}", w('가'), w('國'), w(' '));
        let _ = writeln!(o, "    Metric {{ name: {name:?}, hangul: {}, hanja: {}, ascii: {a:?}, symbols: {s:?} }},", w('가'), w('國'));
    }
    o += "];\n";
    std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/src/metrics.rs"), o).unwrap();
}
