//! OpenDocument Presentation (ODF 1.3, `.odp`) ⇄ bundle.
//!
//! Export: `mimetype` (stored, first), `META-INF/manifest.xml`, `meta.xml`, `styles.xml`
//! (page layout, master page "Default"), `content.xml` (automatic styles + one `draw:page` per
//! slide), `Pictures/*`, `Media/*`, charts as embedded ODF chart objects (`Object N/`).
//! Shapes map to `draw:custom-shape` (enhanced geometry types), text boxes / pictures / tables /
//! media / charts to `draw:frame`, lines to `draw:line`, freeforms to `draw:path`, groups to
//! `draw:g`; notes to `presentation:notes`; transitions to the drawing-page style (smil type).
//! Import reads the same structures (automatic + common styles with parent chains, master page
//! shapes → master elements, `presentation:class` → placeholders).

use crate::bundle::{Bundle, MediaEntry};
use crate::json::*;
use crate::pptx::{ext_for_mime, mime_for_ext, parse_hex_color};
use crate::xml::{self, esc, Node};
use crate::zip::{self, ZipWriter};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fmt::Write as _;

const MIME: &str = "application/vnd.oasis.opendocument.presentation";
const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n";
const NS: &str = "xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\" xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\" xmlns:presentation=\"urn:oasis:names:tc:opendocument:xmlns:presentation:1.0\" xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\" xmlns:chart=\"urn:oasis:names:tc:opendocument:xmlns:chart:1.0\" xmlns:smil=\"urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0\" xmlns:anim=\"urn:oasis:names:tc:opendocument:xmlns:animation:1.0\"";

fn cm(px: f64) -> String {
    format!("{:.3}cm", px / 96.0 * 2.54)
}

/// ODF length → px.
fn len_px(v: &str) -> Option<f64> {
    let v = v.trim();
    let split = v.find(|c: char| c.is_ascii_alphabetic() || c == '%').unwrap_or(v.len());
    let n: f64 = v[..split].trim().parse().ok()?;
    Some(match &v[split..] {
        "cm" => n / 2.54 * 96.0,
        "mm" => n / 25.4 * 96.0,
        "in" | "inch" => n * 96.0,
        "pt" => n / 72.0 * 96.0,
        "pc" => n / 6.0 * 96.0,
        "px" | "" => n,
        _ => return None,
    })
}

fn len_pt(v: &str) -> Option<f64> {
    len_px(v).map(|p| p * 72.0 / 96.0)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// Model color → `#rrggbb` (theme refs resolved) and opacity 0..1.
fn hex_and_alpha(c: &str, theme: &HashMap<String, String>) -> (String, f64) {
    let c = match c.strip_prefix("theme:") {
        Some(name) => theme.get(name).cloned().unwrap_or_else(|| "#000000".into()),
        None => c.to_string(),
    };
    let (h, a) = parse_hex_color(&c).unwrap_or(("000000".into(), 1.0));
    (format!("#{}", h.to_ascii_lowercase()), a)
}

// ===================================================================================== export

struct Ex<'a> {
    doc: &'a Value,
    bundle: &'a Bundle,
    theme: HashMap<String, String>,
    styles: String,
    n_style: usize,
    style_cache: HashMap<String, String>,
    files: Vec<(String, Vec<u8>, String)>,
    media_out: HashMap<String, String>,
    objects: usize,
}

const GEOM: &[(&str, &str)] = &[
    ("rect", "rectangle"),
    ("roundRect", "round-rectangle"),
    ("ellipse", "ellipse"),
    ("triangle", "isosceles-triangle"),
    ("rtTriangle", "right-triangle"),
    ("diamond", "diamond"),
    ("parallelogram", "parallelogram"),
    ("trapezoid", "trapezoid"),
    ("pentagon", "pentagon"),
    ("hexagon", "hexagon"),
    ("octagon", "octagon"),
    ("star4", "star4"),
    ("star5", "star5"),
    ("star6", "star6"),
    ("star8", "star8"),
    ("star12", "star12"),
    ("star24", "star24"),
    ("rightArrow", "right-arrow"),
    ("leftArrow", "left-arrow"),
    ("upArrow", "up-arrow"),
    ("downArrow", "down-arrow"),
    ("leftRightArrow", "left-right-arrow"),
    ("upDownArrow", "up-down-arrow"),
    ("chevron", "chevron"),
    ("homePlate", "pentagon-right"),
    ("heart", "heart"),
    ("cloud", "cloud"),
    ("sun", "sun"),
    ("moon", "moon"),
    ("smileyFace", "smiley"),
    ("can", "can"),
    ("cube", "cube"),
    ("plus", "cross"),
    ("donut", "ring"),
    ("blockArc", "block-arc"),
    ("lightningBolt", "lightning"),
    ("flowChartProcess", "flowchart-process"),
    ("flowChartDecision", "flowchart-decision"),
    ("flowChartTerminator", "flowchart-terminator"),
    ("flowChartDocument", "flowchart-document"),
    ("wedgeRectCallout", "rectangular-callout"),
    ("wedgeRoundRectCallout", "round-rectangular-callout"),
    ("wedgeEllipseCallout", "round-callout"),
    ("cloudCallout", "cloud-callout"),
    ("frame", "frame"),
    ("circularArrow", "circular-arrow"),
];

/// A static enhanced path (21600 box) for a preset: PowerPoint needs a path, not only draw:type.
fn enhanced_path(prst: &str) -> String {
    let poly = |pts: &[(i32, i32)]| {
        let mut s = String::new();
        for (i, (x, y)) in pts.iter().enumerate() {
            s.push_str(&format!("{} {x} {y} ", if i == 0 { "M" } else { "L" }));
        }
        s.push_str("Z N");
        s
    };
    let star = |n: usize, inner: f64| {
        let mut pts = Vec::new();
        for i in 0..n * 2 {
            let a = -std::f64::consts::FRAC_PI_2 + i as f64 * std::f64::consts::PI / n as f64;
            let r = if i % 2 == 0 { 10800.0 } else { 10800.0 * inner };
            pts.push(((10800.0 + r * a.cos()).round() as i32, (10800.0 + r * a.sin()).round() as i32));
        }
        pts
    };
    match prst {
        "ellipse" => "U 10800 10800 10800 10800 0 360 Z N".into(),
        "roundRect" => "M 3600 0 L 18000 0 Y 21600 3600 L 21600 18000 X 18000 21600 L 3600 21600 Y 0 18000 L 0 3600 X 3600 0 Z N".into(),
        "triangle" => poly(&[(10800, 0), (21600, 21600), (0, 21600)]),
        "rtTriangle" => poly(&[(0, 0), (21600, 21600), (0, 21600)]),
        "diamond" | "flowChartDecision" => poly(&[(10800, 0), (21600, 10800), (10800, 21600), (0, 10800)]),
        "parallelogram" => poly(&[(5400, 0), (21600, 0), (16200, 21600), (0, 21600)]),
        "trapezoid" => poly(&[(5400, 0), (16200, 0), (21600, 21600), (0, 21600)]),
        "pentagon" => poly(&[(10800, 0), (21600, 8250), (17475, 21600), (4125, 21600), (0, 8250)]),
        "hexagon" => poly(&[(5400, 0), (16200, 0), (21600, 10800), (16200, 21600), (5400, 21600), (0, 10800)]),
        "octagon" => poly(&[(6326, 0), (15274, 0), (21600, 6326), (21600, 15274), (15274, 21600), (6326, 21600), (0, 15274), (0, 6326)]),
        "plus" => poly(&[(5400, 0), (16200, 0), (16200, 5400), (21600, 5400), (21600, 16200), (16200, 16200), (16200, 21600), (5400, 21600), (5400, 16200), (0, 16200), (0, 5400), (5400, 5400)]),
        "star4" => poly(&star(4, 0.38)),
        "star5" => poly(&star(5, 0.38)),
        "star6" => poly(&star(6, 0.5)),
        "star8" => poly(&star(8, 0.6)),
        "star12" => poly(&star(12, 0.7)),
        "star24" | "star16" | "star32" => poly(&star(24, 0.8)),
        "rightArrow" => poly(&[(0, 5400), (16200, 5400), (16200, 0), (21600, 10800), (16200, 21600), (16200, 16200), (0, 16200)]),
        "leftArrow" => poly(&[(21600, 5400), (5400, 5400), (5400, 0), (0, 10800), (5400, 21600), (5400, 16200), (21600, 16200)]),
        "upArrow" => poly(&[(5400, 21600), (5400, 5400), (0, 5400), (10800, 0), (21600, 5400), (16200, 5400), (16200, 21600)]),
        "downArrow" => poly(&[(5400, 0), (5400, 16200), (0, 16200), (10800, 21600), (21600, 16200), (16200, 16200), (16200, 0)]),
        "leftRightArrow" => poly(&[(0, 10800), (4320, 0), (4320, 5400), (17280, 5400), (17280, 0), (21600, 10800), (17280, 21600), (17280, 16200), (4320, 16200), (4320, 21600)]),
        "upDownArrow" => poly(&[(10800, 0), (21600, 4320), (16200, 4320), (16200, 17280), (21600, 17280), (10800, 21600), (0, 17280), (5400, 17280), (5400, 4320), (0, 4320)]),
        "chevron" => poly(&[(0, 0), (16200, 0), (21600, 10800), (16200, 21600), (0, 21600), (5400, 10800)]),
        "homePlate" => poly(&[(0, 0), (16200, 0), (21600, 10800), (16200, 21600), (0, 21600)]),
        "heart" => "M 10800 5400 C 10800 0 0 0 0 7200 C 0 13500 10800 18900 10800 21600 C 10800 18900 21600 13500 21600 7200 C 21600 0 10800 0 10800 5400 Z N".into(),
        "flowChartTerminator" => "M 3600 0 L 18000 0 Y 21600 10800 X 18000 21600 L 3600 21600 Y 0 10800 X 3600 0 Z N".into(),
        "can" => "M 0 2700 Y 10800 0 X 21600 2700 L 21600 18900 Y 10800 21600 X 0 18900 Z N".into(),
        "donut" => "U 10800 10800 10800 10800 0 360 Z U 10800 10800 5400 5400 0 360 Z N".into(),
        "wedgeRectCallout" | "wedgeRoundRectCallout" => poly(&[(0, 0), (21600, 0), (21600, 16200), (9000, 16200), (4320, 21600), (5400, 16200), (0, 16200)]),
        "lightningBolt" => poly(&[(8458, 0), (0, 3923), (7564, 8416), (4993, 9720), (12197, 13904), (9987, 14934), (21600, 21600), (14768, 12911), (16558, 12016), (11030, 6840), (12831, 6120)]),
        _ => "M 0 0 L 21600 0 21600 21600 0 21600 Z N".into(),
    }
}

fn odf_geom(prst: &str) -> &'static str {
    GEOM.iter().find(|(o, _)| *o == prst).map(|(_, d)| *d).unwrap_or("rectangle")
}
fn ooxml_geom(t: &str) -> &'static str {
    GEOM.iter().find(|(_, d)| *d == t).map(|(o, _)| *o).unwrap_or(match t {
        "mso-spt100" | "non-primitive" => "rect",
        "circle" => "ellipse",
        "round-quadrat" => "roundRect",
        "quadrat" => "rect",
        "flowchart-alternate-process" => "roundRect",
        _ => "rect",
    })
}

impl<'a> Ex<'a> {
    fn style(&mut self, family: &str, props: String) -> String {
        let key = format!("{family}|{props}");
        if let Some(n) = self.style_cache.get(&key) {
            return n.clone();
        }
        self.n_style += 1;
        let prefix = match family {
            "graphic" => "gr",
            "paragraph" => "P",
            "text" => "T",
            "drawing-page" => "dp",
            "table-cell" => "ce",
            "table-column" => "co",
            "table-row" => "ro",
            _ => "s",
        };
        let name = format!("{prefix}{}", self.n_style);
        let _ = write!(self.styles, "<style:style style:name=\"{name}\" style:family=\"{family}\">{props}</style:style>");
        self.style_cache.insert(key, name.clone());
        name
    }

    fn media(&mut self, id: &str, dir: &str) -> Option<String> {
        if let Some(p) = self.media_out.get(id) {
            return Some(p.clone());
        }
        let m = self.bundle.media(id)?;
        let mut mime = m.mime.clone();
        if mime.is_empty() || mime == "application/octet-stream" {
            if let Some(mm) = self.doc.get("media").and_then(|x| x.get(id)).and_then(|x| s(x, "mime")) {
                mime = mm.to_string();
            }
        }
        let path = format!("{dir}/m{}.{}", self.media_out.len() + 1, ext_for_mime(&mime));
        self.files.push((path.clone(), m.data.clone(), mime));
        self.media_out.insert(id.to_string(), path.clone());
        Some(path)
    }

    fn fill_props(&mut self, fill: Option<&Value>, op: f64) -> String {
        let Some(f) = fill.filter(|f| f.is_object()) else { return " draw:fill=\"none\"".into() };
        match sd(f, "type", "none") {
            "solid" => {
                let (h, a) = hex_and_alpha(sd(f, "color", "#ffffff"), &self.theme);
                let a = a * op;
                let op_attr = if a < 0.999 { format!(" draw:opacity=\"{:.0}%\"", a * 100.0) } else { String::new() };
                format!(" draw:fill=\"solid\" draw:fill-color=\"{h}\"{op_attr}")
            }
            "gradient" => {
                let stops = arr(f, "stops");
                let c0 = stops.first().map(|st| hex_and_alpha(sd(st, "color", "#ffffff"), &self.theme).0).unwrap_or("#ffffff".into());
                let c1 = stops.last().map(|st| hex_and_alpha(sd(st, "color", "#000000"), &self.theme).0).unwrap_or("#000000".into());
                let radial = sd(f, "kind", "linear") == "radial";
                // ODF angle: 0 = top→bottom start color at top; CSS 180 = to bottom
                let css = fd(f, "angle", 180.0);
                let ang = ((180.0 - css).rem_euclid(360.0) * 10.0).round() as i64;
                let gname = format!("Gradient_{}", self.n_style + 1);
                self.n_style += 1;
                let _ = write!(
                    self.styles,
                    "<draw:gradient draw:name=\"{gname}\" draw:style=\"{}\" draw:start-color=\"{c0}\" draw:end-color=\"{c1}\" draw:start-intensity=\"100%\" draw:end-intensity=\"100%\" draw:angle=\"{ang}\" draw:border=\"0%\" draw:cx=\"50%\" draw:cy=\"50%\"/>",
                    if radial { "radial" } else { "linear" }
                );
                format!(" draw:fill=\"gradient\" draw:fill-gradient-name=\"{gname}\"")
            }
            "image" => {
                let Some(mid) = s(f, "media") else { return " draw:fill=\"none\"".into() };
                let Some(path) = self.media(mid, "Pictures") else { return " draw:fill=\"none\"".into() };
                let iname = format!("Image_{}", self.n_style + 1);
                self.n_style += 1;
                let _ = write!(self.styles, "<draw:fill-image draw:name=\"{iname}\" xlink:href=\"{}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/>", esc(&path));
                let rep = if sd(f, "mode", "cover") == "tile" { "repeat" } else { "stretch" };
                format!(" draw:fill=\"bitmap\" draw:fill-image-name=\"{iname}\" style:repeat=\"{rep}\"")
            }
            _ => " draw:fill=\"none\"".into(),
        }
    }

    fn stroke_props(&self, line: Option<&Value>) -> String {
        let Some(l) = line.filter(|l| l.is_object()) else { return " draw:stroke=\"none\"".into() };
        let w = fd(l, "width", 0.0);
        if w <= 0.0 {
            return " draw:stroke=\"none\"".into();
        }
        let (h, a) = hex_and_alpha(sd(l, "color", "#000000"), &self.theme);
        let dash = sd(l, "dash", "solid");
        let mut sx = format!(" draw:stroke=\"{}\" svg:stroke-color=\"{h}\" svg:stroke-width=\"{}\"", if dash == "solid" { "solid" } else { "dash" }, cm(w));
        if dash != "solid" {
            let _ = write!(sx, " draw:stroke-dash=\"Dash_{dash}\"");
        }
        if a < 0.999 {
            let _ = write!(sx, " svg:stroke-opacity=\"{:.0}%\"", a * 100.0);
        }
        for (k, attr) in [("head", "draw:marker-start"), ("tail", "draw:marker-end")] {
            if sd(l, k, "none") != "none" {
                let _ = write!(sx, " {attr}=\"Arrow\" {attr}-width=\"{}\"", cm(w * 3.0 + 4.0));
            }
        }
        sx
    }

    fn graphic_style(&mut self, el: &Value, text_valign: Option<&str>) -> String {
        let op = fd(el, "opacity", 1.0).clamp(0.0, 1.0);
        let ty = sd(el, "type", "");
        let fill = if matches!(ty, "image" | "media" | "chart" | "table") { " draw:fill=\"none\"".to_string() } else { self.fill_props(el.get("fill"), op) };
        let stroke = if ty == "media" || ty == "chart" { " draw:stroke=\"none\"".to_string() } else { self.stroke_props(el.get("line")) };
        let mut extra = String::new();
        if let Some(va) = text_valign {
            let _ = write!(extra, " draw:textarea-vertical-align=\"{va}\"");
        }
        if let Some(tb) = obj(el, "text") {
            let ins = tb.get("inset").cloned().unwrap_or(Value::Null);
            let _ = write!(
                extra,
                " fo:padding-left=\"{}\" fo:padding-top=\"{}\" fo:padding-right=\"{}\" fo:padding-bottom=\"{}\"",
                cm(fd(&ins, "l", 10.0)),
                cm(fd(&ins, "t", 6.0)),
                cm(fd(&ins, "r", 10.0)),
                cm(fd(&ins, "b", 6.0))
            );
            match sd(tb, "autofit", "none") {
                "shrink" => extra.push_str(" draw:fit-to-size=\"shrink-to-fit\""),
                "resize" => extra.push_str(" draw:auto-grow-height=\"true\""),
                _ => extra.push_str(" draw:auto-grow-height=\"false\""),
            }
            if tb.get("wrap").and_then(|w| w.as_bool()) == Some(false) {
                extra.push_str(" fo:wrap-option=\"no-wrap\"");
            }
        }
        if let Some(sh) = obj(el, "shadow") {
            let (h, a) = hex_and_alpha(sd(sh, "color", "#00000066"), &self.theme);
            let _ = write!(extra, " draw:shadow=\"visible\" draw:shadow-color=\"{h}\" draw:shadow-opacity=\"{:.0}%\" draw:shadow-offset-x=\"{}\" draw:shadow-offset-y=\"{}\"", a * 100.0, cm(fd(sh, "dx", 3.0)), cm(fd(sh, "dy", 3.0)));
        }
        if ty == "image" && op < 0.999 {
            let _ = write!(extra, " draw:image-opacity=\"{:.0}%\"", op * 100.0);
        }
        if ty == "image" {
            if let Some(f) = obj(el, "filters") {
                let bri = fd(f, "brightness", 1.0);
                let con = fd(f, "contrast", 1.0);
                if (bri - 1.0).abs() > 0.005 {
                    let _ = write!(extra, " draw:luminance=\"{:.0}%\"", (bri - 1.0) * 100.0);
                }
                if (con - 1.0).abs() > 0.005 {
                    let _ = write!(extra, " draw:contrast=\"{:.0}%\"", (con - 1.0) * 100.0);
                }
                if fd(f, "grayscale", 0.0) >= 0.5 {
                    extra.push_str(" draw:color-mode=\"greyscale\"");
                }
            }
            if let Some(c) = obj(el, "crop") {
                let w = fd(el, "w", 100.0) / (1.0 - fd(c, "l", 0.0) - fd(c, "r", 0.0)).max(0.01);
                let h = fd(el, "h", 100.0) / (1.0 - fd(c, "t", 0.0) - fd(c, "b", 0.0)).max(0.01);
                if ["l", "t", "r", "b"].iter().any(|k| fd(c, k, 0.0).abs() > 1e-6) {
                    let _ = write!(extra, " fo:clip=\"rect({}, {}, {}, {})\"", cm(fd(c, "t", 0.0) * h), cm(fd(c, "r", 0.0) * w), cm(fd(c, "b", 0.0) * h), cm(fd(c, "l", 0.0) * w));
                }
            }
        }
        self.style("graphic", format!("<style:graphic-properties{fill}{stroke}{extra}/>"))
    }

    fn para_xml(&mut self, para: &Value) -> String {
        let algn = match sd(para, "align", "left") {
            "center" => "center",
            "right" => "end",
            "justify" => "justify",
            _ => "start",
        };
        let mut pp = format!(" fo:text-align=\"{algn}\"");
        if let Some(lh) = f(para, "lineHeight").filter(|v| *v > 0.0) {
            let _ = write!(pp, " fo:line-height=\"{:.0}%\"", lh / 1.2 * 100.0);
        }
        let _ = write!(pp, " fo:margin-top=\"{}\" fo:margin-bottom=\"{}\"", cm(fd(para, "spaceBefore", 0.0) * 96.0 / 72.0), cm(fd(para, "spaceAfter", 0.0) * 96.0 / 72.0));
        let level = fd(para, "level", 0.0).clamp(0.0, 8.0);
        if level > 0.0 || para.get("marL").is_some() {
            let _ = write!(pp, " fo:margin-left=\"{}\"", cm(f(para, "marL").unwrap_or(level * 48.0)));
        }
        let pst = self.style("paragraph", format!("<style:paragraph-properties{pp}/>"));
        let mut inner = String::new();
        for r in arr(para, "runs") {
            let text = sd(r, "text", "");
            let mut tp = String::new();
            if let Some(sz) = f(r, "size") {
                let _ = write!(tp, " fo:font-size=\"{}pt\"", round2(sz));
            }
            if b(r, "b") {
                tp.push_str(" fo:font-weight=\"bold\"");
            }
            if b(r, "i") {
                tp.push_str(" fo:font-style=\"italic\"");
            }
            if r.get("u").map(|u| u.as_bool().unwrap_or(u.is_string())).unwrap_or(false) {
                tp.push_str(" style:text-underline-style=\"solid\" style:text-underline-width=\"auto\" style:text-underline-color=\"font-color\"");
            }
            if r.get("s").map(|u| u.as_bool().unwrap_or(u.is_string())).unwrap_or(false) {
                tp.push_str(" style:text-line-through-style=\"solid\"");
            }
            if let Some(c) = s(r, "color").filter(|c| !c.is_empty()) {
                let (h, _) = hex_and_alpha(c, &self.theme);
                let _ = write!(tp, " fo:color=\"{h}\"");
            }
            if let Some(c) = s(r, "highlight").filter(|c| !c.is_empty()) {
                let (h, _) = hex_and_alpha(c, &self.theme);
                let _ = write!(tp, " fo:background-color=\"{h}\"");
            }
            if let Some(fnt) = s(r, "font").filter(|x| !x.is_empty()) {
                let face = match fnt {
                    "theme:heading" => self.doc.get("theme").and_then(|t| t.get("fonts")).and_then(|f| s(f, "heading")).unwrap_or("Calibri").to_string(),
                    "theme:body" => self.doc.get("theme").and_then(|t| t.get("fonts")).and_then(|f| s(f, "body")).unwrap_or("Calibri").to_string(),
                    o => o.split(',').next().unwrap_or(o).trim().trim_matches(|c| c == '"' || c == '\'').to_string(),
                };
                let _ = write!(tp, " fo:font-family=\"{}\"", esc(&face));
            }
            match r.get("baseline") {
                Some(Value::String(x)) if x == "super" => tp.push_str(" style:text-position=\"super 58%\""),
                Some(Value::String(x)) if x == "sub" => tp.push_str(" style:text-position=\"sub 58%\""),
                _ => {}
            }
            if b(r, "caps") {
                tp.push_str(" fo:text-transform=\"uppercase\"");
            }
            let tst = self.style("text", format!("<style:text-properties{tp}/>"));
            let mut body = String::new();
            for (i, seg) in text.split('\n').enumerate() {
                if i > 0 {
                    body.push_str("<text:line-break/>");
                }
                body.push_str(&odf_text(seg));
            }
            let link = match r.get("link") {
                Some(Value::String(u)) if !u.is_empty() => Some(u.clone()),
                Some(l @ Value::Object(_)) if sd(l, "kind", "") == "url" => s(l, "url").map(|u| u.to_string()),
                _ => None,
            };
            match link {
                Some(u) => {
                    let _ = write!(inner, "<text:a xlink:type=\"simple\" xlink:href=\"{}\"><text:span text:style-name=\"{tst}\">{body}</text:span></text:a>", esc(&u));
                }
                None => {
                    let _ = write!(inner, "<text:span text:style-name=\"{tst}\">{body}</text:span>");
                }
            }
        }
        let p = format!("<text:p text:style-name=\"{pst}\">{inner}</text:p>");
        match obj(para, "bullet") {
            Some(bu) => {
                let lvl = level as usize;
                let lst = self.list_style(bu, lvl);
                let mut open = String::new();
                let mut close = String::new();
                for _ in 0..lvl {
                    open.push_str("<text:list><text:list-item>");
                    close.push_str("</text:list-item></text:list>");
                }
                format!("<text:list text:style-name=\"{lst}\"><text:list-item>{open}{p}{close}</text:list-item></text:list>")
            }
            None => p,
        }
    }

    fn list_style(&mut self, bu: &Value, lvl: usize) -> String {
        let props = if sd(bu, "type", "char") == "num" {
            let fmt = match sd(bu, "style", "1.") {
                "a." => ("a", "."),
                "A." => ("A", "."),
                "i." => ("i", "."),
                "I." => ("I", "."),
                "1)" => ("1", ")"),
                _ => ("1", "."),
            };
            format!("<text:list-level-style-number text:level=\"{}\" style:num-format=\"{}\" style:num-suffix=\"{}\" text:start-value=\"{}\"/>", lvl + 1, fmt.0, fmt.1, fd(bu, "start", 1.0).max(1.0) as i64)
        } else {
            format!("<text:list-level-style-bullet text:level=\"{}\" text:bullet-char=\"{}\"/>", lvl + 1, esc(&sd(bu, "char", "•").chars().take(1).collect::<String>()))
        };
        let key = format!("list|{props}");
        if let Some(n) = self.style_cache.get(&key) {
            return n.clone();
        }
        self.n_style += 1;
        let name = format!("L{}", self.n_style);
        let _ = write!(self.styles, "<text:list-style style:name=\"{name}\">{props}</text:list-style>");
        self.style_cache.insert(key, name.clone());
        name
    }

    fn text_xml(&mut self, tb: Option<&Value>) -> String {
        let Some(tb) = tb.filter(|t| t.is_object()) else { return String::new() };
        let mut out = String::new();
        for p in arr(tb, "paragraphs") {
            let x = self.para_xml(p);
            out.push_str(&x);
        }
        out
    }

    /// svg:x/y/width/height or draw:transform for rotated elements.
    fn geom_attrs(el: &Value) -> String {
        let (x, y, w, h) = (fd(el, "x", 0.0), fd(el, "y", 0.0), fd(el, "w", 0.0).max(0.0), fd(el, "h", 0.0).max(0.0));
        let rot = fd(el, "rot", 0.0);
        if rot.abs() < 1e-6 {
            return format!(" svg:x=\"{}\" svg:y=\"{}\" svg:width=\"{}\" svg:height=\"{}\"", cm(x), cm(y), cm(w), cm(h));
        }
        let t = rot.to_radians();
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        // rotated top-left corner (clockwise on screen)
        let (dx, dy) = (-w / 2.0, -h / 2.0);
        let tx = cx + dx * t.cos() - dy * t.sin();
        let ty = cy + dx * t.sin() + dy * t.cos();
        format!(" svg:width=\"{}\" svg:height=\"{}\" draw:transform=\"rotate ({:.6}) translate ({} {})\"", cm(w), cm(h), -t, cm(tx), cm(ty))
    }

    fn element(&mut self, el: &Value, out: &mut String) {
        let ty = sd(el, "type", "");
        let name = s(el, "name").filter(|n| !n.is_empty()).map(|n| format!(" draw:name=\"{}\"", esc(n))).unwrap_or_default();
        let ph_class = match s(el, "placeholder") {
            Some("title") => Some("title"),
            Some("subtitle") => Some("subtitle"),
            Some("body") | Some("body2") => Some("outline"),
            Some("number") => Some("page-number"),
            Some("date") => Some("date-time"),
            Some("footer") => Some("footer"),
            _ => None,
        };
        let pc = ph_class.map(|c| format!(" presentation:class=\"{c}\"")).unwrap_or_default();
        let ga = Self::geom_attrs(el);
        match ty {
            "shape" => {
                let tv = match obj(el, "text").map(|t| sd(t, "vAlign", "middle")) {
                    Some("top") => "top",
                    Some("bottom") => "bottom",
                    _ => "middle",
                };
                let st = self.graphic_style(el, Some(tv));
                let prst = sd(el, "shape", "rect");
                let txt = self.text_xml(el.get("text"));
                let mut mirror = String::new();
                if b(el, "flipH") {
                    mirror.push_str(" draw:mirror-horizontal=\"true\"");
                }
                if b(el, "flipV") {
                    mirror.push_str(" draw:mirror-vertical=\"true\"");
                }
                let _ = write!(
                    out,
                    "<draw:custom-shape draw:style-name=\"{st}\"{name}{ga}>{txt}<draw:enhanced-geometry svg:viewBox=\"0 0 21600 21600\" draw:type=\"{}\" draw:enhanced-path=\"{}\"{mirror}/></draw:custom-shape>",
                    odf_geom(prst),
                    enhanced_path(prst)
                );
            }
            "text" => {
                let tv = match obj(el, "text").map(|t| sd(t, "vAlign", "top")) {
                    Some("middle") => "middle",
                    Some("bottom") => "bottom",
                    _ => "top",
                };
                let st = self.graphic_style(el, Some(tv));
                let txt = self.text_xml(el.get("text"));
                let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{pc}{ga}><draw:text-box>{txt}</draw:text-box></draw:frame>");
            }
            "freeform" | "icon" => {
                let st = self.graphic_style(el, None);
                let d = if ty == "icon" { "M0 0 L1000 0 L1000 1000 L0 1000 Z".to_string() } else { sd(el, "path", "").to_string() };
                let txt = self.text_xml(el.get("text"));
                let desc = if ty == "icon" { format!("<svg:desc>myspeech:icon:{}:{}</svg:desc>", esc(sd(el, "icon", "star")), esc(sd(el, "color", "theme:accent1"))) } else { String::new() };
                let _ = write!(out, "<draw:path draw:style-name=\"{st}\"{name}{ga} svg:viewBox=\"0 0 1000 1000\" svg:d=\"{}\">{desc}{txt}</draw:path>", esc(&d));
            }
            "line" => {
                let st = self.graphic_style(el, None);
                let (x, y, w, h) = (fd(el, "x", 0.0), fd(el, "y", 0.0), fd(el, "w", 0.0), fd(el, "h", 0.0));
                let (mut x1, mut y1, mut x2, mut y2) = (x, y, x + w, y + h);
                if b(el, "flipH") {
                    std::mem::swap(&mut x1, &mut x2);
                }
                if b(el, "flipV") {
                    std::mem::swap(&mut y1, &mut y2);
                }
                let _ = write!(out, "<draw:line draw:style-name=\"{st}\"{name} svg:x1=\"{}\" svg:y1=\"{}\" svg:x2=\"{}\" svg:y2=\"{}\"><text:p/></draw:line>", cm(x1), cm(y1), cm(x2), cm(y2));
            }
            "image" => {
                let st = self.graphic_style(el, None);
                let href = s(el, "media").and_then(|m| {
                    // SVG: the raster copy "<id>#png" is the main picture, the SVG goes first
                    self.media(m, "Pictures")
                });
                match href {
                    Some(h) => {
                        let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{pc}{ga}><draw:image xlink:href=\"{}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"><text:p/></draw:image></draw:frame>", esc(&h));
                    }
                    None => {
                        let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{ga} presentation:class=\"graphic\" presentation:placeholder=\"true\"/>");
                    }
                }
            }
            "media" => {
                let st = self.graphic_style(el, None);
                if let Some(h) = s(el, "media").map(|m| m.to_string()).and_then(|m| self.media(&m, "Media")) {
                    let mime = self.files.iter().find(|f| f.0 == h).map(|f| f.2.clone()).unwrap_or_default();
                    let mut params = String::new();
                    if b(el, "loop") {
                        params.push_str("<draw:param draw:name=\"Loop\" draw:value=\"true\"/>");
                    }
                    if b(el, "muted") {
                        params.push_str("<draw:param draw:name=\"Mute\" draw:value=\"true\"/>");
                    }
                    let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{ga}><draw:plugin xlink:href=\"{}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\" draw:mime-type=\"{}\">{params}</draw:plugin></draw:frame>", esc(&h), esc(&mime));
                }
            }
            "table" => self.table(el, &name, &ga, out),
            "chart" => self.chart(el, &name, &ga, out),
            "group" => {
                let _ = write!(out, "<draw:g{name}>");
                for c in arr(el, "children") {
                    self.element(c, out);
                }
                out.push_str("</draw:g>");
            }
            // package draw: ink → one path per stroke (centre line in the pen colour and width) in a group
            "ink" => {
                let view = el.get("view");
                let (w, h) = (fd(el, "w", 1.0).max(0.01), fd(el, "h", 1.0).max(0.01));
                let (vw, vh) = (view.map(|v| fd(v, "w", w)).unwrap_or(w).max(0.01), view.map(|v| fd(v, "h", h)).unwrap_or(h).max(0.01));
                let k = ((w / vw) * (h / vh)).abs().sqrt();
                let _ = write!(out, "<draw:g{name}>");
                for s in arr(el, "strokes") {
                    let pts = arr(s, "pts");
                    if pts.len() < 2 {
                        continue;
                    }
                    let d: Vec<String> = pts.iter().enumerate().filter_map(|(i, q)| {
                        let a = q.as_array()?;
                        Some(format!("{}{} {}", if i == 0 { "M" } else { "L" }, (a.first()?.as_f64()? * 100.0).round() / 100.0, (a.get(1)?.as_f64()? * 100.0).round() / 100.0))
                    }).collect();
                    let hl = sd(s, "tool", "pen") == "highlighter";
                    let line = serde_json::json!({ "color": sd(s, "color", "#000000"), "width": fd(s, "width", 3.0) * k, "dash": "solid" });
                    let pseudo = serde_json::json!({ "type": "freeform", "opacity": fd(s, "opacity", if hl { 0.5 } else { 1.0 }) * fd(el, "opacity", 1.0), "fill": { "type": "none" }, "line": line });
                    let st = self.graphic_style(&pseudo, None);
                    let _ = write!(out, "<draw:path draw:style-name=\"{st}\"{ga} svg:viewBox=\"0 0 {} {}\" svg:d=\"{}\"/>", (vw * 100.0).round() / 100.0, (vh * 100.0).round() / 100.0, esc(&d.join(" ")));
                }
                out.push_str("</draw:g>");
            }
            "equation" => {
                let st = self.graphic_style(el, Some("middle"));
                let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{ga}><draw:text-box><text:p>{}</text:p></draw:text-box></draw:frame>", odf_text(sd(el, "latex", "")));
            }
            _ => {}
        }
    }

    fn table(&mut self, el: &Value, name: &str, ga: &str, out: &mut String) {
        let cols = arr(el, "cols");
        let rows = arr(el, "rows");
        let style = el.get("style").cloned().unwrap_or(Value::Null);
        let header = style.get("header").and_then(|v| v.as_bool()).unwrap_or(false);
        let bw = fd(&style, "borderWidth", 1.0);
        let (bc, _) = hex_and_alpha(sd(&style, "borderColor", "#bfc5cc"), &self.theme);
        let accent = sd(&style, "accent", "theme:accent1").to_string();
        let mut x = format!("<draw:frame{name}{ga}><table:table{}>", if header { " table:use-first-row-styles=\"true\"" } else { "" });
        for c in cols {
            let st = self.style("table-column", format!("<style:table-column-properties style:column-width=\"{}\"/>", cm(c.as_f64().unwrap_or(100.0))));
            let _ = write!(x, "<table:table-column table:style-name=\"{st}\"/>");
        }
        for (ri, r) in rows.iter().enumerate() {
            let st = self.style("table-row", format!("<style:table-row-properties style:row-height=\"{}\"/>", cm(fd(r, "h", 40.0))));
            let _ = write!(x, "<table:table-row table:style-name=\"{st}\">");
            for (ci, c) in arr(r, "cells").iter().enumerate() {
                if b(c, "merged") {
                    x.push_str("<table:covered-table-cell/>");
                    continue;
                }
                let fill = match c.get("fill").filter(|f| f.is_object()) {
                    Some(f) => self.fill_props(Some(f), 1.0),
                    None if header && ri == 0 => {
                        let (h, _) = hex_and_alpha(&accent, &self.theme);
                        format!(" draw:fill=\"solid\" draw:fill-color=\"{h}\"")
                    }
                    None => " draw:fill=\"none\"".into(),
                };
                let border = if bw > 0.0 { format!(" fo:border=\"{} solid {bc}\"", cm(bw)) } else { " fo:border=\"none\"".into() };
                let st = self.style("graphic", format!("<style:graphic-properties{fill}{border}/>"));
                let mut span = String::new();
                let cs = fd(c, "colSpan", 1.0);
                let rs = fd(c, "rowSpan", 1.0);
                if cs > 1.0 {
                    let _ = write!(span, " table:number-columns-spanned=\"{}\"", cs as i64);
                }
                if rs > 1.0 {
                    let _ = write!(span, " table:number-rows-spanned=\"{}\"", rs as i64);
                }
                let txt = self.text_xml(c.get("text"));
                let _ = (ci,);
                let _ = write!(x, "<table:table-cell table:style-name=\"{st}\"{span}>{txt}</table:table-cell>");
            }
            x.push_str("</table:table-row>");
        }
        x.push_str("</table:table></draw:frame>");
        out.push_str(&x);
    }

    fn chart(&mut self, el: &Value, name: &str, ga: &str, out: &mut String) {
        let ch = el.get("chart").cloned().unwrap_or(Value::Null);
        self.objects += 1;
        let dir = format!("Object {}", self.objects);
        let kind = sd(&ch, "kind", "column");
        // package charts: the closest ODF chart class for every kind (the exact model rides in
        // `Object N/myspeech-chart.json`, read back by this app)
        let class = match kind {
            "line" => "chart:line",
            "area" => "chart:area",
            "pie" | "ofPie" | "sunburst" => "chart:circle",
            "doughnut" => "chart:ring",
            "scatter" => "chart:scatter",
            "bubble" => "chart:bubble",
            "radar" if sd(&ch, "radarStyle", "marker") == "filled" => "chart:filled-radar",
            "radar" => "chart:radar",
            "stock" => "chart:stock",
            "surface" => "chart:surface",
            "combo" => "chart:bar",
            _ => "chart:bar",
        };
        let grid = crate::pptx::chart::chart_grid(&ch);
        let nser = arr(&ch, "series").len();
        let ncat = grid.len().saturating_sub(1);
        let width = grid.first().map(|r| r.len().saturating_sub(1)).unwrap_or(0);
        let mut series = String::new();
        let theme = self.theme.clone();
        for i in 0..nser {
            let col = crate::xlsx::col_letter(crate::pptx::chart::val_col(&ch, i));
            let se = arr(&ch, "series").get(i).cloned().unwrap_or(Value::Null);
            // combo: each series keeps its own class; secondary series on the secondary y axis
            let sclass = if kind == "combo" {
                match sd(&se, "type", "column") {
                    t if t.contains("ine") => "chart:line",
                    t if t.contains("rea") => "chart:area",
                    _ => "chart:bar",
                }
            } else {
                class
            };
            let axis = if b(&se, "secondary") { "secondary-y" } else { "primary-y" };
            let last = ncat + 1;
            let (values, domains) = if kind == "bubble" {
                // ODF bubble: the values are the sizes; the domains are the y and then the x values
                let sc = crate::xlsx::col_letter(crate::pptx::chart::val_col(&ch, i) + 1);
                (format!("local-table.${sc}$2:.${sc}${last}"), format!("<chart:domain table:cell-range-address=\"local-table.${col}$2:.${col}${last}\"/><chart:domain table:cell-range-address=\"local-table.$A$2:.$A${last}\"/>"))
            } else if kind == "scatter" {
                (format!("local-table.${col}$2:.${col}${last}"), format!("<chart:domain table:cell-range-address=\"local-table.$A$2:.$A${last}\"/>"))
            } else {
                (format!("local-table.${col}$2:.${col}${last}"), String::new())
            };
            let _ = write!(series, "<chart:series chart:style-name=\"ser{i}\" chart:class=\"{sclass}\" chart:attached-axis=\"{axis}\" chart:values-cell-range-address=\"{values}\" chart:label-cell-address=\"local-table.${col}$1\">{domains}</chart:series>");
        }
        let mut ser_styles = String::new();
        for i in 0..nser {
            let se = arr(&ch, "series").get(i).cloned().unwrap_or(Value::Null);
            let color = s(&se, "color").map(|c| c.to_string()).unwrap_or_else(|| format!("theme:accent{}", i % 6 + 1));
            let (h, _) = hex_and_alpha(&color, &theme);
            let _ = write!(ser_styles, "<style:style style:name=\"ser{i}\" style:family=\"chart\"><style:graphic-properties draw:fill-color=\"{h}\" svg:stroke-color=\"{h}\"/></style:style>");
        }
        let mut table = String::new();
        let _ = write!(table, "<table:table table:name=\"local-table\"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns><table:table-column table:number-columns-repeated=\"{}\"/></table:table-columns>", width.max(1));
        for (ri, row) in grid.iter().enumerate() {
            if ri == 0 {
                table.push_str("<table:table-header-rows>");
            }
            table.push_str("<table:table-row>");
            for c in row {
                match c {
                    crate::xlsx::Cell::Num(v) => {
                        let _ = write!(table, "<table:table-cell office:value-type=\"float\" office:value=\"{v}\"><text:p>{v}</text:p></table:table-cell>");
                    }
                    crate::xlsx::Cell::Text(t) => {
                        let _ = write!(table, "<table:table-cell office:value-type=\"string\"><text:p>{}</text:p></table:table-cell>", esc(t));
                    }
                    crate::xlsx::Cell::Empty => table.push_str("<table:table-cell/>"),
                }
            }
            table.push_str("</table:table-row>");
            if ri == 0 {
                table.push_str("</table:table-header-rows>");
            }
        }
        if grid.is_empty() {
            table.push_str("</table:table-header-rows>");
        }
        table.push_str("</table:table>");
        let title = s(&ch, "title").filter(|t| !t.is_empty()).map(|t| format!("<chart:title><text:p>{}</text:p></chart:title>", esc(t))).unwrap_or_default();
        let legend = match sd(&ch, "legend", "bottom") {
            "none" => String::new(),
            l => format!("<chart:legend chart:legend-position=\"{}\"/>", match l {
                "right" => "end",
                "left" => "start",
                "top" => "top",
                _ => "bottom",
            }),
        };
        let grouping = sd(&ch, "grouping", if b(&ch, "stacked") { "stacked" } else { "standard" });
        let mut stacked = String::new();
        match grouping {
            "stacked" => stacked.push_str(" chart:stacked=\"true\""),
            "percent" => stacked.push_str(" chart:stacked=\"true\" chart:percentage=\"true\""),
            _ => {}
        }
        if b(&ch, "threeD") || (kind == "surface" && !sd(&ch, "surfaceStyle", "surface").starts_with("contour")) {
            stacked.push_str(" chart:three-dimensional=\"true\"");
            if grouping == "standard" && matches!(kind, "column" | "line" | "area") {
                stacked.push_str(" chart:deep=\"true\"");
            }
        }
        if kind == "line" && ch.get("markers").and_then(|m| m.as_bool()) == Some(false) {
            stacked.push_str(" chart:symbol-type=\"none\"");
        } else if matches!(kind, "line" | "scatter" | "radar") {
            stacked.push_str(" chart:symbol-type=\"automatic\"");
        }
        if kind == "scatter" && sd(&ch, "scatterStyle", "marker").starts_with("smooth") {
            stacked.push_str(" chart:interpolation=\"cubic-spline\"");
        }
        if kind == "stock" && sd(&ch, "stockStyle", "hlc").contains('o') {
            stacked.push_str(" chart:japanese-candle-stick=\"true\"");
        }
        if kind == "stock" && sd(&ch, "stockStyle", "hlc").starts_with('v') {
            stacked.push_str(" chart:stock-with-volume=\"true\"");
        }
        let vertical = if kind == "bar" || kind == "funnel" { " chart:vertical=\"true\"" } else { "" };
        let labels = if b(&ch, "labels") { " chart:data-label-number=\"value\"" } else { "" };
        let grid_lines = if ch.get("gridlines").and_then(|g| g.as_bool()).unwrap_or(true) { "<chart:grid chart:class=\"major\"/>" } else { "" };
        let secondary_axis = if arr(&ch, "series").iter().any(|x| b(x, "secondary")) { "<chart:axis chart:dimension=\"y\" chart:name=\"secondary-y\"/>" } else { "" };
        let axes = if matches!(kind, "pie" | "doughnut" | "ofPie" | "sunburst") {
            format!("<chart:axis chart:dimension=\"x\"><chart:categories table:cell-range-address=\"local-table.$A$2:.$A${}\"/></chart:axis><chart:axis chart:dimension=\"y\"/>", ncat + 1)
        } else {
            format!("<chart:axis chart:dimension=\"x\" chart:name=\"primary-x\"><chart:categories table:cell-range-address=\"local-table.$A$2:.$A${}\"/></chart:axis><chart:axis chart:dimension=\"y\" chart:name=\"primary-y\">{grid_lines}</chart:axis>{secondary_axis}", ncat + 1)
        };
        let content = format!(
            "{HEAD}<office:document-content {NS} office:version=\"1.3\"><office:automatic-styles><style:style style:name=\"pa\" style:family=\"chart\"><style:chart-properties{stacked}{vertical}{labels}/></style:style>{ser_styles}</office:automatic-styles><office:body><office:chart><chart:chart svg:width=\"{}\" svg:height=\"{}\" chart:class=\"{class}\">{title}{legend}<chart:plot-area chart:style-name=\"pa\" table:cell-range-address=\"local-table.$A$1:.${}${}\" chart:data-source-has-labels=\"both\">{axes}{series}</chart:plot-area>{table}</chart:chart></office:chart></office:body></office:document-content>",
            cm(fd(el, "w", 400.0)),
            cm(fd(el, "h", 300.0)),
            crate::xlsx::col_letter(width),
            ncat + 1
        );
        self.files.push((format!("{dir}/content.xml"), content.into_bytes(), "text/xml".into()));
        // package charts: the exact chart for this app (ODF has no Office 2016 kinds, combo types …)
        self.files.push((format!("{dir}/myspeech-chart.json"), serde_json::to_vec(&ch).unwrap_or_default(), "application/json".into()));
        let styles = format!("{HEAD}<office:document-styles {NS} office:version=\"1.3\"><office:styles/></office:document-styles>");
        self.files.push((format!("{dir}/styles.xml"), styles.into_bytes(), "text/xml".into()));
        let st = self.graphic_style(el, None);
        let _ = write!(out, "<draw:frame draw:style-name=\"{st}\"{name}{ga}><draw:object xlink:href=\"{dir}/\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/></draw:frame>");
    }

    fn page_style(&mut self, slide: &Value) -> String {
        let mut p = String::new();
        if let Some(bg) = obj(slide, "background").filter(|f| sd(f, "type", "none") != "none") {
            let fp = self.fill_props(Some(bg), 1.0);
            p.push_str(&fp);
        }
        let t = slide.get("transition").cloned().unwrap_or(Value::Null);
        let eff = sd(&t, "effect", "none");
        let dir = sd(&t, "direction", "left");
        let from = match dir {
            "right" => "fromRight",
            "up" | "top" => "fromTop",
            "down" | "bottom" => "fromBottom",
            _ => "fromLeft",
        };
        let st = match eff {
            "fade" => Some(("fade", "crossfade")),
            "fadeBlack" => Some(("fade", "fadeOverColor")),
            "push" | "cube" | "swap" | "gallery" => Some(("pushWipe", from)),
            "wipe" => Some(("barWipe", if matches!(dir, "up" | "down" | "top" | "bottom") { "topToBottom" } else { "leftToRight" })),
            "split" | "doors" => Some(("barnDoorWipe", "vertical")),
            "cover" | "uncover" | "reveal" => Some(("slideWipe", from)),
            "zoom" => Some(("irisWipe", "rectangle")),
            "dissolve" => Some(("dissolve", "defaultDirection")),
            "blinds" => Some(("blindsWipe", "horizontal")),
            "checker" => Some(("checkerBoardWipe", "across")),
            "clock" | "rotate" => Some(("clockWipe", "clockwiseTwelve")),
            "shape" => Some(("ellipseWipe", "circle")),
            "none" => None,
            _ => Some(("fade", "crossfade")),
        };
        if let Some((ty, sub)) = st {
            let dur = fd(&t, "duration", 0.7);
            let _ = dur;
            let spd = if dur < 0.6 { "fast" } else if dur < 0.9 { "medium" } else { "slow" };
            let _ = write!(p, " smil:type=\"{ty}\" smil:subtype=\"{sub}\" presentation:transition-speed=\"{spd}\"");
            if eff == "uncover" {
                p.push_str(" smil:direction=\"reverse\"");
            }
        }
        if let Some(a) = t.get("advance").and_then(|a| f(a, "after")) {
            let _ = write!(p, " presentation:transition-type=\"automatic\" presentation:duration=\"PT{}S\"", (a * 1000.0).round() / 1000.0);
        }
        if b(slide, "hidden") {
            p.push_str(" presentation:visibility=\"hidden\"");
        }
        if b(slide, "hideMaster") {
            p.push_str(" presentation:background-objects-visible=\"false\"");
        }
        self.style("drawing-page", format!("<style:drawing-page-properties{p}/>"))
    }

    fn run(mut self) -> Result<Vec<u8>, String> {
        let doc = self.doc;
        let size = doc.get("size").cloned().unwrap_or(Value::Null);
        let (sw, sh) = (fd(&size, "w", 1280.0), fd(&size, "h", 720.0));
        let mut pages = String::new();
        for (i, slide) in arr(doc, "slides").iter().enumerate() {
            let ps = self.page_style(slide);
            let mut body = String::new();
            for el in arr(slide, "elements") {
                self.element(el, &mut body);
            }
            let notes = sd(slide, "notes", "");
            let notes_xml = if notes.trim().is_empty() {
                String::new()
            } else {
                let paras: String = notes.split('\n').map(|l| format!("<text:p>{}</text:p>", odf_text(l.trim_end_matches('\r')))).collect();
                format!("<presentation:notes><draw:page-thumbnail svg:x=\"2cm\" svg:y=\"2cm\" svg:width=\"17cm\" svg:height=\"9.6cm\" draw:page-number=\"{}\" presentation:class=\"page\"/><draw:frame svg:x=\"2cm\" svg:y=\"12.5cm\" svg:width=\"17cm\" svg:height=\"13cm\" presentation:class=\"notes\"><draw:text-box>{paras}</draw:text-box></draw:frame></presentation:notes>", i + 1)
            };
            let _ = write!(pages, "<draw:page draw:name=\"page{}\" draw:style-name=\"{ps}\" draw:master-page-name=\"Default\">{body}{notes_xml}</draw:page>", i + 1);
        }
        // custom shows
        let mut shows = String::new();
        let ids: Vec<String> = arr(doc, "slides").iter().map(|s_| sd(s_, "id", "").to_string()).collect();
        for cs in arr(doc, "customShows") {
            let pages_: Vec<String> = arr(cs, "slides").iter().filter_map(|v| v.as_str()).filter_map(|id| ids.iter().position(|x| x == id)).map(|i| format!("page{}", i + 1)).collect();
            let _ = write!(shows, "<presentation:show presentation:name=\"{}\" presentation:pages=\"{}\"/>", esc(sd(cs, "name", "Custom Show")), pages_.join(","));
        }
        let settings = doc.get("settings").cloned().unwrap_or(Value::Null);
        let pres_settings = format!("<presentation:settings{}{}>{shows}</presentation:settings>", if b(&settings, "loop") { " presentation:endless=\"true\"" } else { "" }, if b(&settings, "kiosk") { " presentation:full-screen=\"true\" presentation:pause=\"PT0S\"" } else { "" });
        // master page (decoration elements)
        let mut master_body = String::new();
        // package master: the first slide master (its decoration; placeholders are not drawn on slides)
        let master = doc.get("master").or_else(|| doc.pointer("/masters/0")).cloned().unwrap_or(Value::Null);
        for el in arr(&master, "elements").iter().filter(|e| e.get("placeholder").is_none()) {
            self.element(el, &mut master_body);
        }
        let theme_bg = doc.get("theme").and_then(|t| t.get("background")).cloned().unwrap_or(Value::Null);
        let mbg = obj(&master, "background").filter(|f| sd(f, "type", "none") != "none").cloned().unwrap_or(theme_bg);
        let mbg_props = self.fill_props(Some(&mbg), 1.0);
        let master_styles = std::mem::take(&mut self.styles);
        let content = format!(
            "{HEAD}<office:document-content {NS} office:version=\"1.3\"><office:automatic-styles>{}</office:automatic-styles><office:body><office:presentation>{pages}{pres_settings}</office:presentation></office:body></office:document-content>",
            String::new()
        );
        // all generated styles went to master_styles (shared by content and master page)
        let content = content.replacen("<office:automatic-styles></office:automatic-styles>", &format!("<office:automatic-styles>{}</office:automatic-styles>", only_auto(&master_styles)), 1);
        let dashes = "<draw:stroke-dash draw:name=\"Dash_dash\" draw:style=\"rect\" draw:dots1=\"1\" draw:dots1-length=\"0.3cm\" draw:distance=\"0.15cm\"/><draw:stroke-dash draw:name=\"Dash_dot\" draw:style=\"round\" draw:dots1=\"1\" draw:distance=\"0.1cm\"/><draw:stroke-dash draw:name=\"Dash_dashDot\" draw:style=\"rect\" draw:dots1=\"1\" draw:dots1-length=\"0.3cm\" draw:dots2=\"1\" draw:distance=\"0.1cm\"/><draw:stroke-dash draw:name=\"Dash_longDash\" draw:style=\"rect\" draw:dots1=\"1\" draw:dots1-length=\"0.6cm\" draw:distance=\"0.2cm\"/><draw:marker draw:name=\"Arrow\" svg:viewBox=\"0 0 20 30\" svg:d=\"M10 0l-10 30h20z\"/>";
        let styles = format!(
            "{HEAD}<office:document-styles {NS} office:version=\"1.3\"><office:styles>{dashes}{}</office:styles><office:automatic-styles><style:page-layout style:name=\"PM1\"><style:page-layout-properties fo:margin-top=\"0cm\" fo:margin-bottom=\"0cm\" fo:margin-left=\"0cm\" fo:margin-right=\"0cm\" fo:page-width=\"{}\" fo:page-height=\"{}\" style:print-orientation=\"{}\"/></style:page-layout><style:style style:name=\"Mdp1\" style:family=\"drawing-page\"><style:drawing-page-properties{mbg_props} draw:background-size=\"full\"/></style:style>{}</office:automatic-styles><office:master-styles><style:master-page style:name=\"Default\" style:page-layout-name=\"PM1\" draw:style-name=\"Mdp1\">{master_body}</style:master-page></office:master-styles></office:document-styles>",
            only_common(&master_styles),
            cm(sw),
            cm(sh),
            if sw >= sh { "landscape" } else { "portrait" },
            only_auto(&master_styles)
        );
        let now = sd(doc, "modified", "2026-01-01T00:00:00");
        let meta = format!(
            "{HEAD}<office:document-meta {NS} office:version=\"1.3\"><office:meta><meta:generator>MySpeechMaster/1.0.0</meta:generator><dc:title>{}</dc:title><dc:creator>{}</dc:creator><meta:initial-creator>{}</meta:initial-creator><meta:creation-date>{}</meta:creation-date><dc:date>{}</dc:date></office:meta></office:document-meta>",
            esc(sd(doc, "title", "")),
            esc(sd(doc, "author", "")),
            esc(sd(doc, "author", "")),
            esc(&sd(doc, "created", now).chars().take(19).collect::<String>()),
            esc(&now.chars().take(19).collect::<String>())
        );
        let mut manifest = format!("{HEAD}<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\"><manifest:file-entry manifest:full-path=\"/\" manifest:version=\"1.3\" manifest:media-type=\"{MIME}\"/><manifest:file-entry manifest:full-path=\"content.xml\" manifest:media-type=\"text/xml\"/><manifest:file-entry manifest:full-path=\"styles.xml\" manifest:media-type=\"text/xml\"/><manifest:file-entry manifest:full-path=\"meta.xml\" manifest:media-type=\"text/xml\"/>");
        for o in 1..=self.objects {
            let _ = write!(manifest, "<manifest:file-entry manifest:full-path=\"Object {o}/\" manifest:media-type=\"application/vnd.oasis.opendocument.chart\"/>");
        }
        for (p, _, mime) in &self.files {
            let _ = write!(manifest, "<manifest:file-entry manifest:full-path=\"{}\" manifest:media-type=\"{}\"/>", esc(p), esc(mime));
        }
        manifest.push_str("</manifest:manifest>");
        let mut z = ZipWriter::new();
        z.add("mimetype", MIME.as_bytes(), false)?;
        z.add("content.xml", content.as_bytes(), true)?;
        z.add("styles.xml", styles.as_bytes(), true)?;
        z.add("meta.xml", meta.as_bytes(), true)?;
        for (p, d, mime) in &self.files {
            z.add(p, d, !(mime.starts_with("image/") || mime.starts_with("video/") || mime.starts_with("audio/")))?;
        }
        z.add("META-INF/manifest.xml", manifest.as_bytes(), true)?;
        z.finish()
    }
}

/// Generated styles: gradients / fill images / dashes are common styles, the rest automatic.
fn only_common(all: &str) -> String {
    split_styles(all).into_iter().filter(|x| x.starts_with("<draw:")).collect()
}
fn only_auto(all: &str) -> String {
    split_styles(all).into_iter().filter(|x| !x.starts_with("<draw:")).collect()
}
fn split_styles(all: &str) -> Vec<String> {
    // top-level elements: either self-closing or <style:style …>…</style:style> / <text:list-style …>…</text:list-style>
    let mut out = Vec::new();
    let mut rest = all;
    while let Some(st) = rest.find('<') {
        rest = &rest[st..];
        let tag_end = rest.find(|c: char| c == ' ' || c == '>' || c == '/').unwrap_or(rest.len());
        let tag = &rest[1..tag_end];
        let gt = rest.find('>').unwrap_or(rest.len() - 1);
        if rest[..=gt].ends_with("/>") {
            out.push(rest[..=gt].to_string());
            rest = &rest[gt + 1..];
        } else {
            let close = format!("</{tag}>");
            let end = rest.find(&close).map(|e| e + close.len()).unwrap_or(rest.len());
            out.push(rest[..end].to_string());
            rest = &rest[end..];
        }
    }
    out
}

/// Text with ODF whitespace (runs of spaces → text:s, tabs → text:tab).
fn odf_text(t: &str) -> String {
    let mut out = String::new();
    let mut spaces = 0;
    let flush = |out: &mut String, n: &mut usize| {
        if *n > 0 {
            out.push(' ');
            if *n > 1 {
                let _ = write!(out, "<text:s text:c=\"{}\"/>", *n - 1);
            }
            *n = 0;
        }
    };
    for ch in t.chars() {
        match ch {
            ' ' => spaces += 1,
            '\t' => {
                flush(&mut out, &mut spaces);
                out.push_str("<text:tab/>");
            }
            c => {
                flush(&mut out, &mut spaces);
                out.push_str(&esc(&c.to_string()));
            }
        }
    }
    flush(&mut out, &mut spaces);
    out
}

pub fn export(b: &Bundle) -> Result<Vec<u8>, String> {
    let doc: Value = serde_json::from_str(&b.json).map_err(|e| format!("document JSON is invalid: {e}"))?;
    let mut theme = HashMap::new();
    if let Some(c) = doc.get("theme").and_then(|t| t.get("colors")).and_then(|c| c.as_object()) {
        for (k, v) in c {
            if let Some(v) = v.as_str() {
                theme.insert(k.clone(), v.to_string());
            }
        }
    }
    Ex { doc: &doc, bundle: b, theme, styles: String::new(), n_style: 0, style_cache: HashMap::new(), files: Vec::new(), media_out: HashMap::new(), objects: 0 }.run()
}

// ===================================================================================== import

#[derive(Default, Clone)]
struct Style {
    parent: Option<String>,
    props: HashMap<String, String>,
}

struct Im {
    zip: zip::Zip,
    styles: HashMap<String, Style>,
    lists: HashMap<String, Vec<Value>>,
    media: Vec<MediaEntry>,
    media_meta: Map<String, Value>,
    media_by_path: HashMap<String, String>,
    counter: u64,
    fills: HashMap<String, Node>,
}

impl Im {
    fn id(&mut self, k: &str) -> String {
        self.counter += 1;
        format!("{k}o{}", self.counter)
    }

    fn collect_styles(&mut self, root: &Node) {
        let mut v = Vec::new();
        root.find_all("style:style", &mut v);
        let mut dp = Vec::new();
        root.find_all("style:default-style", &mut dp);
        for st in v.into_iter().chain(dp) {
            let name = st.attr("style:name").unwrap_or_else(|| st.attr("style:family").unwrap_or("")).to_string();
            let mut props = HashMap::new();
            for p in st.elements() {
                for (k, val) in &p.attrs {
                    props.insert(k.clone(), val.clone());
                }
            }
            let parent = st.attr("style:parent-style-name").map(|s| s.to_string());
            let key = if st.name == "style:default-style" { format!("default:{}", st.attr("style:family").unwrap_or("")) } else { name };
            self.styles.insert(key, Style { parent, props });
        }
        let mut gs = Vec::new();
        root.find_all("draw:gradient", &mut gs);
        let mut im = Vec::new();
        root.find_all("draw:fill-image", &mut im);
        for g in gs.into_iter().chain(im) {
            if let Some(n) = g.attr("draw:name") {
                self.fills.insert(n.to_string(), g.clone());
            }
        }
        let mut ls = Vec::new();
        root.find_all("text:list-style", &mut ls);
        for l in ls {
            let Some(name) = l.attr("style:name") else { continue };
            let mut lv = Vec::new();
            for e in l.elements() {
                let bu = match e.name.as_str() {
                    "text:list-level-style-bullet" => json!({ "type": "char", "char": e.attr("text:bullet-char").unwrap_or("•") }),
                    "text:list-level-style-number" => {
                        let fmt = e.attr("style:num-format").unwrap_or("1");
                        let suf = e.attr("style:num-suffix").unwrap_or(".");
                        let style = match (fmt, suf) {
                            ("a", _) => "a.",
                            ("A", _) => "A.",
                            ("i", _) => "i.",
                            ("I", _) => "I.",
                            ("1", ")") => "1)",
                            _ => "1.",
                        };
                        json!({ "type": "num", "style": style, "start": e.attr_f("text:start-value").unwrap_or(1.0) })
                    }
                    _ => Value::Null,
                };
                lv.push(bu);
            }
            self.lists.insert(name.to_string(), lv);
        }
    }

    /// A property through the parent chain (and the family default).
    fn prop(&self, style: Option<&str>, key: &str, family: &str) -> Option<String> {
        let mut cur = style.map(|s| s.to_string());
        let mut guard = 0;
        while let Some(n) = cur {
            guard += 1;
            if guard > 20 {
                break;
            }
            let Some(st) = self.styles.get(&n) else { break };
            if let Some(v) = st.props.get(key) {
                return Some(v.clone());
            }
            cur = st.parent.clone();
        }
        self.styles.get(&format!("default:{family}")).and_then(|s| s.props.get(key).cloned())
    }

    fn media_for(&mut self, path: &str) -> Option<String> {
        let path = path.trim_start_matches("./").to_string();
        if let Some(id) = self.media_by_path.get(&path) {
            return Some(id.clone());
        }
        let data = self.zip.get(&path)?.to_vec();
        let id = format!("m{}", self.media.len() + 1);
        let ext = path.rsplit('.').next().unwrap_or("");
        let mime = mime_for_ext(ext).to_string();
        self.media_meta.insert(id.clone(), json!({ "mime": mime, "name": path.rsplit('/').next().unwrap_or(&path) }));
        self.media.push(MediaEntry { id: id.clone(), mime, data });
        self.media_by_path.insert(path, id.clone());
        Some(id)
    }

    fn color(v: Option<String>) -> Option<String> {
        v.filter(|c| c.starts_with('#')).map(|c| c.to_ascii_lowercase())
    }

    fn fill(&mut self, st: Option<&str>, family: &str) -> Value {
        let kind = self.prop(st, "draw:fill", family).unwrap_or_else(|| "none".into());
        let opacity = self.prop(st, "draw:opacity", family).and_then(|o| o.trim_end_matches('%').parse::<f64>().ok()).map(|v| v / 100.0).unwrap_or(1.0);
        match kind.as_str() {
            "solid" => {
                let mut c = Self::color(self.prop(st, "draw:fill-color", family)).unwrap_or_else(|| "#99ccff".into());
                if opacity < 0.999 {
                    c = format!("{c}{:02x}", (opacity * 255.0).round() as u8);
                }
                json!({ "type": "solid", "color": c })
            }
            "gradient" => {
                let g = self.prop(st, "draw:fill-gradient-name", family).and_then(|n| self.fills.get(&n).cloned());
                let Some(g) = g else { return json!({ "type": "solid", "color": "#cccccc" }) };
                let c0 = g.attr("draw:start-color").unwrap_or("#ffffff");
                let c1 = g.attr("draw:end-color").unwrap_or("#000000");
                let ang = g.attr("draw:angle").map(|a| a.trim_end_matches("deg").parse::<f64>().unwrap_or(0.0)).unwrap_or(0.0);
                let ang = if g.attr("draw:angle").map(|a| a.ends_with("deg")).unwrap_or(false) { ang } else { ang / 10.0 };
                let style = g.attr("draw:style").unwrap_or("linear");
                let (c0, c1) = if style == "axial" { (c1, c0) } else { (c0, c1) };
                json!({ "type": "gradient", "kind": if matches!(style, "radial" | "ellipsoid" | "square" | "rectangular") { "radial" } else { "linear" },
                        "angle": (180.0 - ang).rem_euclid(360.0), "stops": [{ "pos": 0, "color": c0 }, { "pos": 1, "color": c1 }] })
            }
            "bitmap" => {
                let href = self.prop(st, "draw:fill-image-name", family).and_then(|n| self.fills.get(&n).cloned()).and_then(|i| i.attr("xlink:href").map(|s| s.to_string()));
                match href.and_then(|h| self.media_for(&h)) {
                    Some(m) => json!({ "type": "image", "media": m, "mode": if self.prop(st, "style:repeat", family).as_deref() == Some("repeat") { "tile" } else { "stretch" } }),
                    None => json!({ "type": "none" }),
                }
            }
            _ => json!({ "type": "none" }),
        }
    }

    fn line(&self, st: Option<&str>) -> Value {
        let kind = self.prop(st, "draw:stroke", "graphic").unwrap_or_else(|| "solid".into());
        let color = Self::color(self.prop(st, "svg:stroke-color", "graphic")).unwrap_or_else(|| "#3465a4".into());
        let w = self.prop(st, "svg:stroke-width", "graphic").and_then(|w| len_px(&w)).unwrap_or(1.0).max(if kind == "none" { 0.0 } else { 1.0 });
        let dash = match self.prop(st, "draw:stroke-dash", "graphic").unwrap_or_default().as_str() {
            "Dash_dot" => "dot",
            "Dash_dashDot" => "dashDot",
            "Dash_longDash" => "longDash",
            _ if kind == "dash" => "dash",
            _ => "solid",
        };
        let head = if self.prop(st, "draw:marker-start", "graphic").is_some() { "triangle" } else { "none" };
        let tail = if self.prop(st, "draw:marker-end", "graphic").is_some() { "triangle" } else { "none" };
        json!({ "color": color, "width": if kind == "none" { 0.0 } else { round2(w) }, "dash": dash, "head": head, "tail": tail })
    }

    fn runs_of(&self, n: &Node, inherited: Option<&str>, link: Option<&str>, out: &mut Vec<Value>) {
        for c in &n.children {
            match c {
                crate::xml::Child::Text(t) => {
                    let t = t.replace(['\n', '\r'], "");
                    if !t.is_empty() {
                        out.push(self.run(&t, inherited, link));
                    }
                }
                crate::xml::Child::El(e) => match e.name.as_str() {
                    "text:span" => self.runs_of(e, e.attr("text:style-name").or(inherited), link, out),
                    "text:a" => self.runs_of(e, inherited, e.attr("xlink:href"), out),
                    "text:s" => out.push(self.run(&" ".repeat(e.attr_f("text:c").unwrap_or(1.0).clamp(1.0, 200.0) as usize), inherited, link)),
                    "text:tab" => out.push(self.run("\t", inherited, link)),
                    "text:line-break" => out.push(self.run("\n", inherited, link)),
                    "text:page-number" | "presentation:date-time" | "text:date" | "text:time" => out.push(self.run(&e.text(), inherited, link)),
                    _ => self.runs_of(e, inherited, link, out),
                },
            }
        }
    }

    fn run(&self, text: &str, st: Option<&str>, link: Option<&str>) -> Value {
        let p = |k: &str| self.prop(st, k, "paragraph");
        let mut r = json!({ "text": text, "size": p("fo:font-size").and_then(|v| len_pt(&v)).map(round2).unwrap_or(18.0) });
        if p("fo:font-weight").map(|w| w == "bold" || w.parse::<i32>().map(|n| n >= 600).unwrap_or(false)).unwrap_or(false) {
            r["b"] = json!(true);
        }
        if p("fo:font-style").as_deref() == Some("italic") {
            r["i"] = json!(true);
        }
        if p("style:text-underline-style").map(|u| u != "none").unwrap_or(false) {
            r["u"] = json!(true);
        }
        if p("style:text-line-through-style").map(|u| u != "none").unwrap_or(false) {
            r["s"] = json!(true);
        }
        if let Some(c) = Self::color(p("fo:color")) {
            r["color"] = json!(c);
        }
        if let Some(c) = Self::color(p("fo:background-color")) {
            r["highlight"] = json!(c);
        }
        if let Some(f) = p("fo:font-family").or_else(|| p("style:font-name")) {
            r["font"] = json!(f.trim_matches('\''));
        }
        if let Some(pos) = p("style:text-position") {
            if pos.starts_with("super") || pos.starts_with('3') {
                r["baseline"] = json!("super");
            } else if pos.starts_with("sub") || pos.starts_with('-') {
                r["baseline"] = json!("sub");
            }
        }
        if let Some(l) = link {
            r["link"] = json!(l);
        }
        r
    }

    fn para(&self, p: &Node, bullet: Option<Value>, level: usize, out: &mut Vec<Value>) {
        let st = p.attr("text:style-name");
        let mut runs = Vec::new();
        self.runs_of(p, st, None, &mut runs);
        if runs.is_empty() {
            runs.push(self.run("", st, None));
        }
        let align = match self.prop(st, "fo:text-align", "paragraph").as_deref() {
            Some("center") => "center",
            Some("end") | Some("right") => "right",
            Some("justify") => "justify",
            _ => "left",
        };
        let lh = self.prop(st, "fo:line-height", "paragraph").and_then(|v| v.trim_end_matches('%').parse::<f64>().ok()).map(|v| round2(v / 100.0 * 1.2)).unwrap_or(1.2);
        let sb = self.prop(st, "fo:margin-top", "paragraph").and_then(|v| len_pt(&v)).map(round2).unwrap_or(0.0);
        let sa = self.prop(st, "fo:margin-bottom", "paragraph").and_then(|v| len_pt(&v)).map(round2).unwrap_or(0.0);
        out.push(json!({ "align": align, "level": level, "bullet": bullet.unwrap_or(Value::Null), "lineHeight": lh, "spaceBefore": sb, "spaceAfter": sa, "runs": runs }));
    }

    fn list(&self, l: &Node, style: Option<&str>, level: usize, out: &mut Vec<Value>) {
        let style = l.attr("text:style-name").or(style);
        let bullet = style.and_then(|s| self.lists.get(s)).and_then(|v| v.get(level).cloned()).filter(|v| !v.is_null()).or(Some(json!({ "type": "char", "char": "•" })));
        for item in l.elements() {
            for c in item.elements() {
                match c.name.as_str() {
                    "text:p" | "text:h" => self.para(c, bullet.clone(), level, out),
                    "text:list" => self.list(c, style, level + 1, out),
                    _ => {}
                }
            }
        }
    }

    fn text_body(&self, n: &Node, st: Option<&str>, default_valign: &str) -> Value {
        let mut paras = Vec::new();
        for c in n.elements() {
            match c.name.as_str() {
                "text:p" | "text:h" => self.para(c, None, 0, &mut paras),
                "text:list" => self.list(c, None, 0, &mut paras),
                _ => {}
            }
        }
        if paras.is_empty() {
            paras.push(json!({ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "", "size": 18 }] }));
        }
        let va = match self.prop(st, "draw:textarea-vertical-align", "graphic").as_deref() {
            Some("middle") => "middle",
            Some("bottom") => "bottom",
            Some("top") => "top",
            _ => default_valign,
        };
        let pad = |k: &str, d: f64| self.prop(st, k, "graphic").and_then(|v| len_px(&v)).map(round2).unwrap_or(d);
        let autofit = if self.prop(st, "draw:fit-to-size", "graphic").map(|v| v != "false").unwrap_or(false) || self.prop(st, "style:shrink-to-fit", "graphic").as_deref() == Some("true") {
            "shrink"
        } else if self.prop(st, "draw:auto-grow-height", "graphic").as_deref() == Some("true") {
            "resize"
        } else {
            "none"
        };
        json!({ "paragraphs": paras, "vAlign": va,
                "inset": { "l": pad("fo:padding-left", 9.6), "t": pad("fo:padding-top", 4.8), "r": pad("fo:padding-right", 9.6), "b": pad("fo:padding-bottom", 4.8) },
                "autofit": autofit, "wrap": self.prop(st, "fo:wrap-option", "graphic").as_deref() != Some("no-wrap"), "columns": 1 })
    }

    /// (x, y, w, h, rot) in px.
    fn geom(n: &Node) -> (f64, f64, f64, f64, f64) {
        let g = |k: &str| n.attr(k).and_then(len_px).unwrap_or(0.0);
        let (w, h) = (g("svg:width"), g("svg:height"));
        let (mut x, mut y) = (g("svg:x"), g("svg:y"));
        let mut rot = 0.0;
        if let Some(t) = n.attr("draw:transform") {
            if let Some((cx, cy, th)) = transform_center(t, x + w / 2.0, y + h / 2.0) {
                return (round2(cx - w / 2.0), round2(cy - h / 2.0), round2(w), round2(h), round2(th.to_degrees().rem_euclid(360.0)));
            }
            // rotate (a) translate (x y)
            let nums = |name: &str| -> Vec<String> {
                t.find(name).map(|i| {
                    let rest = &t[i + name.len()..];
                    let a = rest.find('(').unwrap_or(0);
                    let b_ = rest.find(')').unwrap_or(rest.len());
                    rest[a + 1..b_].split(|c: char| c == ' ' || c == ',').filter(|x| !x.is_empty()).map(|x| x.to_string()).collect()
                }).unwrap_or_default()
            };
            let a: f64 = nums("rotate").first().and_then(|v| v.parse().ok()).unwrap_or(0.0);
            let tr = nums("translate");
            let tx = tr.first().and_then(|v| len_px(v)).unwrap_or(0.0);
            let ty = tr.get(1).and_then(|v| len_px(v)).unwrap_or(0.0);
            let th = -a; // clockwise
            // centre = top-left + R(θ)(w/2, h/2)
            let cx = tx + (w / 2.0) * th.cos() - (h / 2.0) * th.sin();
            let cy = ty + (w / 2.0) * th.sin() + (h / 2.0) * th.cos();
            x = cx - w / 2.0;
            y = cy - h / 2.0;
            rot = th.to_degrees().rem_euclid(360.0);
        }
        (round2(x), round2(y), round2(w), round2(h), round2(rot))
    }

    fn base(&mut self, ty: &str, n: &Node) -> Value {
        let (x, y, w, h, rot) = Self::geom(n);
        let id = self.id("e");
        json!({ "id": id, "type": ty, "name": n.attr("draw:name").unwrap_or(""), "x": x, "y": y, "w": w, "h": h, "rot": rot,
                "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false })
    }

    fn graphic_extras(&self, st: Option<&str>, el: &mut Value) {
        if self.prop(st, "draw:shadow", "graphic").as_deref() == Some("visible") {
            let c = Self::color(self.prop(st, "draw:shadow-color", "graphic")).unwrap_or_else(|| "#808080".into());
            el["shadow"] = json!({ "color": c, "blur": 4, "dx": self.prop(st, "draw:shadow-offset-x", "graphic").and_then(|v| len_px(&v)).map(round2).unwrap_or(3.0), "dy": self.prop(st, "draw:shadow-offset-y", "graphic").and_then(|v| len_px(&v)).map(round2).unwrap_or(3.0) });
        }
    }

    fn placeholder(n: &Node) -> Option<&'static str> {
        Some(match n.attr("presentation:class")? {
            "title" => "title",
            "subtitle" => "subtitle",
            "outline" => "body",
            "page-number" => "number",
            "date-time" => "date",
            "footer" => "footer",
            "graphic" => "picture",
            _ => return None,
        })
    }

    fn element(&mut self, n: &Node, out: &mut Vec<Value>, master: bool) {
        let st = n.attr("draw:style-name").or_else(|| n.attr("presentation:style-name"));
        let ph = Self::placeholder(n);
        if master && n.attr("presentation:class").is_some() {
            return;
        }
        if n.attr("presentation:placeholder") == Some("true") && n.elements().all(|e| e.text().trim().is_empty()) && ph != Some("picture") {
            return;
        }
        let el = match n.name.as_str() {
            "draw:frame" => {
                let inner = n.elements().find(|e| matches!(e.name.as_str(), "draw:text-box" | "draw:image" | "table:table" | "draw:object" | "draw:plugin" | "draw:object-ole"));
                let Some(inner) = inner else {
                    if ph == Some("picture") {
                        let mut el = self.base("image", n);
                        el["media"] = Value::Null;
                        el["placeholder"] = json!("picture");
                        el["crop"] = json!({ "l": 0, "t": 0, "r": 0, "b": 0 });
                        el["filters"] = json!({});
                        out.push(el);
                    }
                    return;
                };
                match inner.name.as_str() {
                    "draw:text-box" => {
                        let mut el = self.base("text", n);
                        el["fill"] = self.fill(st, "graphic");
                        el["line"] = self.line(st);
                        if n.attr("draw:style-name").is_none() || self.prop(st, "draw:stroke", "graphic").is_none() {
                            el["line"]["width"] = json!(0);
                        }
                        el["text"] = self.text_body(inner, st, "top");
                        if let Some(p) = ph {
                            el["placeholder"] = json!(p);
                        }
                        self.graphic_extras(st, &mut el);
                        el
                    }
                    "draw:image" => {
                        let href = inner.attr("xlink:href").unwrap_or("").to_string();
                        let mut el = self.base("image", n);
                        el["media"] = self.media_for(&href).map(Value::String).unwrap_or(Value::Null);
                        el["crop"] = json!({ "l": 0, "t": 0, "r": 0, "b": 0 });
                        let mut filters = Map::new();
                        if let Some(l) = self.prop(st, "draw:luminance", "graphic").and_then(|v| v.trim_end_matches('%').parse::<f64>().ok()) {
                            filters.insert("brightness".into(), json!(round2(1.0 + l / 100.0)));
                        }
                        if let Some(c) = self.prop(st, "draw:contrast", "graphic").and_then(|v| v.trim_end_matches('%').parse::<f64>().ok()) {
                            filters.insert("contrast".into(), json!(round2(1.0 + c / 100.0)));
                        }
                        if self.prop(st, "draw:color-mode", "graphic").as_deref() == Some("greyscale") {
                            filters.insert("grayscale".into(), json!(1));
                        }
                        el["filters"] = Value::Object(filters);
                        el["radius"] = json!(0);
                        el["mask"] = Value::Null;
                        el["line"] = self.line(st);
                        if self.prop(st, "draw:stroke", "graphic").is_none() {
                            el["line"]["width"] = json!(0);
                        }
                        if let Some(o) = self.prop(st, "draw:image-opacity", "graphic").and_then(|v| v.trim_end_matches('%').parse::<f64>().ok()) {
                            el["opacity"] = json!(round2(o / 100.0));
                        }
                        if ph == Some("picture") {
                            el["placeholder"] = json!("picture");
                        }
                        el
                    }
                    "draw:plugin" => {
                        let href = inner.attr("xlink:href").unwrap_or("").to_string();
                        let Some(mid) = self.media_for(&href) else { return };
                        let mime = inner.attr("draw:mime-type").map(|m| m.to_string()).unwrap_or_else(|| self.media.iter().find(|m| m.id == mid).map(|m| m.mime.clone()).unwrap_or_default());
                        let param = |name: &str| inner.children_named("draw:param").any(|p| p.attr("draw:name") == Some(name) && p.attr("draw:value") == Some("true"));
                        let mut el = self.base("media", n);
                        el["media"] = json!(mid);
                        el["kind"] = json!(if mime.starts_with("audio/") { "audio" } else { "video" });
                        el["autoplay"] = json!(false);
                        el["loop"] = json!(param("Loop"));
                        el["muted"] = json!(param("Mute"));
                        el
                    }
                    "table:table" => self.table(n, inner),
                    "draw:object" | "draw:object-ole" => {
                        let href = inner.attr("xlink:href").unwrap_or("").trim_start_matches("./").trim_end_matches('/').to_string();
                        match self.chart(&href) {
                            Some(c) => {
                                let mut el = self.base("chart", n);
                                el["chart"] = c;
                                el
                            }
                            None => {
                                // a replacement picture when there is one
                                let Some(img) = n.child("draw:image").and_then(|i| i.attr("xlink:href")).map(|s| s.to_string()) else { return };
                                let mut el = self.base("image", n);
                                el["media"] = self.media_for(&img).map(Value::String).unwrap_or(Value::Null);
                                el["crop"] = json!({ "l": 0, "t": 0, "r": 0, "b": 0 });
                                el["filters"] = json!({});
                                el
                            }
                        }
                    }
                    _ => return,
                }
            }
            "draw:custom-shape" | "draw:rect" | "draw:ellipse" | "draw:circle" | "draw:polygon" | "draw:regular-polygon" => {
                let geo = n.child("draw:enhanced-geometry");
                let mut prst = match n.name.as_str() {
                    "draw:rect" => if n.attr("draw:corner-radius").is_some() { "roundRect" } else { "rect" },
                    "draw:ellipse" | "draw:circle" => "ellipse",
                    "draw:polygon" | "draw:regular-polygon" => "hexagon",
                    _ => geo.and_then(|g| g.attr("draw:type")).map(ooxml_geom).unwrap_or("rect"),
                }
                .to_string();
                if let Some(orig) = geo.and_then(|g| g.attr("draw:mso-spt")).filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric()) && !s.is_empty()) {
                    prst = orig.to_string();
                }
                if geo.and_then(|g| g.attr("draw:type")) == Some("non-primitive") {
                    // formula paths (e.g. written by PowerPoint): recognise the common outlines
                    let p = geo.and_then(|g| g.attr("draw:enhanced-path")).unwrap_or("");
                    let toks: Vec<&str> = p.split_whitespace().collect();
                    let quarter = toks.iter().filter(|t| **t == "X" || **t == "Y").count();
                    if p.contains('?') {
                        if quarter >= 8 || (quarter == 4 && toks.iter().filter(|t| **t == "L").count() >= 3) {
                            prst = "roundRect".into();
                        } else if toks.contains(&"U") || toks.contains(&"T") || (quarter == 4 && !toks.contains(&"L")) {
                            prst = "ellipse".into();
                        }
                    }
                }
                let custom_path = geo.filter(|g| matches!(g.attr("draw:type"), Some("non-primitive") | None)).and_then(|g| g.attr("draw:enhanced-path")).filter(|p| !p.contains('?') && !p.contains('$') && p.chars().all(|c| !c.is_ascii_alphabetic() || "MLCZQmlczqNFS".contains(c))).map(|p| p.replace(['N', 'F', 'S'], "").trim().to_string());
                if let (Some(path), true) = (custom_path, n.name == "draw:custom-shape" && geo.and_then(|g| g.attr("draw:mso-spt")).is_none()) {
                    // custom geometry: keep as freeform (viewBox scaled to 0..1000)
                    let vb: Vec<f64> = geo.and_then(|g| g.attr("svg:viewBox")).unwrap_or("0 0 21600 21600").split_whitespace().filter_map(|v| v.parse().ok()).collect();
                    let (vw, vh) = (vb.get(2).copied().unwrap_or(21600.0).max(1.0), vb.get(3).copied().unwrap_or(21600.0).max(1.0));
                    let d = scale_path(&path, 1000.0 / vw, 1000.0 / vh);
                    let mut el = self.base("freeform", n);
                    el["path"] = json!(d);
                    el["closed"] = json!(path.contains('Z') || path.contains('z'));
                    el["fill"] = self.fill(st, "graphic");
                    el["line"] = self.line(st);
                    self.graphic_extras(st, &mut el);
                    out.push(el);
                    return;
                }
                let mut el = self.base("shape", n);
                el["shape"] = json!(prst);
                el["adj"] = Value::Null;
                el["fill"] = self.fill(st, "graphic");
                el["line"] = self.line(st);
                if let Some(g) = geo {
                    el["flipH"] = json!(g.attr("draw:mirror-horizontal") == Some("true"));
                    el["flipV"] = json!(g.attr("draw:mirror-vertical") == Some("true"));
                }
                let has_text = n.elements().any(|e| matches!(e.name.as_str(), "text:p" | "text:list" | "text:h"));
                el["text"] = if has_text { self.text_body(n, st, "middle") } else { Value::Null };
                self.graphic_extras(st, &mut el);
                el
            }
            "draw:line" | "draw:connector" => {
                let g = |k: &str| n.attr(k).and_then(len_px).unwrap_or(0.0);
                let (x1, y1, x2, y2) = (g("svg:x1"), g("svg:y1"), g("svg:x2"), g("svg:y2"));
                let id = self.id("e");
                let mut el = json!({ "id": id, "type": "line", "name": n.attr("draw:name").unwrap_or(""),
                    "x": round2(x1.min(x2)), "y": round2(y1.min(y2)), "w": round2((x2 - x1).abs()), "h": round2((y2 - y1).abs()),
                    "rot": 0, "flipH": x2 < x1, "flipV": y2 < y1, "opacity": 1, "locked": false, "hidden": false, "connector": null });
                el["line"] = self.line(st);
                if fd(&el["line"], "width", 0.0) == 0.0 && self.prop(st, "draw:stroke", "graphic").as_deref() != Some("none") {
                    el["line"]["width"] = json!(1);
                }
                el
            }
            "draw:path" | "draw:polyline" => {
                let desc = n.child("svg:desc").map(|d| d.text()).unwrap_or_default();
                if let Some(rest) = desc.strip_prefix("myspeech:icon:") {
                    let mut it = rest.splitn(2, ':');
                    let mut el = self.base("icon", n);
                    el["icon"] = json!(it.next().unwrap_or("star"));
                    el["color"] = json!(it.next().unwrap_or("theme:accent1"));
                    out.push(el);
                    return;
                }
                let vb: Vec<f64> = n.attr("svg:viewBox").unwrap_or("0 0 1000 1000").split_whitespace().filter_map(|v| v.parse().ok()).collect();
                let (vx, vy, vw, vh) = (vb.first().copied().unwrap_or(0.0), vb.get(1).copied().unwrap_or(0.0), vb.get(2).copied().unwrap_or(1000.0).max(1.0), vb.get(3).copied().unwrap_or(1000.0).max(1.0));
                let d = if n.name == "draw:polyline" {
                    let pts: Vec<&str> = n.attr("draw:points").unwrap_or("").split_whitespace().collect();
                    pts.iter().enumerate().map(|(i, p)| format!("{}{}", if i == 0 { "M" } else { "L" }, p.replace(',', " "))).collect::<Vec<_>>().join(" ")
                } else {
                    n.attr("svg:d").unwrap_or("").to_string()
                };
                let d = scale_path(&translate_path(&d, -vx, -vy), 1000.0 / vw, 1000.0 / vh);
                let mut el = self.base("freeform", n);
                el["closed"] = json!(d.contains('Z') || d.contains('z'));
                el["path"] = json!(d);
                el["fill"] = self.fill(st, "graphic");
                el["line"] = self.line(st);
                let has_text = n.elements().any(|e| matches!(e.name.as_str(), "text:p" | "text:list"));
                if has_text {
                    el["text"] = self.text_body(n, st, "middle");
                }
                el
            }
            "draw:g" => {
                let mut kids = Vec::new();
                for c in n.elements() {
                    self.element(c, &mut kids, master);
                }
                if kids.is_empty() {
                    return;
                }
                let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
                for k in &kids {
                    x0 = x0.min(fd(k, "x", 0.0));
                    y0 = y0.min(fd(k, "y", 0.0));
                    x1 = x1.max(fd(k, "x", 0.0) + fd(k, "w", 0.0));
                    y1 = y1.max(fd(k, "y", 0.0) + fd(k, "h", 0.0));
                }
                let id = self.id("e");
                json!({ "id": id, "type": "group", "name": n.attr("draw:name").unwrap_or(""), "x": round2(x0), "y": round2(y0), "w": round2(x1 - x0), "h": round2(y1 - y0),
                        "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false, "children": kids })
            }
            _ => return,
        };
        let mut el = el;
        if master {
            el["locked"] = json!(true);
        }
        out.push(el);
    }

    fn table(&mut self, frame: &Node, t: &Node) -> Value {
        let mut el = self.base("table", frame);
        let mut cols = Vec::new();
        let mut col_nodes = Vec::new();
        t.find_all("table:table-column", &mut col_nodes);
        for c in col_nodes {
            let w = self.prop(c.attr("table:style-name"), "style:column-width", "table-column").and_then(|w| len_px(&w)).unwrap_or(100.0);
            for _ in 0..(c.attr_f("table:number-columns-repeated").unwrap_or(1.0) as usize).min(64) {
                cols.push(round2(w));
            }
        }
        let mut rows = Vec::new();
        let mut row_nodes = Vec::new();
        t.find_all("table:table-row", &mut row_nodes);
        for r in row_nodes {
            let h = self.prop(r.attr("table:style-name"), "style:row-height", "table-row").and_then(|w| len_px(&w)).unwrap_or(40.0);
            let mut cells = Vec::new();
            for c in r.elements() {
                let covered = c.name == "table:covered-table-cell";
                if !covered && c.name != "table:table-cell" {
                    continue;
                }
                let st = c.attr("table:style-name");
                let fill = self.fill(st, "graphic");
                let cell = json!({
                    "text": self.text_body(c, st, "top"),
                    "fill": if sd(&fill, "type", "none") == "none" { Value::Null } else { fill },
                    "rowSpan": c.attr_f("table:number-rows-spanned").unwrap_or(1.0), "colSpan": c.attr_f("table:number-columns-spanned").unwrap_or(1.0),
                    "merged": covered
                });
                for _ in 0..(c.attr_f("table:number-columns-repeated").unwrap_or(1.0) as usize).min(64) {
                    cells.push(cell.clone());
                }
            }
            rows.push(json!({ "h": round2(h), "cells": cells }));
        }
        let ncol = rows.iter().map(|r| arr(r, "cells").len()).max().unwrap_or(0);
        while cols.len() < ncol {
            cols.push(round2(fd(&el, "w", 300.0) / ncol.max(1) as f64));
        }
        el["cols"] = json!(cols);
        el["rows"] = json!(rows);
        el["style"] = json!({ "header": t.attr("table:use-first-row-styles") == Some("true"), "banded": t.attr("table:use-banding-rows-styles") == Some("true"), "firstCol": false, "borderColor": "#bfc5cc", "borderWidth": 1, "accent": "theme:accent1" });
        el
    }

    fn chart(&self, dir: &str) -> Option<Value> {
        // package charts: this app's exact chart when it wrote the file
        if let Some(j) = self.zip.get(&format!("{dir}/myspeech-chart.json")).and_then(|b| serde_json::from_slice::<Value>(b).ok()).filter(|v| v.is_object()) {
            return Some(j);
        }
        let root = xml::parse(self.zip.get(&format!("{dir}/content.xml"))?).ok()?;
        let ch = root.find("chart:chart")?;
        let class = ch.attr("chart:class").unwrap_or("chart:bar");
        let kind = match class {
            "chart:line" => "line",
            "chart:area" => "area",
            "chart:circle" => "pie",
            "chart:ring" => "doughnut",
            "chart:scatter" => "scatter",
            "chart:bubble" => "bubble",
            "chart:radar" | "chart:filled-radar" => "radar",
            "chart:stock" => "stock",
            "chart:surface" => "surface",
            _ => "column",
        };
        // local table
        let mut grid: Vec<Vec<String>> = Vec::new();
        if let Some(t) = ch.find("table:table") {
            let mut rows = Vec::new();
            t.find_all("table:table-row", &mut rows);
            for r in rows {
                let mut cells = Vec::new();
                for c in r.elements().filter(|e| e.name == "table:table-cell") {
                    let v = c.attr("office:value").map(|v| v.to_string()).unwrap_or_else(|| c.text());
                    for _ in 0..(c.attr_f("table:number-columns-repeated").unwrap_or(1.0) as usize).min(256) {
                        cells.push(v.clone());
                    }
                }
                grid.push(cells);
            }
        }
        let st_name = ch.find("chart:plot-area").and_then(|p| p.attr("chart:style-name")).map(|s| s.to_string());
        let mut stacked = false;
        let mut vertical = false;
        let mut percent = false;
        let mut three_d = false;
        let mut candle = false;
        let mut volume = false;
        if let Some(sn) = &st_name {
            let mut sts = Vec::new();
            root.find_all("style:style", &mut sts);
            if let Some(s_) = sts.iter().find(|s_| s_.attr("style:name") == Some(sn.as_str())) {
                if let Some(cp) = s_.child("style:chart-properties") {
                    stacked = cp.attr("chart:stacked") == Some("true") || cp.attr("chart:percentage") == Some("true");
                    percent = cp.attr("chart:percentage") == Some("true");
                    vertical = cp.attr("chart:vertical") == Some("true");
                    three_d = cp.attr("chart:three-dimensional") == Some("true");
                    candle = cp.attr("chart:japanese-candle-stick") == Some("true");
                    volume = cp.attr("chart:stock-with-volume") == Some("true");
                }
            }
        }
        let kind = if kind == "column" && vertical { "bar" } else { kind };
        let nser = grid.first().map(|r| r.len().saturating_sub(1)).unwrap_or(0);
        let categories: Vec<String> = grid.iter().skip(1).map(|r| r.first().cloned().unwrap_or_default()).collect();
        // package charts: series by their cell ranges (bubble: values = sizes, domains y then x;
        // secondary axis); else one series per table column
        let col_of = |addr: &str| -> Option<usize> {
            let a = addr.rsplit('.').next()?.split(':').next()?.trim_start_matches('$');
            let letters: String = a.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
            let mut n = 0usize;
            for c in letters.bytes() {
                n = n * 26 + (c.to_ascii_uppercase() - b'A' + 1) as usize;
            }
            n.checked_sub(1)
        };
        let column = |c: usize| -> Vec<Value> { grid.iter().skip(1).map(|r| r.get(c).and_then(|v| v.trim().parse::<f64>().ok()).map(|v| json!(v)).unwrap_or(Value::Null)).collect() };
        let mut sers: Vec<&Node> = Vec::new();
        ch.find_all("chart:series", &mut sers);
        let series: Vec<Value> = if !sers.is_empty() {
            sers.iter()
                .filter_map(|se| {
                    let vc = col_of(se.attr("chart:values-cell-range-address")?)?;
                    let doms: Vec<usize> = se.children_named("chart:domain").filter_map(|d| d.attr("table:cell-range-address").and_then(col_of)).collect();
                    let name_col = se.attr("chart:label-cell-address").and_then(col_of);
                    let mut o = if kind == "bubble" && !doms.is_empty() {
                        json!({ "name": grid[0].get(name_col.unwrap_or(doms[0])).cloned().unwrap_or_default(), "values": column(doms[0]), "sizes": column(vc) })
                    } else {
                        json!({ "name": grid[0].get(name_col.unwrap_or(vc)).cloned().unwrap_or_default(), "values": column(vc) })
                    };
                    if se.attr("chart:attached-axis") == Some("secondary-y") {
                        o["secondary"] = json!(true);
                    }
                    if let Some(sc) = se.attr("chart:class").filter(|c| *c != class) {
                        o["type"] = json!(match sc { "chart:line" => "lineMarkers", "chart:area" => "area", _ => "column" });
                    }
                    Some(o)
                })
                .collect()
        } else {
            (0..nser).map(|i| json!({ "name": grid[0].get(i + 1).cloned().unwrap_or_default(), "values": column(i + 1) })).collect()
        };
        let mixed = series.iter().any(|x| x.get("type").is_some());
        let kind = if mixed { "combo" } else { kind };
        let series: Vec<Value> = if mixed {
            series.into_iter().map(|mut x| { if x.get("type").is_none() { x["type"] = json!(match class { "chart:line" => "lineMarkers", "chart:area" => "area", _ => "column" }); } x }).collect()
        } else {
            series
        };
        let title = ch.child("chart:title").map(|t| t.text()).unwrap_or_default();
        let legend = match ch.child("chart:legend").and_then(|l| l.attr("chart:legend-position")) {
            None if ch.child("chart:legend").is_none() => "none",
            Some("end") => "right",
            Some("start") => "left",
            Some("top") => "top",
            _ => "bottom",
        };
        let gridlines = ch.find("chart:grid").is_some();
        let mut out = json!({ "kind": kind, "categories": categories, "series": series, "title": title, "legend": legend, "labels": false, "stacked": stacked && !percent, "gridlines": gridlines });
        if percent {
            out["grouping"] = json!("percent");
        }
        if three_d && matches!(kind, "column" | "bar" | "line" | "area" | "pie") {
            out["threeD"] = json!(true);
        }
        if class == "chart:filled-radar" {
            out["radarStyle"] = json!("filled");
        }
        if kind == "stock" {
            out["stockStyle"] = json!(match (volume, candle) { (true, true) => "vohlc", (true, false) => "vhlc", (false, true) => "ohlc", _ => "hlc" });
        }
        if kind == "surface" && !three_d {
            out["surfaceStyle"] = json!("contour");
        }
        Some(out)
    }

    fn page_props(&mut self, st: Option<&str>) -> (Option<Value>, Value, bool, bool) {
        let fill = if self.prop(st, "draw:fill", "drawing-page").map(|f| f != "none").unwrap_or(false) { Some(self.fill(st, "drawing-page")) } else { None };
        let mut tr = json!({ "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } });
        if let Some(ty) = self.prop(st, "smil:type", "drawing-page") {
            let sub = self.prop(st, "smil:subtype", "drawing-page").unwrap_or_default();
            let eff = match ty.as_str() {
                "fade" => if sub == "fadeOverColor" || sub == "fadeToColor" { "fadeBlack" } else { "fade" },
                "pushWipe" => "push",
                "barWipe" => "wipe",
                "barnDoorWipe" => "split",
                "slideWipe" => if self.prop(st, "smil:direction", "drawing-page").as_deref() == Some("reverse") { "uncover" } else { "cover" },
                "irisWipe" => "zoom",
                "dissolve" => "dissolve",
                "blindsWipe" => "blinds",
                "checkerBoardWipe" => "checker",
                "clockWipe" | "pinWheelWipe" | "singleSweepWipe" | "fanWipe" => "clock",
                "ellipseWipe" | "roundRectWipe" | "starWipe" | "miscShapeWipe" => "shape",
                _ => "fade",
            };
            tr["effect"] = json!(eff);
            tr["direction"] = json!(match sub.as_str() {
                "fromRight" | "rightToLeft" => "right",
                "fromTop" | "topToBottom" => "up",
                "fromBottom" | "bottomToTop" => "down",
                _ => "left",
            });
            let dur = self.prop(st, "smil:dur", "drawing-page").and_then(|d| d.trim_end_matches('s').parse::<f64>().ok()).unwrap_or(match self.prop(st, "presentation:transition-speed", "drawing-page").as_deref() {
                Some("fast") => 0.5,
                Some("slow") => 1.0,
                _ => 0.75,
            });
            tr["duration"] = json!(dur);
        }
        if self.prop(st, "presentation:transition-type", "drawing-page").as_deref() == Some("automatic") {
            let d = self.prop(st, "presentation:duration", "drawing-page").map(|d| iso_secs(&d)).unwrap_or(0.0);
            tr["advance"]["after"] = json!(d);
        }
        let hidden = self.prop(st, "presentation:visibility", "drawing-page").as_deref() == Some("hidden");
        let hide_master = self.prop(st, "presentation:background-objects-visible", "drawing-page").as_deref() == Some("false");
        (fill, tr, hidden, hide_master)
    }
}

/// Applies an ODF transform list (left to right) to a point; returns it and the clockwise angle.
fn transform_center(t: &str, px0: f64, py0: f64) -> Option<(f64, f64, f64)> {
    let (mut x, mut y, mut th) = (px0, py0, 0.0f64);
    let mut rest = t;
    while let Some(op_end) = rest.find('(') {
        let op = rest[..op_end].trim().to_string();
        let close = rest[op_end..].find(')')? + op_end;
        let args: Vec<&str> = rest[op_end + 1..close].split(|c: char| c == ' ' || c == ',').filter(|a| !a.is_empty()).collect();
        match op.as_str() {
            "rotate" => {
                let a: f64 = args.first()?.trim_end_matches("rad").parse().ok()?;
                // ODF positive = counter-clockwise on screen
                let (s_, c_) = ((-a).sin(), (-a).cos());
                let (nx, ny) = (x * c_ - y * s_, x * s_ + y * c_);
                x = nx;
                y = ny;
                th += -a;
            }
            "translate" => {
                x += args.first().and_then(|v| len_px(v)).unwrap_or(0.0);
                y += args.get(1).and_then(|v| len_px(v)).unwrap_or(0.0);
            }
            "scale" => {
                let sx: f64 = args.first().and_then(|v| v.parse().ok()).unwrap_or(1.0);
                let sy: f64 = args.get(1).and_then(|v| v.parse().ok()).unwrap_or(sx);
                x *= sx;
                y *= sy;
            }
            _ => {}
        }
        rest = &rest[close + 1..];
    }
    Some((x, y, th))
}

fn iso_secs(d: &str) -> f64 {
    // PT1H2M3.5S
    let d = d.trim_start_matches('P').trim_start_matches('T');
    let mut total = 0.0;
    let mut num = String::new();
    for c in d.chars() {
        match c {
            '0'..='9' | '.' => num.push(c),
            'H' => {
                total += num.parse::<f64>().unwrap_or(0.0) * 3600.0;
                num.clear();
            }
            'M' => {
                total += num.parse::<f64>().unwrap_or(0.0) * 60.0;
                num.clear();
            }
            'S' => {
                total += num.parse::<f64>().unwrap_or(0.0);
                num.clear();
            }
            _ => num.clear(),
        }
    }
    total
}

fn map_path(d: &str, f: &dyn Fn(f64, bool) -> f64) -> String {
    // numbers alternate x / y (absolute commands only are produced by our exporter; others keep parity)
    let mut out = String::new();
    let mut num = String::new();
    let mut is_x = true;
    let flush = |num: &mut String, out: &mut String, is_x: &mut bool| {
        if !num.is_empty() {
            if let Ok(v) = num.parse::<f64>() {
                let _ = write!(out, "{} ", round2(f(v, *is_x)));
                *is_x = !*is_x;
            }
            num.clear();
        }
    };
    for c in d.chars() {
        if c.is_ascii_digit() || c == '.' || ((c == '-' || c == '+') && num.is_empty()) {
            num.push(c);
        } else if c == '-' {
            flush(&mut num, &mut out, &mut is_x);
            num.push(c);
        } else if c.is_ascii_alphabetic() {
            flush(&mut num, &mut out, &mut is_x);
            out.push(c);
            out.push(' ');
            is_x = true;
        } else {
            flush(&mut num, &mut out, &mut is_x);
        }
    }
    flush(&mut num, &mut out, &mut is_x);
    out.trim().to_string()
}
fn scale_path(d: &str, kx: f64, ky: f64) -> String {
    map_path(d, &|v, x| if x { v * kx } else { v * ky })
}
fn translate_path(d: &str, dx: f64, dy: f64) -> String {
    if dx == 0.0 && dy == 0.0 {
        return d.to_string();
    }
    map_path(d, &|v, x| if x { v + dx } else { v + dy })
}

pub fn import(data: &[u8]) -> Result<Bundle, String> {
    let z = zip::read(data).map_err(|e| format!("not an OpenDocument file: {e}"))?;
    let content = xml::parse(z.get("content.xml").ok_or("content.xml is missing")?).map_err(|e| format!("content.xml is damaged: {e}"))?;
    let styles = z.get("styles.xml").and_then(|b| xml::parse(b).ok());
    let meta = z.get("meta.xml").and_then(|b| xml::parse(b).ok());
    let mut im = Im { zip: z, styles: HashMap::new(), lists: HashMap::new(), media: Vec::new(), media_meta: Map::new(), media_by_path: HashMap::new(), counter: 0, fills: HashMap::new() };
    if let Some(st) = &styles {
        im.collect_styles(st);
    }
    im.collect_styles(&content);
    // page size from the first master page's layout
    let (mut sw, mut sh) = (1280.0, 720.0);
    let mut master_els = Vec::new();
    let mut master_bg = Value::Null;
    if let Some(st) = &styles {
        let mp = st.find("style:master-page");
        let layout = mp.and_then(|m| m.attr("style:page-layout-name")).map(|s| s.to_string());
        let mut pls = Vec::new();
        st.find_all("style:page-layout", &mut pls);
        if let Some(pl) = pls.iter().find(|p| Some(p.attr("style:name").unwrap_or("")) == layout.as_deref()).or(pls.first()) {
            if let Some(pp) = pl.child("style:page-layout-properties") {
                sw = pp.attr("fo:page-width").and_then(len_px).unwrap_or(sw).round();
                sh = pp.attr("fo:page-height").and_then(len_px).unwrap_or(sh).round();
            }
        }
        if let Some(m) = mp {
            let ds = m.attr("draw:style-name").map(|s| s.to_string());
            if im.prop(ds.as_deref(), "draw:fill", "drawing-page").map(|f| f != "none").unwrap_or(false) {
                master_bg = im.fill(ds.as_deref(), "drawing-page");
            }
            for c in m.elements() {
                im.element(c, &mut master_els, true);
            }
        }
    }
    let pres = content.find("office:presentation").ok_or("not a presentation document")?;
    let mut slides = Vec::new();
    let mut names: HashMap<String, String> = HashMap::new();
    for page in pres.children_named("draw:page") {
        let (bg, tr, hidden, hide_master) = im.page_props(page.attr("draw:style-name"));
        let mut els = Vec::new();
        let mut notes = String::new();
        for c in page.elements() {
            if c.name == "presentation:notes" {
                let mut frames = Vec::new();
                c.find_all("draw:frame", &mut frames);
                if let Some(f) = frames.iter().find(|f| f.attr("presentation:class") == Some("notes")) {
                    let mut ps = Vec::new();
                    f.find_all("text:p", &mut ps);
                    notes = ps.iter().map(|p| p.text()).collect::<Vec<_>>().join("\n").trim_end().to_string();
                }
                continue;
            }
            if c.name.starts_with("anim:") || c.name == "office:forms" {
                continue;
            }
            im.element(c, &mut els, false);
        }
        let id = im.id("s");
        if let Some(n) = page.attr("draw:name") {
            names.insert(n.to_string(), id.clone());
        }
        let has_title = els.iter().any(|e| s(e, "placeholder") == Some("title"));
        let has_body = els.iter().any(|e| s(e, "placeholder") == Some("body"));
        let layout = match (has_title, has_body) {
            (true, true) => "title-content",
            (true, false) => if els.iter().any(|e| s(e, "placeholder") == Some("subtitle")) { "title" } else { "title-only" },
            _ => "blank",
        };
        slides.push(json!({
            "id": id, "layout": layout, "background": bg.unwrap_or(Value::Null), "hidden": hidden, "hideMaster": hide_master,
            "elements": els, "notes": notes, "transition": tr, "animations": [], "comments": []
        }));
    }
    let mut custom = Vec::new();
    let mut settings = json!({ "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true });
    if let Some(ps) = pres.child("presentation:settings") {
        settings["loop"] = json!(ps.attr("presentation:endless") == Some("true"));
        for sh_ in ps.children_named("presentation:show") {
            let ids: Vec<Value> = sh_.attr("presentation:pages").unwrap_or("").split(',').filter_map(|n| names.get(n.trim())).map(|i| json!(i)).collect();
            let id = im.id("c");
            custom.push(json!({ "id": id, "name": sh_.attr("presentation:name").unwrap_or("Custom Show"), "slides": ids }));
        }
    }
    let mt = |k: &str| meta.as_ref().and_then(|m| m.find(k)).map(|n| n.text().trim().to_string()).unwrap_or_default();
    let ratio = sw / sh;
    let preset = if (ratio - 16.0 / 9.0).abs() < 0.01 { "16:9" } else if (ratio - 4.0 / 3.0).abs() < 0.01 { "4:3" } else if (ratio - 1.6).abs() < 0.01 { "16:10" } else { "custom" };
    let created = mt("meta:creation-date");
    let author = { let c = mt("dc:creator"); if c.is_empty() { mt("meta:initial-creator") } else { c } };
    let modified = mt("dc:date");
    let doc = json!({
        "format": "myspeech", "version": 1, "id": im.id("d"), "title": mt("dc:title"), "author": author,
        "created": if created.is_empty() { "2026-01-01T00:00:00.000Z".to_string() } else { created },
        "modified": if modified.is_empty() { "2026-01-01T00:00:00.000Z".to_string() } else { modified },
        "size": { "w": sw, "h": sh, "preset": preset },
        "theme": { "id": "imported", "name": "OpenDocument",
                   "colors": { "bg": "#ffffff", "text": "#000000", "title": "#1f2937", "accent1": "#4472c4", "accent2": "#ed7d31", "accent3": "#a5a5a5", "accent4": "#ffc000", "accent5": "#5b9bd5", "accent6": "#70ad47", "link": "#0563c1" },
                   "fonts": { "heading": "Liberation Sans", "body": "Liberation Sans" }, "background": { "type": "solid", "color": "#ffffff" } },
        "master": { "background": master_bg, "elements": master_els },
        "sections": [], "slides": slides, "media": Value::Object(im.media_meta.clone()), "settings": settings, "customShows": custom
    });
    Ok(Bundle { json: serde_json::to_string(&doc).map_err(|e| e.to_string())?, media: std::mem::take(&mut im.media) })
}
