//! Drawn shapes and groups of a .docx file: outlines, fills, lines and text as DrawingML says them, and
//! what our own writer keeps beside them (export/docx_object.rs).

use super::{image_src, read_blocks, Ctx};
use crate::drawx::{FillX, GeoX, LineX, ObjX};
use crate::model::*;
use crate::objx::{own_node, ImageX};
use crate::util::{self, attr, child, descendant, round2, Node};

fn number(n: Node, name: &str) -> f64 {
    attr(n, name).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0)
}
fn pt(n: Node, name: &str) -> f64 {
    f64::from(util::emu_to_pt(number(n, name)))
}
fn color(n: Option<Node>) -> String {
    n.and_then(|f| descendant(f, "srgbClr")).and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_default()
}
fn clear(n: Node) -> f64 {
    descendant(n, "alpha").map_or(0.0, |a| 100.0 - number(a, "val") / 1000.0)
}

/// An outline of its own (`<a:custGeom>`), said in points.
fn outline(sp: Node, (w, h): (f64, f64)) -> Option<GeoX> {
    let paths = child(child(sp, "custGeom")?, "pathLst")?;
    let (mut d, mut round) = (String::new(), false);
    for path in paths.children().filter(|n| n.has_tag_name((n.tag_name().namespace().unwrap_or(""), "path"))) {
        let size = |name: &str, full: f64| if number(path, name) > 0.0 { full / number(path, name) } else { 1.0 / 12700.0 };
        let (sx, sy) = (size("w", w), size("h", h));
        for step in path.children().filter(|n| n.is_element()) {
            let points: Vec<String> = step.children().filter(|n| n.tag_name().name() == "pt").map(|p| format!("{} {}", crate::drawx::r2(number(p, "x") * sx), crate::drawx::r2(number(p, "y") * sy))).collect();
            let sign = match (step.tag_name().name(), points.len()) {
                ("moveTo", 1) => "M",
                ("lnTo", 1) => "L",
                ("cubicBezTo", 3) => {
                    round = true;
                    "C"
                }
                ("close", _) => {
                    d.push_str("Z ");
                    continue;
                }
                _ => continue,
            };
            d.push_str(&format!("{sign} {} ", points.join(" ")));
        }
    }
    (!d.is_empty()).then(|| GeoX { kind: if round { "curve" } else { "poly" }.into(), size: vec![crate::drawx::r2(w), crate::drawx::r2(h)], d: d.trim().to_string(), ..Default::default() })
}

/// A changing colour, a pattern or a picture as a fill.
fn fill(ctx: &mut Ctx, sp: Node) -> Option<(FillX, String)> {
    if let Some(g) = child(sp, "gradFill") {
        let mut stops: Vec<(f64, String)> = descendant(g, "gsLst")?.children().filter(|n| n.is_element()).map(|s| (number(s, "pos") / 1000.0, color(Some(s)))).filter(|s| !s.1.is_empty()).collect();
        stops.sort_by(|a, b| a.0.total_cmp(&b.0));
        if stops.len() < 2 {
            return None;
        }
        let mut f = FillX { colors: stops.iter().map(|s| s.1.clone()).collect(), stops: if stops.len() > 2 { stops.iter().map(|s| s.0).collect() } else { Vec::new() }, alpha: round(clear(g)), ..Default::default() };
        match child(g, "path") {
            Some(p) => {
                f.kind = if attr(p, "path") == Some("circle") { "radial" } else { "square" }.into();
                if let Some(to) = child(p, "fillToRect") {
                    (f.cx, f.cy) = (number(to, "l") / 1000.0, number(to, "t") / 1000.0);
                }
            }
            None => {
                f.kind = "linear".into();
                let a = (child(g, "lin").map_or(0.0, |l| number(l, "ang")) / 60_000.0 + 90.0).rem_euclid(360.0);
                // (It begins at the side it comes from.)
                let (dx, dy) = (a.to_radians().sin(), -a.to_radians().cos());
                let edge = |v: f64| if v > 0.01 { 0.0 } else if v < -0.01 { 100.0 } else { 50.0 };
                (f.angle, f.cx, f.cy) = (a, edge(dx), edge(dy));
            }
        }
        return Some((f, String::new()));
    }
    if let Some(p) = child(sp, "pattFill") {
        let name = match attr(p, "prst").unwrap_or("") {
            n if n.ends_with("Horz") || n == "horzStripe" || n == "horz" => "horizontal",
            n if n.ends_with("Vert") || n == "vertStripe" || n == "vert" => "vertical",
            n if n.ends_with("DnDiag") => "down",
            n if n.ends_with("UpDiag") => "up",
            "smGrid" | "lgGrid" | "dotGrid" | "cross" => "cross",
            "openDmnd" | "dotDmnd" | "diagCross" | "trellis" => "diagonal",
            "pct5" | "pct10" => "p10",
            "pct20" | "pct25" | "pct30" => "p25",
            _ => "p50",
        };
        return Some((FillX { pattern: name.into(), ink: color(child(p, "fgClr")), ..Default::default() }, color(child(p, "bgClr"))));
    }
    let b = child(sp, "blipFill")?;
    let src = image_src(ctx, attr(descendant(b, "blip")?, "embed")?)?;
    let look = ImageX::read_drawing(sp);
    Some((FillX { kind: "picture".into(), src, mode: if child(b, "tile").is_some() { "tile" } else { "fit" }.into(), brightness: look.brightness.into(), contrast: look.contrast.into(), tone: look.tone, alpha: look.transparency.into(), ..Default::default() }, String::new()))
}
fn round(v: f64) -> f64 {
    f64::from(round2(v as f32))
}

/// The line beyond its width and colour.
fn line(sp: Node) -> Option<LineX> {
    let ln = child(sp, "ln")?;
    let end = |tag: &str| {
        let Some(e) = child(ln, tag) else { return (String::new(), 0) };
        let name = match attr(e, "type").unwrap_or("none") {
            "none" => return (String::new(), 0),
            "arrow" => "spear",
            "stealth" => "concave",
            "diamond" => "diamond",
            "oval" => "circle",
            _ => "arrow",
        };
        let step = |k: &str| match attr(e, k) {
            Some("sm") => 0,
            Some("lg") => 2,
            _ => 1,
        };
        (name.to_string(), step("len") * 3 + step("w"))
    };
    let kind = match (attr(ln, "cmpd").unwrap_or("sng"), child(ln, "prstDash").and_then(|d| attr(d, "val")).unwrap_or("solid")) {
        ("dbl", _) => "double",
        ("thinThick", _) => "thinThick",
        ("thickThin", _) => "thickThin",
        ("tri", _) => "triple",
        (_, "dash" | "sysDash") => "dash",
        (_, "dot" | "sysDot") => "dot",
        (_, "dashDot" | "lgDashDot" | "sysDashDot") => "dashDot",
        (_, "lgDashDotDot" | "sysDashDotDot") => "dashDotDot",
        (_, "lgDash") => "longDash",
        _ => "",
    };
    let cap = match attr(ln, "cap") {
        Some("flat") => "flat",
        Some("sq") => "square",
        _ => "",
    };
    let ((head, head_size), (tail, tail_size)) = (end("headEnd"), end("tailEnd"));
    let l = LineX { kind: kind.into(), cap: cap.into(), head, tail, head_size, tail_size, alpha: child(ln, "solidFill").map_or(0.0, |f| round(clear(f))), ..Default::default() };
    (l != LineX::default()).then_some(l)
}

/// The data our writer keeps as files of the package.
fn own_files(ctx: &mut Ctx, own: Node, obj: &mut ObjX) {
    let mut file = |name: &str| attr(own, name).and_then(|id| image_src(ctx, id)).unwrap_or_default();
    (obj.file, obj.ole) = (file("file"), file("ole"));
}

/// What a picture keeps beside its picture.
pub(super) fn picture_files(ctx: &mut Ctx, holder: Node, fx: &mut ImageX) {
    if let (Some(own), Some(obj)) = (own_node(holder), fx.obj.as_deref_mut()) {
        own_files(ctx, own, obj);
    }
}

/// A shape from its `<wps:wsp>`; `holder`: what has its name (the drawing, or the shape in a group).
pub(super) fn shape(ctx: &mut Ctx, wsp: Node, holder: Node, size: Option<(f32, f32)>) -> Shape {
    let sp = child(wsp, "spPr");
    let ext = sp.and_then(|s| child(s, "xfrm")).and_then(|x| child(x, "ext"));
    let (width, height) = size.or(ext.map(|e| (round2(pt(e, "cx") as f32), round2(pt(e, "cy") as f32)))).unwrap_or_default();
    let full = (f64::from(width), f64::from(height));
    let mut fx = ImageX::default();
    let mut s = Shape { kind: "rect".into(), width, height, ..Default::default() };
    let own = own_node(holder).filter(|o| attr(*o, "kind").is_some());
    if let Some(sp) = sp {
        fx.read_sp(sp);
        s.fill = color(child(sp, "solidFill"));
        if let Some(ln) = child(sp, "ln").filter(|l| child(*l, "noFill").is_none()) {
            s.stroke = color(child(ln, "solidFill"));
            if s.stroke.is_empty() {
                s.stroke = "#000000".into();
            }
            s.stroke_width = if attr(ln, "w").is_some() { round2(pt(ln, "w") as f32) } else { 0.75 };
        }
        let preset = child(sp, "prstGeom").and_then(|g| attr(g, "prst")).unwrap_or("rect");
        s.kind = match preset {
            "roundRect" => "roundrect",
            "rightArrow" => "arrow",
            "star5" => "star",
            "wedgeRoundRectCallout" | "wedgeRectCallout" => "callout",
            "straightConnector1" => "line",
            other => crate::shapes::kind_of_preset(other).unwrap_or(other),
        }
        .into();
        if child(wsp, "cNvSpPr").is_some_and(|n| attr(n, "txBox") == Some("1")) {
            s.kind = "textbox".into();
        }
        let fill = fill(ctx, sp);
        let drawn = if own.is_some() { None } else { outline(sp, full) };
        if let Some(own) = own {
            fx.read_own(holder);
            let kind = attr(own, "kind").unwrap_or("").to_string();
            if !kind.is_empty() {
                s.kind = kind;
            }
            let obj = fx.more();
            own_files(ctx, own, obj);
            // (What another program has changed since is as that one says.)
            match (&mut obj.fill, fill) {
                (Some(kept), Some((now, _))) => {
                    if kept.kind == "picture" || !now.src.is_empty() {
                        kept.src = now.src;
                    }
                    s.fill = attr(own, "fill").unwrap_or("").to_string();
                }
                (kept, None) if !s.fill.is_empty() && kept.as_ref().is_some_and(|f| !f.kind.is_empty() || !f.pattern.is_empty()) => *kept = None,
                (kept @ None, Some((now, under))) => (*kept, s.fill) = (Some(now), under),
                _ => {}
            }
            if s.fill.is_empty() && obj.fill.is_none() && !crate::drawx::outline(&s.kind, obj.geo.as_ref(), full.0, full.1).ends_with('Z') {
                // (An open line: its colour is only shown when it is closed.)
                s.fill = attr(own, "fill").unwrap_or("").to_string();
            }
            if obj.cast.is_some() {
                (fx.shadow, fx.shadow_dist) = (String::new(), 0.0);
            }
        } else {
            let (look, under) = match fill {
                Some((f, under)) => (Some(f), under),
                None => (None, String::new()),
            };
            if look.is_some() {
                s.fill = under;
            }
            let line = line(sp);
            if drawn.is_some() || look.is_some() || line.is_some() {
                let obj = fx.more();
                (obj.geo, obj.fill, obj.line) = (drawn, look, line);
            }
        }
    }
    if let Some(linked) = child(wsp, "linkedTxbx") {
        s.next = format!("\u{0}chain:{}:{}", attr(linked, "id").unwrap_or("0"), attr(linked, "seq").and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1));
        s.blocks = vec![Block::para("p", "")];
    } else if let Some(id) = child(wsp, "txbx").and_then(|t| attr(t, "id")) {
        s.next = format!("\u{0}chain:{id}:0");
    }
    if let Some(content) = child(wsp, "txbx").and_then(|t| child(t, "txbxContent")) {
        s.blocks = read_blocks(ctx, content);
        if let Some(json) = own.and_then(|o| attr(o, "blocks")).and_then(|id| ctx.rels.get(id).cloned()).and_then(|path| ctx.zip.bytes(&path)) {
            let zip = &mut ctx.zip;
            if let Some(whole) = crate::objkeep::text_back(&json, &s.blocks, &mut |name| zip.bytes(&format!("word/media/{name}")).map(|b| util::data_url(&b, name))) {
                s.blocks = whole;
            }
        }
        s.text = crate::drawx::plain(&s.blocks);
        if s.text.trim().is_empty() && s.blocks.len() == 1 && matches!(&s.blocks[0], Block::Paragraph(p) if p.inlines.is_empty()) {
            s.blocks.clear();
        }
        if own.is_none() && !s.blocks.is_empty() {
            if let Some(b) = child(wsp, "bodyPr") {
                let side = |name: &str, usual: f64| if attr(b, name).is_some() { round(pt(b, name)) } else { usual };
                let obj = fx.more();
                obj.pad = vec![side("tIns", 3.6), side("rIns", 7.2), side("bIns", 3.6), side("lIns", 7.2)];
                obj.valign = match attr(b, "anchor") {
                    Some("ctr") => "middle",
                    Some("b") => "bottom",
                    _ => "",
                }
                .into();
            }
        }
    }
    s.fx = fx;
    s
}

/// A group (`<wpg:wgp>` or one within it) of the size it is shown in.
pub(super) fn group(ctx: &mut Ctx, node: Node, holder: Node, size: Option<(f32, f32)>) -> Shape {
    let xfrm = child(node, "grpSpPr").and_then(|s| child(s, "xfrm"));
    let spot = |name: &str, a: &str, b: &str| xfrm.and_then(|x| child(x, name)).map_or((0.0, 0.0), |n| (pt(n, a), pt(n, b)));
    let (ext, zero, whole) = (spot("ext", "cx", "cy"), spot("chOff", "x", "y"), spot("chExt", "cx", "cy"));
    let (width, height) = size.unwrap_or((round2(ext.0 as f32), round2(ext.1 as f32)));
    let part = |full: f64, own: f64| if own > 0.0 && full > 0.0 { full / own } else { 1.0 };
    let (sx, sy) = (part(width.into(), whole.0) as f32, part(height.into(), whole.1) as f32);
    let mut g = Shape { kind: "group".into(), width, height, ..Default::default() };
    if let Some(sp) = child(node, "grpSpPr") {
        g.fx.read_sp(sp);
    }
    g.fx.read_own(holder);
    if let (Some(own), Some(_)) = (own_node(holder), &g.fx.obj) {
        own_files(ctx, own, g.fx.more());
    }
    for n in node.children().filter(|n| n.is_element()) {
        let at = |n: Node, sp: &str| {
            let o = child(n, sp).and_then(|s| child(s, "xfrm")).and_then(|x| child(x, "off"));
            o.map_or((0.0, 0.0), |o| (round2((pt(o, "x") - zero.0) as f32 * sx), round2((pt(o, "y") - zero.1) as f32 * sy)))
        };
        let sized = |n: Node, sp: &str| {
            let e = child(n, sp).and_then(|s| child(s, "xfrm")).and_then(|x| child(x, "ext"));
            e.map(|e| (round2(pt(e, "cx") as f32 * sx), round2(pt(e, "cy") as f32 * sy)))
        };
        let place = |(x, y): (f32, f32)| Place::new("front", "", x, y, 0.0);
        match n.tag_name().name() {
            "wsp" => {
                let mut s = shape(ctx, n, n, sized(n, "spPr"));
                s.place = place(at(n, "spPr"));
                g.parts.push(Inline::Shape(s));
            }
            "grpSp" => {
                let mut s = group(ctx, n, n, sized(n, "grpSpPr"));
                s.place = place(at(n, "grpSpPr"));
                g.parts.push(Inline::Shape(s));
            }
            "pic" => {
                let Some(src) = descendant(n, "blip").and_then(|b| attr(b, "embed")).and_then(|id| image_src(ctx, id)) else { continue };
                let mut fx = ImageX::read_drawing(n);
                if let Some(original) = fx.read_own(n) {
                    fx.original = image_src(ctx, &original).unwrap_or_default();
                }
                picture_files(ctx, n, &mut fx);
                let (w, h) = sized(n, "spPr").unwrap_or_default();
                let (x, y) = at(n, "spPr");
                let alt = child(n, "nvPicPr").and_then(|p| child(p, "cNvPr")).and_then(|c| attr(c, "descr")).unwrap_or("").to_string();
                let mut i = Image { src, width: w, height: h, alt, fx, ..Default::default() };
                i.set_placement("front", "");
                (i.x, i.y) = (x, y);
                g.parts.push(Inline::Image(i));
            }
            _ => {}
        }
    }
    g
}

/// Has a shape more than a ready outline, one colour and plain words?
pub(super) fn rich(holder: Node) -> bool {
    let Some(wsp) = descendant(holder, "wsp").filter(|w| descendant(*w, "linkedTxbx").is_none() && !child(*w, "txbx").is_some_and(|t| attr(t, "id").is_some())) else { return false };
    let Some(sp) = child(wsp, "spPr") else { return false };
    let named = child(holder, "docPr").and_then(|d| attr(d, "name")).and_then(|n| n.split(' ').next()).map(str::to_lowercase).unwrap_or_default();
    let ready = ["triangle", "hexagon", "diamond", "star", "heart", "cloud"].contains(&named.as_str()) || crate::shapes::PRESETS.iter().any(|(k, _, _)| *k == named);
    let heads = child(sp, "ln").is_some_and(|l| ["headEnd", "tailEnd"].iter().any(|e| child(l, e).is_some_and(|e| attr(e, "type").is_some_and(|t| t != "none"))));
    let held = child(wsp, "txbx").and_then(|t| child(t, "txbxContent")).is_some_and(|c| descendant(c, "tbl").is_some() || descendant(c, "drawing").is_some());
    heads || held || (child(sp, "custGeom").is_some() && !ready) || ["gradFill", "pattFill", "blipFill"].iter().any(|f| child(sp, f).is_some())
}

/// The shape or group of a drawing, when it is ours or more than a ready shape with plain text.
pub(super) fn drawn(ctx: &mut Ctx, holder: Node, size: (f32, f32)) -> Option<Shape> {
    let data = descendant(holder, "graphicData")?;
    let ours = own_node(holder).is_some_and(|o| attr(o, "kind").is_some());
    let mut s = if let Some(g) = child(data, "wgp") {
        group(ctx, g, holder, Some(size))
    } else {
        let wsp = child(data, "wsp")?;
        if !ours && !rich(holder) {
            return None;
        }
        shape(ctx, wsp, holder, Some(size))
    };
    s.fx.read_positions(holder);
    Some(s)
}
