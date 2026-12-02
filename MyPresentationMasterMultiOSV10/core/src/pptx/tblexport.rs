//! package tables: native PowerPoint tables (`a:tbl`) and the embedded Excel worksheet object.
//!
//! * table style by GUID (`a:tableStyleId`; PowerPoint's built-in GUIDs and the app's Keynote-like
//!   styles, whose definitions go to `ppt/tableStyles.xml`), style options (`firstRow` … `bandCol`),
//!   table effects (`a:effectLst` in `a:tblPr`)
//! * per cell: `gridSpan` / `rowSpan` / `hMerge` / `vMerge`, `marL/R/T/B`, `vert`, `anchor`,
//!   borders `lnL lnR lnT lnB lnTlToBr lnBlToTr` (width, dash, colour; width 0 = no line),
//!   `cell3D` bevels, fills; Keynote extras (header/footer counts, alternating colour, conditional
//!   highlighting) come baked by the page as `_tblBake` (explicit fills / text colours)
//! * `worksheet` → `p:oleObj progId="Excel.Sheet.12"` + `ppt/embeddings/*.xlsx` (formulas with cached
//!   values) + the picture the page made (`_sheetPng`)
//! A child module of `export` (it uses the exporter's private helpers).

use super::*;
use serde_json::json;

const NO_STYLE: &str = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";
pub(super) const DASHES: [(&str, &str); 6] = [("solid", "solid"), ("dash", "dash"), ("dot", "sysDot"), ("dashDot", "dashDot"), ("longDash", "lgDash"), ("longDashDot", "lgDashDot")];
pub(super) const BEVELS: [&str; 12] = ["circle", "relaxedInset", "cross", "coolSlant", "angle", "softRound", "convex", "slope", "divot", "riblet", "hardEdge", "artDeco"];

impl<'a> Ex<'a> {
    fn tbl_line(&self, tag: &str, b: Option<&Value>) -> String {
        let Some(b) = b.filter(|v| v.is_object()) else { return String::new() };
        let w = fd(b, "width", 0.0);
        if w <= 0.0 {
            return format!("<a:{tag} w=\"12700\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:noFill/></a:{tag}>");
        }
        let dash = DASHES.iter().find(|(k, _)| *k == sd(b, "dash", "solid")).map(|(_, v)| *v).unwrap_or("solid");
        let cmpd = if sd(b, "compound", "") == "dbl" { "dbl" } else { "sng" };
        format!(
            "<a:{tag} w=\"{}\" cap=\"flat\" cmpd=\"{cmpd}\" algn=\"ctr\"><a:solidFill>{}</a:solidFill><a:prstDash val=\"{dash}\"/><a:round/><a:headEnd type=\"none\" w=\"med\" len=\"med\"/><a:tailEnd type=\"none\" w=\"med\" len=\"med\"/></a:{tag}>",
            emu(w).clamp(0, 20116800),
            self.clr(sd(b, "color", "#000000"), 1.0)
        )
    }

    /// `a:graphicFrame` with a native `a:tbl`.
    pub(super) fn table_native(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let cols: Vec<f64> = arr(el, "cols").iter().map(|c| c.as_f64().unwrap_or(100.0).max(1.0)).collect();
        let rows = arr(el, "rows");
        let nc = cols.len().max(rows.iter().map(|r| arr(r, "cells").len()).max().unwrap_or(0)).max(1);
        let nr = rows.len().max(1);
        let col_w: Vec<f64> = (0..nc).map(|i| cols.get(i).copied().unwrap_or(100.0)).collect();
        let style = el.get("style").cloned().unwrap_or(Value::Null);
        let style_id = s(&style, "styleId").filter(|g| g.starts_with('{')).map(|g| g.to_ascii_uppercase());
        let legacy = style_id.is_none();
        let bake = el.get("_tblBake").cloned().unwrap_or(Value::Null);
        // merge ownership
        let mut owner: Vec<Vec<Option<(usize, usize)>>> = vec![vec![None; nc]; nr];
        for (r, row) in rows.iter().enumerate() {
            for (c, cell) in arr(row, "cells").iter().enumerate().take(nc) {
                if b(cell, "merged") || owner[r][c].is_some() {
                    continue;
                }
                let rs = (fd(cell, "rowSpan", 1.0).max(1.0) as usize).min(nr - r);
                let cs = (fd(cell, "colSpan", 1.0).max(1.0) as usize).min(nc - c);
                for rr in r..r + rs {
                    for cc in c..c + cs {
                        if owner[rr][cc].is_none() {
                            owner[rr][cc] = Some((r, c));
                        }
                    }
                }
            }
        }
        let flag = |k: &str| style.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
        let (header, banded, first_col, last_col, total_row, band_col) = (flag("header"), flag("banded"), flag("firstCol"), flag("lastCol"), flag("totalRow"), flag("bandedCols"));
        // legacy look (tables made before the style gallery): explicit fills and borders
        let accent = sd(&style, "accent", "theme:accent1").to_string();
        let lbw = fd(&style, "borderWidth", 1.0);
        let lbc = sd(&style, "borderColor", "#BFC5CC").to_string();
        let legacy_border = json!({ "width": lbw, "color": lbc, "dash": "solid" });
        let mut grid = String::new();
        for w in &col_w {
            let _ = write!(grid, "<a:gridCol w=\"{}\"/>", emu(*w));
        }
        let mut trs = String::new();
        let mut total_h = 0.0;
        for r in 0..nr {
            let row = rows.get(r).cloned().unwrap_or(Value::Null);
            let rh = fd(&row, "h", 40.0).max(1.0);
            total_h += rh;
            let cells = arr(&row, "cells");
            let mut tcs = String::new();
            for c in 0..nc {
                let cell = cells.get(c).cloned().unwrap_or(Value::Null);
                let mut attrs = String::new();
                match owner[r][c] {
                    Some((ar, ac)) if (ar, ac) == (r, c) => {
                        let rs = (fd(&cell, "rowSpan", 1.0).max(1.0) as usize).min(nr - r);
                        let cs = (fd(&cell, "colSpan", 1.0).max(1.0) as usize).min(nc - c);
                        if cs > 1 {
                            let _ = write!(attrs, " gridSpan=\"{cs}\"");
                        }
                        if rs > 1 {
                            let _ = write!(attrs, " rowSpan=\"{rs}\"");
                        }
                    }
                    Some((ar, ac)) => {
                        if c > ac {
                            attrs.push_str(" hMerge=\"1\"");
                        }
                        if r > ar {
                            attrs.push_str(" vMerge=\"1\"");
                        }
                    }
                    None => {}
                }
                // baked Keynote looks (explicit fill / text colour / bold) for this cell
                let bk = bake.get(r).and_then(|x| x.get(c)).filter(|v| v.is_object()).cloned();
                let mut tb = cell.get("text").cloned().unwrap_or(Value::Null);
                if let Some(bk) = &bk {
                    if s(bk, "color").is_some() || bk.get("b").is_some() {
                        if let Some(ps) = tb.get_mut("paragraphs").and_then(|v| v.as_array_mut()) {
                            for para in ps {
                                if let Some(runs) = para.get_mut("runs").and_then(|v| v.as_array_mut()) {
                                    for run in runs {
                                        if let Some(o) = run.as_object_mut() {
                                            if let Some(col) = s(bk, "color") {
                                                if !o.get("color").map(|v| v.is_string()).unwrap_or(false) || b(bk, "force") {
                                                    o.insert("color".into(), json!(col));
                                                }
                                            }
                                            if b(bk, "b") && !o.contains_key("b") {
                                                o.insert("b".into(), json!(true));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                let txb = self.txbody(p, &tb, "a:txBody", 2);
                let ins = tb.get("inset").cloned().unwrap_or(Value::Null);
                let anchor = match sd(&tb, "vAlign", "middle") {
                    "middle" => "ctr",
                    "bottom" => "b",
                    _ => "t",
                };
                let vert = match sd(&tb, "dir", "") {
                    "vert" => " vert=\"vert\"",
                    "vert270" => " vert=\"vert270\"",
                    "wordArtVert" => " vert=\"wordArtVert\"",
                    "eaVert" => " vert=\"eaVert\"",
                    _ => "",
                };
                // fill: explicit cell fill, baked look, legacy look, else the style's
                let fill = match cell.get("fill").filter(|f| f.is_object()) {
                    Some(f) => {
                        let x = self.fill(p, Some(f), 1.0);
                        if x.is_empty() { "<a:noFill/>".to_string() } else { x }
                    }
                    None => match bk.as_ref().and_then(|x| s(x, "fill")) {
                        Some(fc) => format!("<a:solidFill>{}</a:solidFill>", self.clr(fc, 1.0)),
                        None if legacy => {
                            if header && r == 0 || first_col && c == 0 {
                                format!("<a:solidFill>{}</a:solidFill>", self.clr(&accent, 1.0))
                            } else if banded && (r + usize::from(!header)) % 2 == 1 {
                                if let Some(sc) = accent.strip_prefix("theme:").and_then(scheme_for_theme) {
                                    format!("<a:solidFill><a:schemeClr val=\"{sc}\"><a:lumMod val=\"20000\"/><a:lumOff val=\"80000\"/></a:schemeClr></a:solidFill>")
                                } else {
                                    "<a:solidFill><a:srgbClr val=\"F2F2F2\"/></a:solidFill>".to_string()
                                }
                            } else {
                                "<a:noFill/>".to_string()
                            }
                        }
                        None => String::new(),
                    },
                };
                // borders: explicit sides (legacy tables: every side)
                let bd = cell.get("borders").cloned().unwrap_or(Value::Null);
                let side = |k: &str| -> Option<Value> { bd.get(k).filter(|v| v.is_object()).cloned().or_else(|| if legacy && k.len() == 1 { Some(legacy_border.clone()) } else { None }) };
                let mut lines = String::new();
                for (k, tag) in [("l", "lnL"), ("r", "lnR"), ("t", "lnT"), ("b", "lnB"), ("d1", "lnTlToBr"), ("d2", "lnBlToTr")] {
                    lines.push_str(&self.tbl_line(tag, side(k).as_ref()));
                }
                let mut cell3d = String::new();
                if let Some(bv) = cell.get("bevel").filter(|v| v.is_object()) {
                    let kind = sd(bv, "kind", "circle");
                    if BEVELS.contains(&kind) {
                        let _ = write!(
                            cell3d,
                            "<a:cell3D><a:bevel w=\"{}\" h=\"{}\" prst=\"{kind}\"/><a:lightRig rig=\"threePt\" dir=\"t\"/></a:cell3D>",
                            emu(fd(bv, "w", 4.0).max(0.0)),
                            emu(fd(bv, "h", 4.0).max(0.0))
                        );
                    }
                }
                let _ = write!(
                    tcs,
                    "<a:tc{attrs}>{txb}<a:tcPr marL=\"{}\" marR=\"{}\" marT=\"{}\" marB=\"{}\"{vert} anchor=\"{anchor}\">{lines}{cell3d}{fill}</a:tcPr></a:tc>",
                    emu(fd(&ins, "l", 9.6).max(0.0)),
                    emu(fd(&ins, "r", 9.6).max(0.0)),
                    emu(fd(&ins, "t", 4.8).max(0.0)),
                    emu(fd(&ins, "b", 4.8).max(0.0)),
                );
            }
            let _ = write!(trs, "<a:tr h=\"{}\">{tcs}</a:tr>", emu(rh));
        }
        let mut tbl_pr = String::new();
        for (on, k) in [(header, "firstRow"), (first_col, "firstCol"), (total_row, "lastRow"), (last_col, "lastCol"), (banded, "bandRow"), (band_col, "bandCol")] {
            if on {
                let _ = write!(tbl_pr, " {k}=\"1\"");
            }
        }
        let fx = self.effects(el);
        let sid = match &style_id {
            Some(g) => format!("<a:tableStyleId>{g}</a:tableStyleId>"),
            None => format!("<a:tableStyleId>{NO_STYLE}</a:tableStyleId>"),
        };
        let cnv = self.cnvpr(p, el, id, "Table", None, "");
        let total_w: f64 = col_w.iter().sum();
        let _ = write!(
            out,
            "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></p:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\"><a:tbl><a:tblPr{tbl_pr}>{fx}{sid}</a:tblPr><a:tblGrid>{grid}</a:tblGrid>{trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>",
            emu(fd(el, "x", 0.0)),
            emu(fd(el, "y", 0.0)),
            emu(total_w),
            emu(total_h)
        );
    }

    /// `worksheet` → embedded Excel workbook (OLE) shown as its picture.
    pub(super) fn worksheet_ole(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let xlsx = sheet_xlsx(el).unwrap_or_default();
        let mut k = 1;
        while self.files.iter().any(|(n, _)| n == &format!("ppt/embeddings/Microsoft_Excel_Sheet{k}.xlsx")) {
            k += 1;
        }
        let path = format!("embeddings/Microsoft_Excel_Sheet{k}.xlsx");
        self.defaults.entry("xlsx".into()).or_insert(crate::xlsx::CT_XLSX.into());
        self.files.push((format!("ppt/{path}"), xlsx));
        let rid = p.rels.add("package", &format!("{}{path}", p.up), false);
        // the picture: the page's PNG, else a light placeholder
        let png = s(el, "_sheetPng").map(crate::offcrypto::b64_decode).filter(|b| b.starts_with(&[0x89, b'P', b'N', b'G']));
        let img = match png {
            Some(bytes) => {
                self.defaults.entry("png".into()).or_insert("image/png".into());
                self.media_n += 1;
                let rel = format!("media/media{}.png", self.media_n);
                self.files.push((format!("ppt/{rel}"), bytes));
                p.rels.add("image", &format!("{}{rel}", p.up), false)
            }
            None => self.picture_rel(p, None),
        };
        let cnv = self.cnvpr(p, el, id, "Worksheet", Some("myspeech:worksheet"), "");
        let (w, h) = (emu(fd(el, "w", 400.0).max(1.0)), emu(fd(el, "h", 120.0).max(1.0)));
        let _ = write!(
            out,
            "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/presentationml/2006/ole\"><p:oleObj name=\"Worksheet\" r:id=\"{rid}\" imgW=\"{w}\" imgH=\"{h}\" progId=\"Excel.Sheet.12\"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id=\"0\" name=\"\"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{img}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>",
            self.xfrm(el, "p:xfrm"),
            self.xfrm(el, "a:xfrm")
        );
    }
}

/// `ppt/tableStyles.xml`: the definitions of every table style the deck uses (PowerPoint's own XML).
pub(super) fn table_styles_xml(doc: &Value) -> String {
    let mut used: Vec<String> = Vec::new();
    fn walk(list: &[Value], used: &mut Vec<String>) {
        for e in list {
            if sd(e, "type", "") == "table" {
                let g = e.get("style").and_then(|st| s(st, "styleId")).map(|g| g.to_ascii_uppercase()).unwrap_or_else(|| NO_STYLE.to_string());
                if !used.contains(&g) {
                    used.push(g);
                }
            }
            walk(arr(e, "children"), used);
        }
    }
    for sl in arr(doc, "slides") {
        walk(arr(sl, "elements"), &mut used);
    }
    let mut x = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<a:tblStyleLst xmlns:a=\"{NS_A}\" def=\"{}\">", super::tblstyles::DEFAULT_STYLE);
    for g in &used {
        if let Some(def) = super::tblstyles::style_xml(g) {
            x.push_str(def);
        }
    }
    x.push_str("</a:tblStyleLst>");
    x
}

fn num_s(v: f64) -> String {
    if v == v.trunc() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

/// A one-sheet workbook from a `worksheet` element: values (from `_sheet`, cached by the page) and
/// formulas (`<f>`), column widths, bold / italic cells, number formats.
pub fn sheet_xlsx(el: &Value) -> Result<Vec<u8>, String> {
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
    let cells = arr(el, "cells");
    let cached = el.get("_sheet").cloned().unwrap_or(Value::Null);
    let look = el.get("look").cloned().unwrap_or(Value::Null);
    let fmt = el.get("fmt").cloned().unwrap_or(Value::Null);
    let mut strings: Vec<String> = Vec::new();
    // styles: 0 normal, then one xf per (bold, italic, numFmt) combination
    let mut xfs: Vec<(bool, bool, u32)> = vec![(false, false, 0)];
    let mut num_fmts: Vec<(u32, String)> = Vec::new();
    let mut sheet = String::new();
    let ncol = cells.iter().map(|r| r.as_array().map(|a| a.len()).unwrap_or(0)).max().unwrap_or(1).max(1);
    for (ri, row) in cells.iter().enumerate() {
        let _ = write!(sheet, "<row r=\"{}\">", ri + 1);
        for (ci, raw) in row.as_array().cloned().unwrap_or_default().iter().enumerate() {
            let rf = format!("{}{}", crate::xlsx::col_letter(ci), ri + 1);
            let raw_s = raw.as_str().unwrap_or("").to_string();
            let cv = cached.get(ri).and_then(|r| r.get(ci)).cloned().unwrap_or(Value::Null);
            let v = cv.get("v").cloned().unwrap_or(Value::Null);
            let f = s(&cv, "f").map(|x| x.to_string()).or_else(|| raw_s.strip_prefix('=').filter(|x| !x.is_empty()).map(|x| x.to_string()));
            // style index
            let lk = look.get(&rf).cloned().unwrap_or(Value::Null);
            let nf = fmt.get(&rf).cloned().unwrap_or(Value::Null);
            let nf_id: u32 = match sd(&nf, "kind", "auto") {
                "number" => {
                    let d = fd(&nf, "decimals", 2.0).clamp(0.0, 10.0) as usize;
                    let code = format!("{}{}", if b(&nf, "sep") || nf.get("sep").is_none() { "#,##0" } else { "0" }, if d > 0 { format!(".{}", "0".repeat(d)) } else { String::new() });
                    custom_fmt(&mut num_fmts, code)
                }
                "currency" => {
                    let d = fd(&nf, "decimals", 2.0).clamp(0.0, 10.0) as usize;
                    let sym = sd(&nf, "symbol", "$");
                    custom_fmt(&mut num_fmts, format!("\"{}\"#,##0{}", sym, if d > 0 { format!(".{}", "0".repeat(d)) } else { String::new() }))
                }
                "percent" => {
                    let d = fd(&nf, "decimals", 0.0).clamp(0.0, 10.0) as usize;
                    custom_fmt(&mut num_fmts, format!("0{}%", if d > 0 { format!(".{}", "0".repeat(d)) } else { String::new() }))
                }
                "date" => 14,
                _ => 0,
            };
            let key = (b(&lk, "b"), b(&lk, "i"), nf_id);
            let si = match xfs.iter().position(|x| *x == key) {
                Some(i) => i,
                None => {
                    xfs.push(key);
                    xfs.len() - 1
                }
            };
            let sa = if si > 0 { format!(" s=\"{si}\"") } else { String::new() };
            let fx = f.as_ref().map(|f| format!("<f>{}</f>", esc(f))).unwrap_or_default();
            match (&v, f.is_some()) {
                (Value::Number(n), _) => {
                    let _ = write!(sheet, "<c r=\"{rf}\"{sa}>{fx}<v>{}</v></c>", num_s(n.as_f64().unwrap_or(0.0)));
                }
                (Value::Bool(bv), _) => {
                    let _ = write!(sheet, "<c r=\"{rf}\"{sa} t=\"b\">{fx}<v>{}</v></c>", u8::from(*bv));
                }
                (Value::String(t), true) => {
                    let ty = if t.starts_with('#') { "e" } else { "str" };
                    let _ = write!(sheet, "<c r=\"{rf}\"{sa} t=\"{ty}\">{fx}<v>{}</v></c>", esc(t));
                }
                _ => {
                    // no cached value: the typed text (numbers as numbers)
                    if let Some(f) = &f {
                        let _ = write!(sheet, "<c r=\"{rf}\"{sa}><f>{}</f></c>", esc(f));
                    } else if let Ok(n) = raw_s.trim().replace(',', "").parse::<f64>() {
                        let _ = write!(sheet, "<c r=\"{rf}\"{sa}><v>{}</v></c>", num_s(n));
                    } else if !raw_s.is_empty() {
                        let t = match &v {
                            Value::String(t) => t.clone(),
                            _ => raw_s.clone(),
                        };
                        let i = strings.iter().position(|x| *x == t).unwrap_or_else(|| {
                            strings.push(t.clone());
                            strings.len() - 1
                        });
                        let _ = write!(sheet, "<c r=\"{rf}\"{sa} t=\"s\"><v>{i}</v></c>");
                    }
                }
            }
        }
        sheet.push_str("</row>");
    }
    let nrow = cells.len().max(1);
    let mut cols_xml = String::new();
    let col_w = arr(el, "colW");
    if !col_w.is_empty() {
        cols_xml.push_str("<cols>");
        for (i, w) in col_w.iter().enumerate() {
            // px → character widths (Calibri 11: 7 px per character + 5 px padding)
            let cw = ((w.as_f64().unwrap_or(64.0) - 5.0) / 7.0).max(1.0);
            let _ = write!(cols_xml, "<col min=\"{n}\" max=\"{n}\" width=\"{:.2}\" customWidth=\"1\"/>", cw, n = i + 1);
        }
        cols_xml.push_str("</cols>");
    }
    let dim = format!("A1:{}{}", crate::xlsx::col_letter(ncol - 1), nrow);
    let grid = if el.get("showGrid").and_then(|v| v.as_bool()) == Some(false) { " showGridLines=\"0\"" } else { "" };
    let heads = if el.get("showHeaders").and_then(|v| v.as_bool()) == Some(false) { " showRowColHeaders=\"0\"" } else { "" };
    let sheet_xml = format!("{head}<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><dimension ref=\"{dim}\"/><sheetViews><sheetView{grid}{heads} tabSelected=\"1\" workbookViewId=\"0\"/></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>{cols_xml}<sheetData>{sheet}</sheetData><pageMargins left=\"0.7\" right=\"0.7\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\"/></worksheet>");
    let mut sst = format!("{head}<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" count=\"{n}\" uniqueCount=\"{n}\">", n = strings.len());
    for t in &strings {
        let _ = write!(sst, "<si><t xml:space=\"preserve\">{}</t></si>", esc(t));
    }
    sst.push_str("</sst>");
    let mut nf_xml = String::new();
    if !num_fmts.is_empty() {
        let _ = write!(nf_xml, "<numFmts count=\"{}\">", num_fmts.len());
        for (i, code) in &num_fmts {
            let _ = write!(nf_xml, "<numFmt numFmtId=\"{i}\" formatCode=\"{}\"/>", esc(code));
        }
        nf_xml.push_str("</numFmts>");
    }
    let mut xf_xml = String::new();
    for (bo, it, nf) in &xfs {
        let font = u32::from(*bo) + 2 * u32::from(*it);
        let _ = write!(xf_xml, "<xf numFmtId=\"{nf}\" fontId=\"{font}\" fillId=\"0\" borderId=\"0\" xfId=\"0\"{}{}/>", if *nf > 0 { " applyNumberFormat=\"1\"" } else { "" }, if font > 0 { " applyFont=\"1\"" } else { "" });
    }
    let styles = format!("{head}<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">{nf_xml}<fonts count=\"4\"><font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font><font><i/><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font><font><b/><i/><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"{}\">{xf_xml}</cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>", xfs.len());
    let workbook = format!("{head}<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><bookViews><workbookView xWindow=\"0\" yWindow=\"0\" windowWidth=\"16000\" windowHeight=\"9000\"/></bookViews><sheets><sheet name=\"Sheet1\" sheetId=\"1\" r:id=\"rId1\"/></sheets><calcPr calcId=\"191029\" fullCalcOnLoad=\"1\"/></workbook>");
    let wb_rels = format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/></Relationships>");
    let root_rels = format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
    let ct = format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/></Types>");
    let mut z = crate::zip::ZipWriter::new();
    z.add("[Content_Types].xml", ct.as_bytes(), true)?;
    z.add("_rels/.rels", root_rels.as_bytes(), true)?;
    z.add("xl/workbook.xml", workbook.as_bytes(), true)?;
    z.add("xl/_rels/workbook.xml.rels", wb_rels.as_bytes(), true)?;
    z.add("xl/worksheets/sheet1.xml", sheet_xml.as_bytes(), true)?;
    z.add("xl/styles.xml", styles.as_bytes(), true)?;
    z.add("xl/sharedStrings.xml", sst.as_bytes(), true)?;
    z.finish()
}
fn custom_fmt(list: &mut Vec<(u32, String)>, code: String) -> u32 {
    if let Some((i, _)) = list.iter().find(|(_, c)| *c == code) {
        return *i;
    }
    let id = 164 + list.len() as u32;
    list.push((id, code));
    id
}
