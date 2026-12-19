//! Drawn shapes and groups of a .docx file: each as DrawingML with its own outline, fill, line and
//! text, a group as a group of them. What DrawingML has no words for goes along as our extension.

use super::{esc, Part, Writer};
use crate::drawx::{self, FillX, LineX};
use crate::model::*;
use crate::objx::ImageX;
use crate::util;

const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const URI_SHAPE: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
const URI_GROUP: &str = "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup";

fn emu(pt: f64) -> i64 {
    (pt * 12700.0).round() as i64
}
fn solid(color: &str, alpha: f64) -> String {
    let c = util::ooxml_color(&util::normalize_color(color));
    if alpha > 0.0 { format!(r#"<a:solidFill><a:srgbClr val="{c}"><a:alpha val="{}"/></a:srgbClr></a:solidFill>"#, ((100.0 - alpha.min(100.0)) * 1000.0).round()) } else { format!(r#"<a:solidFill><a:srgbClr val="{c}"/></a:solidFill>"#) }
}

/// An outline (M, L, C, Z with points) of a w × h shape as `<a:custGeom>`.
fn geometry(d: &str, (w, h): (f64, f64)) -> String {
    let mut out = String::new();
    let mut n: Vec<f64> = Vec::new();
    let mut sign = "";
    for token in d.split_whitespace() {
        let Ok(v) = token.parse::<f64>() else {
            if token == "Z" {
                out.push_str("<a:close/>");
            }
            sign = token;
            n.clear();
            continue;
        };
        n.push(v);
        let tag = match (sign, n.len()) {
            ("M", 2) => "moveTo",
            ("L", 2) => "lnTo",
            ("C", 6) => "cubicBezTo",
            _ => continue,
        };
        let points: String = n.chunks(2).map(|p| format!(r#"<a:pt x="{}" y="{}"/>"#, emu(p[0]), emu(p[1]))).collect();
        out.push_str(&format!("<a:{tag}>{points}</a:{tag}>"));
        if sign == "M" {
            sign = "L";
        }
        n.clear();
    }
    // (An open line is not filled.)
    let fill = if d.contains('Z') { "" } else { r#" fill="none""# };
    format!(
        r#"<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="{}" h="{}"{fill}>{out}</a:path></a:pathLst></a:custGeom>"#,
        emu(w).max(1),
        emu(h).max(1)
    )
}

fn line_xml(line: &LineX, color: &str, width: f64) -> String {
    if width <= 0.0 || line.kind == "none" {
        return "<a:ln><a:noFill/></a:ln>".into();
    }
    let cap = match line.cap.as_str() {
        "flat" => r#" cap="flat""#,
        "square" => r#" cap="sq""#,
        _ => "",
    };
    let compound = match line.kind.as_str() {
        "double" => r#" cmpd="dbl""#,
        "thinThick" => r#" cmpd="thinThick""#,
        "thickThin" => r#" cmpd="thickThin""#,
        "triple" => r#" cmpd="tri""#,
        _ => "",
    };
    let dash = match line.kind.as_str() {
        "dash" => r#"<a:prstDash val="dash"/>"#,
        "dot" | "circle" => r#"<a:prstDash val="sysDot"/>"#,
        "dashDot" => r#"<a:prstDash val="dashDot"/>"#,
        "dashDotDot" => r#"<a:prstDash val="lgDashDotDot"/>"#,
        "longDash" => r#"<a:prstDash val="lgDash"/>"#,
        _ => "",
    };
    let end = |tag: &str, name: &str, size: u32| {
        let kind = match name.trim_start_matches('-') {
            "" => return String::new(),
            "spear" => "arrow",
            "concave" => "stealth",
            "diamond" | "box" => "diamond",
            "circle" => "oval",
            _ => "triangle",
        };
        let step = |v: u32| ["sm", "med", "lg"][v.min(2) as usize];
        format!(r#"<a:{tag} type="{kind}" w="{}" len="{}"/>"#, step(size % 3), step(size / 3))
    };
    format!(
        r#"<a:ln w="{}"{cap}{compound}>{}{dash}{}{}</a:ln>"#,
        emu(width),
        solid(if color.is_empty() { "#000000" } else { color }, line.alpha),
        end("headEnd", &line.head, line.head_size),
        end("tailEnd", &line.tail, line.tail_size)
    )
}

impl Writer<'_> {
    /// A fill as DrawingML says it (a picture's blip is a relation of the part).
    fn fill_xml(&mut self, part: &mut Part, fill: &FillX, color: &str) -> String {
        if fill.colors.len() >= 2 {
            let stops = |list: Vec<(f64, String)>| {
                let each: String = list
                    .iter()
                    .map(|(at, c)| {
                        let c = util::ooxml_color(&util::normalize_color(c));
                        let clear = if fill.alpha > 0.0 { format!(r#"<a:alpha val="{}"/>"#, ((100.0 - fill.alpha) * 1000.0).round()) } else { String::new() };
                        format!(r#"<a:gs pos="{}"><a:srgbClr val="{c}">{clear}</a:srgbClr></a:gs>"#, (at.clamp(0.0, 1.0) * 100_000.0).round())
                    })
                    .collect();
                format!("<a:gsLst>{each}</a:gsLst>")
            };
            return if matches!(fill.kind.as_str(), "radial" | "square" | "conical") {
                let path = if fill.kind == "square" { "rect" } else { "circle" };
                let (x, y) = ((fill.cx.clamp(0.0, 100.0) * 1000.0).round(), (fill.cy.clamp(0.0, 100.0) * 1000.0).round());
                format!(r#"<a:gradFill rotWithShape="1">{}<a:path path="{path}"><a:fillToRect l="{x}" t="{y}" r="{}" b="{}"/></a:path></a:gradFill>"#, stops(fill.stop_list()), 100_000.0 - x, 100_000.0 - y)
            } else {
                // (Ours goes up from the bottom at 0°, DrawingML's goes from the left.)
                format!(r#"<a:gradFill rotWithShape="1">{}<a:lin ang="{}" scaled="0"/></a:gradFill>"#, stops(fill.line_stops()), ((fill.angle - 90.0).rem_euclid(360.0) * 60_000.0).round())
            };
        }
        if let Some(name) = self.media_name(&fill.src) {
            let id = part.rel("image", &format!("media/{name}"), false);
            let look = ImageX { brightness: fill.brightness as f32, contrast: fill.contrast as f32, tone: fill.tone.clone(), transparency: fill.alpha as f32, ..Default::default() }.blip_effects();
            let lies = if fill.mode.starts_with("tile") { r#"<a:tile tx="0" ty="0" sx="100000" sy="100000" flip="none" algn="tl"/>"# } else { "<a:stretch><a:fillRect/></a:stretch>" };
            return format!(r#"<a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="{id}">{look}</a:blip>{lies}</a:blipFill>"#);
        }
        if crate::objx::PATTERNS.iter().any(|(n, ..)| *n == fill.pattern) {
            let name = match fill.pattern.as_str() {
                "horizontal" => "narHorz",
                "vertical" => "narVert",
                "down" => "wdDnDiag",
                "up" => "wdUpDiag",
                "cross" => "smGrid",
                "diagonal" => "openDmnd",
                "p10" => "pct10",
                "p25" => "pct25",
                _ => "pct50",
            };
            let one = |c: &str, usual: &str| util::ooxml_color(&util::normalize_color(if c.is_empty() { usual } else { c }));
            return format!(r#"<a:pattFill prst="{name}"><a:fgClr><a:srgbClr val="{}"/></a:fgClr><a:bgClr><a:srgbClr val="{}"/></a:bgClr></a:pattFill>"#, one(&fill.ink, "#808080"), one(color, "#ffffff"));
        }
        if color.is_empty() { "<a:noFill/>".into() } else { solid(color, fill.alpha) }
    }

    /// What our own programs read back of an object (`more`: further attributes).
    pub(super) fn own(&mut self, part: &mut Part, fx: &ImageX, original: &str, more: &str) -> String {
        let mut kept = fx.clone();
        let mut more = more.to_string();
        if let Some(obj) = kept.obj.as_deref_mut() {
            // (Files are parts of the package, not letters of an attribute.)
            for (name, data) in [("file", &mut obj.file), ("ole", &mut obj.ole)] {
                if let Some(file) = self.media_name(&std::mem::take(data)) {
                    more.push_str(&format!(r#" r:{name}="{}""#, part.rel("image", &format!("media/{file}"), false)));
                }
            }
            if let Some(f) = &mut obj.fill {
                f.src.clear();
            }
        }
        kept.own_xml(original, &more)
    }

    /// One shape (`at`: where in its group, pt; None: alone in its drawing).
    fn drawn_shape(&mut self, part: &mut Part, shape: &Shape, at: Option<(f32, f32)>) -> String {
        let obj = shape.fx.obj.as_deref().cloned().unwrap_or_default();
        let (w, h) = (f64::from(shape.width.max(0.0)), f64::from(shape.height.max(0.0)));
        let kind = obj.geo.as_ref().map_or(shape.kind.as_str(), |g| g.kind.as_str());
        let plain = obj.geo.as_ref().is_none_or(|g| g.d.is_empty());
        let round = obj.geo.as_ref().map_or(0, |g| g.round);
        let form = match kind {
            "ellipse" if plain => r#"<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>"#.to_string(),
            "rect" | "textbox" if plain && round > 0 => format!(r#"<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val {}"/></a:avLst></a:prstGeom>"#, round.min(50) * 1000),
            "rect" | "textbox" if plain => r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#.to_string(),
            _ => geometry(&drawx::outline(&shape.kind, obj.geo.as_ref(), w, h), (w, h)),
        };
        let open = !drawx::outline(&shape.kind, obj.geo.as_ref(), w, h).ends_with('Z');
        let fill = if open && obj.fill.is_none() { "<a:noFill/>".to_string() } else { self.fill_xml(part, &obj.fill.clone().unwrap_or_default(), &shape.fill) };
        let line = line_xml(&obj.line.clone().unwrap_or_default(), &shape.stroke, if shape.stroke.is_empty() { 0.0 } else { f64::from(shape.stroke_width) });
        let mut fx = shape.fx.clone();
        if let (true, Some(c)) = (fx.shadow.is_empty(), &obj.cast) {
            (fx.shadow, fx.shadow_dist) = (if c.color.is_empty() { "#b2b2b2".into() } else { c.color.clone() }, (c.dx.abs().max(c.dy.abs()) as f32).max(0.5));
        }
        let (x, y) = at.unwrap_or_default();
        let id = self.drawing_id;
        self.drawing_id += 1;
        let name = if at.is_some() { format!(r#"<wps:cNvPr id="{id}" name="Shape {id}">{}</wps:cNvPr>"#, self.shape_own(part, shape)) } else { String::new() };
        // The text with its looks. (A shape may not stand in a shape's text: its words do.)
        let mut text = String::new();
        let blocks = if shape.blocks.is_empty() { shape.text.lines().map(|l| Block::Paragraph(Paragraph { align: "center".into(), ..Paragraph::text("p", l) })).collect() } else { shape.blocks.clone() };
        // (Its paragraphs are not counted among the text's.)
        let (index, open) = (self.paragraph_index, self.open_comment.take());
        self.blocks(&mut text, part, &without_shapes(&blocks));
        (self.paragraph_index, self.open_comment) = (index, open);
        if !text.ends_with("</w:p>") {
            text.push_str("<w:p/>");
        }
        // (A linked box: the first of its chain has all of the text.)
        let link = if shape.name.is_empty() { None } else { self.box_links.get(&shape.name).map(|l| (l.0, l.1)) };
        let words = if let Some((chain, 0)) = link {
            format!(r#"<wps:txbx id="{chain}"><w:txbxContent>{text}</w:txbxContent></wps:txbx>"#)
        } else if let Some((chain, seq)) = link {
            format!(r#"<wps:linkedTxbx id="{chain}" seq="{seq}"/>"#)
        } else if blocks.is_empty() { String::new() } else { format!("<wps:txbx><w:txbxContent>{text}</w:txbxContent></wps:txbx>") };
        let pad = |i: usize, usual: f64| emu(obj.pad.get(i).copied().unwrap_or(usual));
        let anchor = match obj.valign.as_str() {
            "middle" => "ctr",
            "bottom" => "b",
            _ if shape.blocks.is_empty() => "ctr",
            _ => "t",
        };
        let vert = match obj.direction.as_str() {
            "vertical" => r#" vert="eaVert""#,
            "down" => r#" vert="vert""#,
            _ => "",
        };
        format!(
            r#"<wps:wsp>{name}<wps:cNvSpPr{}/><wps:spPr><a:xfrm{}><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm>{form}{fill}{line}{}</wps:spPr>{words}<wps:bodyPr{vert} wrap="square" lIns="{}" tIns="{}" rIns="{}" bIns="{}" anchor="{anchor}"><a:noAutofit/></wps:bodyPr></wps:wsp>"#,
            if shape.kind == "textbox" { r#" txBox="1""# } else { "" },
            shape.fx.xfrm(),
            emu(x.into()),
            emu(y.into()),
            emu(w),
            emu(h),
            fx.effects_xml(),
            pad(3, 0.0),
            pad(0, 0.0),
            pad(1, 0.0),
            pad(2, 0.0)
        )
    }

    fn shape_own(&mut self, part: &mut Part, shape: &Shape) -> String {
        let place = &shape.place;
        let mut more = format!(r#" kind="{}" fill="{}"{}"#, esc(&shape.kind), esc(&shape.fill), aside(&place.align, (place.x, place.y), &shape.fx));
        // (The objects in its text: a shape there may not hold any.)
        if let Some(json) = crate::objkeep::text(&shape.blocks, &mut |url| self.media_name(url)) {
            if let Some(file) = self.media_name(&util::data_url(json.as_bytes(), "text.json")) {
                more.push_str(&format!(r#" r:blocks="{}""#, part.rel("image", &format!("media/{file}"), false)));
            }
        }
        self.own(part, &shape.fx, "", &more)
    }

    /// A group's parts (`tag`: wgp for the outer one, grpSp within it).
    fn group(&mut self, part: &mut Part, g: &Shape, tag: &str, (x, y): (f32, f32)) -> String {
        let mut inside = String::new();
        for one in &g.parts {
            match one {
                Inline::Image(i) => {
                    if let Some(pic) = self.grouped_picture(part, i) {
                        inside.push_str(&pic);
                    }
                }
                Inline::Shape(s) if s.kind == "group" => inside.push_str(&self.group(part, s, "grpSp", (s.place.x, s.place.y))),
                Inline::Shape(s) => inside.push_str(&self.drawn_shape(part, s, Some((s.place.x, s.place.y)))),
                _ => {}
            }
        }
        let (w, h) = (emu(g.width.into()).max(1), emu(g.height.into()).max(1));
        let name = if tag == "grpSp" {
            let id = self.drawing_id;
            self.drawing_id += 1;
            format!(r#"<wpg:cNvPr id="{id}" name="Group {id}">{}</wpg:cNvPr>"#, self.shape_own(part, g))
        } else {
            String::new()
        };
        format!(
            r#"<wpg:{tag}>{name}<wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm{}><a:off x="{}" y="{}"/><a:ext cx="{w}" cy="{h}"/><a:chOff x="0" y="0"/><a:chExt cx="{w}" cy="{h}"/></a:xfrm></wpg:grpSpPr>{inside}</wpg:{tag}>"#,
            g.fx.xfrm(),
            emu(x.into()),
            emu(y.into())
        )
    }

    /// A picture in a group.
    fn grouped_picture(&mut self, part: &mut Part, image: &Image) -> Option<String> {
        let name = self.media_name(&image.src)?;
        let blip = format!(r#"<a:blip r:embed="{}">{}</a:blip>"#, part.rel("image", &format!("media/{name}"), false), image.fx.blip_effects());
        let original = self.media_name(&image.fx.original).map(|name| part.rel("image", &format!("media/{name}"), false)).unwrap_or_default();
        let own = self.own(part, &image.fx, &original, "");
        let id = self.drawing_id;
        self.drawing_id += 1;
        Some(super::pic_xml(id, &blip, image, (emu(image.x.into()), emu(image.y.into())), &own))
    }

    /// A drawn shape or group, placed as it is.
    pub(super) fn drawn(&mut self, part: &mut Part, shape: &Shape) -> String {
        let id = self.drawing_id;
        self.drawing_id += 1;
        let own = self.shape_own(part, shape);
        let (uri, inside) = if shape.kind == "group" { (URI_GROUP, self.group(part, shape, "wgp", (0.0, 0.0))) } else { (URI_SHAPE, self.drawn_shape(part, shape, None)) };
        let doc_pr = format!(r#"<wp:docPr id="{id}" name="{} {id}">{own}</wp:docPr><wp:cNvGraphicFramePr/>"#, if shape.kind == "group" { "Group" } else { "Shape" });
        let graphic = format!(r#"<a:graphic xmlns:a="{A}"><a:graphicData uri="{uri}">{inside}</a:graphicData></a:graphic>"#);
        super::placed_drawing(id, emu(f64::from(shape.width)).max(1), emu(f64::from(shape.height)).max(1), &doc_pr, &graphic, &shape.place, &shape.fx)
    }
}

/// The side and place in the text of an object that stands by the page (the drawing says that one).
pub(super) fn aside(align: &str, (x, y): (f32, f32), fx: &ImageX) -> String {
    let by_page = crate::officeart::placed_by_page(fx);
    let by_text = fx.obj.as_ref().is_some_and(|o| !o.at.is_empty());
    if by_text || (by_page && !(align.is_empty() && x == 0.0 && y == 0.0)) { format!(r#" at="{x} {y} {align}""#) } else { String::new() }
}

/// Objects grouped by name, as group objects.
pub(super) fn grouped(list: &[Inline]) -> Option<Vec<Inline>> {
    super::super::hwp_object::joined(list)
}

/// The pictures and words of a group's parts, in line.
fn pictures(parts: &[Inline], out: &mut Vec<Inline>) {
    for one in parts {
        match one {
            Inline::Image(i) => {
                let mut i = Image { graphic: None, ..i.clone() };
                i.set_placement("inline", "");
                (i.x, i.y, i.dist) = (0.0, 0.0, 0.0);
                out.push(Inline::Image(i));
            }
            Inline::Shape(s) if !s.parts.is_empty() => pictures(&s.parts, out),
            Inline::Shape(s) => {
                let words = if s.blocks.is_empty() { s.text.clone() } else { drawx::plain(&s.blocks) };
                if !words.trim().is_empty() {
                    out.push(Inline::text(&words));
                }
            }
            _ => {}
        }
    }
}

/// The blocks of a shape's text: what is drawn in them leaves only its words.
pub fn without_shapes(blocks: &[Block]) -> Vec<Block> {
    let inlines = |list: &[Inline]| -> Vec<Inline> {
        let mut out = Vec::new();
        for i in list {
            match i {
                // (A group: its pictures one after the other.)
                Inline::Shape(s) => {
                    if !s.parts.is_empty() {
                        pictures(&s.parts, &mut out);
                    }
                    let words = if s.parts.is_empty() && s.blocks.is_empty() { s.text.clone() } else { drawx::plain(&s.blocks) };
                    if !words.is_empty() {
                        out.push(Inline::text(&words));
                    }
                }
                Inline::Image(i) if i.graphic.is_some() => out.push(Inline::Image(Image { graphic: None, ..i.clone() })),
                other => out.push(other.clone()),
            }
        }
        out
    };
    blocks
        .iter()
        .map(|b| match b {
            Block::Paragraph(p) => Block::Paragraph(Paragraph { inlines: inlines(&p.inlines), ..p.clone() }),
            Block::Table(t) => {
                let mut t = t.clone();
                for cell in t.rows.iter_mut().flat_map(|r| &mut r.cells) {
                    cell.blocks = without_shapes(&cell.blocks);
                }
                Block::Table(t)
            }
            other => other.clone(),
        })
        .collect()
}

/// A frame made to hold an object and its caption: a picture's stays a box of its own; another
/// object's goes back to the object and the caption's paragraphs beside it (None: there are none).
pub fn unframed(blocks: &[Block]) -> Option<Vec<Block>> {
    let held = |i: &Inline| matches!(i, Inline::Shape(s) if s.fx.obj.as_ref().is_some_and(|o| o.frame) && s.blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Shape(_))))));
    if !blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(held)) || matches!(b, Block::Table(_))) {
        return None;
    }
    let mut out = Vec::new();
    let mut changed = false;
    for b in blocks {
        match b {
            Block::Paragraph(p) if p.inlines.iter().any(held) => {
                changed = true;
                let mut p = p.clone();
                let (mut above, mut below) = (Vec::new(), Vec::new());
                for one in &mut p.inlines {
                    let Inline::Shape(s) = &*one else { continue };
                    if let Some((mut inner, words)) = Some(one.clone()).filter(|i| held(i)).and_then(|_| super::super::hwp_object::unwrap(s)) {
                        if let Inline::Shape(i) = &mut inner {
                            i.fx.more().framed = crate::objkeep::frame(s);
                        }
                        let top = matches!(&inner, Inline::Shape(s) if s.fx.obj.as_ref().and_then(|o| o.cap.as_ref()).is_some_and(|c| c.side == "top"));
                        if top { above.extend(words) } else { below.extend(words) }
                        *one = inner;
                    }
                }
                out.extend(above);
                out.push(Block::Paragraph(p));
                out.extend(below);
            }
            Block::Table(t) => {
                let mut t = t.clone();
                for cell in t.rows.iter_mut().flat_map(|r| &mut r.cells) {
                    if let Some(new) = unframed(&cell.blocks) {
                        cell.blocks = new;
                        changed = true;
                    }
                }
                out.push(Block::Table(t));
            }
            other => out.push(other.clone()),
        }
    }
    changed.then_some(out)
}
