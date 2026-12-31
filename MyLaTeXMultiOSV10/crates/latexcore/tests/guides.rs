//! The guides that are printed (doc/*.pdf) are those that are read (doc/*.md): `cargo xtask guides` makes them anew.
use latexcore::pdf::Pdf;
#[test]
fn printed_guides_are_up_to_date() {
    let doc = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../doc"); let bare = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    for name in ["UsersGuide", "UsersGuide.en", "Tutorial", "Tutorial.en"] {
        let text = std::fs::read_to_string(doc.join(format!("{name}.md"))).unwrap(); let pdf = Pdf::open(std::fs::read(doc.join(format!("{name}.pdf"))).unwrap()).unwrap();
        let outline: Vec<String> = serde_json::to_value(pdf.outline()).unwrap().as_array().unwrap().iter().map(|o| bare(o["name"].as_str().unwrap())).collect();
        let heads: Vec<String> = text.lines().filter(|l| l.starts_with("##")).map(|l| bare(l.trim_start_matches('#'))).collect();
        assert_eq!(outline, heads, "{name}: cargo xtask guides");
    }
}
