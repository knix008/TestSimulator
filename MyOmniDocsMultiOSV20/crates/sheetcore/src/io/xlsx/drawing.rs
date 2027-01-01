//! Shapes and pictures of a worksheet's drawing part: written and read with the presentation core's
//! DrawingML (slidecore), placed by the cells they hold on to.

use super::EMU_PER_PX;
use crate::model::Sheet;
use crate::shapes::{self, Grid, Shape};
use crate::util::{attr, child, xml_escape, Node, ZipIn};
use crate::Workbook;
use slidecore::model::El;
use slidecore::pptx::{Drawing, DrawingReader};
use std::fmt::Write;

fn emu(px: f64) -> i64 {
    (px * EMU_PER_PX).round() as i64
}

/// The from and to markers of a box (px).
pub(super) fn markers(grid: &Grid, x: f64, y: f64, w: f64, h: f64) -> String {
    let mark = |tag: &str, px: f64, py: f64| {
        let ((c, co), (r, ro)) = (grid.cols().locate(px.max(0.0)), grid.rows().locate(py.max(0.0)));
        format!("<xdr:{tag}><xdr:col>{c}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{r}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:{tag}>", emu(co), emu(ro))
    };
    format!("{}{}", mark("from", x, y), mark("to", x + w, y + h))
}

/// The px of a from or to marker.
pub(super) fn marker(grid: &Grid, n: Node) -> (f64, f64) {
    let num = |name: &str| child(n, name).and_then(|c| c.text()).and_then(|t| t.trim().parse::<f64>().ok()).unwrap_or(0.0);
    let at = |axis: &shapes::Axis, i: f64, off: f64| {
        let i = i.max(0.0) as u32;
        // An offset past the line's end counts to its end (a hidden line has no room).
        axis.start(i) + (off / EMU_PER_PX).min(axis.size(i)).max(0.0)
    };
    (at(grid.cols(), num("col"), num("colOff")), at(grid.rows(), num("row"), num("rowOff")))
}

/// Whether a drawing has shapes or pictures to write.
pub(super) fn any(sheet: &Sheet) -> bool {
    !sheet.shapes.is_empty() || sheet.images.iter().any(|i| crate::util::parse_data_url(&i.src).is_some())
}

/// The anchors of the sheet's pictures and shapes, and the parts they need. `object`: the number of the first
/// object's old shape.
pub(super) fn anchors(wb: &Workbook, si: usize, sheet: &Sheet, last_id: u32, mut object: usize) -> (String, Drawing) {
    let grid = Grid::of(sheet);
    let list: Vec<Shape> = super::objects::apart(shapes::stack(sheet)).into_iter().filter(|s| s.el.kind != "image" || s.el.src.as_deref().is_some_and(|u| crate::util::parse_data_url(u).is_some())).collect();
    let mut els: Vec<El> = list.iter().map(|s| shapes::with_link_text(wb, si, s)).collect();
    els.iter_mut().for_each(hand_down);
    for el in els.iter_mut().filter(|e| e.kind == "object") {
        // Only a stand-in: the object itself is the sheet's.
        *el = El { kind: "shape".into(), shape: Some("rect".into()), src: None, media: None, file: String::new(), ..el.clone() };
    }
    let theme = shapes::slide_theme(&wb.doc);
    let d = slidecore::pptx::write_drawing(&els, &theme, &format!("s{}x", si + 1), last_id);
    let mut out = String::new();
    for ((s, el), xml) in list.iter().zip(&els).zip(&d.xml) {
        if xml.is_empty() {
            continue;
        }
        let mut xml = macros_out(xml.clone());
        let is_object = super::objects::is(s);
        if is_object {
            xml = super::objects::stand_in(xml, &s.el.file, object);
            object += 1;
        }
        let start = out.len();
        if !s.text_link.is_empty() {
            xml = xml.replacen("textlink=\"\"", &format!("textlink=\"{}\"", xml_escape(s.text_link.trim_start_matches('='))), 1);
            // The text is the cell's: a field, so other programs keep it up to date.
            if let (Some(a), Some(b)) = (xml.find("<a:r>"), xml.rfind("</a:r>")) {
                let inner = xml[a + 5..b].to_string();
                xml.replace_range(a..b + 6, &format!("<a:fld id=\"{{5A0C1B2E-0000-4000-8000-{:012X}}}\" type=\"TxLink\">{inner}</a:fld>", si * 65536 + out.len()));
            }
        }
        let (x, y, w, h) = shapes::cell_box(el);
        let data = match (s.unlocked, s.no_print) {
            (false, false) => "<xdr:clientData/>".to_string(),
            (u, p) => format!("<xdr:clientData{}{}/>", if u { " fLocksWithSheet=\"0\"" } else { "" }, if p { " fPrintsWithSheet=\"0\"" } else { "" }),
        };
        if s.anchor == "absolute" {
            let _ = write!(out, "<xdr:absoluteAnchor><xdr:pos x=\"{}\" y=\"{}\"/><xdr:ext cx=\"{}\" cy=\"{}\"/>{xml}{data}</xdr:absoluteAnchor>", emu(x), emu(y), emu(w), emu(h));
        } else {
            let edit = if s.anchor == "oneCell" { " editAs=\"oneCell\"" } else { "" };
            let _ = write!(out, "<xdr:twoCellAnchor{edit}>{}{xml}{data}</xdr:twoCellAnchor>", markers(&grid, x, y, w, h));
        }
        if is_object {
            let anchor = out.split_off(start);
            out.push_str(&super::objects::alternate(&anchor));
        }
    }
    (out, d)
}

/// A group's macro is that of its parts: the format keeps none for the group.
fn hand_down(el: &mut El) {
    if el.kind == "group" {
        if let Some(l) = el.link.take_if(|l| l.starts_with(shapes::MACRO)) {
            for c in &mut el.children {
                c.link.get_or_insert_with(|| l.clone());
            }
        }
        el.children.iter_mut().for_each(hand_down);
    }
}

/// A macro is a link of the element for us and an attribute of the shape in a sheet's drawing.
fn macros_out(mut xml: String) -> String {
    const ACTION: &str = "action=\"ppaction://macro?name=";
    while let Some(at) = xml.find(ACTION) {
        let name = xml[at + ACTION.len()..].split('"').next().unwrap_or("").to_string();
        let Some(open) = xml[..at].rfind('<') else { break };
        let tag = xml[open + 1..].split([' ', '>', '/']).next().unwrap_or("").to_string();
        let end = match xml[open..].find('>') {
            Some(e) if xml[..open + e].ends_with('/') => open + e + 1,
            Some(_) => xml[open..].find(&format!("</{tag}>")).map_or(xml.len(), |e| open + e + tag.len() + 3),
            None => break,
        };
        xml.replace_range(open..end, "");
        if let Some(m) = xml[..open].rfind("macro=\"\"") {
            xml.replace_range(m..m + 8, &format!("macro=\"[0]!{name}\""));
        }
    }
    xml
}

/// The plain name of a macro as a file refers to it ("[0]!Module1.Fill").
pub(super) fn macro_name(v: &str) -> Option<String> {
    let n = v.rsplit('!').next().unwrap_or("").trim_matches('\'').trim();
    (!n.is_empty()).then(|| n.to_string())
}

/// The macros of an anchor's shapes, by the shapes' names.
fn macros_in(a: Node) -> Vec<(String, String)> {
    let named = |n: Node| n.descendants().find(|c| c.tag_name().name() == "cNvPr").and_then(|c| attr(c, "name")).unwrap_or("").to_string();
    a.descendants().filter_map(|n| attr(n, "macro").and_then(macro_name).map(|m| (named(n), m))).collect()
}

/// What an anchor of a drawing part holds.
#[derive(PartialEq, Clone, Copy)]
pub(super) enum Holds {
    Chart,
    Slicer,
    Shapes,
}

pub(super) fn holds(a: Node) -> Holds {
    let mut chart = false;
    for n in a.descendants().filter(|n| n.is_element()) {
        match n.tag_name().name() {
            // Slicers and timelines have a stand-in shape that says so; they are not shapes.
            "slicer" | "timeslicer" => return Holds::Slicer,
            "chart" if !n.ancestors().any(|p| p.tag_name().name() == "grpSp") => chart = true,
            _ => {}
        }
    }
    if chart {
        Holds::Chart
    } else {
        Holds::Shapes
    }
}

/// Reads the pictures and shapes of every sheet's drawing part. `parts`: (sheet, part).
pub(super) fn read_all(bytes: &[u8], zip: &mut ZipIn, parts: &[(usize, String)], sheets: &mut [std::sync::Arc<Sheet>]) {
    if parts.is_empty() {
        return;
    }
    let theme = zip.text("xl/theme/theme1.xml").map(|_| "xl/theme/theme1.xml");
    let Ok(mut reader) = DrawingReader::new(bytes, theme) else { return };
    for (si, path) in parts {
        let (Some(text), Some(sheet)) = (zip.text(path), sheets.get(*si)) else { continue };
        let Ok(xml) = crate::util::parse_xml(&text) else { continue };
        reader.part(path);
        let mut list: Vec<Shape> = Vec::new();
        // Anchors may be inside alternate content (a shape only newer programs understand).
        let mut all: Vec<Node> = Vec::new();
        for n in xml.root_element().children().filter(|n| n.is_element()) {
            if n.tag_name().name() == "AlternateContent" {
                let pick = child(n, "Choice").filter(|c| c.children().any(|a| a.tag_name().name().ends_with("Anchor"))).or_else(|| child(n, "Fallback"));
                all.extend(pick.into_iter().flat_map(|c| c.children().filter(|n| n.is_element())));
            } else {
                all.push(n);
            }
        }
        for a in all.into_iter().filter(|a| a.tag_name().name().ends_with("Anchor") && holds(*a) == Holds::Shapes) {
            let kind = a.tag_name().name();
            let at = super::read::anchor_box(sheet, a);
            let data = child(a, "clientData");
            let off = |k: &str| data.and_then(|d| attr(d, k)).is_some_and(|v| v == "0" || v == "false");
            let anchor = match (kind, attr(a, "editAs")) {
                ("absoluteAnchor", _) | (_, Some("absolute")) => "absolute",
                ("oneCellAnchor", _) | (_, Some("oneCell")) => "oneCell",
                _ => "",
            };
            let link = a.descendants().find(|n| n.tag_name().name() == "sp").and_then(|s| attr(s, "textlink")).filter(|l| !l.is_empty()).map(|l| format!("={}", l.trim_start_matches('='))).unwrap_or_default();
            let macros = macros_in(a);
            let mut els = reader.read(a);
            super::objects::mark(a, &mut els);
            for mut el in els {
                if !macros.is_empty() {
                    el.walk_mut(&mut |e| {
                        if let Some((_, m)) = macros.iter().find(|(n, _)| *n == e.name) {
                            e.link = Some(format!("{}{m}", shapes::MACRO));
                        }
                    });
                }
                let was = shapes::cell_box(&el);
                let near = [(was.0, at.0), (was.1, at.1), (was.2, at.2), (was.3, at.3)].iter().all(|(a, b)| (a - b).abs() < 0.02);
                if !near && (at.2 > 0.0 || at.3 > 0.0) {
                    shapes::set_cell_box(&mut el, at);
                }
                if !link.is_empty() {
                    for r in el.text.iter_mut().flat_map(|t| &mut t.paragraphs).flat_map(|p| &mut p.runs) {
                        r.field = None;
                    }
                }
                list.push(Shape { el, anchor: anchor.into(), text_link: link.clone(), unlocked: off("fLocksWithSheet"), no_print: off("fPrintsWithSheet"), ..Default::default() });
            }
        }
        if list.is_empty() {
            continue;
        }
        // Connector ends go by shape ids: settle them over the whole part.
        let mut els: Vec<El> = list.iter_mut().map(|s| std::mem::take(&mut s.el)).collect();
        DrawingReader::settle(&mut els);
        for (s, el) in list.iter_mut().zip(els) {
            s.el = el;
        }
        shapes::unstack(std::sync::Arc::make_mut(&mut sheets[*si]), list);
    }
}

/// Diagram parts of a drawing: (path, content type, xml).
pub(super) fn diagram_parts(d: &Drawing, prefix: &str) -> Vec<(String, &'static str, String)> {
    let mut v = Vec::new();
    for (i, p) in d.diagrams.iter().enumerate() {
        for (name, ct, xml) in [
            ("data", "application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml", &p.data),
            ("layout", "application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml", &p.layout),
            ("quickStyle", "application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml", &p.style),
            ("colors", "application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml", &p.colors),
            ("drawing", "application/vnd.ms-office.drawingml.diagramDrawing+xml", &p.drawing),
        ] {
            v.push((format!("xl/diagrams/{name}{prefix}{}.xml", i + 1), ct, xml.clone()));
        }
    }
    v
}

/// What the charts' frames say besides the chart, in order: alternative text, macro, not shown.
pub(super) fn chart_frames(root: Node) -> Vec<(Option<String>, Option<String>, bool)> {
    root.children()
        .filter(|a| a.is_element() && a.tag_name().name().ends_with("Anchor") && holds(*a) == Holds::Chart)
        .map(|a| {
            let own = a.descendants().find(|n| n.tag_name().name() == "cNvPr");
            let descr = own.and_then(|n| attr(n, "descr")).filter(|d| !d.is_empty()).map(String::from);
            (descr, a.descendants().find_map(|n| attr(n, "macro")).and_then(macro_name), own.is_some_and(|n| attr(n, "hidden") == Some("1")))
        })
        .collect()
}
