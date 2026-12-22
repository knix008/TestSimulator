//! The drawing objects of the package format: pictures, shapes, groups, embedded objects, charts,
//! equations and form fields, each an element in a paragraph's run.

use super::super::hwp_object::{self, head, File, Kind, Part, RawLine, RawObject, RawText, GRADIENTS, LINES};
use super::super::hwp_table::{RawCaption, RawPlace};
use super::super::hwpdoc::{self, ParaOut};
use super::{bin_item, color, num, on, sub_list, Ctx};
use crate::drawx::{r2, ArtX, CastX, FillX, FormX, LineX};
use crate::util::{self, attr, child, children, descendant, Node};

/// The elements read here.
pub const NAMES: &[&str] = &[
    "pic", "container", "rect", "ellipse", "polygon", "curve", "arc", "line", "connectLine", "textart", "ole", "chart", "switch", "equation", "video", "btn", "checkBtn", "radioBtn", "comboBox", "edit", "listBox", "scrollBar",
];
const CAPS: [&str; 3] = ["ROUND", "FLAT", "SQUARE"];
pub const LINE_NAMES: [&str; 12] = ["NONE", "SOLID", "DOT", "DASH", "DASH_DOT", "DASH_DOT_DOT", "LONG_DASH", "CIRCLE", "DOUBLE_SLIM", "SLIM_THICK", "THICK_SLIM", "SLIM_THICK_SLIM"];
pub const SIZES: [&str; 9] = ["SMALL_SMALL", "SMALL_MEDIUM", "SMALL_LARGE", "MEDIUM_SMALL", "MEDIUM_MEDIUM", "MEDIUM_LARGE", "LARGE_SMALL", "LARGE_MEDIUM", "LARGE_LARGE"];
pub const SHADOWS: [&str; 15] = [
    "NONE", "PARELLEL_LEFTTOP", "PARELLEL_RIGHTTOP", "PARELLEL_LEFTBOTTOM", "PARELLEL_RIGHTBOTTOM", "SHEAR_LEFTTOP", "SHEAR_RIGHTTOP", "SHEAR_LEFTBOTTOM", "SHEAR_RIGHTBOTTOM", "PERS_LEFTTOP", "PERS_RIGHTTOP", "PERS_LEFTBOTTOM", "PERS_RIGHTBOTTOM", "SCALE_NARROW",
    "SCALE_ENLARGE",
];
pub const LINKS: [&str; 9] = ["STRAIGHT_NOARROW", "STRAIGHT_ONEWAY", "STRAIGHT_BOTH", "STROKE_NOARROW", "STROKE_ONEWAY", "STROKE_BOTH", "ARC_NOARROW", "ARC_ONEWAY", "ARC_BOTH"];

fn one_of(node: Node, name: &str, list: &[&str]) -> Option<usize> {
    attr(node, name).and_then(|v| list.iter().position(|l| l.eq_ignore_ascii_case(v)))
}
/// A length (some write a negative one as a number without a sign).
fn far(node: Option<Node>, name: &str) -> i64 {
    node.map_or(0, |n| num::<i64>(n, name) as i32 as i64)
}
/// A share: up to 1 a fraction, above it one of 255.
fn clear(node: Node, name: &str) -> f64 {
    let v: f64 = num(node, name);
    if v <= 1.0 { (v * 100.0).round() } else { (v / 2.55).round() }
}

fn line(n: Node) -> RawLine {
    let ends = |style: &str, fill: &str| {
        let name = attr(n, style).unwrap_or("NORMAL").to_string();
        let filled = on(n, fill);
        let (name, open) = match (name.strip_prefix("EMPTY_"), name.strip_prefix("FILLED_")) {
            (Some(rest), _) => (rest.to_string(), true),
            (_, Some(rest)) => (rest.to_string(), false),
            _ => (name, !filled),
        };
        let k = ["NORMAL", "ARROW", "SPEAR", "CONCAVE_ARROW", "DIAMOND", "CIRCLE", "BOX"].iter().position(|k| *k == name).unwrap_or(0);
        head(k as u32, !open)
    };
    let (first, last) = (ends("headStyle", "headfill"), ends("tailStyle", "tailfill"));
    let size = |name: &str| one_of(n, name, &SIZES).unwrap_or(0) as u32;
    RawLine {
        color: color(attr(n, "color")),
        width: num::<f64>(n, "width").max(0.0),
        look: LineX {
            kind: LINES[one_of(n, "style", &LINE_NAMES).unwrap_or(1)].into(),
            cap: ["", "flat", "square"][one_of(n, "endCap", &CAPS).unwrap_or(0)].into(),
            head_size: if first.is_empty() { 0 } else { size("headSz") },
            tail_size: if last.is_empty() { 0 } else { size("tailSz") },
            head: first,
            tail: last,
            edge: ["", "outer", "inner"][one_of(n, "outlineStyle", &["NORMAL", "OUTER", "INNER"]).unwrap_or(0)].into(),
            alpha: clear(n, "alpha"),
        },
    }
}

/// A fill brush: its colour, the rest, the picture's item.
pub fn fill(brush: Node) -> (String, FillX, String) {
    let (mut face, mut f, mut picture) = (String::new(), FillX::default(), String::new());
    if let Some(w) = child(brush, "winBrush") {
        face = color(attr(w, "faceColor"));
        if let Some(k) = one_of(w, "hatchStyle", &crate::export::hwpplan::HATCH_STYLES) {
            (f.kind, f.pattern, f.ink) = ("pattern".into(), crate::export::hwpplan::HATCHES[k].into(), color(attr(w, "hatchColor")));
        }
        f.alpha = clear(w, "alpha");
    }
    if let Some(g) = child(brush, "gradation") {
        f.kind = GRADIENTS[one_of(g, "type", &["", "LINEAR", "RADIAL", "CONICAL", "SQUARE"]).unwrap_or(1)].into();
        (f.angle, f.cx, f.cy, f.steps) = (num(g, "angle"), num(g, "centerX"), num(g, "centerY"), num::<u32>(g, "step").min(255));
        f.middle = Some(num::<u32>(g, "stepCenter")).filter(|v| *v != 50).unwrap_or(0);
        f.colors = children(g, "color").map(|c| color(attr(c, "value"))).map(|c| if c.is_empty() { "#ffffff".into() } else { c }).collect();
        f.alpha = f.alpha.max(clear(g, "alpha"));
    }
    if let Some(i) = child(brush, "imgBrush") {
        f.kind = "picture".into();
        f.mode = match attr(i, "mode").unwrap_or("TILE") {
            "TILE_HORZ_TOP" => "tileTop",
            "TILE_HORZ_BOTTOM" => "tileBottom",
            "TILE_VERT_LEFT" => "tileLeft",
            "TILE_VERT_RIGHT" => "tileRight",
            "TOTAL" => "fit",
            "ZOOM" => "zoom",
            "CENTER" => "center",
            "CENTER_TOP" => "top",
            "CENTER_BOTTOM" => "bottom",
            "LEFT_CENTER" => "left",
            "LEFT_TOP" | "TOP_LEFT_ALIGN" => "topLeft",
            "LEFT_BOTTOM" => "bottomLeft",
            "RIGHT_CENTER" => "right",
            "RIGHT_TOP" => "topRight",
            "RIGHT_BOTTOM" => "bottomRight",
            _ => "tile",
        }
        .into();
        if let Some(img) = child(i, "img") {
            picture = attr(img, "binaryItemIDRef").unwrap_or("").into();
            // (Here the two stand the other way round than in a picture.)
            (f.contrast, f.brightness) = (num(img, "bright"), num(img, "contrast"));
            f.tone = tone(img).into();
            f.alpha = f.alpha.max(clear(img, "alpha"));
        }
    }
    (face, f, picture)
}

fn tone(img: Node) -> &'static str {
    match attr(img, "effect") {
        Some("GRAY_SCALE") => "gray",
        Some("BLACK_WHITE") => "black",
        _ => "",
    }
}

fn point(n: Node) -> [f64; 2] {
    [num(n, "x"), num(n, "y")]
}
fn matrix(n: Node) -> [f64; 6] {
    ["e1", "e2", "e3", "e4", "e5", "e6"].map(|k| num(n, k))
}

fn part(ctx: &mut Ctx, n: Node) -> Part {
    let size = |name: &str| (far(child(n, name), "width") as f64, far(child(n, name), "height") as f64);
    let mut p = Part { own: size("orgSz"), cur: size("curSz"), href: hwp_object::address(attr(n, "href").unwrap_or("")), id: num(n, "instid"), ..Default::default() };
    if let Some(f) = child(n, "flip") {
        p.flip = (on(f, "horizontal"), on(f, "vertical"));
    }
    // (A size below nothing tells how it was dragged, not how it is seen: only
    // "flip" mirrors it, and inside a group its matrices.)
    p.cur = (p.cur.0.abs(), p.cur.1.abs());
    if let Some(r) = child(n, "rotationInfo") {
        p.angle = num(r, "angle");
    }
    if let Some(info) = child(n, "renderingInfo") {
        let mut m = child(info, "transMatrix").map_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0], matrix);
        let mut scale = None;
        for k in info.children().filter(|k| k.is_element()) {
            match k.tag_name().name() {
                "scaMatrix" => scale = Some(matrix(k)),
                "rotMatrix" => m = super::super::hwp::times(super::super::hwp::times(m, matrix(k)), scale.take().unwrap_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0])),
                _ => {}
            }
        }
        p.matrix = m;
    }
    p.line = child(n, "lineShape").map(line);
    if let Some(brush) = child(n, "fillBrush") {
        (p.color, p.fill, p.fill_picture) = fill(brush);
    }
    if let Some(s) = child(n, "shadow") {
        let kind = one_of(s, "type", &SHADOWS).unwrap_or(0) as u32;
        if kind > 0 {
            p.cast = Some(CastX { kind, color: color(attr(s, "color")), dx: r2(num::<f64>(s, "offsetX") / 100.0), dy: r2(num::<f64>(s, "offsetY") / 100.0), alpha: clear(s, "alpha") });
        }
    }
    if let Some(draw) = child(n, "drawText") {
        let list = child(draw, "subList");
        let pad = child(draw, "textMargin");
        p.text = Some(RawText {
            pad: ["left", "right", "top", "bottom"].map(|k| far(pad, k)),
            valign: list.and_then(|l| one_of(l, "vertAlign", &["TOP", "CENTER", "BOTTOM"])).unwrap_or(0) as u8,
            direction: match list.and_then(|l| attr(l, "textDirection")) {
                Some("VERTICAL") => "down",
                Some("VERTICALALL") => "vertical",
                _ => "",
            },
            blocks: sub_list(ctx, draw),
            flow: list.map(|l| (num(l, "id"), num(l, "linkListNextIDRef"), num::<u32>(l, "linkListIDRef"))).filter(|(_, next, of)| *next > 0 || *of > 0).map_or((0, 0), |(id, next, _)| (id, next)),
        });
    }
    let at = |name: &str| child(n, name).map(point);
    let arc = |n: Node, name: &str| ["", "pie", "chord"][one_of(n, name, &["NORMAL", "PIE", "CHORD"]).unwrap_or(0)].to_string();
    match n.tag_name().name() {
        "pic" | "video" => picture(n, &mut p),
        "container" => {
            p.kind = Kind::Group;
            for k in n.children().filter(|k| k.is_element() && NAMES.contains(&k.tag_name().name())) {
                let one = part(ctx, k);
                p.parts.push(one);
            }
        }
        "line" => {
            (p.kind, p.geo.pts) = (Kind::Line, [at("startPt"), at("endPt")].into_iter().flatten().collect());
            p.geo.attr = u32::from(on(n, "isReverseHV"));
        }
        "connectLine" => {
            p.kind = Kind::Link;
            p.geo.attr = one_of(n, "type", &LINKS).unwrap_or(0) as u32;
            let turns = child(n, "controlPoints").into_iter().flat_map(|c| children(c, "point")).filter(|q| !matches!(attr(*q, "type"), Some("3" | "26"))).map(point);
            p.geo.pts = at("startPt").into_iter().chain(turns).chain(at("endPt")).collect();
            p.geo.ends = [("startPt", "subjectIDRef"), ("startPt", "subjectIdx"), ("endPt", "subjectIDRef"), ("endPt", "subjectIdx")].map(|(e, k)| child(n, e).map_or(0, |e| num(e, k))).to_vec();
            if p.geo.ends.iter().all(|e| *e == 0) {
                p.geo.ends.clear();
            }
        }
        "ellipse" => {
            p.kind = Kind::Ellipse;
            p.geo.pts = ["center", "ax1", "ax2", "start1", "end1"].iter().filter_map(|k| at(k)).collect();
            if on(n, "hasArcPr") {
                (p.geo.attr, p.geo.arc) = (2, arc(n, "arcType"));
            }
        }
        "arc" => {
            (p.kind, p.geo.arc) = (Kind::Arc, arc(n, "type"));
            p.geo.pts = ["center", "ax1", "ax2"].iter().filter_map(|k| at(k)).collect();
        }
        "polygon" => (p.kind, p.geo.pts) = (Kind::Poly, children(n, "pt").map(point).collect()),
        "curve" => {
            p.kind = Kind::Curve;
            for s in children(n, "seg") {
                if p.geo.pts.is_empty() {
                    p.geo.pts.push([num(s, "x1"), num(s, "y1")]);
                }
                p.geo.pts.push([num(s, "x2"), num(s, "y2")]);
                p.geo.seg.push(u32::from(attr(s, "type") == Some("CURVE")));
            }
        }
        "textart" => {
            p.kind = Kind::Art;
            let look = child(n, "textartPr");
            let v = |name: &str| look.and_then(|l| attr(l, name)).unwrap_or("").to_string();
            p.art = ArtX { text: attr(n, "text").unwrap_or("").into(), font: v("fontName"), bold: v("fontStyle").contains("Bold"), italic: v("fontStyle").contains("Italic"), shape: v("textShape"), align: v("align"), line: v("lineSpacing").parse().unwrap_or(0.0), spacing: v("charSpacing").parse().unwrap_or(0.0) };
        }
        "ole" => (p.kind, p.file) = (Kind::Ole, attr(n, "binaryItemIDRef").unwrap_or("").into()),
        "chart" => {
            p.kind = Kind::Ole;
            let path = attr(n, "chartIDRef").unwrap_or("").trim_start_matches('/').to_string();
            p.chart = ctx.zip.text(&path).or_else(|| ctx.items.get(&path).cloned().and_then(|f| ctx.zip.text(&f))).unwrap_or_default().trim_start_matches('\u{feff}').into();
        }
        "equation" => {
            p.kind = Kind::Equation;
            let eq = &mut p.eq;
            eq.script = child(n, "script").map(|s| s.descendants().filter_map(|t| if t.is_text() { t.text() } else { None }).collect::<String>()).unwrap_or_default().replace('\r', "");
            (eq.size, eq.color, eq.base) = (r2(num::<f64>(n, "baseUnit") / 100.0), color(attr(n, "textColor")), num(n, "baseLine"));
            (eq.font, eq.version, eq.line) = (attr(n, "font").unwrap_or("").into(), attr(n, "version").unwrap_or("").into(), attr(n, "lineMode") == Some("LINE"));
        }
        "btn" | "checkBtn" | "radioBtn" | "comboBox" | "edit" | "listBox" | "scrollBar" => (p.kind, p.form) = (Kind::Form, form(n, ctx.mapper)),
        _ => p.geo.round = num::<u32>(n, "ratio").min(50),
    }
    p
}

fn picture(n: Node, p: &mut Part) {
    p.kind = Kind::Picture;
    if p.line.as_ref().is_some_and(|l| l.width <= 0.0) {
        p.line = None;
    }
    if let Some(c) = child(n, "imgClip") {
        p.part = ["left", "top", "right", "bottom"].map(|k| far(Some(c), k));
    }
    let inner = child(n, "inMargin");
    p.pad = ["left", "right", "top", "bottom"].map(|k| far(inner, k));
    if let Some(d) = child(n, "imgDim") {
        p.whole = (num(d, "dimwidth"), num(d, "dimheight"));
    }
    if let Some(img) = child(n, "img") {
        p.file = attr(img, "binaryItemIDRef").unwrap_or("").into();
        p.look.brightness = num::<f32>(img, "bright").clamp(-100.0, 100.0);
        p.look.contrast = num::<f32>(img, "contrast").clamp(-100.0, 100.0);
        p.look.tone = tone(img).into();
        p.look.transparency = clear(img, "alpha") as f32;
    } else if n.tag_name().name() == "video" {
        p.file = attr(n, "imageIDRef").unwrap_or("").into();
        let said = |k: &str| attr(n, k).unwrap_or("").to_string();
        p.film = Some(if attr(n, "videotype").is_some_and(|t| t.eq_ignore_ascii_case("web")) { (said("tag"), String::new()) } else { (String::new(), said("fileIDRef")) });
    }
    let Some(effects) = child(n, "effects") else { return };
    let tint = |e: Node| {
        let c = descendant(e, "rgb").map(|c| [num::<u8>(c, "r"), num::<u8>(c, "g"), num::<u8>(c, "b")]).unwrap_or([0x80; 3]);
        format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
    };
    if let Some(s) = child(effects, "shadow") {
        (p.look.shadow, p.look.shadow_dist) = (tint(s), (num::<f32>(s, "distance") / 100.0).clamp(0.0, 60.0));
    }
    if let Some(g) = child(effects, "glow") {
        (p.look.glow, p.look.glow_size) = (tint(g), (num::<f32>(g, "radius") / 100.0).clamp(0.0, 60.0));
    }
    if let Some(s) = child(effects, "softEdge") {
        p.soft = num::<f64>(s, "radius").clamp(0.0, 10000.0);
    }
    if let Some(r) = child(effects, "reflection") {
        let end: f32 = child(r, "alpha").map_or(0.0, |a| num(a, "end"));
        p.look.reflection = if end > 0.0 && end <= 1.0 { end * 100.0 } else { 50.0 };
    }
}

fn form(n: Node, mapper: &hwpdoc::Mapper) -> FormX {
    let name = n.tag_name().name();
    let mut f = FormX { kind: match name { "btn" => "button", "checkBtn" => "check", "radioBtn" => "radio", "comboBox" => "combo", "listBox" => "list", _ => "edit" }.into(), ..Default::default() };
    let text = |k: &str| attr(n, k).unwrap_or("").to_string();
    (f.name, f.label) = (text("name"), text("captionText"));
    if f.label.is_empty() {
        f.label = text("caption");
    }
    f.text = child(n, "text").map(|t| t.descendants().filter_map(|t| if t.is_text() { t.text() } else { None }).collect::<String>()).unwrap_or_else(|| text("selectedValue"));
    f.on = matches!(attr(n, "value"), Some("CHECKED" | "1"));
    f.off = attr(n, "enabled") == Some("0");
    (f.ink, f.paper) = (color(attr(n, "foreColor")), color(attr(n, "backColor")));
    f.items = children(n, "listItem").map(|i| attr(i, "displayText").or(attr(i, "value")).unwrap_or("").to_string()).collect();
    // (All it says, to be written again in either format.)
    let letters = child(n, "formCharPr");
    f.letters = letters.map(|c| mapper.full_marks(num(c, "charPrIDRef"), 0));
    f.more = super::super::hwp_form::sets(&f.kind, &|k| attr(n, k), &|k| letters.and_then(|c| attr(c, k)));
    f
}

/// An object in a run.
pub fn object(ctx: &mut Ctx, node: Node, out: &mut ParaOut) {
    // A chart stands with an object for programs that do not know it.
    let (n, other) = if node.tag_name().name() == "switch" {
        let inner = |name: &str| descendant(node, name);
        match (inner("chart"), inner("ole")) {
            (Some(c), o) => (c, o),
            (None, Some(o)) => (o, None),
            _ => {
                // (Whatever else stands in the first case.)
                if let Some(first) = node.children().find(|c| c.is_element()).and_then(|c| c.children().find(|k| NAMES.contains(&k.tag_name().name()) && k.tag_name().name() != "switch")) {
                    object(ctx, first, out);
                }
                return;
            }
        }
    } else {
        (node, None)
    };
    let (pos, sz) = (child(n, "pos"), child(n, "sz"));
    let outer = child(n, "outMargin");
    let place = RawPlace {
        as_char: pos.is_none_or(|p| on(p, "treatAsChar")),
        rel_v: pos.and_then(|p| one_of(p, "vertRelTo", &["PAPER", "PAGE", "PARA"])).unwrap_or(2) as u8,
        align_v: pos.and_then(|p| one_of(p, "vertAlign", &["TOP", "CENTER", "BOTTOM", "INSIDE", "OUTSIDE"])).unwrap_or(0) as u8,
        rel_h: pos.and_then(|p| one_of(p, "horzRelTo", &["PAPER", "PAGE", "COLUMN", "PARA"])).unwrap_or(3) as u8,
        align_h: pos.and_then(|p| one_of(p, "horzAlign", &["LEFT", "CENTER", "RIGHT", "INSIDE", "OUTSIDE"])).unwrap_or(0) as u8,
        x: far(pos, "horzOffset"),
        y: far(pos, "vertOffset"),
        width: far(sz, "width").max(0),
        height: far(sz, "height").max(0),
        wrap: one_of(n, "textWrap", &["SQUARE", "TOP_AND_BOTTOM", "BEHIND_TEXT", "IN_FRONT_OF_TEXT", "TIGHT", "THROUGH"]).unwrap_or(0) as u8,
        side: one_of(n, "textFlow", &["BOTH_SIDES", "LEFT_ONLY", "RIGHT_ONLY", "LARGEST_ONLY"]).unwrap_or(0) as u8,
        in_text: pos.is_some_and(|p| on(p, "flowWithText")),
        overlap: pos.is_some_and(|p| on(p, "allowOverlap")),
        locked: false,
        z: num(n, "zOrder"),
        outer: ["left", "right", "top", "bottom"].map(|k| far(outer, k)),
        alt: child(n, "shapeComment").and_then(|c| c.text()).unwrap_or("").into(),
        ..Default::default()
    };
    let by = |name: &str| match sz.and_then(|s| attr(s, name)) {
        Some("PAPER") => "paper",
        Some("PAGE") => "page",
        Some("COLUMN") => "column",
        Some("PARA") => "para",
        _ => "",
    };
    let mut raw = RawObject {
        place,
        line_spacing: pos.is_some_and(|p| on(p, "affectLSpacing")),
        keep_size: sz.is_some_and(|s| on(s, "protect")),
        locked: on(n, "lock"),
        width_by: by("widthRelTo"),
        height_by: by("heightRelTo"),
        number: one_of(n, "numberingType", &["NONE", "PICTURE", "TABLE", "EQUATION"]).unwrap_or(0) as u8,
        ..Default::default()
    };
    if let Some(c) = child(n, "caption") {
        let valign = child(c, "subList").and_then(|l| one_of(l, "vertAlign", &["TOP", "CENTER", "BOTTOM"])).unwrap_or(0) as u8;
        raw.caption = Some(RawCaption { side: one_of(c, "side", &["LEFT", "RIGHT", "TOP", "BOTTOM"]).unwrap_or(3) as u8, full: on(c, "fullSz"), width: far(Some(c), "width"), gap: far(Some(c), "gap"), valign, blocks: sub_list(ctx, c) });
    }
    raw.part = part(ctx, n);
    if let Some(o) = other {
        raw.part.file = attr(o, "binaryItemIDRef").unwrap_or("").into();
    }
    let column = ctx.page.column_width();
    hwp_object::object(raw, column, &mut |id| file(ctx, id), out);
}

/// A file of the package, or where a linked one is.
fn file(ctx: &mut Ctx, id: &str) -> Option<File> {
    if let Some((bytes, name)) = bin_item(ctx, id) {
        return Some(File::Data(bytes, name));
    }
    let path = ctx.items.get(id)?;
    (path.contains(':') || path.contains('\\') || path.starts_with('/') || !path.to_ascii_lowercase().starts_with("bindata")).then(|| File::Link(util::percent_decode(path)))
}
