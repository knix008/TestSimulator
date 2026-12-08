//! PowerPoint (.pptx).
//!
//! Reading: every slide becomes a page of the slide's size. Shapes keep their place, size,
//! rotation, flips, preset geometry, fill (solid or gradient), outline and text; pictures keep
//! their cropping; connectors become lines; groups are flattened; placeholders without a place of
//! their own take it from the slide layout (or the master); theme colours are resolved; the
//! speaker notes become the page's notes.
//!
//! Writing: a presentation whose slides are the pages as pictures (the page renders them), with
//! the speaker notes kept as each slide's text of the picture's description.

use crate::el;
use crate::model;
use crate::util::{self, attr, child, ZipIn, ZipOut};
use base64::Engine as _;
use roxmltree::Node;
use serde_json::{json, Value};
use std::collections::HashMap;

const EMU_PER_PX: f64 = 9525.0;

fn emu(v: Option<&str>) -> f64 {
    v.and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0) / EMU_PER_PX
}

/// The place of a shape: x, y, w, h (px), rotation (degrees), flips.
#[derive(Clone, Copy, Default, Debug)]
struct Xfrm {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rot: f64,
    flip_h: bool,
    flip_v: bool,
}

fn xfrm_of(node: Node) -> Option<Xfrm> {
    let x = node.descendants().find(|n| n.tag_name().name() == "xfrm")?;
    let off = child(x, "off")?;
    let ext = child(x, "ext")?;
    Some(Xfrm {
        x: emu(attr(off, "x")),
        y: emu(attr(off, "y")),
        w: emu(attr(ext, "cx")),
        h: emu(attr(ext, "cy")),
        rot: attr(x, "rot").and_then(|r| r.parse::<f64>().ok()).unwrap_or(0.0) / 60000.0,
        flip_h: attr(x, "flipH") == Some("1"),
        flip_v: attr(x, "flipV") == Some("1"),
    })
}

/// A group's child space mapped to the slide: x' = off + (x − chOff) · ext / chExt.
#[derive(Clone, Copy, Debug)]
struct Space {
    ox: f64,
    oy: f64,
    sx: f64,
    sy: f64,
}

impl Space {
    const ID: Space = Space { ox: 0.0, oy: 0.0, sx: 1.0, sy: 1.0 };
    fn map(&self, x: Xfrm) -> Xfrm {
        Xfrm { x: self.ox + x.x * self.sx, y: self.oy + x.y * self.sy, w: x.w * self.sx, h: x.h * self.sy, ..x }
    }
}

struct Theme {
    colors: HashMap<String, String>,
    major: String,
    minor: String,
}

fn read_theme(zip: &mut ZipIn, path: &str) -> Theme {
    let mut theme = Theme { colors: HashMap::new(), major: String::new(), minor: String::new() };
    let Some(text) = zip.text(path) else { return theme };
    let Ok(xml) = util::parse_xml(&text) else { return theme };
    if let Some(scheme) = xml.descendants().find(|n| n.tag_name().name() == "clrScheme") {
        for c in scheme.children().filter(Node::is_element) {
            let value = c.children().find(Node::is_element).and_then(|v| attr(v, "val").filter(|_| v.tag_name().name() == "srgbClr").or_else(|| attr(v, "lastClr")));
            if let Some(v) = value {
                theme.colors.insert(c.tag_name().name().to_string(), format!("#{}", v.to_ascii_lowercase()));
            }
        }
    }
    let font = |name: &str| xml.descendants().find(|n| n.tag_name().name() == name).and_then(|n| child(n, "latin")).and_then(|l| attr(l, "typeface")).unwrap_or("").to_string();
    theme.major = font("majorFont");
    theme.minor = font("minorFont");
    theme
}

fn hex_rgb(hex: &str) -> (f64, f64, f64) {
    let h = hex.trim_start_matches('#');
    let p = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64 / 255.0;
    (p(0), p(2), p(4))
}

fn rgb_hex(r: f64, g: f64, b: f64) -> String {
    let c = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", c(r), c(g), c(b))
}

/// lumMod / lumOff / tint / shade on a colour (in HSL, as Office does).
fn modify(hex: &str, node: Node) -> String {
    let (r, g, b) = hex_rgb(hex);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let mut l = (max + min) / 2.0;
    let d = max - min;
    let s = if d == 0.0 { 0.0 } else { d / (1.0 - (2.0 * l - 1.0).abs()) };
    let h = if d == 0.0 {
        0.0
    } else if max == r {
        60.0 * (((g - b) / d) % 6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    let pct = |name: &str| node.children().find(|n| n.tag_name().name() == name).and_then(|n| attr(n, "val")).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 100000.0);
    let mut changed = false;
    if let Some(m) = pct("lumMod") {
        l *= m;
        changed = true;
    }
    if let Some(o) = pct("lumOff") {
        l += o;
        changed = true;
    }
    if let Some(t) = pct("tint") {
        l = l * t + (1.0 - t);
        changed = true;
    }
    if let Some(sh) = pct("shade") {
        l *= sh;
        changed = true;
    }
    if !changed {
        return hex.to_string();
    }
    let l = l.clamp(0.0, 1.0);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
    let m = l - c / 2.0;
    let (r1, g1, b1) = match ((h.rem_euclid(360.0)) / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    rgb_hex(r1 + m, g1 + m, b1 + m)
}

/// The colour of a colour choice node (srgbClr, schemeClr, sysClr, prstClr) and its alpha.
fn color_of(node: Node, theme: &Theme) -> Option<(String, f64)> {
    let c = node.children().find(|n| n.is_element() && matches!(n.tag_name().name(), "srgbClr" | "schemeClr" | "sysClr" | "prstClr"))?;
    let base = match c.tag_name().name() {
        "srgbClr" => format!("#{}", attr(c, "val")?.to_ascii_lowercase()),
        "sysClr" => format!("#{}", attr(c, "lastClr").unwrap_or("000000").to_ascii_lowercase()),
        "prstClr" => util::named_color(attr(c, "val")?).map(String::from).unwrap_or_else(|| "#000000".into()),
        _ => {
            let name = match attr(c, "val")? {
                "tx1" => "dk1",
                "bg1" => "lt1",
                "tx2" => "dk2",
                "bg2" => "lt2",
                other => other,
            };
            theme.colors.get(name).cloned().unwrap_or_else(|| "#000000".into())
        }
    };
    let alpha = c.children().find(|n| n.tag_name().name() == "alpha").and_then(|n| attr(n, "val")).and_then(|v| v.parse::<f64>().ok()).map_or(1.0, |v| v / 100000.0);
    Some((modify(&base, c), alpha))
}

/// The fill under `parent` (spPr, bgPr): a colour, a gradient, none (Some(Null)), or not said (None).
fn fill_of(parent: Node, theme: &Theme) -> Option<Value> {
    for n in parent.children().filter(Node::is_element) {
        match n.tag_name().name() {
            "noFill" => return Some(Value::Null),
            "solidFill" => return color_of(n, theme).map(|(c, _)| json!(c)),
            "gradFill" => {
                let stops: Vec<Value> = n
                    .descendants()
                    .filter(|g| g.tag_name().name() == "gs")
                    .filter_map(|g| {
                        let pos = attr(g, "pos").and_then(|p| p.parse::<f64>().ok()).unwrap_or(0.0) / 100000.0;
                        color_of(g, theme).map(|(c, _)| json!([pos, c]))
                    })
                    .collect();
                let angle = n.descendants().find(|l| l.tag_name().name() == "lin").and_then(|l| attr(l, "ang")).and_then(|a| a.parse::<f64>().ok()).map_or(90.0, |a| a / 60000.0);
                let radial = n.descendants().any(|p| p.tag_name().name() == "path");
                if stops.len() >= 2 {
                    return Some(json!({ "type": if radial { "radial" } else { "linear" }, "angle": angle, "stops": stops }));
                }
                return stops.first().map(|s| s[1].clone());
            }
            _ => {}
        }
    }
    None
}

const SHAPES: &[(&str, &str)] = &[
    ("rect", "rect"),
    ("roundRect", "roundrect"),
    ("ellipse", "ellipse"),
    ("triangle", "triangle"),
    ("rtTriangle", "rightTriangle"),
    ("diamond", "diamond"),
    ("pentagon", "pentagon"),
    ("homePlate", "arrowPentagon"),
    ("hexagon", "hexagon"),
    ("octagon", "octagon"),
    ("parallelogram", "parallelogram"),
    ("trapezoid", "trapezoid"),
    ("star4", "star4"),
    ("star5", "star"),
    ("star6", "star6"),
    ("star8", "star8"),
    ("rightArrow", "arrowRight"),
    ("leftArrow", "arrowLeft"),
    ("upArrow", "arrowUp"),
    ("downArrow", "arrowDown"),
    ("leftRightArrow", "arrowBoth"),
    ("heart", "heart"),
    ("cloud", "cloud"),
    ("plus", "cross"),
    ("mathPlus", "cross"),
    ("chevron", "chevron"),
    ("donut", "ring"),
    ("moon", "moon"),
    ("lightningBolt", "lightning"),
    ("wedgeRectCallout", "speech"),
    ("wedgeRoundRectCallout", "speech"),
    ("wedgeEllipseCallout", "speechRound"),
    ("cube", "cube"),
    ("can", "cylinder"),
    ("pie", "pie"),
    ("teardrop", "teardrop"),
    ("heptagon", "heptagon"),
    ("decagon", "decagon"),
    ("dodecagon", "dodecagon"),
    ("frame", "squareFrame"),
    ("halfFrame", "halfFrame"),
    ("corner", "lShape"),
    ("snip1Rect", "snipRect"),
    ("snip2DiagRect", "snip2"),
    ("flowChartAlternateProcess", "roundrect"),
    ("flowChartTerminator", "pill"),
    ("star7", "star7"),
    ("star12", "star12"),
    ("star16", "burst"),
    ("star24", "badge"),
    ("irregularSeal1", "burst"),
    ("sun", "sun"),
    ("gear9", "gear"),
    ("gear6", "gear"),
    ("upDownArrow", "arrowUpDown"),
    ("quadArrow", "arrowQuad"),
    ("notchedRightArrow", "arrowNotched"),
    ("bentArrow", "arrowBent"),
    ("uturnArrow", "arrowUTurn"),
    ("cloudCallout", "thought"),
    ("wave", "banner"),
    ("flowChartProcess", "rect"),
    ("flowChartDecision", "diamond"),
    ("flowChartInputOutput", "parallelogram"),
    ("flowChartDocument", "document"),
    ("flowChartMultidocument", "multiDocument"),
    ("flowChartPredefinedProcess", "predefined"),
    ("flowChartManualInput", "manualInput"),
    ("flowChartManualOperation", "manualOperation"),
    ("flowChartMagneticDisk", "cylinder"),
    ("flowChartDelay", "delay"),
    ("flowChartOffpageConnector", "offPage"),
    ("flowChartDisplay", "display"),
    ("flowChartPreparation", "hexagon"),
    ("flowChartConnector", "ellipse"),
    ("mathMinus", "minus"),
    ("mathMultiply", "multiply"),
    ("mathDivide", "divide"),
    ("mathEqual", "equal"),
    ("mathNotEqual", "notEqual"),
];

fn shape_kind(prst: &str) -> &'static str {
    SHAPES.iter().find(|(p, _)| *p == prst).map_or("rect", |(_, k)| k)
}

/// A text body: its text (paragraphs on lines), the first run's look and the alignment.
struct TextBody {
    text: String,
    size: Option<f64>,
    bold: bool,
    italic: bool,
    underline: bool,
    color: Option<String>,
    font: String,
    align: &'static str,
    valign: &'static str,
}

fn text_body(tx: Node, theme: &Theme) -> TextBody {
    let mut body = TextBody { text: String::new(), size: None, bold: false, italic: false, underline: false, color: None, font: String::new(), align: "left", valign: "top", };
    if let Some(bp) = child(tx, "bodyPr") {
        body.valign = match attr(bp, "anchor") {
            Some("ctr") => "middle",
            Some("b") => "bottom",
            _ => "top",
        };
    }
    let mut lines = Vec::new();
    let mut first_run = true;
    for (i, p) in tx.children().filter(|n| n.tag_name().name() == "p").enumerate() {
        if i == 0 {
            if let Some(ppr) = child(p, "pPr") {
                body.align = match attr(ppr, "algn") {
                    Some("ctr") => "center",
                    Some("r") => "right",
                    Some("just") | Some("dist") => "justify",
                    _ => "left",
                };
            }
        }
        let mut line = String::new();
        for r in p.children().filter(|n| n.is_element()) {
            match r.tag_name().name() {
                "r" | "fld" => {
                    if let Some(t) = child(r, "t") {
                        line.push_str(t.text().unwrap_or(""));
                    }
                    if first_run {
                        first_run = false;
                        if let Some(rpr) = child(r, "rPr") {
                            body.size = attr(rpr, "sz").and_then(|s| s.parse::<f64>().ok()).map(|s| s / 100.0 * 96.0 / 72.0);
                            body.bold = attr(rpr, "b") == Some("1");
                            body.italic = attr(rpr, "i") == Some("1");
                            body.underline = attr(rpr, "u").is_some_and(|u| u != "none");
                            if let Some(fill) = child(rpr, "solidFill") {
                                body.color = color_of(fill, theme).map(|(c, _)| c);
                            }
                            if let Some(face) = child(rpr, "latin").and_then(|l| attr(l, "typeface")) {
                                body.font = match face {
                                    "+mj-lt" => theme.major.clone(),
                                    "+mn-lt" => theme.minor.clone(),
                                    other => other.to_string(),
                                };
                            }
                        }
                    }
                }
                "br" => line.push('\n'),
                _ => {}
            }
        }
        lines.push(line);
    }
    while lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    body.text = lines.join("\n");
    body
}

struct Slide<'a> {
    zip: &'a mut ZipIn,
    theme: &'a Theme,
    rels: HashMap<String, String>,
    /// Placeholders of the layout and the master: (type, idx) → place.
    places: Vec<(String, String, Xfrm)>,
    out: Vec<Value>,
}

fn placeholder(node: Node) -> Option<(String, String)> {
    let ph = node.descendants().find(|n| n.tag_name().name() == "ph")?;
    Some((attr(ph, "type").unwrap_or("body").to_string(), attr(ph, "idx").unwrap_or("").to_string()))
}

impl Slide<'_> {
    fn place(&self, node: Node, space: Space) -> Option<Xfrm> {
        let sp_pr = node.children().find(|n| matches!(n.tag_name().name(), "spPr" | "grpSpPr"));
        if let Some(x) = sp_pr.and_then(xfrm_of) {
            return Some(space.map(x));
        }
        let (kind, idx) = placeholder(node)?;
        let same = |t: &str| t == kind || (kind == "ctrTitle" && t == "title") || (kind == "title" && t == "ctrTitle");
        self.places
            .iter()
            .find(|(_, i, _)| !idx.is_empty() && *i == idx)
            .or_else(|| self.places.iter().find(|(t, _, _)| same(t)))
            .map(|(_, _, x)| space.map(*x))
    }

    fn walk(&mut self, tree: Node, space: Space) {
        for node in tree.children().filter(Node::is_element) {
            match node.tag_name().name() {
                "sp" => self.shape(node, space),
                "pic" => self.picture(node, space),
                "cxnSp" => self.connector(node, space),
                "grpSp" => {
                    let Some(gp) = child(node, "grpSpPr").and_then(|g| g.descendants().find(|n| n.tag_name().name() == "xfrm")) else { continue };
                    let (Some(off), Some(ext), Some(ch_off), Some(ch_ext)) = (child(gp, "off"), child(gp, "ext"), child(gp, "chOff"), child(gp, "chExt")) else { continue };
                    let (cw, chh) = (emu(attr(ch_ext, "cx")), emu(attr(ch_ext, "cy")));
                    let sx = if cw > 0.0 { emu(attr(ext, "cx")) / cw } else { 1.0 };
                    let sy = if chh > 0.0 { emu(attr(ext, "cy")) / chh } else { 1.0 };
                    let inner = Space { ox: emu(attr(off, "x")) - emu(attr(ch_off, "x")) * sx, oy: emu(attr(off, "y")) - emu(attr(ch_off, "y")) * sy, sx, sy };
                    let outer = Space { ox: space.ox + inner.ox * space.sx, oy: space.oy + inner.oy * space.sy, sx: space.sx * inner.sx, sy: space.sy * inner.sy };
                    self.walk(node, outer);
                }
                _ => {}
            }
        }
    }

    fn common(v: Value, x: &Xfrm, name: &str) -> Value {
        el::with(v, json!({ "rot": el::r(x.rot), "flipX": x.flip_h, "flipY": x.flip_v, "name": name }))
    }

    fn shape(&mut self, node: Node, space: Space) {
        let Some(x) = self.place(node, space) else { return };
        let name = node.descendants().find(|n| n.tag_name().name() == "cNvPr").and_then(|n| attr(n, "name")).unwrap_or("").to_string();
        let sp_pr = child(node, "spPr");
        let prst = sp_pr.and_then(|s| child(s, "prstGeom")).and_then(|g| attr(g, "prst")).unwrap_or("rect");
        let fill = sp_pr.and_then(|s| fill_of(s, self.theme));
        let ln = sp_pr.and_then(|s| child(s, "ln"));
        let stroke = ln.and_then(|l| fill_of(l, self.theme)).and_then(|v| v.as_str().map(String::from));
        let stroke_w = ln.and_then(|l| attr(l, "w")).map_or(1.0, |w| emu(Some(w)).max(0.5));
        let body = child(node, "txBody").map(|tx| text_body(tx, self.theme));
        let ph = placeholder(node);
        let is_title = ph.as_ref().is_some_and(|(t, _)| t == "title" || t == "ctrTitle");
        let default_size = if is_title { 44.0 * 96.0 / 72.0 } else { 24.0 * 96.0 / 72.0 };
        let has_fill = matches!(&fill, Some(v) if !v.is_null());
        let has_line = stroke.is_some();
        if let Some(b) = body.as_ref().filter(|b| !b.text.trim().is_empty() && !has_fill && !has_line) {
            let mut t = el::text(x.x, x.y, x.w, x.h, &b.text, b.size.unwrap_or(default_size), b.color.as_deref().unwrap_or(if self.theme.colors.contains_key("dk1") { &self.theme.colors["dk1"] } else { "#000000" }));
            t = el::with(t, json!({ "bold": b.bold || is_title, "italic": b.italic, "underline": b.underline, "align": b.align, "font": b.font, "lineHeight": 1.2 }));
            self.out.push(Self::common(t, &x, &name));
            return;
        }
        if !has_fill && !has_line {
            return;
        }
        let mut s = el::shape(shape_kind(prst), x.x, x.y, x.w, x.h, "");
        s = el::with(s, json!({ "fill": fill.unwrap_or(Value::Null).as_str().map_or_else(|| Value::Null, |c| json!(c)) }));
        if let Some(Some(g)) = sp_pr.map(|sp| fill_of(sp, self.theme)).filter(|v| v.as_ref().is_some_and(Value::is_object)) {
            s = el::with(s, json!({ "fill": g }));
        }
        if s["fill"].is_null() {
            s["fill"] = json!("");
        }
        if let Some(c) = stroke {
            s = el::with(s, json!({ "stroke": c, "strokeWidth": el::r(stroke_w) }));
        }
        if prst == "roundRect" {
            s = el::with(s, json!({ "radius": el::r(x.w.min(x.h) * 0.1667) }));
        }
        if let Some(b) = body.filter(|b| !b.text.trim().is_empty()) {
            s = el::with(s, json!({ "text": b.text, "size": el::r(b.size.unwrap_or(default_size)), "color": b.color.unwrap_or_else(|| "#000000".into()), "bold": b.bold, "italic": b.italic, "align": b.align, "valign": b.valign, "font": b.font }));
        }
        self.out.push(Self::common(s, &x, &name));
    }

    fn picture(&mut self, node: Node, space: Space) {
        let Some(x) = self.place(node, space) else { return };
        let Some(blip) = node.descendants().find(|n| n.tag_name().name() == "blip") else { return };
        let Some(id) = blip.attributes().find(|a| a.name() == "embed").map(|a| a.value().to_string()) else { return };
        let Some(path) = self.rels.get(&id).cloned() else { return };
        let Some(bytes) = self.zip.bytes(&path) else { return };
        let mime = util::image_mime(&bytes, &path);
        if !mime.starts_with("image/") || mime == "image/wmf" || mime == "image/emf" || mime == "image/tiff" {
            return;
        }
        let (nw, nh) = util::image_size(&bytes).map_or((x.w, x.h), |(w, h)| (w as f64, h as f64));
        let src = format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes));
        let mut p = el::image(x.x, x.y, x.w, x.h, &src, nw, nh);
        if let Some(rect) = node.descendants().find(|n| n.tag_name().name() == "srcRect") {
            let f = |n: &str| attr(rect, n).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0) / 100000.0;
            let (l, t, r, b) = (f("l"), f("t"), f("r"), f("b"));
            p["crop"] = json!({ "x": el::r(l * 1000.0) / 1000.0, "y": el::r(t * 1000.0) / 1000.0, "w": el::r((1.0 - l - r).max(0.01) * 1000.0) / 1000.0, "h": el::r((1.0 - t - b).max(0.01) * 1000.0) / 1000.0 });
        }
        let name = node.descendants().find(|n| n.tag_name().name() == "cNvPr").and_then(|n| attr(n, "name")).unwrap_or("");
        self.out.push(Self::common(p, &x, name));
    }

    fn connector(&mut self, node: Node, space: Space) {
        let Some(x) = self.place(node, space) else { return };
        let ln = child(node, "spPr").and_then(|s| child(s, "ln"));
        let color = ln.and_then(|l| fill_of(l, self.theme)).and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| self.theme.colors.get("accent1").cloned().unwrap_or_else(|| "#000000".into()));
        let width = ln.and_then(|l| attr(l, "w")).map_or(1.0, |w| emu(Some(w)).max(0.5));
        let (mut x1, mut x2) = (x.x, x.x + x.w);
        let (mut y1, mut y2) = (x.y, x.y + x.h);
        if x.flip_h {
            std::mem::swap(&mut x1, &mut x2);
        }
        if x.flip_v {
            std::mem::swap(&mut y1, &mut y2);
        }
        let cap = |name: &str| ln.and_then(|l| child(l, name)).and_then(|e| attr(e, "type")).map_or("none", |t| match t {
            "triangle" | "stealth" => "arrow",
            "oval" => "circle",
            "diamond" => "square",
            "arrow" => "arrow",
            _ => "none",
        });
        let line = el::with(el::line(x1, y1, x2, y2, &color, el::r(width)), json!({ "startCap": cap("headEnd"), "endCap": cap("tailEnd") }));
        self.out.push(line);
    }
}

/// Background of a slide, layout or master (`cSld/bg`).
fn background_of(xml: &roxmltree::Document, theme: &Theme, zip: &mut ZipIn, rels: &HashMap<String, String>) -> Option<Value> {
    let bg = xml.descendants().find(|n| n.tag_name().name() == "bg")?;
    if let Some(pr) = child(bg, "bgPr") {
        if let Some(blip) = pr.descendants().find(|n| n.tag_name().name() == "blip") {
            let id = blip.attributes().find(|a| a.name() == "embed")?.value().to_string();
            let path = rels.get(&id)?.clone();
            let bytes = zip.bytes(&path)?;
            return Some(json!({ "color": "#ffffff", "image": util::data_url(&bytes, &path), "imageFit": "cover", "imageOpacity": 1 }));
        }
        return match fill_of(pr, theme)? {
            Value::String(c) => Some(json!({ "color": c })),
            g @ Value::Object(_) => Some(json!({ "color": g["stops"][0][1].clone(), "gradient": g })),
            _ => None,
        };
    }
    if let Some(r) = child(bg, "bgRef") {
        return color_of(r, theme).map(|(c, _)| json!({ "color": c }));
    }
    None
}

fn placeholders(xml: &roxmltree::Document) -> Vec<(String, String, Xfrm)> {
    xml.descendants()
        .filter(|n| n.tag_name().name() == "sp")
        .filter_map(|sp| {
            let (t, i) = placeholder(sp)?;
            let x = child(sp, "spPr").and_then(xfrm_of)?;
            Some((t, i, x))
        })
        .collect()
}

fn rels_path(part: &str) -> String {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    format!("{dir}/_rels/{file}.rels")
}

fn dir_of(part: &str) -> &str {
    part.rsplit_once('/').map_or("", |(d, _)| d)
}

/// Reads a .pptx into a design.
pub fn read(bytes: &[u8], title: &str) -> util::Result<Value> {
    let mut zip = ZipIn::open(bytes)?;
    let pres_text = zip.text("ppt/presentation.xml").ok_or("not a PowerPoint presentation: no ppt/presentation.xml")?;
    let pres = util::parse_xml(&pres_text)?;
    let size = pres.descendants().find(|n| n.tag_name().name() == "sldSz");
    let (w, h) = size.map_or((1280.0, 720.0), |s| (emu(attr(s, "cx")), emu(attr(s, "cy"))));
    let (w, h) = (if w > 0.0 { el::r(w) } else { 1280.0 }, if h > 0.0 { el::r(h) } else { 720.0 });
    let pres_rels = util::relationships(&mut zip, "ppt/_rels/presentation.xml.rels", "ppt");
    let slide_paths: Vec<String> = pres
        .descendants()
        .filter(|n| n.tag_name().name() == "sldId")
        .filter_map(|n| n.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).and_then(|a| pres_rels.get(a.value()).cloned()))
        .collect();
    let theme_path = pres_rels.values().find(|p| p.contains("theme/")).cloned().unwrap_or_else(|| "ppt/theme/theme1.xml".into());
    let theme = read_theme(&mut zip, &theme_path);
    let mut design = model::new_design(w, h, "px", if (w / h - 16.0 / 9.0).abs() < 0.02 { "presentation" } else { "custom" }, title);
    let mut pages = Vec::new();
    for (i, path) in slide_paths.iter().enumerate() {
        let Some(text) = zip.text(path) else { continue };
        let Ok(xml) = util::parse_xml(&text) else { continue };
        let rels = util::relationships(&mut zip, &rels_path(path), dir_of(path));
        // The layout and the master: places of placeholders and the background.
        let mut places = Vec::new();
        let mut background = background_of(&xml, &theme, &mut zip, &rels);
        let layout = rels.values().find(|p| p.contains("slideLayout")).cloned();
        if let Some(layout_path) = layout {
            if let Some(lt) = zip.text(&layout_path) {
                if let Ok(lx) = util::parse_xml(&lt) {
                    places.extend(placeholders(&lx));
                    let lrels = util::relationships(&mut zip, &rels_path(&layout_path), dir_of(&layout_path));
                    if background.is_none() {
                        background = background_of(&lx, &theme, &mut zip, &lrels);
                    }
                    if let Some(master_path) = lrels.values().find(|p| p.contains("slideMaster")).cloned() {
                        if let Some(mt) = zip.text(&master_path) {
                            if let Ok(mx) = util::parse_xml(&mt) {
                                places.extend(placeholders(&mx));
                                if background.is_none() {
                                    let mrels = util::relationships(&mut zip, &rels_path(&master_path), dir_of(&master_path));
                                    background = background_of(&mx, &theme, &mut zip, &mrels);
                                }
                            }
                        }
                    }
                }
            }
        }
        let notes_path = rels.values().find(|p| p.contains("notesSlide")).cloned();
        let notes = notes_path
            .and_then(|p| zip.text(&p))
            .and_then(|t| {
                let x = util::parse_xml(&t).ok()?;
                let body = x.descendants().find(|n| n.tag_name().name() == "sp" && placeholder(*n).is_some_and(|(t, _)| t == "body"))?;
                let tx = child(body, "txBody")?;
                Some(text_body(tx, &theme).text)
            })
            .unwrap_or_default();
        let mut slide = Slide { zip: &mut zip, theme: &theme, rels, places, out: Vec::new() };
        if let Some(tree) = xml.descendants().find(|n| n.tag_name().name() == "spTree") {
            slide.walk(tree, Space::ID);
        }
        let mut page = model::page(model::new_id("p", i + 1), "#ffffff");
        if let Some(bg) = background {
            page["background"] = bg;
        }
        page["elements"] = Value::Array(std::mem::take(&mut slide.out));
        page["notes"] = json!(notes);
        pages.push(page);
    }
    if pages.is_empty() {
        return Err("the presentation has no slides".into());
    }
    design["pages"] = Value::Array(pages);
    Ok(model::normalize(design))
}

// ───────────────────────── writing

const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const GROUP: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;

/// One slide to write: the page as a picture (PNG or JPEG bytes) and its notes.
pub struct SlideOut {
    pub image: Vec<u8>,
    pub notes: String,
}

fn theme_xml() -> String {
    let colors = [("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "1F2430"), ("lt2", "EEF0F4"), ("accent1", "4F46E5"), ("accent2", "0EA5E9"), ("accent3", "22C55E"), ("accent4", "F59E0B"), ("accent5", "EF4444"), ("accent6", "A855F7"), ("hlink", "2563EB"), ("folHlink", "7C3AED")];
    let scheme: String = colors.iter().map(|(n, c)| format!("<a:{n}><a:srgbClr val=\"{c}\"/></a:{n}>")).collect();
    let solid = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#;
    let line = |w: u32| format!(r#"<a:ln w="{w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>"#);
    format!(
        r#"{XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="MyDesigner"><a:themeElements><a:clrScheme name="MyDesigner">{scheme}</a:clrScheme><a:fontScheme name="MyDesigner"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="MyDesigner"><a:fillStyleLst>{solid}{solid}{solid}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>{solid}{solid}{solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#,
        line(6350),
        line(12700),
        line(19050)
    )
}

/// A presentation of `w` × `h` px whose slides are the given pictures.
pub fn write(slides: &[SlideOut], w: f64, h: f64, title: &str, author: &str) -> util::Result<Vec<u8>> {
    let (cx, cy) = ((w * EMU_PER_PX).round() as i64, (h * EMU_PER_PX).round() as i64);
    let mut zip = ZipOut::new();
    let mut types = String::from(r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>"#);
    types.push_str(r#"<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>"#);
    for i in 1..=slides.len() {
        types.push_str(&format!(r#"<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#));
    }
    types.push_str("</Types>");
    zip.add_text("[Content_Types].xml", &format!("{XML}{types}"))?;
    zip.add_text("_rels/.rels", &format!(r#"{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="{REL}/extended-properties" Target="docProps/app.xml"/></Relationships>"#))?;
    zip.add_text("docProps/core.xml", &format!(r#"{XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{}</dc:title><dc:creator>{}</dc:creator></cp:coreProperties>"#, util::xml_escape(title), util::xml_escape(author)))?;
    zip.add_text("docProps/app.xml", &format!(r#"{XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>MyDesigner</Application><Slides>{}</Slides></Properties>"#, slides.len()))?;
    let ids: String = (0..slides.len()).map(|i| format!(r#"<p:sldId id="{}" r:id="rId{}"/>"#, 256 + i, i + 3)).collect();
    zip.add_text("ppt/presentation.xml", &format!(r#"{XML}<p:presentation {NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{cx}" cy="{cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#))?;
    let mut prels = format!(r#"<Relationship Id="rId1" Type="{REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="{REL}/theme" Target="theme/theme1.xml"/>"#);
    for i in 1..=slides.len() {
        prels.push_str(&format!(r#"<Relationship Id="rId{}" Type="{REL}/slide" Target="slides/slide{i}.xml"/>"#, i + 2));
    }
    zip.add_text("ppt/_rels/presentation.xml.rels", &format!(r#"{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{prels}</Relationships>"#))?;
    zip.add_text("ppt/theme/theme1.xml", &theme_xml())?;
    zip.add_text("ppt/slideMasters/slideMaster1.xml", &format!(r#"{XML}<p:sldMaster {NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>{GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"#))?;
    zip.add_text("ppt/slideMasters/_rels/slideMaster1.xml.rels", &format!(r#"{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="{REL}/theme" Target="../theme/theme1.xml"/></Relationships>"#))?;
    zip.add_text("ppt/slideLayouts/slideLayout1.xml", &format!(r#"{XML}<p:sldLayout {NS} preserve="1"><p:cSld name="Blank"><p:spTree>{GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#))?;
    zip.add_text("ppt/slideLayouts/_rels/slideLayout1.xml.rels", &format!(r#"{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#))?;
    for (i, slide) in slides.iter().enumerate() {
        let n = i + 1;
        let ext = if slide.image.starts_with(&[0xFF, 0xD8]) { "jpeg" } else { "png" };
        zip.add(&format!("ppt/media/image{n}.{ext}"), &slide.image, true)?;
        let descr = util::xml_escape(&slide.notes);
        zip.add_text(&format!("ppt/slides/slide{n}.xml"), &format!(r#"{XML}<p:sld {NS}><p:cSld><p:spTree>{GROUP}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page {n}" descr="{descr}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#))?;
        zip.add_text(&format!("ppt/slides/_rels/slide{n}.xml.rels"), &format!(r#"{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="{REL}/image" Target="../media/image{n}.{ext}"/></Relationships>"#))?;
    }
    zip.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";

    fn png() -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(PNG).unwrap()
    }

    #[test]
    fn written_presentation_reads_back_as_pictures() {
        let bytes = write(&[SlideOut { image: png(), notes: "a & b".into() }, SlideOut { image: png(), notes: String::new() }], 1920.0, 1080.0, "Deck", "Me").unwrap();
        let d = read(&bytes, "Deck").unwrap();
        assert_eq!(d["width"], 1920.0);
        assert_eq!(d["preset"], "presentation");
        let pages = d["pages"].as_array().unwrap();
        assert_eq!(pages.len(), 2);
        let pic = &pages[0]["elements"][0];
        assert_eq!(pic["type"], "image");
        assert_eq!(pic["w"], 1920.0);
        assert_eq!(pic["natW"], 1.0);
    }

    /// A hand-made slide with a title placeholder (place from the layout), a filled shape with
    /// text in a theme colour, a group, a connector with an arrow and a picture cropped.
    #[test]
    fn shapes_text_groups_and_placeholders() {
        let mut zip = ZipOut::new();
        let rel = |id: &str, kind: &str, target: &str| format!(r#"<Relationship Id="{id}" Type="{REL}/{kind}" Target="{target}"/>"#);
        let rels = |body: String| format!(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{body}</Relationships>"#);
        zip.add_text("ppt/presentation.xml", &format!(r#"<p:presentation {NS}><p:sldIdLst><p:sldId id="256" r:id="rId5"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>"#)).unwrap();
        zip.add_text("ppt/_rels/presentation.xml.rels", &rels(rel("rId5", "slide", "slides/slide1.xml") + &rel("rId6", "theme", "theme/theme1.xml"))).unwrap();
        zip.add_text("ppt/theme/theme1.xml", &theme_xml()).unwrap();
        zip.add_text("ppt/slides/_rels/slide1.xml.rels", &rels(rel("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml") + &rel("rId2", "image", "../media/p.png"))).unwrap();
        zip.add("ppt/media/p.png", &png(), true).unwrap();
        zip.add_text("ppt/slideLayouts/slideLayout1.xml", &format!(r#"<p:sldLayout {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="952500" y="95250"/><a:ext cx="1905000" cy="476250"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld></p:sldLayout>"#)).unwrap();
        let slide = format!(
            r#"<p:sld {NS}><p:cSld><p:spTree>
            <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:nvSpPr><p:cNvPr id="3" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="ellipse"/><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1800" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>In</a:t></a:r></a:p></p:txBody></p:sp>
            <p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="952500" y="952500"/><a:ext cx="1905000" cy="1905000"/><a:chOff x="0" y="0"/><a:chExt cx="952500" cy="952500"/></a:xfrm></p:grpSpPr>
              <p:sp><p:nvSpPr><p:cNvPr id="5" name="R"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="95250" y="0"/><a:ext cx="95250" cy="95250"/></a:xfrm><a:prstGeom prst="star5"/><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr></p:sp></p:grpSp>
            <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="6" name="L"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm flipH="1"><a:off x="0" y="0"/><a:ext cx="952500" cy="0"/></a:xfrm><a:ln w="19050"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
            <p:pic><p:nvPicPr><p:cNvPr id="7" name="P"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="10000" r="20000"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="95250" cy="95250"/></a:xfrm></p:spPr></p:pic>
            </p:spTree></p:cSld></p:sld>"#
        );
        zip.add_text("ppt/slides/slide1.xml", &slide).unwrap();
        let d = read(&zip.finish().unwrap(), "x").unwrap();
        assert_eq!(d["width"], 960.0);
        let page = &d["pages"][0];
        assert_eq!(page["background"]["color"], "#112233");
        let els = page["elements"].as_array().unwrap();
        assert_eq!(els.len(), 5, "{els:#?}");
        assert_eq!(els[0]["type"], "text");
        assert_eq!(els[0]["text"], "Hello");
        assert_eq!(els[0]["x"], 100.0);
        assert_eq!(els[0]["bold"], true);
        assert_eq!(els[1]["shape"], "ellipse");
        assert_eq!(els[1]["rot"], 90.0);
        assert_eq!(els[1]["fill"], "#191283");
        assert_eq!(els[1]["text"], "In");
        assert_eq!(els[1]["valign"], "middle");
        assert_eq!(els[2]["shape"], "star");
        assert_eq!(els[2]["x"], 120.0);
        assert_eq!(els[2]["w"], 20.0);
        assert_eq!(els[3]["type"], "line");
        assert_eq!(els[3]["x1"], 100.0);
        assert_eq!(els[3]["endCap"], "arrow");
        assert_eq!(els[4]["crop"]["x"], 0.1);
        assert_eq!(els[4]["crop"]["w"], 0.7);
    }
}
