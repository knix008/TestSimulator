//! Prints what an existing file imports as (run with --ignored and SLIDE_PROBE=path).
#[test]
#[ignore]
fn probe_file() {
    let Ok(path) = std::env::var("SLIDE_PROBE") else { return };
    let bytes = std::fs::read(&path).unwrap();
    let p = slidecore::import(&path, &bytes).unwrap();
    println!("size {}x{} slides {}", p.width, p.height, p.slides.len());
    for (i, s) in p.slides.iter().enumerate().take(12) {
        println!("--- slide {} layout {} notes {:?}", i + 1, s.layout, s.notes.chars().take(40).collect::<String>());
        for e in &s.elements {
            let t: String = e.plain_text().chars().take(50).collect();
            println!("  {} {:?} {:?} ({},{},{},{}) {:?} runs0={:?}", e.kind, e.shape, e.placeholder, e.x, e.y, e.w, e.h, t.replace('\n', " / "), e.text.as_ref().and_then(|t| t.paragraphs.first()).and_then(|p| p.runs.first()).map(|r| (r.size, r.bold, r.color.clone(), r.font.clone())));
        }
    }
}
