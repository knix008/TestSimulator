//! PDF to spreadsheet and presentation files. They live here, above the cores, because they need
//! two cores at once (the PDF core reads; the spreadsheet or presentation core writes), and the
//! cores do not depend on each other.

use serde_json::{json, Value};

fn id(args: &Value) -> Result<Value, String> {
    args.get("id").cloned().ok_or_else(|| "id missing".to_string())
}

fn lang(args: &Value) -> String {
    args.get("lang").and_then(Value::as_str).unwrap_or("en").to_string()
}

fn page_name(lang: &str, n: usize) -> String {
    if lang.starts_with("ko") { format!("페이지 {n}") } else { format!("Page {n}") }
}

/// A cell input that stays text when it would otherwise read as a formula.
fn cell_input(s: &str) -> String {
    if s.starts_with('=') || s.starts_with('\'') { format!("'{s}") } else { s.to_string() }
}

/// `pdf.toXlsx { id, lang? }` → the .xlsx file (base64): one sheet per page; text laid out in rows
/// and columns as on the page (tables become cells).
pub fn to_xlsx(args: &Value) -> Result<Value, String> {
    let id = id(args)?;
    let lang = lang(args);
    let tables = pdfcore::api::call("pdf.tables", &json!({ "id": id }))?;
    let pages = tables.as_array().cloned().unwrap_or_default();
    let book = sheetcore::api::call("sheet.new", &json!({ "lang": lang }))?;
    let bid = book.get("id").cloned().ok_or("no workbook id")?;
    let result = (|| {
        let mut ops = Vec::new();
        for (i, page) in pages.iter().enumerate() {
            if i > 0 {
                ops.push(json!({ "op": "addSheet", "at": i, "name": page_name(&lang, i + 1) }));
            } else {
                ops.push(json!({ "op": "renameSheet", "sheet": 0, "name": page_name(&lang, 1) }));
            }
            let rows: Vec<Value> = page["rows"]
                .as_array()
                .map(|rows| rows.iter().map(|r| json!(r.as_array().map(|c| c.iter().map(|x| cell_input(x.as_str().unwrap_or(""))).collect::<Vec<_>>()).unwrap_or_default())).collect())
                .unwrap_or_default();
            let cols = rows.iter().map(|r| r.as_array().map_or(0, Vec::len)).max().unwrap_or(0);
            if !rows.is_empty() {
                ops.push(json!({ "op": "setMany", "sheet": i, "r": 0, "c": 0, "rows": rows }));
                ops.push(json!({ "op": "autoFit", "sheet": i, "cols": (0..cols).collect::<Vec<_>>() }));
            }
        }
        sheetcore::api::call("sheet.apply", &json!({ "id": bid, "ops": ops, "label": "PDF" }))?;
        sheetcore::api::call("sheet.save", &json!({ "id": bid, "format": "xlsx" }))
    })();
    let _ = sheetcore::api::call("sheet.close", &json!({ "id": bid }));
    result
}

/// `pdf.toPptx { id, background?: true, lang? }` → the .pptx file (base64): one slide per page, the
/// page's text as text boxes where it stood, and (by default) the rest of the page — pictures,
/// lines, fills — as the slide background.
pub fn to_pptx(args: &Value) -> Result<Value, String> {
    let id = id(args)?;
    let background = args.get("background").and_then(Value::as_bool).unwrap_or(true);
    let info = pdfcore::api::call("pdf.info", &json!({ "id": id }))?;
    let pages = info["pages"].as_array().cloned().unwrap_or_default();
    if pages.is_empty() {
        return Err("the document has no pages".into());
    }
    let size = |p: &Value| (p["width"].as_f64().unwrap_or(612.0), p["height"].as_f64().unwrap_or(792.0));
    let (sw, sh) = size(&pages[0]);
    let mut pres = slidecore::api::call("slide.new", &json!({ "lang": lang(args) }))?;
    let mut slides = Vec::new();
    for (i, page) in pages.iter().enumerate() {
        let (pw, ph) = size(page);
        // Pages of another size are fitted in and centered.
        let k = (sw / pw).min(sh / ph);
        let (ox, oy) = ((sw - pw * k) / 2.0, (sh - ph * k) / 2.0);
        let mut elements = Vec::new();
        let items = pdfcore::api::call("pdf.text", &json!({ "id": id, "page": i }))?;
        for (n, it) in items["items"].as_array().cloned().unwrap_or_default().iter().enumerate() {
            let text = it["str"].as_str().unwrap_or("").trim_end();
            if text.trim().is_empty() || it["dir"] == "ttb" {
                continue;
            }
            let f = |k2: &str| it[k2].as_f64().unwrap_or(0.0);
            let size = (f("size") * k).max(1.0);
            elements.push(json!({
                "id": format!("p{}t{}", i + 1, n + 1),
                "type": "text",
                "x": ox + f("x") * k, "y": oy + f("y") * k,
                // A little extra width so the line does not wrap where the page's font was narrower.
                "w": f("w") * k * 1.08 + size * 0.5, "h": f("h") * k,
                "text": {
                    "paragraphs": [{ "runs": [{ "text": text, "size": (size * 10.0).round() / 10.0, "color": "#000000" }] }],
                    "insets": [0, 0, 0, 0], "autofit": "none", "wrap": false, "vAlign": "top",
                },
            }));
        }
        let mut slide = json!({ "id": format!("s{}", i + 1), "layout": "blank", "elements": elements });
        if background {
            let scale = (2.0 * k).min(4.0);
            let png = pdfcore::api::call("pdf.render", &json!({ "id": id, "page": i, "scale": scale, "annots": true, "noText": true }))?;
            let src = format!("data:image/png;base64,{}", png["png"].as_str().unwrap_or(""));
            if ox.abs() < 0.5 && oy.abs() < 0.5 {
                slide["background"] = json!({ "type": "image", "src": src, "fit": "stretch" });
            } else {
                slide["background"] = json!({ "type": "solid", "color": "#ffffff" });
                let pic = json!({ "id": format!("p{}bg", i + 1), "type": "image", "x": ox, "y": oy, "w": pw * k, "h": ph * k, "src": src });
                slide["elements"].as_array_mut().unwrap().insert(0, pic);
            }
        }
        slides.push(slide);
    }
    pres["width"] = json!(sw);
    pres["height"] = json!(sh);
    pres["slides"] = json!(slides);
    if let Some(meta) = info.get("meta").filter(|m| m.is_object()) {
        if let Some(t) = meta.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()) {
            pres["meta"]["title"] = json!(t);
        }
    }
    slidecore::api::call("slide.export", &json!({ "pres": pres, "format": "pptx" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pdf() -> Value {
        // A page with a small table and a line of text, and a second page.
        let mut c = String::new();
        for (i, row) in [["Item", "Qty"], ["Apple", "3"], ["=Pear", "12"]].iter().enumerate() {
            for (j, cell) in row.iter().enumerate() {
                c += &format!("BT /F1 11 Tf {} {} Td ({cell}) Tj ET\n", 72 + j * 150, 700 - i as i32 * 20);
            }
        }
        let bodies = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
            format!("<< /Length {} >>\nstream\n{c}\nendstream", c.len() + 1),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>".to_string(),
            "<< /Length 37 >>\nstream\nBT /F1 30 Tf 100 400 Td (Second) Tj ET\nendstream".to_string(),
        ];
        let mut out = b"%PDF-1.7\n".to_vec();
        let mut offs = Vec::new();
        for (i, b) in bodies.iter().enumerate() {
            offs.push(out.len());
            out.extend(format!("{} 0 obj\n{b}\nendobj\n", i + 1).bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", bodies.len() + 1).bytes());
        for o in offs {
            out.extend(format!("{o:010} 00000 n \n").bytes());
        }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", bodies.len() + 1).bytes());
        let data = slidecore::util::b64_encode(&out);
        crate::call("pdf.open", &json!({ "name": "t.pdf", "data": data })).unwrap()
    }

    #[test]
    fn pdf_to_spreadsheet() {
        let doc = pdf();
        let x = crate::call("pdf.toXlsx", &json!({ "id": doc["id"], "lang": "en" })).unwrap();
        let book = crate::call("sheet.open", &json!({ "name": "t.xlsx", "data": x })).unwrap();
        let sheets = book["sheets"].as_array().unwrap();
        assert_eq!(sheets.len(), 2);
        assert_eq!(sheets[0]["name"], "Page 1");
        let text = book.to_string();
        for s in ["Item", "Qty", "Apple", "=Pear", "Second"] {
            assert!(text.contains(s), "{s} missing");
        }
        let cells = crate::call("sheet.text", &json!({ "id": book["id"], "sheet": 0, "range": "A1:B3" })).unwrap();
        let cells = cells.to_string();
        assert!(cells.contains("Apple") && cells.contains("12"), "{cells}");
    }

    #[test]
    fn pdf_to_presentation() {
        let doc = pdf();
        let p = crate::call("pdf.toPptx", &json!({ "id": doc["id"] })).unwrap();
        let pres = crate::call("slide.import", &json!({ "name": "t.pptx", "data": p })).unwrap();
        let slides = pres["slides"].as_array().unwrap();
        assert_eq!(slides.len(), 2);
        assert_eq!(pres["width"], 612.0);
        assert_eq!(slides[0]["background"]["type"], "image");
        let second = slides[1]["elements"].as_array().unwrap();
        let t = second.iter().find(|e| e.to_string().contains("Second")).expect("text box");
        assert!((t["x"].as_f64().unwrap() - 100.0).abs() < 2.0, "{t}");
        assert!((t["text"]["paragraphs"][0]["runs"][0]["size"].as_f64().unwrap() - 30.0).abs() < 0.5, "{t}");
        let plain = crate::call("pdf.toPptx", &json!({ "id": doc["id"], "background": false })).unwrap();
        let pres = crate::call("slide.import", &json!({ "name": "t.pptx", "data": plain })).unwrap();
        assert!(pres["slides"][0]["background"]["type"] != "image");
    }
}
