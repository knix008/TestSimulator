//! Manual check against real files: PDFCORE_SMOKE="a.pdf;b.pdf" cargo test --test smoke -- --nocapture
//! Files are only read.
mod common;
use common::*;
use serde_json::json;

#[test]
fn smoke_real_files() {
    let Ok(list) = std::env::var("PDFCORE_SMOKE") else { return };
    for path in list.split(';').filter(|p| !p.is_empty()) {
        let data = std::fs::read(path).unwrap();
        let t = std::time::Instant::now();
        let pw = std::env::var("PDFCORE_PW").unwrap_or_default();
        let doc = match pdfcore::call("pdf.open", &json!({ "data": b64(&data), "password": pw })) {
            Ok(d) => d,
            Err(e) => {
                println!("{path}: open error {e}");
                continue;
            }
        };
        let id = doc["id"].as_u64().unwrap();
        let n = doc["pages"].as_array().unwrap().len();
        let open_ms = t.elapsed().as_millis();
        let t = std::time::Instant::now();
        let r = call("pdf.render", json!({ "id": id, "page": 0, "scale": 1.0 }));
        let render_ms = t.elapsed().as_millis();
        let t = std::time::Instant::now();
        let text = call("pdf.toText", json!({ "id": id }));
        let text_ms = t.elapsed().as_millis();
        let first: String = text[0].as_str().unwrap().chars().take(120).collect();
        let annots = call("pdf.annots", json!({ "id": id })).as_array().unwrap().len();
        let doc2 = edit(id as u32, json!([{ "op": "rotate", "pages": [0], "angle": 90 }, { "op": "addAnnot", "annot": { "page": 0, "type": "square", "rect": [10, 10, 50, 50] } }]));
        let rotated = call("pdf.toText", json!({ "id": id }));
        let bytes = unb64(&call("pdf.bytes", json!({ "id": id })));
        let (id3, d3) = open(&bytes);
        let t2 = call("pdf.toText", json!({ "id": id3 }));
        println!(
            "{path}: {n} pages, v{}, open {open_ms} ms, render {}x{} {render_ms} ms, text {text_ms} ms, annots {annots}, outline {}, saved {} -> {} bytes, pages after {} / {}, text same: {} rotated p0 {:?}\n  {first:?}",
            doc["version"],
            r["width"],
            r["height"],
            doc["outline"].as_array().unwrap().len(),
            data.len(),
            bytes.len(),
            doc2["pages"].as_array().unwrap().len(),
            d3["pages"].as_array().unwrap().len(),
            t2 == rotated && t2.as_array().unwrap()[1..] == text.as_array().unwrap()[1..],
            rotated[0].as_str().unwrap().chars().take(80).collect::<String>(),
        );
        if let Ok(dir) = std::env::var("PDFCORE_DUMP") {
            let name = std::path::Path::new(path).file_stem().unwrap().to_string_lossy().to_string();
            std::fs::write(format!("{dir}/smoke_{name}.png"), unb64(&r["png"])).unwrap();
        }
    }
}
