//! Charts, diagrams and drawings in documents: kept as data on their picture (`Image::graphic`), so
//! they can be edited again, and written to the word-processing formats as the objects themselves.
//!
//! A drawing (strokes, lines, arrows, rectangles, ellipses) is written here: in .docx as a group of
//! shapes, in .odt as a drawing group. Charts and diagrams are laid out and written by the
//! presentation core, which docscore cannot depend on: the app's core router (omnicore) installs
//! those writers and readers as `Hooks` when it starts. Without them (docscore on its own) the
//! picture stands in for the object.

use crate::model::*;
use crate::util::{self, xml_escape as esc};
use serde_json::{json, Value};
use std::fmt::Write;
use std::sync::OnceLock;

/// The chart and diagram writers and readers (installed by omnicore).
#[derive(Clone, Copy)]
pub struct Hooks {
    /// A chart's data → its DrawingML chart part (c:chartSpace).
    pub chart_xml: fn(&Value) -> Option<String>,
    /// A chart part → the chart's data.
    pub read_chart_xml: fn(&str) -> Option<Value>,
    /// A chart's data → the content.xml of an OpenDocument chart object (width, height in pt).
    pub chart_object: fn(&Value, f64, f64) -> Option<String>,
    /// An OpenDocument chart object's content.xml → the chart's data.
    pub read_chart_object: fn(&str) -> Option<Value>,
    /// A chart's data as a workbook (.xlsx) to embed with the chart, so it can be edited as a sheet.
    pub chart_workbook: fn(&Value) -> Option<Vec<u8>>,
    /// A diagram's data (width, height in pt; the relationship id of its drawing part; a number to make
    /// ids unique) → its five parts: data, layout, quick style, colours, drawing.
    pub diagram_parts: fn(&Value, f64, f64, &str, u32) -> Option<[String; 5]>,
    /// A diagram data part → the diagram's data.
    pub read_diagram: fn(&str) -> Option<Value>,
}

static HOOKS: OnceLock<Hooks> = OnceLock::new();

/// Installs the chart and diagram writers (once; later calls are ignored).
pub fn install(hooks: Hooks) {
    let _ = HOOKS.set(hooks);
}

pub fn hooks() -> Option<&'static Hooks> {
    HOOKS.get()
}

/// The chart a chart part (c:chartSpace) holds.
pub fn chart_from_xml(xml: &str) -> Option<Graphic> {
    Some(Graphic { kind: "chart".into(), data: (hooks()?.read_chart_xml)(xml)? })
}

pub const URI_CHART: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub const URI_DIAGRAM: &str = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
pub const URI_GROUP: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup";
pub const REL_CHART: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";
pub const REL_PACKAGE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/package";
pub const REL_DGM_DATA: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData";
pub const REL_DGM_LAYOUT: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramLayout";
pub const REL_DGM_STYLE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramQuickStyle";
pub const REL_DGM_COLORS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramColors";
pub const REL_DGM_DRAWING: &str = "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing";
pub const CT_CHART: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
pub const CT_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
pub const CT_DGM: [&str; 5] = [
    "application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml",
    "application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml",
    "application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml",
    "application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml",
    "application/vnd.ms-office.drawingml.diagramDrawing+xml",
];
/// The namespace of MyOmniDocs's own attributes in OpenDocument files (the object's data rides along).
pub const NS_OMD: &str = "urn:myomnidocs:graphic";

// ───────────────────────── drawings

/// One stroke of a drawing.
#[derive(Debug, Clone, PartialEq)]
pub struct Stroke {
    /// pen, pencil, highlighter, line, arrow, rect, ellipse.
    pub tool: String,
    pub color: String,
    pub width: f64,
    /// 1, or less for a highlighter.
    pub opacity: f64,
    pub points: Vec<(f64, f64)>,
}

/// How much of a highlighter's colour shows (src/ui/ink.js HIGHLIGHT_OPACITY).
const HIGHLIGHT: f64 = 0.45;

/// Is the drawing ink written on the page (no paper of its own behind it)?
pub fn is_ink(data: &Value) -> bool {
    data.get("ink").and_then(Value::as_bool) == Some(true)
}

/// The strokes of a drawing and the box it is cut to.
pub fn strokes(data: &Value) -> (Vec<Stroke>, [f64; 4]) {
    let mut out = Vec::new();
    for s in data.get("strokes").and_then(Value::as_array).into_iter().flatten() {
        let mut tool = s.get("tool").and_then(Value::as_str).unwrap_or("pen").to_string();
        let mut color = s.get("color").and_then(Value::as_str).unwrap_or("#000000").to_string();
        let mut width = s.get("width").and_then(Value::as_f64).unwrap_or(2.0).max(0.25);
        // The eraser is a wide white pen.
        if tool == "eraser" {
            tool = "pen".into();
            color = "#ffffff".into();
            width *= 4.0;
        }
        let points: Vec<(f64, f64)> = s.get("points").and_then(Value::as_array).into_iter().flatten().filter_map(|p| Some((p.get("x")?.as_f64()?, p.get("y")?.as_f64()?))).collect();
        if points.is_empty() {
            continue;
        }
        // Ink with pen pressure: one width for the whole stroke, the mean (src/ui/ink.js pressureWidth).
        let pressure: Vec<f64> = s.get("points").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.get("p")?.as_f64()).collect();
        if !pressure.is_empty() {
            width *= 0.4 + pressure.iter().sum::<f64>() / pressure.len() as f64;
        }
        let opacity = if tool == "highlighter" { HIGHLIGHT } else { 1.0 };
        out.push(Stroke { tool, color: util::normalize_color(&color), width, opacity, points });
    }
    let bounds = data.get("box").and_then(Value::as_array).filter(|b| b.len() == 4).map(|b| [0, 1, 2, 3].map(|i| b[i].as_f64().unwrap_or(0.0)));
    let bounds = bounds.filter(|b| b[2] > b[0] && b[3] > b[1]).unwrap_or_else(|| {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for s in &out {
            for (x, y) in &s.points {
                x0 = x0.min(x - s.width - 4.0);
                y0 = y0.min(y - s.width - 4.0);
                x1 = x1.max(x + s.width + 4.0);
                y1 = y1.max(y + s.width + 4.0);
            }
        }
        if x1 <= x0 { [0.0, 0.0, 100.0, 100.0] } else { [x0, y0, x1, y1] }
    });
    (out, bounds)
}

/// A drawing's data from strokes and its box.
pub fn drawing_data(strokes: &[Stroke], bounds: [f64; 4]) -> Value {
    let list: Vec<Value> = strokes
        .iter()
        .map(|s| json!({ "tool": s.tool, "color": s.color, "width": round(s.width), "points": s.points.iter().map(|(x, y)| json!({ "x": round(*x), "y": round(*y) })).collect::<Vec<_>>() }))
        .collect();
    json!({ "box": bounds.map(round), "strokes": list })
}

fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn stroke_bounds(s: &Stroke) -> (f64, f64, f64, f64) {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y) in &s.points {
        x0 = x0.min(*x);
        y0 = y0.min(*y);
        x1 = x1.max(*x);
        y1 = y1.max(*y);
    }
    (x0, y0, (x1 - x0).max(0.5), (y1 - y0).max(0.5))
}

/// The drawing as SVG (a picture for formats that take neither group nor object).
pub fn drawing_svg(data: &Value) -> String {
    let (list, b) = strokes(data);
    let (w, h) = (b[2] - b[0], b[3] - b[1]);
    let mut body = String::new();
    for s in &list {
        let common = format!(r#"fill="none" stroke="{}" stroke-width="{}" stroke-linecap="round" stroke-linejoin="round"{}"#, s.color, round(s.width), if s.opacity < 1.0 { format!(r#" stroke-opacity="{}""#, s.opacity) } else { String::new() });
        let (a, z) = (s.points[0], *s.points.last().unwrap_or(&s.points[0]));
        match s.tool.as_str() {
            "rect" => {
                let _ = write!(body, r#"<rect x="{}" y="{}" width="{}" height="{}" {common}/>"#, round(a.0.min(z.0)), round(a.1.min(z.1)), round((z.0 - a.0).abs()), round((z.1 - a.1).abs()));
            }
            "ellipse" => {
                let _ = write!(body, r#"<ellipse cx="{}" cy="{}" rx="{}" ry="{}" {common}/>"#, round((a.0 + z.0) / 2.0), round((a.1 + z.1) / 2.0), round((z.0 - a.0).abs() / 2.0), round((z.1 - a.1).abs() / 2.0));
            }
            "line" | "arrow" => {
                let mut d = format!("M{} {} L{} {}", round(a.0), round(a.1), round(z.0), round(z.1));
                if s.tool == "arrow" {
                    let angle = (z.1 - a.1).atan2(z.0 - a.0);
                    let len = 8.0 + s.width * 3.0;
                    for side in [-1.0, 1.0] {
                        let _ = write!(d, " M{} {} L{} {}", round(z.0), round(z.1), round(z.0 - len * (angle + side * 0.45).cos()), round(z.1 - len * (angle + side * 0.45).sin()));
                    }
                }
                let _ = write!(body, r#"<path d="{d}" {common}/>"#);
            }
            _ => {
                let d: Vec<String> = s.points.iter().enumerate().map(|(i, (x, y))| format!("{}{} {}", if i == 0 { "M" } else { "L" }, round(*x), round(*y))).collect();
                let _ = write!(body, r#"<path d="{}" {common}/>"#, d.join(" "));
            }
        }
    }
    format!(r##"<svg xmlns="http://www.w3.org/2000/svg" width="{}" height="{}" viewBox="{} {} {} {}">{}{body}</svg>"##, round(w), round(h), round(b[0]), round(b[1]), round(w), round(h), if is_ink(data) { String::new() } else { format!(r##"<rect x="{}" y="{}" width="{}" height="{}" fill="#ffffff"/>"##, round(b[0]), round(b[1]), round(w), round(h)) })
}

/// A drawing as a .docx group of shapes (wpg:wgp) in `w` × `h` EMU.
pub fn drawing_docx(data: &Value, w: i64, h: i64) -> String {
    let (list, b) = strokes(data);
    // Child coordinates: the drawing's own units as EMU of a point.
    let e = |v: f64| (v * 12700.0).round() as i64;
    let mut shapes = String::new();
    for (k, s) in list.iter().enumerate() {
        let (x, y, sw, sh) = stroke_bounds(s);
        let ln = format!(
            r#"<a:ln w="{}" cap="rnd"><a:solidFill>{}</a:solidFill><a:round/>{}</a:ln>"#,
            e(s.width),
            if s.opacity < 1.0 { format!(r#"<a:srgbClr val="{}"><a:alpha val="{}"/></a:srgbClr>"#, util::ooxml_color(&s.color), (s.opacity * 100000.0).round()) } else { format!(r#"<a:srgbClr val="{}"/>"#, util::ooxml_color(&s.color)) },
            if s.tool == "arrow" { r#"<a:tailEnd type="triangle" w="med" len="med"/>"# } else { "" }
        );
        let geometry = match s.tool.as_str() {
            "rect" => r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#.to_string(),
            "ellipse" => r#"<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>"#.to_string(),
            _ => {
                let pts: Vec<(f64, f64)> = if matches!(s.tool.as_str(), "line" | "arrow") { vec![s.points[0], *s.points.last().unwrap_or(&s.points[0])] } else { s.points.clone() };
                let (pw, ph) = (e(sw).max(1), e(sh).max(1));
                let mut path = String::new();
                for (i, (px, py)) in pts.iter().enumerate() {
                    let tag = if i == 0 { "moveTo" } else { "lnTo" };
                    let _ = write!(path, r#"<a:{tag}><a:pt x="{}" y="{}"/></a:{tag}>"#, e(px - x), e(py - y));
                }
                if pts.len() == 1 {
                    let _ = write!(path, r#"<a:lnTo><a:pt x="{}" y="{}"/></a:lnTo>"#, e(0.1), 0);
                }
                format!(r#"<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst><a:path w="{pw}" h="{ph}" fill="none">{path}</a:path></a:pathLst></a:custGeom>"#)
            }
        };
        let _ = write!(
            shapes,
            r#"<wps:wsp><wps:cNvPr id="{}" name="{} {}"/><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm>{geometry}<a:noFill/>{ln}</wps:spPr><wps:bodyPr/></wps:wsp>"#,
            k + 2,
            stroke_name(&s.tool),
            k + 1,
            e(x),
            e(y),
            e(sw).max(1),
            e(sh).max(1)
        );
    }
    format!(
        r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="{URI_GROUP}"><wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/><a:chOff x="{}" y="{}"/><a:chExt cx="{}" cy="{}"/></a:xfrm></wpg:grpSpPr>{shapes}</wpg:wgp></a:graphicData></a:graphic>"#,
        e(b[0]),
        e(b[1]),
        e(b[2] - b[0]).max(1),
        e(b[3] - b[1]).max(1)
    )
}

fn name_of<'a>(sp: roxmltree::Node<'a, '_>) -> &'a str {
    sp.descendants().find(|d| d.tag_name().name() == "cNvPr").and_then(|n| n.attribute("name")).unwrap_or("")
}

/// The name a stroke's shape gets (read back to know an arrow from a line).
fn stroke_name(tool: &str) -> &'static str {
    match tool {
        "rect" => "Rectangle",
        "ellipse" => "Ellipse",
        "line" => "Line",
        "arrow" => "Arrow",
        "highlighter" => "Highlighter",
        "pencil" => "Pencil",
        _ => "Stroke",
    }
}

/// A .docx group of shapes (wpg:wgp) as a drawing, when every member is a line, outline, rectangle
/// or ellipse without text or picture.
pub fn read_drawing_docx(group: roxmltree::Node) -> Option<Value> {
    let ns_name = |n: roxmltree::Node| n.tag_name().name().to_string();
    let el = util::child;
    let num = |n: Option<roxmltree::Node>, name: &str| n.and_then(|n| n.attribute(name)).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / 12700.0;
    let xfrm = el(el(group, "grpSpPr")?, "xfrm");
    let ch_off = xfrm.and_then(|x| el(x, "chOff"));
    let ch_ext = xfrm.and_then(|x| el(x, "chExt"));
    let (bx, by) = (num(ch_off, "x"), num(ch_off, "y"));
    let (bw, bh) = (num(ch_ext, "cx"), num(ch_ext, "cy"));
    let mut list = Vec::new();
    for sp in group.children().filter(|c| c.is_element() && ns_name(*c) == "wsp") {
        if sp.descendants().any(|d| matches!(d.tag_name().name(), "txbx" | "txbxContent" | "blip")) {
            return None;
        }
        let sp_pr = el(sp, "spPr")?;
        let xf = el(sp_pr, "xfrm");
        let (x, y) = (num(xf.and_then(|x| el(x, "off")), "x"), num(xf.and_then(|x| el(x, "off")), "y"));
        let (w, h) = (num(xf.and_then(|x| el(x, "ext")), "cx"), num(xf.and_then(|x| el(x, "ext")), "cy"));
        let ln = el(sp_pr, "ln");
        let color = ln.and_then(|l| l.descendants().find(|d| d.tag_name().name() == "srgbClr")).and_then(|c| c.attribute("val")).map(util::normalize_color).unwrap_or_else(|| "#000000".into());
        let opacity = if name_of(sp).starts_with("Highlighter") || ln.is_some_and(|l| l.descendants().any(|d| d.tag_name().name() == "alpha" && d.attribute("val").and_then(|v| v.parse::<f64>().ok()).is_some_and(|v| v < 90000.0))) { HIGHLIGHT } else { 1.0 };
        let width = ln.and_then(|l| l.attribute("w")).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 12700.0).unwrap_or(1.0);
        let arrow = ln.and_then(|l| el(l, "tailEnd")).and_then(|t| t.attribute("type")).is_some_and(|t| t != "none");
        let name = name_of(sp);
        if let Some(prst) = el(sp_pr, "prstGeom").and_then(|g| g.attribute("prst")) {
            let tool = match prst {
                "rect" => "rect",
                "ellipse" => "ellipse",
                "line" | "straightConnector1" => {
                    if arrow {
                        "arrow"
                    } else {
                        "line"
                    }
                }
                _ => return None,
            };
            let flip_h = xf.and_then(|x| x.attribute("flipH")).is_some_and(|v| v == "1");
            let flip_v = xf.and_then(|x| x.attribute("flipV")).is_some_and(|v| v == "1");
            let (ax, bx2) = if flip_h { (x + w, x) } else { (x, x + w) };
            let (ay, by2) = if flip_v { (y + h, y) } else { (y, y + h) };
            list.push(Stroke { tool: tool.into(), color, width, opacity, points: vec![(ax, ay), (bx2, by2)] });
            continue;
        }
        let path = sp_pr.descendants().find(|d| d.tag_name().name() == "path")?;
        let pw = path.attribute("w").and_then(|v| v.parse::<f64>().ok()).unwrap_or(w * 12700.0).max(1.0);
        let ph = path.attribute("h").and_then(|v| v.parse::<f64>().ok()).unwrap_or(h * 12700.0).max(1.0);
        let mut points = Vec::new();
        for pt in path.descendants().filter(|d| d.tag_name().name() == "pt") {
            let px = pt.attribute("x").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
            let py = pt.attribute("y").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
            points.push((x + px / pw * w, y + py / ph * h));
        }
        if points.is_empty() {
            return None;
        }
        let tool = if points.len() == 2 && (arrow || name.starts_with("Line") || name.starts_with("Arrow")) {
            if arrow { "arrow" } else { "line" }
        } else if opacity < 1.0 {
            "highlighter"
        } else if name.starts_with("Pencil") {
            "pencil"
        } else {
            "pen"
        };
        list.push(Stroke { tool: tool.into(), color, width, opacity, points });
    }
    if list.is_empty() {
        return None;
    }
    let bounds = if bw > 0.0 && bh > 0.0 { [bx, by, bx + bw, by + bh] } else { strokes(&drawing_data(&list, [0.0, 0.0, 0.0, 0.0])).1 };
    Some(drawing_data(&list, bounds))
}

/// A drawing as an OpenDocument drawing group in `w` × `h` pt at (`dx`, `dy`) from its anchor, its
/// data in MyOmniDocs's own attributes; `attrs` go on the group, `style` gives each member's graphic
/// style name from its stroke.
pub fn drawing_odf(data: &Value, (w, h): (f64, f64), (dx, dy): (f64, f64), attrs: &str, style: &mut dyn FnMut(&Stroke) -> String) -> String {
    let (list, b) = strokes(data);
    let (sx, sy) = (w / (b[2] - b[0]).max(1.0), h / (b[3] - b[1]).max(1.0));
    let at = |x: f64, y: f64| (dx + (x - b[0]) * sx, dy + (y - b[1]) * sy);
    let mut members = String::new();
    for s in &list {
        let name = style(s);
        let (a, z) = (at(s.points[0].0, s.points[0].1), {
            let p = *s.points.last().unwrap_or(&s.points[0]);
            at(p.0, p.1)
        });
        match s.tool.as_str() {
            "rect" | "ellipse" => {
                let _ = write!(
                    members,
                    r#"<draw:{} draw:style-name="{name}" svg:x="{}pt" svg:y="{}pt" svg:width="{}pt" svg:height="{}pt"/>"#,
                    if s.tool == "rect" { "rect" } else { "ellipse" },
                    round(a.0.min(z.0)),
                    round(a.1.min(z.1)),
                    round((z.0 - a.0).abs().max(0.5)),
                    round((z.1 - a.1).abs().max(0.5))
                );
            }
            "line" | "arrow" => {
                let _ = write!(members, r#"<draw:line draw:style-name="{name}" svg:x1="{}pt" svg:y1="{}pt" svg:x2="{}pt" svg:y2="{}pt"/>"#, round(a.0), round(a.1), round(z.0), round(z.1));
            }
            _ => {
                let pts: Vec<(f64, f64)> = s.points.iter().map(|p| at(p.0, p.1)).collect();
                let (x0, y0) = pts.iter().fold((f64::MAX, f64::MAX), |m, p| (m.0.min(p.0), m.1.min(p.1)));
                let (x1, y1) = pts.iter().fold((f64::MIN, f64::MIN), |m, p| (m.0.max(p.0), m.1.max(p.1)));
                let (pw, ph) = ((x1 - x0).max(0.5), (y1 - y0).max(0.5));
                // The path in hundredths of a point inside its own box.
                let d: Vec<String> = pts.iter().enumerate().map(|(i, p)| format!("{}{} {}", if i == 0 { "M" } else { "L" }, ((p.0 - x0) * 100.0).round(), ((p.1 - y0) * 100.0).round())).collect();
                let _ = write!(
                    members,
                    r#"<draw:path draw:style-name="{name}" svg:x="{}pt" svg:y="{}pt" svg:width="{}pt" svg:height="{}pt" svg:viewBox="0 0 {} {}" svg:d="{}"/>"#,
                    round(x0),
                    round(y0),
                    round(pw),
                    round(ph),
                    (pw * 100.0).round().max(1.0),
                    (ph * 100.0).round().max(1.0),
                    d.join(" ")
                );
            }
        }
    }
    format!(r#"<draw:g{attrs} omd:graphic="drawing" omd:width="{}" omd:height="{}" omd:data="{}">{members}</draw:g>"#, round(w), round(h), esc(&data.to_string()))
}

/// The data MyOmniDocs keeps on an OpenDocument frame or group (`omd:graphic`, `omd:data`).
pub fn read_odf_data(node: roxmltree::Node) -> Option<Graphic> {
    let kind = node.attribute((NS_OMD, "graphic"))?;
    let data: Value = serde_json::from_str(node.attribute((NS_OMD, "data"))?).ok()?;
    Some(Graphic { kind: kind.to_string(), data })
}

/// An OpenDocument drawing group without MyOmniDocs's data: its lines, paths, rectangles and ellipses.
pub fn read_drawing_odf(group: roxmltree::Node) -> Option<Value> {
    let len = |n: roxmltree::Node, name: &str| n.attributes().find(|a| a.name() == name).and_then(|a| util::parse_length(a.value())).map(f64::from);
    let mut list = Vec::new();
    for n in group.children().filter(|c| c.is_element()) {
        let tool = n.tag_name().name();
        let (x, y, w, h) = (len(n, "x").unwrap_or(0.0), len(n, "y").unwrap_or(0.0), len(n, "width").unwrap_or(0.0), len(n, "height").unwrap_or(0.0));
        let stroke = Stroke { tool: String::new(), color: "#000000".into(), width: 1.0, opacity: 1.0, points: Vec::new() };
        match tool {
            "rect" | "ellipse" => list.push(Stroke { tool: tool.into(), points: vec![(x, y), (x + w, y + h)], ..stroke }),
            "line" => list.push(Stroke { tool: "line".into(), points: vec![(len(n, "x1")?, len(n, "y1")?), (len(n, "x2")?, len(n, "y2")?)], ..stroke }),
            "path" | "polyline" => {
                let view: Vec<f64> = n.attributes().find(|a| a.name() == "viewBox").map(|a| a.value().split_whitespace().filter_map(|v| v.parse().ok()).collect()).unwrap_or_default();
                let (vw, vh) = (view.get(2).copied().unwrap_or(w.max(1.0)), view.get(3).copied().unwrap_or(h.max(1.0)));
                let d = n.attributes().find(|a| a.name() == "d" || a.name() == "points").map(|a| a.value()).unwrap_or("");
                let nums: Vec<f64> = d.replace(['M', 'L', ',', 'm', 'l'], " ").split_whitespace().filter_map(|v| v.parse().ok()).collect();
                let points: Vec<(f64, f64)> = nums.chunks(2).filter(|p| p.len() == 2).map(|p| (x + p[0] / vw.max(1.0) * w, y + p[1] / vh.max(1.0) * h)).collect();
                if !points.is_empty() {
                    list.push(Stroke { tool: "pen".into(), points, ..stroke });
                }
            }
            _ => return None,
        }
    }
    if list.is_empty() {
        return None;
    }
    let bounds = strokes(&drawing_data(&list, [0.0; 4])).1;
    Some(drawing_data(&list, bounds))
}

/// A picture for a graphic that has none (read from a file that keeps only the object): the
/// drawing as SVG; a chart or diagram gets its picture from the app when the document opens.
pub fn picture_for(graphic: &Graphic) -> String {
    use base64::Engine;
    match graphic.kind.as_str() {
        "drawing" => format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(drawing_svg(&graphic.data))),
        _ => String::new(),
    }
}

#[cfg(test)]
mod pencil_tests {
    use super::*;

    #[test]
    fn pencil_strokes_come_back_from_docx() {
        let data = serde_json::json!({ "ink": true, "box": [0.0, 0.0, 50.0, 30.0], "strokes": [
            { "tool": "pencil", "color": "#404040", "width": 2.0, "points": [{ "x": 2.0, "y": 2.0 }, { "x": 20.0, "y": 25.0 }, { "x": 48.0, "y": 4.0 }] },
            { "tool": "pen", "color": "#c00000", "width": 1.0, "points": [{ "x": 5.0, "y": 20.0 }, { "x": 30.0, "y": 10.0 }, { "x": 40.0, "y": 28.0 }] }
        ] });
        let xml = drawing_docx(&data, 635000, 381000);
        assert!(xml.contains(r#"name="Pencil 1""#), "{xml}");
        let doc = format!(r#"<r xmlns:wpg="urn:wpg" xmlns:wps="urn:wps" xmlns:a="urn:a">{}</r>"#, xml.replace(r#" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main""#, ""));
        let parsed = roxmltree::Document::parse(&doc).unwrap();
        let group = parsed.descendants().find(|n| n.tag_name().name() == "wgp").unwrap();
        let back = read_drawing_docx(group).unwrap();
        let (list, _) = strokes(&back);
        assert_eq!(list.iter().map(|s| s.tool.as_str()).collect::<Vec<_>>(), ["pencil", "pen"]);
    }
}
