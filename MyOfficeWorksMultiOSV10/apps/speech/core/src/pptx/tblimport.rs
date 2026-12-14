//! package tables: `a:tbl` → `table` element (style GUID + options, spans, margins, `vert`, anchor,
//! per-side borders incl. diagonals, bevels, fills, table effects) and embedded spreadsheet (XLSX) worksheets
//! (`p:oleObj` with a spreadsheet progId and an xlsx package) → `worksheet` element.
//! A child module of `import` (uses the importer's private helpers).

use super::*;

const NO_STYLE: &str = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";

impl Importer {
    fn tbl_border(&self, n: Option<&Node>) -> Option<Value> {
        let l = n?;
        if l.child("a:noFill").is_some() || (l.child("a:solidFill").is_none() && l.child("a:gradFill").is_none()) {
            return Some(json!({ "color": "#000000", "width": 0, "dash": "solid" }));
        }
        let color = l.child("a:solidFill").and_then(|f| self.theme.color_in(f, None)).unwrap_or_else(|| "#000000".into());
        let dash = match l.child("a:prstDash").and_then(|d| d.attr("val")).unwrap_or("solid") {
            "dash" | "sysDash" => "dash",
            "dot" | "sysDot" => "dot",
            "dashDot" | "sysDashDot" | "sysDashDotDot" => "dashDot",
            "lgDash" => "longDash",
            "lgDashDot" | "lgDashDotDot" => "longDashDot",
            _ => "solid",
        };
        let mut b = json!({ "color": color, "width": px(l.attr_f("w").unwrap_or(12700.0)), "dash": dash });
        if l.attr("cmpd") == Some("dbl") {
            b["compound"] = json!("dbl");
        }
        Some(b)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn table_from(&mut self, tbl: &Node, cnv: Option<&Node>, ctx: &Ctx, xf: &Xf, xfr: Option<(f64, f64, f64, f64)>, rot: f64, fh: bool, fv: bool) -> Option<Value> {
        let mut el = self.base("table", cnv, xf, xfr, rot, fh, fv, ctx);
        let cols: Vec<f64> = tbl.child("a:tblGrid").map(|g| g.children_named("a:gridCol").map(|c| px(c.attr_f("w").unwrap_or(0.0) * xf.ax)).collect()).unwrap_or_default();
        let ncol = cols.len();
        let mut rows = Vec::new();
        let mut base = self.default_lvls.clone();
        for l in base.iter_mut() {
            if l.size.is_none() {
                l.size = Some(18.0);
            }
        }
        let empty_tb = || json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "", "size": 18 }] }], "vAlign": "middle", "inset": { "l": 9.6, "t": 4.8, "r": 9.6, "b": 4.8 }, "autofit": "none", "wrap": true, "columns": 1 });
        for tr in tbl.children_named("a:tr") {
            let mut cells = Vec::new();
            for tc in tr.children_named("a:tc") {
                let tc_pr = tc.child("a:tcPr");
                let anchor = tc_pr.and_then(|p| p.attr("anchor"));
                let mut tb = match tc.child("a:txBody") {
                    Some(t) => self.text_body(t, ctx, &base, anchor, "top"),
                    None => empty_tb(),
                };
                let m = |k: &str, d: f64| px(tc_pr.and_then(|p| p.attr_f(k)).unwrap_or(d));
                tb["inset"] = json!({ "l": m("marL", 91440.0), "t": m("marT", 45720.0), "r": m("marR", 91440.0), "b": m("marB", 45720.0) });
                tb["vAlign"] = json!(match anchor {
                    Some("ctr") => "middle",
                    Some("b") => "bottom",
                    _ => "top",
                });
                match tc_pr.and_then(|p| p.attr("vert")) {
                    Some(v @ ("vert" | "vert270" | "wordArtVert" | "eaVert" | "wordArtVertRtl" | "mongolianVert")) => {
                        tb["dir"] = json!(match v {
                            "wordArtVertRtl" => "wordArtVert",
                            "mongolianVert" => "vert",
                            o => o,
                        });
                    }
                    _ => {}
                }
                // fill: only what the cell says (the style draws the rest)
                let fill = tc_pr.and_then(|p| {
                    p.elements().find(|c| matches!(c.name.as_str(), "a:noFill" | "a:solidFill" | "a:gradFill" | "a:blipFill" | "a:pattFill")).map(|_| p)
                });
                let fill = match fill {
                    Some(p) => self.fill_of(p, ctx, None).unwrap_or(Value::Null),
                    None => Value::Null,
                };
                let mut borders = Map::new();
                for (tag, k) in [("a:lnL", "l"), ("a:lnR", "r"), ("a:lnT", "t"), ("a:lnB", "b"), ("a:lnTlToBr", "d1"), ("a:lnBlToTr", "d2")] {
                    if let Some(bv) = self.tbl_border(tc_pr.and_then(|p| p.child(tag))) {
                        borders.insert(k.into(), bv);
                    }
                }
                let merged = tc.attr_bool("hMerge").unwrap_or(false) || tc.attr_bool("vMerge").unwrap_or(false);
                let mut cell = json!({
                    "text": tb, "fill": fill,
                    "rowSpan": tc.attr_f("rowSpan").unwrap_or(1.0).max(1.0),
                    "colSpan": tc.attr_f("gridSpan").unwrap_or(1.0).max(1.0),
                    "merged": merged
                });
                if !borders.is_empty() {
                    cell["borders"] = Value::Object(borders);
                }
                if let Some(bv) = tc_pr.and_then(|p| p.path("a:cell3D/a:bevel")) {
                    cell["bevel"] = json!({ "kind": bv.attr("prst").unwrap_or("circle"), "w": px(bv.attr_f("w").unwrap_or(76200.0)), "h": px(bv.attr_f("h").unwrap_or(76200.0)) });
                }
                cells.push(cell);
            }
            while cells.len() < ncol {
                cells.push(json!({ "text": empty_tb(), "fill": null, "rowSpan": 1, "colSpan": 1, "merged": false }));
            }
            rows.push(json!({ "h": px(tr.attr_f("h").unwrap_or(370840.0) * xf.ay), "cells": cells }));
        }
        let tp = tbl.child("a:tblPr");
        let flag = |k: &str| tp.and_then(|p| p.attr_bool(k)).unwrap_or(false);
        // the style: a:tableStyleId, else ppt/tableStyles.xml's default; none at all = No Style, No Grid
        let sid = tp.and_then(|p| p.child("a:tableStyleId")).map(|n| n.text().trim().to_ascii_uppercase()).filter(|g| g.starts_with('{'));
        let sid = sid.or_else(|| tp.and_then(|p| p.child("a:tblStyle")).and_then(|n| n.attr("styleId")).map(|g| g.to_ascii_uppercase())).unwrap_or_else(|| NO_STYLE.to_string());
        el["cols"] = json!(cols);
        el["rows"] = json!(rows);
        el["w"] = json!(cols.iter().sum::<f64>());
        el["style"] = json!({ "styleId": sid, "header": flag("firstRow"), "banded": flag("bandRow"), "firstCol": flag("firstCol"), "lastCol": flag("lastCol"), "totalRow": flag("lastRow"), "bandedCols": flag("bandCol"),
            "headerRows": 1, "headerCols": 1, "footerRows": 1, "bandColor": null, "rules": [], "borderColor": "#bfc5cc", "borderWidth": 1, "accent": "theme:accent1" });
        if let Some(p) = tp {
            self.effects_of(p, &mut el);
        }
        Some(el)
    }

    /// An embedded spreadsheet (XLSX) workbook (spreadsheet progId, xlsx package) → `worksheet` (cells as typed: formulas with '=').
    #[allow(clippy::too_many_arguments)]
    pub(super) fn worksheet_from(&mut self, ole: &Node, cnv: Option<&Node>, ctx: &Ctx, xf: &Xf, xfr: Option<(f64, f64, f64, f64)>, rot: f64, fh: bool, fv: bool) -> Option<Value> {
        if !ole.attr("progId").map(|p| p.starts_with("Excel.Sheet")).unwrap_or(false) {
            return None;
        }
        let rel = ole.attr("r:id").and_then(|r| ctx.rels.get(r))?.clone();
        if rel.external {
            return None;
        }
        let bytes = self.zip.get(&rel.target)?.to_vec();
        if !bytes.starts_with(b"PK") {
            return None; // an old binary workbook: stays an attachment
        }
        let z = crate::zip::read(&bytes).ok()?;
        let (cells, col_w) = sheet_cells(&z)?;
        let mut el = self.base("worksheet", cnv, xf, xfr, rot, fh, fv, ctx);
        el["cells"] = json!(cells);
        el["colW"] = json!(col_w);
        el["rowH"] = json!(cells.iter().map(|_| 22).collect::<Vec<_>>());
        el["fmt"] = json!({});
        el["look"] = json!({});
        el["fontSize"] = json!(11);
        el["showGrid"] = json!(true);
        el["showHeaders"] = json!(false);
        Some(el)
    }
}

/// First worksheet of an xlsx: cells as typed ('=' + formula, else the value), column widths in px.
fn sheet_cells(z: &crate::zip::Zip) -> Option<(Vec<Vec<String>>, Vec<f64>)> {
    let mut strings: Vec<String> = Vec::new();
    if let Some(sst) = z.get("xl/sharedStrings.xml").and_then(|b| crate::xml::parse(b).ok()) {
        for si in sst.elements() {
            let mut ts = Vec::new();
            si.find_all("x:t", &mut ts);
            strings.push(ts.iter().map(|t| t.text()).collect::<String>());
        }
    }
    let mut path = "xl/worksheets/sheet1.xml".to_string();
    if let (Some(wb), Some(rels)) = (z.get("xl/workbook.xml").and_then(|b| crate::xml::parse(b).ok()), z.get("xl/_rels/workbook.xml.rels").and_then(|b| crate::xml::parse(b).ok())) {
        if let Some(rid) = wb.find("x:sheet").and_then(|s| s.attr("r:id")) {
            if let Some(t) = rels.children_named("Relationship").find(|r| r.attr("Id") == Some(rid)).and_then(|r| r.attr("Target")) {
                path = if let Some(abs) = t.strip_prefix('/') { abs.to_string() } else { format!("xl/{t}") };
            }
        }
    }
    let root = crate::xml::parse(z.get(&path)?).ok()?;
    let mut grid: Vec<Vec<String>> = Vec::new();
    let data = root.find("x:sheetData")?;
    let col_index = |letters: &str| -> usize {
        let mut n = 0usize;
        for c in letters.bytes() {
            if c.is_ascii_alphabetic() {
                n = n * 26 + (c.to_ascii_uppercase() - b'A' + 1) as usize;
            }
        }
        n.saturating_sub(1)
    };
    for (ri, row) in data.children_named("x:row").enumerate() {
        let r = row.attr_f("r").map(|v| v as usize - 1).unwrap_or(ri).min(1000);
        if grid.len() <= r {
            grid.resize(r + 1, Vec::new());
        }
        for (ci, c) in row.children_named("x:c").enumerate() {
            let col = c.attr("r").map(col_index).unwrap_or(ci).min(200);
            let v = c.child("x:v").map(|v| v.text()).unwrap_or_default();
            let txt = if let Some(f) = c.child("x:f").map(|f| f.text()).filter(|f| !f.is_empty()) {
                format!("={f}")
            } else {
                match c.attr("t") {
                    Some("s") => v.trim().parse::<usize>().ok().and_then(|i| strings.get(i).cloned()).unwrap_or_default(),
                    Some("inlineStr") => {
                        let mut ts = Vec::new();
                        c.find_all("x:t", &mut ts);
                        ts.iter().map(|t| t.text()).collect()
                    }
                    Some("b") => if v.trim() == "1" { "TRUE".into() } else { "FALSE".into() },
                    _ => v,
                }
            };
            let row = &mut grid[r];
            if row.len() <= col {
                row.resize(col + 1, String::new());
            }
            row[col] = txt;
        }
    }
    let nc = grid.iter().map(|r| r.len()).max().unwrap_or(0).max(1);
    for r in grid.iter_mut() {
        r.resize(nc, String::new());
    }
    if grid.is_empty() {
        grid.push(vec![String::new()]);
    }
    let mut col_w = vec![72.0; nc];
    if let Some(cols) = root.find("x:cols") {
        for c in cols.children_named("x:col") {
            let (lo, hi) = (c.attr_f("min").unwrap_or(1.0) as usize, c.attr_f("max").unwrap_or(1.0) as usize);
            let w = (c.attr_f("width").unwrap_or(9.14) * 7.0 + 5.0).round();
            for i in lo.max(1)..=hi.min(nc) {
                col_w[i - 1] = w;
            }
        }
    }
    Some((grid, col_w))
}
