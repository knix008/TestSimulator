//! Every example of the start page as a Word document, HTML and Markdown: nothing of LaTeX is left in the words.
use latexcore::{doc, docx, export};
#[test]
fn every_example_can_be_exported() {
    let all = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/latex"); let mut n = 0; let mut bad = vec![];
    for e in std::fs::read_dir(&all).unwrap().flatten().filter(|e| e.path().is_dir()) { for l in ["ko", "en"] {
        let d = e.path().join(l); let Ok(t) = std::fs::read_to_string(d.join("main.tex")) else { continue }; n += 1;
        // \input is done by the project; here by hand.
        let mut s = t.clone(); for w in ["\\input{", "\\include{"] { while let Some(a) = s.find(w) { let z = a + s[a..].find('}').unwrap(); let f = s[a + w.len()..z].to_string(); let x = ["", ".tex"].iter().find_map(|e| std::fs::read_to_string(d.join(format!("{f}{e}"))).ok()).unwrap_or_default(); s.replace_range(a..=z, &x) } }
        let bibs: String = [d.clone(), e.path().join("all")].iter().filter_map(|d| std::fs::read_dir(d).ok()).flatten().flatten().filter(|f| f.path().extension().is_some_and(|e| e == "bib")).map(|f| std::fs::read_to_string(f.path()).unwrap()).collect();
        let r = doc::read(&s, &bibs, "2026-01-02"); let p = export::Pictures::default(); let name = format!("{}/{l}", e.file_name().to_string_lossy());
        let h = export::html(&r, &p, "x"); let mut words = String::new(); let mut skip = 0; for part in h.split('<').skip(1) { let (tag, text) = part.split_once('>').unwrap_or((part, "")); if ["pre", "code", "style"].iter().any(|t| tag.starts_with(t)) { skip += 1 } if ["/pre", "/code", "/style"].contains(&tag) { skip -= 1; } if skip == 0 { words += text; words.push(' ') } else if tag.starts_with("code") && text.contains('\\') { bad.push(format!("{name}: a formula could not be read: {text}")) } }
        if let Some(i) = words.find('\\') { bad.push(format!("{name}: {}", words[i..].chars().take(60).collect::<String>())) } if words.contains("??") || words.contains("[?]") { bad.push(format!("{name}: a reference leads nowhere")) }
        assert!(words.trim().chars().count() > 10 || !r.drawings.is_empty(), "{name} is empty"); assert!(export::markdown(&r, &p).len() > 10 && docx::write(&r, &p, "x").len() > 2000, "{name}");
    } }
    assert!(n >= 80, "{n}"); assert!(bad.is_empty(), "{}", bad.join("\n"));
}
