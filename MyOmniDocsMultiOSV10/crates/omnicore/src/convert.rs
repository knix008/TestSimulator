//! PDF to word processor, spreadsheet and presentation files. They live here, above the cores, because they need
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

fn pages_of(args: &Value) -> Result<Vec<Value>, String> {
    let mut a = json!({ "id": id(args)?, "pictures": args.get("pictures").and_then(Value::as_bool).unwrap_or(false) });
    if let Some(p) = args.get("pages").filter(|p| p.is_array()) {
        a["pages"] = p.clone();
    }
    Ok(pdfcore::api::call("pdf.pieces", &a)?.as_array().cloned().unwrap_or_default())
}

fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v[k].as_array().map_or(&[], Vec::as_slice)
}

fn num(v: &Value, k: &str) -> f64 {
    v[k].as_f64().unwrap_or(0.0)
}

/// x, y, width, height.
fn rect(v: &Value) -> [f64; 4] {
    std::array::from_fn(|i| v["rect"][i].as_f64().unwrap_or(0.0))
}

/// What to type into a cell for words of a page: numbers and dates count, everything else stays as written
/// (1-2 is no date, 007 no seven).
fn typed(s: &str) -> String {
    let s = s.trim();
    let body = s.trim_start_matches(['-', '+', '(', '₩', '$', '€', '£', '¥', ' ']).trim_end_matches([')', '%']);
    let digits = body.chars().filter(char::is_ascii_digit).count();
    let number = digits > 0
        && digits <= 15
        && body.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '.')
        && body.matches('.').count() <= 1
        && !(body.len() > 1 && body.starts_with('0') && !body.starts_with("0."))
        && body.split('.').next().is_some_and(|w| !w.contains(',') || w.split(',').skip(1).all(|g| g.len() == 3));
    let p: Vec<&str> = s.split('-').collect();
    let date = p.len() == 3 && p[0].len() == 4 && p[1..].iter().all(|x| x.len() == 2) && p.iter().all(|x| x.chars().all(|c| c.is_ascii_digit()));
    let plain = s.chars().next().is_some_and(|c| c.is_alphabetic()) && !s.contains(':') && !s.chars().any(|c| c.is_ascii_digit()) && !matches!(s.to_ascii_uppercase().as_str(), "TRUE" | "FALSE");
    if number || date || plain || s.is_empty() { s.to_string() } else { format!("'{s}") }
}

fn words(p: &Value) -> String {
    list(p, "runs").iter().filter_map(|r| r["text"].as_str()).collect()
}

/// The look of a paragraph's letters as a cell style.
fn look(p: &Value) -> Value {
    let mut st = json!({});
    if let Some(r) = list(p, "runs").iter().max_by_key(|r| r["text"].as_str().map_or(0, str::len)) {
        for k in ["bold", "italic", "underline"] {
            if r[k] == true {
                st[k] = json!(true);
            }
        }
        if r["color"].as_str().is_some_and(|c| c != "#000000") {
            st["color"] = r["color"].clone();
        }
        if (num(r, "size") - 11.0).abs() > 0.6 {
            st["size"] = r["size"].clone();
        }
    }
    st
}

/// `pdf.toDoc { id, format, pages?, pictures?, heads? }` → the pages as a word processor file (base64): `docx`, `odt`,
/// `rtf`, `hwpx`, `hwp`, `doc`, `html`, `md`, `txt`, `epub`. Text flows on; tables, pictures and formatting are kept.
pub fn to_doc(args: &Value) -> Result<Value, String> {
    let format = args.get("format").and_then(Value::as_str).unwrap_or("docx");
    let mut a = json!({ "id": id(args)? });
    for k in ["pages", "pictures", "heads"] {
        if let Some(v) = args.get(k).filter(|v| !v.is_null()) {
            a[k] = v.clone();
        }
    }
    let html = pdfcore::api::call("pdf.toHtml", &a)?;
    let html = html.as_str().unwrap_or("");
    if format == "html" {
        return Ok(json!(slidecore::util::b64_encode(html.as_bytes())));
    }
    let doc = docscore::from_html(html);
    let data = docscore::export(&doc, format).map_err(|e| e.to_string())?;
    Ok(json!(slidecore::util::b64_encode(&data)))
}

/// `pdf.toXlsx { id, lang?, pages?, oneSheet?: false }` → the .xlsx file (base64): one sheet per page (or all below each
/// other); tables become cells with their joined cells, colours and widths, other text a line of its own.
pub fn to_xlsx(args: &Value) -> Result<Value, String> {
    let lang = lang(args);
    let pages = pages_of(args)?;
    let one = args.get("oneSheet").and_then(Value::as_bool).unwrap_or(false);
    // Pages without a table: words in columns as they stand.
    let loose = if pages.iter().any(|p| !list(p, "blocks").iter().any(|b| b["type"] == "table")) { pdfcore::api::call("pdf.tables", &json!({ "id": id(args)? }))? } else { json!([]) };
    let book = sheetcore::api::call("sheet.new", &json!({ "lang": lang }))?;
    let bid = book.get("id").cloned().ok_or("no workbook id")?;
    let result = (|| {
        let mut ops = Vec::new();
        let mut row = 0;
        let mut widths: Vec<f64> = Vec::new();
        for (i, page) in pages.iter().enumerate() {
            let sheet = if one { 0 } else { i };
            if !one || i == 0 {
                row = 0;
                widths.clear();
                let name = if one { if lang.starts_with("ko") { "문서".into() } else { "Document".into() } } else { page_name(&lang, page["page"].as_u64().unwrap_or(0) as usize + 1) };
                ops.push(if i > 0 { json!({ "op": "addSheet", "at": i, "name": name }) } else { json!({ "op": "renameSheet", "sheet": 0, "name": name }) });
            }
            let blocks = list(page, "blocks");
            if !blocks.iter().any(|b| b["type"] == "table") {
                let rows: Vec<Vec<String>> = loose
                    .as_array()
                    .and_then(|a| a.iter().find(|x| x["page"] == page["page"]))
                    .map(|x| list(x, "rows").iter().map(|r| r.as_array().map(|c| c.iter().map(|x| typed(x.as_str().unwrap_or(""))).collect()).unwrap_or_default()).collect())
                    .unwrap_or_default();
                if !rows.is_empty() {
                    let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
                    let n = rows.len();
                    ops.push(json!({ "op": "setMany", "sheet": sheet, "r": row, "c": 0, "rows": rows }));
                    if !one && cols > 1 {
                        ops.push(json!({ "op": "autoFit", "sheet": sheet, "cols": (0..cols).collect::<Vec<_>>() }));
                    }
                    row += n + 1;
                }
                continue;
            }
            for b in blocks {
                if b["type"] != "table" {
                    let t = words(b);
                    if !t.trim().is_empty() {
                        ops.push(json!({ "op": "set", "sheet": sheet, "r": row, "c": 0, "input": typed(&t) }));
                        let st = look(b);
                        if st != json!({}) {
                            ops.push(json!({ "op": "style", "sheet": sheet, "ranges": [{ "r1": row, "c1": 0, "r2": row, "c2": 0 }], "patch": st }));
                        }
                        row += 1;
                    }
                    continue;
                }
                if row > 0 {
                    row += 1;
                }
                let n = b["rows"].as_u64().unwrap_or(0) as usize;
                for (k, w) in list(b, "widths").iter().enumerate() {
                    let w = w.as_f64().unwrap_or(0.0) * 96.0 / 72.0;
                    if widths.len() <= k {
                        widths.push(w);
                    } else {
                        widths[k] = widths[k].max(w);
                    }
                }
                let cols = list(b, "widths").len().max(1);
                for c in list(b, "cells") {
                    let at = |k: &str| c[k].as_u64().unwrap_or(0) as usize;
                    let (r, k, h, w) = (row + at("r"), at("c"), at("h").max(1), at("w").max(1));
                    let range = json!({ "r1": r, "c1": k, "r2": r + h - 1, "c2": k + w - 1 });
                    let paras = list(c, "paras");
                    let text = paras.iter().map(words).collect::<Vec<_>>().join("\n");
                    if h * w > 1 {
                        ops.push(json!({ "op": "merge", "sheet": sheet, "range": range, "mode": "merge" }));
                    }
                    let mut st = paras.first().map_or_else(|| json!({}), look);
                    if let Some(f) = c["fill"].as_str() {
                        st["fill"] = json!(f);
                    }
                    if let Some(a) = paras.first().and_then(|p| p["align"].as_str()).filter(|a| matches!(*a, "center" | "right")) {
                        st["hAlign"] = json!(a);
                    }
                    st["vAlign"] = json!(if c["middle"] == true { "middle" } else { "top" });
                    if paras.len() > 1 || paras.iter().any(|p| num(p, "lines") > 1.0) {
                        st["wrap"] = json!(true);
                    }
                    ops.push(json!({ "op": "style", "sheet": sheet, "ranges": [range], "patch": st }));
                    if !text.trim().is_empty() {
                        ops.push(json!({ "op": "set", "sheet": sheet, "r": r, "c": k, "input": typed(&text) }));
                    }
                }
                if b["ruled"] == true && n > 0 {
                    ops.push(json!({ "op": "border", "sheet": sheet, "ranges": [{ "r1": row, "c1": 0, "r2": row + n - 1, "c2": cols - 1 }], "preset": "all", "style": "thin", "color": "#000000" }));
                }
                row += n + 1;
            }
            if one {
                row += 1;
            }
            for (k, w) in widths.iter().enumerate() {
                ops.push(json!({ "op": "colWidth", "sheet": sheet, "cols": [k], "width": w.clamp(24.0, 600.0).round() }));
            }
        }
        sheetcore::api::call("sheet.apply", &json!({ "id": bid, "ops": ops, "label": "PDF" }))?;
        sheetcore::api::call("sheet.save", &json!({ "id": bid, "format": "xlsx" }))
    })();
    let _ = sheetcore::api::call("sheet.close", &json!({ "id": bid }));
    result
}

/// `pdf.toPptx { id, pages?, background?: true, lang? }` → the .pptx file (base64): one slide per page, the page's
/// paragraphs as text boxes where they stood. With `background` the rest of the page is the slide's background and it
/// looks like the page; without, tables, pictures and coloured areas are objects of their own that can be changed.
pub fn to_pptx(args: &Value) -> Result<Value, String> {
    let id = id(args)?;
    let background = args.get("background").and_then(Value::as_bool).unwrap_or(true);
    let info = pdfcore::api::call("pdf.info", &json!({ "id": id }))?;
    let mut a = args.clone();
    a["pictures"] = json!(!background);
    let pages = pages_of(&a)?;
    if pages.is_empty() {
        return Err("the document has no pages".into());
    }
    let (sw, sh) = (num(&pages[0], "width"), num(&pages[0], "height"));
    let mut pres = slidecore::api::call("slide.new", &json!({ "lang": lang(args) }))?;
    let mut slides = Vec::new();
    for (i, page) in pages.iter().enumerate() {
        let (pw, ph) = (num(page, "width"), num(page, "height"));
        // Pages of another size are fitted in and centered.
        let k = (sw / pw).min(sh / ph);
        let (ox, oy) = ((sw - pw * k) / 2.0, (sh - ph * k) / 2.0);
        let para = |p: &Value| {
            let runs: Vec<Value> = list(p, "runs")
                .iter()
                .map(|r| {
                    let mut o = json!({ "text": r["text"], "size": (num(r, "size") * k * 10.0).round() / 10.0, "color": r["color"], "bold": r["bold"], "italic": r["italic"], "underline": r["underline"], "strike": r["strike"] });
                    if let Some(f) = r["font"].as_str().filter(|f| !f.is_empty()) {
                        o["font"] = json!(f);
                    }
                    match r["raise"].as_i64() {
                        Some(1) => o["baseline"] = json!(30),
                        Some(-1) => o["baseline"] = json!(-25),
                        _ => {}
                    }
                    o
                })
                .collect();
            json!({ "align": p["align"], "runs": runs })
        };
        let mut elements = Vec::new();
        let text_box = |p: &Value, elements: &mut Vec<Value>| {
            if words(p).trim().is_empty() {
                return;
            }
            let [x, y, w, h] = rect(p);
            let size = list(p, "runs").iter().map(|r| num(r, "size")).fold(1.0, f64::max);
            let lines = num(p, "lines").max(1.0);
            let mut t = para(p);
            if lines > 1.0 && num(p, "pitch") > 0.0 {
                t["lineSpacing"] = json!(((num(p, "pitch") / (size * 1.2)).clamp(0.6, 4.0) * 100.0).round() / 100.0);
            }
            // A little room so that a line does not break where the page's font was narrower.
            let room = if lines > 1.0 { size * 0.3 } else { w * 0.08 + size * 0.5 };
            let left = match p["align"].as_str() {
                Some("center") => room / 2.0,
                Some("right") => room,
                _ => 0.0,
            };
            elements.push(json!({
                "id": format!("p{}t{}", i + 1, elements.len() + 1), "type": "text",
                "x": ox + (x - left) * k, "y": oy + y * k, "w": (w + room) * k, "h": h * k,
                "text": { "paragraphs": [t], "insets": [0, 0, 0, 0], "autofit": "none", "wrap": lines > 1.0, "vAlign": "top" },
            }));
        };
        let blocks = list(page, "blocks");
        if !background {
            let tables: Vec<[f64; 4]> = blocks.iter().filter(|b| b["type"] == "table").map(rect).collect();
            for f in list(page, "fills") {
                let [x, y, w, h] = rect(f);
                let (cx, cy) = (x + w / 2.0, y + h / 2.0);
                if w * h > 1.0 && !tables.iter().any(|t| cx > t[0] && cx < t[0] + t[2] && cy > t[1] && cy < t[1] + t[3]) {
                    elements.push(json!({ "id": format!("p{}t{}", i + 1, elements.len() + 1), "type": "shape", "shape": "rect", "x": ox + x * k, "y": oy + y * k, "w": w * k, "h": h * k, "fill": { "type": "solid", "color": f["color"], "alpha": 1 }, "line": null, "text": null }));
                }
            }
        }
        for b in blocks {
            let [x, y, w, h] = rect(b);
            match b["type"].as_str() {
                Some("table") if background => {
                    for p in list(b, "cells").iter().flat_map(|c| list(c, "paras")) {
                        text_box(p, &mut elements);
                    }
                }
                Some("table") => {
                    let (rows, cols) = (b["rows"].as_u64().unwrap_or(1).max(1) as usize, list(b, "widths").len().max(1));
                    let empty = || json!({ "text": { "paragraphs": [{ "align": "left", "runs": [] }], "vAlign": "top", "insets": [3, 1, 3, 1] } });
                    let mut grid: Vec<Vec<Value>> = (0..rows).map(|_| (0..cols).map(|_| empty()).collect()).collect();
                    for c in list(b, "cells") {
                        let at = |k: &str| c[k].as_u64().unwrap_or(0) as usize;
                        let (r, q, ch, cw) = (at("r"), at("c"), at("h").max(1), at("w").max(1));
                        for (dr, line) in grid.iter_mut().enumerate().skip(r).take(ch) {
                            for (dc, cell) in line.iter_mut().enumerate().skip(q).take(cw) {
                                if dc > q {
                                    cell["hMerge"] = json!(true);
                                }
                                if dr > r {
                                    cell["vMerge"] = json!(true);
                                }
                            }
                        }
                        let Some(cell) = grid.get_mut(r).and_then(|l| l.get_mut(q)) else { continue };
                        if cw > 1 {
                            cell["gridSpan"] = json!(cw);
                        }
                        if ch > 1 {
                            cell["rowSpan"] = json!(ch);
                        }
                        if let Some(f) = c["fill"].as_str() {
                            cell["fill"] = json!({ "type": "solid", "color": f, "alpha": 1 });
                        }
                        if b["ruled"] == true {
                            let l = json!({ "color": "#000000", "width": 0.5, "dash": "solid", "alpha": 1 });
                            cell["borders"] = json!({ "t": l, "r": l, "b": l, "l": l });
                        }
                        cell["text"]["vAlign"] = json!(if c["middle"] == true { "middle" } else { "top" });
                        let paras: Vec<Value> = list(c, "paras").iter().map(para).collect();
                        if !paras.is_empty() {
                            cell["text"]["paragraphs"] = json!(paras);
                        }
                    }
                    let widths: Vec<f64> = list(b, "widths").iter().map(|w| w.as_f64().unwrap_or(40.0) * k).collect();
                    let heights = vec![h * k / rows as f64; rows];
                    elements.push(json!({
                        "id": format!("p{}t{}", i + 1, elements.len() + 1), "type": "table", "x": ox + x * k, "y": oy + y * k, "w": w * k, "h": h * k,
                        "table": { "rows": grid, "colWidths": widths, "rowHeights": heights, "firstRow": false, "bandRows": false, "style": "none" },
                    }));
                }
                Some("picture") => elements.push(json!({ "id": format!("p{}t{}", i + 1, elements.len() + 1), "type": "image", "x": ox + x * k, "y": oy + y * k, "w": w * k, "h": h * k, "src": b["src"] })),
                _ => text_box(b, &mut elements),
            }
        }
        let mut slide = json!({ "id": format!("s{}", i + 1), "layout": "blank", "elements": elements });
        if background {
            let scale = (2.0 * k).min(4.0);
            let png = pdfcore::api::call("pdf.render", &json!({ "id": id, "page": page["page"], "scale": scale, "annots": true, "noText": true }))?;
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

    /// A ruled table with a joined and a coloured cell under a heading.
    fn ruled() -> Value {
        let mut c = String::from("BT /F1 24 Tf 72 735 Td (Stock) Tj ET\n0.8 1 0.8 rg 72 550 100 25 re f 0 g 0.5 w\n");
        for y in [500, 525, 550, 575] {
            c += &format!("72 {y} m 372 {y} l S\n");
        }
        c += "72 500 m 72 575 l S 372 500 m 372 575 l S 172 500 m 172 575 l S 272 500 m 272 550 l S\n";
        for (x, y, t) in [(80, 558, "Name"), (180, 558, "Wide"), (80, 533, "007"), (180, 533, "1,234.5"), (280, 533, "1-2"), (80, 508, "b")] {
            c += &format!("BT /F1 10 Tf {x} {y} Td ({t}) Tj ET\n");
        }
        let bodies = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
            format!("<< /Length {} >>\nstream\n{c}\nendstream", c.len() + 1),
        ];
        let mut out = b"%PDF-1.7\n".to_vec();
        for (i, b) in bodies.iter().enumerate() {
            out.extend(format!("{} 0 obj\n{b}\nendobj\n", i + 1).bytes());
        }
        out.extend(b"trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF\n");
        crate::call("pdf.open", &json!({ "name": "t.pdf", "data": slidecore::util::b64_encode(&out) })).unwrap()
    }

    #[test]
    fn tables_stay_tables() {
        let id = ruled()["id"].clone();
        let x = crate::call("pdf.toXlsx", &json!({ "id": id })).unwrap();
        let book = crate::call("sheet.open", &json!({ "name": "t.xlsx", "data": x })).unwrap();
        let sheet = &book["sheets"][0];
        assert_eq!(sheet["merges"], json!([{ "r1": 2, "c1": 1, "r2": 2, "c2": 2 }]), "{sheet}");
        let t = crate::call("sheet.text", &json!({ "id": book["id"], "sheet": 0, "range": "A1:C5" })).unwrap().to_string();
        for s in ["Stock", "Wide", "007", "1,234.5", "1-2"] {
            assert!(t.contains(s), "{s} in {t}");
        }
        let p = crate::call("pdf.toPptx", &json!({ "id": id, "background": false })).unwrap();
        let pres = crate::call("slide.import", &json!({ "name": "t.pptx", "data": p })).unwrap();
        let e = pres["slides"][0]["elements"].as_array().unwrap();
        let t = e.iter().find(|e| e["type"] == "table").expect("a table");
        assert_eq!((t["table"]["rows"].as_array().unwrap().len(), &t["table"]["rows"][0][1]["gridSpan"]), (3, &json!(2)), "{t}");
        for f in ["docx", "odt", "rtf", "hwpx", "hwp", "doc", "md", "txt", "epub", "html"] {
            let d = crate::call("pdf.toDoc", &json!({ "id": id, "format": f })).unwrap_or_else(|e| panic!("{f}: {e}"));
            assert!(d.as_str().unwrap().len() > 20, "{f}");
            if ["docx", "odt", "rtf", "hwpx", "hwp"].contains(&f) {
                let doc = crate::call("import", &json!({ "name": format!("t.{f}"), "data": d })).unwrap_or_else(|e| panic!("{f}: {e}")).to_string();
                assert!(doc.contains("1,234.5") && doc.contains("Stock") && doc.to_lowercase().contains("table"), "{f}: {doc}");
            }
        }
    }
}
