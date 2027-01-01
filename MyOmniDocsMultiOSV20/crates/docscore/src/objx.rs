//! Pictures, shapes and tables beyond their plain form: cropping, turning, brightness, outlines and
//! shadows; cell margins, diagonal lines and the direction of a cell's text. In the editor's markup each
//! is kept whole as JSON in a data attribute, and the CSS beside it shows it.

use crate::cellborders;
use crate::fmtx::{border_of, border_xml, no, zero};
use crate::util::{self, attr, child, child_val, descendant, html_escape, on_off, round2, Node};
use serde::{Deserialize, Serialize};

// ───────────────────────── pictures and shapes

/// A picture made lighter and flatter at once (a watermark): its darkest parts become light, its light
/// ones stay white. None where it is not both. (The same in the page: drawnlook.js washed.)
pub fn washed(brightness: f32, contrast: f32, tone: &str) -> Option<String> {
    if !(brightness > 0.0 && contrast < 0.0) {
        return None;
    }
    let steep = 1.0 + contrast / 100.0;
    let all = steep + 2.0 * ((1.0 - steep) / 2.0 + 0.745 * brightness / 100.0);
    Some(format!("{}contrast({}) brightness({})", if tone == "gray" { "grayscale(1) " } else { "" }, round2(steep / all), round2(all)))
}

/// How a picture is shown (what is not set is as the picture is).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageX {
    /// Hidden (the selection pane's eye): kept in the document, not shown or printed.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// Cut away at the top, right, bottom and left, % of the picture.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub crop: Vec<f32>,
    /// Turned clockwise (degrees).
    #[serde(skip_serializing_if = "zero")]
    pub rotate: f32,
    #[serde(skip_serializing_if = "no")]
    pub flip_h: bool,
    #[serde(skip_serializing_if = "no")]
    pub flip_v: bool,
    /// Its height does not go with its width when one is dragged or typed.
    #[serde(skip_serializing_if = "no")]
    pub unlocked: bool,
    /// −100 … 100 (0: as it is).
    #[serde(skip_serializing_if = "zero")]
    pub brightness: f32,
    #[serde(skip_serializing_if = "zero")]
    pub contrast: f32,
    /// How much shows through (0: nothing … 100: all).
    #[serde(skip_serializing_if = "zero")]
    pub transparency: f32,
    /// "" (as it is), gray, sepia, black (black and white).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tone: String,
    /// An outline ("1pt solid #000000").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub border: String,
    /// A shadow's colour ("": none), and how far it falls (pt).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub shadow: String,
    #[serde(skip_serializing_if = "zero")]
    pub shadow_dist: f32,
    /// The outline's form: "" (straight corners), round, oval, or a shape it is cut to (a kind of
    /// shapes.rs OUTLINES: star, heart, triangle …).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub form: String,
    /// How round the corners of a round one are (pt; 0: a tenth of its sides).
    #[serde(skip_serializing_if = "zero")]
    pub radius: f32,
    /// −100 (no colour) … 100.
    #[serde(skip_serializing_if = "zero")]
    pub saturation: f32,
    /// A glow's colour ("": none), and how far it goes (pt).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub glow: String,
    #[serde(skip_serializing_if = "zero")]
    pub glow_size: f32,
    /// A reflection under it: how much of its height (%).
    #[serde(skip_serializing_if = "zero")]
    pub reflection: f32,
    /// The colour taken out (shown through), and how near to it counts (%).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub key: String,
    #[serde(skip_serializing_if = "zero")]
    pub key_near: f32,
    /// An artistic effect drawn into the picture (pencilSketch, lineDrawing, blur …; `original` keeps the
    /// picture without it), and how strong (1‥100; 0: the usual).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub effect: String,
    #[serde(skip_serializing_if = "zero")]
    pub effect_amount: f32,
    /// The background taken out of the picture (`original` keeps it): how it was found
    /// ({ near, soft, holes, marks }, as the editor's remove-background tool takes them).
    #[serde(skip_serializing_if = "serde_json::Value::is_null")]
    pub cutout: serde_json::Value,
    /// The picture as it was before a colour, its background or an effect was taken out or drawn in (a
    /// data address; "": the picture itself).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub original: String,
    /// What a picture behind or in front of the text is placed by: "" (the column and its paragraph),
    /// margin or page; across and down. With it the place itself (pt), or left / center / right and
    /// top / middle / bottom.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rel_h: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rel_v: String,
    #[serde(skip_serializing_if = "zero")]
    pub rel_x: f32,
    #[serde(skip_serializing_if = "zero")]
    pub rel_y: f32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub align_h: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub align_v: String,
    /// The group it is in (objects of one group move and are chosen together).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub group: String,
    /// Its place in the order of the objects (higher: nearer to the reader).
    #[serde(skip_serializing_if = "no_order")]
    pub order: i32,
    /// Its margins, lines, fills, geometry, caption and the data a format keeps with it (drawx.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub obj: Option<Box<crate::drawx::ObjX>>,
}

/// The kinds a picture can be cut to that the DrawingML presets name otherwise than shapes.rs PRESETS.
const FORM_PRESETS: [(&str, &str); 8] = [
    ("triangle", "triangle"),
    ("diamond", "diamond"),
    ("arrow", "rightArrow"),
    ("star", "star5"),
    ("callout", "wedgeRoundRectCallout"),
    ("hexagon", "hexagon"),
    ("heart", "heart"),
    ("cloud", "cloud"),
];

/// The DrawingML preset of a picture cut to the shape `form` (None: not a shape of ours).
pub fn form_preset(form: &str) -> Option<&'static str> {
    crate::shapes::outline(form)?;
    FORM_PRESETS.iter().find(|(k, _)| *k == form).map(|(_, p)| *p).or_else(|| crate::shapes::PRESETS.iter().find(|(k, _, _)| *k == form).map(|(_, _, p)| *p))
}

/// The shape a picture is cut to from its DrawingML preset (None: none of ours).
pub fn preset_form(prst: &str) -> Option<&'static str> {
    FORM_PRESETS.iter().find(|(_, p)| *p == prst).map(|(k, _)| *k).or_else(|| crate::shapes::PRESETS.iter().find(|(_, _, p)| *p == prst).map(|(k, _, _)| *k)).filter(|k| crate::shapes::outline(k).is_some())
}

/// The mask that cuts a picture to an outline (21600 × 21600, stretched over the picture). The editor
/// writes the same (src/editor/picturelook.js formMask).
pub fn form_mask(path: &str) -> String {
    let svg = format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21600 21600' preserveAspectRatio='none'><path d='{path}'/></svg>");
    format!("url('data:image/svg+xml,{}')", svg.replace('<', "%3C").replace('>', "%3E").replace('\'', "%27").replace(' ', "%20"))
}

/// Our extension of a drawing's properties in a .docx file.
const OWN_URI: &str = "{6A1B8C52-2F0E-4D6B-9A35-0B5C1E7D4F21}";

fn no_order(v: &i32) -> bool {
    *v == 0
}

/// Our extension of a drawing (its name's properties hold it).
pub fn own_node<'a, 'b>(holder: Node<'a, 'b>) -> Option<Node<'a, 'b>> {
    let name = holder.children().find(|n| matches!(n.tag_name().name(), "docPr" | "cNvPr")).or_else(|| child(holder, "nvPicPr").and_then(|n| child(n, "cNvPr")))?;
    descendant(name, "object").filter(|o| o.tag_name().namespace() == Some(crate::graphics::NS_OMD))
}

impl ImageX {
    pub fn is_empty(&self) -> bool {
        *self == ImageX::default()
    }

    /// What it has beyond its plain look.
    pub fn more(&mut self) -> &mut crate::drawx::ObjX {
        self.obj.get_or_insert_with(Default::default)
    }

    /// Cut away at the top, right, bottom, left, as fractions (None: nothing).
    pub fn cut(&self) -> Option<[f32; 4]> {
        let c: Vec<f32> = self.crop.iter().map(|v| (v / 100.0).clamp(0.0, 0.95)).collect();
        (c.len() == 4 && c.iter().any(|v| *v > 0.0005) && c[0] + c[2] < 0.99 && c[1] + c[3] < 0.99).then(|| [c[0], c[1], c[2], c[3]])
    }

    /// How much wider and higher than itself (on each side, pt) the room of a turned picture is.
    fn room(&self, (w, h): (f32, f32)) -> (f32, f32) {
        let (sin, cos) = self.rotate.to_radians().sin_cos();
        (round2((w * cos.abs() + h * sin.abs() - w) / 2.0), round2((w * sin.abs() + h * cos.abs() - h) / 2.0))
    }

    /// The CSS that shows it, beside that of its place (`wrap`, `align`, `dist`); `size` (pt) tells the
    /// room a turned picture takes.
    pub fn css(&self, size: (f32, f32), wrap: &str, align: &str, dist: f32) -> String {
        let mut out = String::new();
        if let Some([t, r, b, l]) = self.cut() {
            let p = |v: f32| round2(v * 100.0);
            out.push_str(&format!("object-view-box:inset({}% {}% {}% {}%);", p(t), p(r), p(b), p(l)));
        }
        if self.rotate != 0.0 {
            out.push_str(&format!("rotate:{}deg;", round2(self.rotate)));
            let (x, y) = self.room(size);
            let (dx, dy) = (round2(x + dist.max(0.0)), round2(y + dist.max(0.0)));
            match (wrap, align) {
                _ if size.0 <= 0.0 || size.1 <= 0.0 => {}
                ("behind" | "front", _) => {}
                ("square", "right") => out.push_str(&format!("margin:{y}pt {x}pt {dy}pt {dx}pt;")),
                ("square", _) => out.push_str(&format!("margin:{y}pt {dx}pt {dy}pt {x}pt;")),
                ("topBottom", "center") => out.push_str(&format!("margin:{dy}pt auto;")),
                ("topBottom", "right") => out.push_str(&format!("margin:{dy}pt {x}pt {dy}pt auto;")),
                ("topBottom", _) => out.push_str(&format!("margin:{dy}pt auto {dy}pt {x}pt;")),
                _ => out.push_str(&format!("margin:{y}pt {x}pt;")),
            }
        }
        if let Some(obj) = &self.obj {
            let room = if self.rotate != 0.0 && size.0 > 0.0 && size.1 > 0.0 { self.room(size) } else { (0.0, 0.0) };
            out.push_str(&obj.css(size.0.into(), (room.0.into(), room.1.into()), wrap, align, dist.into()));
        }
        if self.flip_h || self.flip_v {
            out.push_str(&format!("scale:{} {};", if self.flip_h { -1 } else { 1 }, if self.flip_v { -1 } else { 1 }));
        }
        let mut filter = String::new();
        let wash = washed(self.brightness, self.contrast, &self.tone);
        if let Some(wash) = &wash {
            filter.push_str(&format!("{wash} "));
        } else if self.brightness != 0.0 {
            filter.push_str(&format!("brightness({}) ", round2(1.0 + self.brightness / 100.0)));
        }
        if wash.is_none() && self.contrast != 0.0 {
            filter.push_str(&format!("contrast({}) ", round2(1.0 + self.contrast / 100.0)));
        }
        if self.saturation != 0.0 {
            filter.push_str(&format!("saturate({}) ", round2(1.0 + self.saturation / 100.0)));
        }
        filter.push_str(match self.tone.as_str() {
            "gray" if wash.is_none() => "grayscale(1) ",
            "sepia" => "sepia(1) ",
            "black" => "grayscale(1) contrast(100) ",
            _ => "",
        });
        if !self.shadow.is_empty() {
            let d = round2(if self.shadow_dist > 0.0 { self.shadow_dist } else { 3.0 });
            filter.push_str(&format!("drop-shadow({d}pt {d}pt {d}pt {}) ", util::normalize_color(&self.shadow)));
        }
        if !self.glow.is_empty() {
            let d = round2(if self.glow_size > 0.0 { self.glow_size } else { 6.0 });
            let c = util::normalize_color(&self.glow);
            filter.push_str(&format!("drop-shadow(0pt 0pt {d}pt {c}) drop-shadow(0pt 0pt {}pt {c}) ", round2(d / 2.0)));
        }
        if !filter.is_empty() {
            out.push_str(&format!("filter:{};", filter.trim_end()));
        }
        if self.reflection > 0.0 {
            out.push_str(&format!("-webkit-box-reflect:below 1pt linear-gradient(transparent {}%, rgba(0, 0, 0, 0.45));", round2(100.0 - self.reflection.min(100.0))));
        }
        if self.order != 0 {
            // (Files count all objects in one order: one behind the text stays under it, whatever its number.)
            out.push_str(&format!("z-index:{};", if wrap == "behind" && self.order > 0 { self.order - 100_000 } else { self.order }));
        }
        if self.transparency > 0.0 {
            out.push_str(&format!("opacity:{};", round2(1.0 - self.transparency.min(100.0) / 100.0)));
        }
        if let Some((w, style, color)) = cellborders::parts(&self.border) {
            out.push_str(&format!("border:{}pt {style} {color};box-sizing:border-box;", round2(w)));
        }
        match self.form.as_str() {
            "round" if self.radius > 0.0 => out.push_str(&format!("border-radius:{}pt;", round2(self.radius))),
            "round" => out.push_str("border-radius:10%;"),
            "oval" => out.push_str("border-radius:50%;"),
            form => {
                if let Some(path) = crate::shapes::outline(form) {
                    out.push_str(&format!("mask-image:{};mask-size:100% 100%;mask-repeat:no-repeat;", form_mask(path)));
                }
            }
        }
        out
    }

    /// The whole as an attribute of the editor's markup.
    pub fn data(&self) -> String {
        if self.is_empty() { String::new() } else { format!(" data-ix=\"{}\"", html_escape(&serde_json::to_string(self).unwrap_or_default())) }
    }

    pub fn read(data: Option<&str>) -> ImageX {
        data.and_then(|d| serde_json::from_str(d).ok()).unwrap_or_default()
    }

    // ── DrawingML

    /// What stands inside `<a:blip>`.
    pub fn blip_effects(&self) -> String {
        let mut out = String::new();
        if self.transparency > 0.0 {
            out.push_str(&format!(r#"<a:alphaModFix amt="{}"/>"#, ((100.0 - self.transparency.min(100.0)) * 1000.0).round()));
        }
        match self.tone.as_str() {
            "black" => out.push_str(r#"<a:biLevel thresh="50000"/>"#),
            "gray" => out.push_str("<a:grayscl/>"),
            "sepia" => out.push_str(r#"<a:duotone><a:srgbClr val="3B2410"/><a:srgbClr val="FFF4E0"/></a:duotone>"#),
            _ => {}
        }
        if self.brightness != 0.0 || self.contrast != 0.0 {
            out.push_str(&format!(r#"<a:lum bright="{}" contrast="{}"/>"#, (self.brightness * 1000.0).round(), (self.contrast * 1000.0).round()));
        }
        if self.saturation != 0.0 {
            out.push_str(&format!(r#"<a:hsl hue="0" sat="{}" lum="0"/>"#, (self.saturation * 1000.0).round()));
        }
        out
    }

    pub fn src_rect(&self) -> String {
        self.cut().map(|[t, r, b, l]| format!(r#"<a:srcRect l="{}" t="{}" r="{}" b="{}"/>"#, (l * 1e5).round(), (t * 1e5).round(), (r * 1e5).round(), (b * 1e5).round())).unwrap_or_default()
    }

    /// The attributes of `<a:xfrm>`.
    pub fn xfrm(&self) -> String {
        let mut out = String::new();
        if self.rotate != 0.0 {
            out.push_str(&format!(r#" rot="{}""#, (self.rotate.rem_euclid(360.0) * 60000.0).round()));
        }
        if self.flip_h {
            out.push_str(r#" flipH="1""#);
        }
        if self.flip_v {
            out.push_str(r#" flipV="1""#);
        }
        out
    }

    /// `<a:prstGeom>` of a picture of this size (pt).
    pub fn geometry(&self, (w, h): (f32, f32)) -> String {
        match self.form.as_str() {
            "round" => {
                let part = if self.radius > 0.0 { (self.radius / w.min(h).max(1.0)).min(0.5) } else { 0.1 };
                format!(r#"<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val {}"/></a:avLst></a:prstGeom>"#, (part * 100_000.0).round())
            }
            "oval" => r#"<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>"#.into(),
            form => format!(r#"<a:prstGeom prst="{}"><a:avLst/></a:prstGeom>"#, form_preset(form).unwrap_or("rect")),
        }
    }

    /// `<wp:positionH>` and `<wp:positionV>` of one placed by the page or its margins (None: by the text).
    pub fn positions(&self) -> Option<(String, String)> {
        if self.rel_h.is_empty() && self.rel_v.is_empty() {
            return None;
        }
        let at = |name: &str, by: &str, usual: &str, align: &str, offset: f32| {
            let place = if align.is_empty() { format!("<wp:posOffset>{}</wp:posOffset>", util::pt_to_emu(offset)) } else { format!("<wp:align>{align}</wp:align>") };
            format!(r#"<wp:{name} relativeFrom="{}">{place}</wp:{name}>"#, if by.is_empty() { usual } else { by })
        };
        let vertical = if self.align_v == "middle" { "center" } else { self.align_v.as_str() };
        Some((at("positionH", &self.rel_h, "column", &self.align_h, self.rel_x), at("positionV", &self.rel_v, "paragraph", vertical, self.rel_y)))
    }

    /// Reads them from a `<wp:anchor>`.
    pub fn read_positions(&mut self, anchor: Node) {
        let part = |name: &str, kinds: [&str; 2]| {
            let n = child(anchor, name)?;
            let by = attr(n, "relativeFrom").unwrap_or("");
            let by = match by {
                "page" => "page",
                "margin" => "margin",
                // (The edge areas begin at the page's own edge.)
                "leftMargin" | "topMargin" | "insideMargin" => "page",
                _ => return None,
            };
            let align = child(n, "align").and_then(|a| a.text()).unwrap_or("").trim().to_string();
            let align = match align.as_str() {
                "" | "center" => align,
                "inside" => kinds[0].into(),
                "outside" => kinds[1].into(),
                _ => align,
            };
            let offset = child(n, "posOffset").and_then(|o| o.text()).and_then(|v| v.trim().parse::<f64>().ok()).map_or(0.0, |v| round2(util::emu_to_pt(v)));
            Some((by.to_string(), align, offset))
        };
        if let Some((by, align, offset)) = part("positionH", ["left", "right"]) {
            (self.rel_h, self.align_h, self.rel_x) = (by, align, offset);
        }
        if let Some((by, align, offset)) = part("positionV", ["top", "bottom"]) {
            (self.rel_v, self.align_v, self.rel_y) = (by, if align == "center" { "middle".into() } else { align }, offset);
        }
    }

    /// What DrawingML has no words for (the colour taken out, the group, the order), as an extension of
    /// the drawing's own properties; `original`: the relation of the picture as it was; `more`: a shape's
    /// own attributes there.
    pub fn own_xml(&self, original: &str, more: &str) -> String {
        let kept = ImageX { unlocked: self.unlocked, key: self.key.clone(), key_near: self.key_near, group: self.group.clone(), order: self.order, obj: self.obj.clone(), ..Default::default() };
        if kept.is_empty() && original.is_empty() && more.is_empty() {
            return String::new();
        }
        let link = if original.is_empty() { String::new() } else { format!(r#" r:embed="{original}""#) };
        format!(
            r#"<a:extLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:ext uri="{OWN_URI}"><omd:object xmlns:omd="{}" x="{}"{link}{more}/></a:ext></a:extLst>"#,
            crate::graphics::NS_OMD,
            html_escape(&serde_json::to_string(&kept).unwrap_or_default())
        )
    }

    /// Reads it; → the relation of the picture as it was.
    pub fn read_own(&mut self, holder: Node) -> Option<String> {
        let own = own_node(holder)?;
        let kept = ImageX::read(attr(own, "x"));
        (self.unlocked, self.key_near, self.group, self.order) = (kept.unlocked, kept.key_near, kept.group, kept.order);
        if !kept.key.is_empty() {
            self.key = kept.key;
        }
        self.obj = kept.obj;
        attr(own, "embed").map(String::from)
    }

    /// `<a:ln>` and `<a:effectLst>`.
    pub fn line_and_shadow(&self) -> String {
        let mut out = String::new();
        if let Some((w, style, color)) = cellborders::parts(&self.border) {
            let dash = match style {
                "dashed" => r#"<a:prstDash val="dash"/>"#,
                "dotted" => r#"<a:prstDash val="sysDot"/>"#,
                _ => "",
            };
            let compound = if style == "double" { r#" cmpd="dbl""# } else { "" };
            out.push_str(&format!(r#"<a:ln w="{}"{compound}><a:solidFill><a:srgbClr val="{}"/></a:solidFill>{dash}</a:ln>"#, util::pt_to_emu(w), util::ooxml_color(&color)));
        }
        out.push_str(&self.effects_xml());
        out
    }

    /// `<a:effectLst>`: the glow, the shadow and the reflection.
    pub fn effects_xml(&self) -> String {
        let mut out = String::new();
        if !self.glow.is_empty() {
            let d = if self.glow_size > 0.0 { self.glow_size } else { 6.0 };
            out.push_str(&format!(r#"<a:glow rad="{}"><a:srgbClr val="{}"/></a:glow>"#, util::pt_to_emu(d), util::ooxml_color(&util::normalize_color(&self.glow))));
        }
        if !self.shadow.is_empty() {
            let d = if self.shadow_dist > 0.0 { self.shadow_dist } else { 3.0 };
            out.push_str(&format!(
                r#"<a:outerShdw blurRad="{}" dist="{}" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="{}"/></a:outerShdw>"#,
                util::pt_to_emu(d),
                util::pt_to_emu(d * std::f32::consts::SQRT_2),
                util::ooxml_color(&util::normalize_color(&self.shadow))
            ));
        }
        if self.reflection > 0.0 {
            out.push_str(&format!(r#"<a:reflection stA="45000" endA="0" endPos="{}" dist="12700" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>"#, (self.reflection.min(100.0) * 1000.0).round()));
        }
        if out.is_empty() { out } else { format!("<a:effectLst>{out}</a:effectLst>") }
    }

    /// Reads a `<pic:pic>` (or any holder of a blip and spPr).
    pub fn read_drawing(holder: Node) -> ImageX {
        let mut x = ImageX::default();
        let num = |n: Node, name: &str| attr(n, name).and_then(|v| v.trim_end_matches('%').parse::<f32>().ok()).unwrap_or(0.0);
        if let Some(r) = descendant(holder, "srcRect") {
            let side = |name: &str| round2(num(r, name) / 1000.0);
            let crop = vec![side("t"), side("r"), side("b"), side("l")];
            if crop.iter().any(|v| *v > 0.05) && crop.iter().all(|v| *v >= 0.0) {
                x.crop = crop;
            }
        }
        if let Some(blip) = descendant(holder, "blip") {
            for e in blip.children().filter(|n| n.is_element()) {
                match e.tag_name().name() {
                    "alphaModFix" => x.transparency = round2(100.0 - num(e, "amt") / 1000.0),
                    "grayscl" => x.tone = "gray".into(),
                    "biLevel" => x.tone = "black".into(),
                    "duotone" => x.tone = "sepia".into(),
                    "lum" => {
                        x.brightness = round2(num(e, "bright") / 1000.0);
                        x.contrast = round2(num(e, "contrast") / 1000.0);
                    }
                    "hsl" => x.saturation = round2(num(e, "sat") / 1000.0),
                    // (A colour shown through: the editor takes it out of the picture.)
                    "clrChange" => x.key = child(e, "clrFrom").and_then(|f| descendant(f, "srgbClr")).and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_default(),
                    _ => {}
                }
            }
        }
        let Some(sp) = descendant(holder, "spPr") else { return x };
        x.read_sp(sp);
        x.form = match child(sp, "prstGeom").and_then(|g| attr(g, "prst")) {
            Some("roundRect") => "round",
            Some("ellipse") => "oval",
            Some(prst) => preset_form(prst).unwrap_or(""),
            None => "",
        }
        .into();
        // How round: a part of the shorter side (a tenth is the usual of ours).
        if let (true, Some(adj)) = (x.form == "round", descendant(sp, "gd").and_then(|g| attr(g, "fmla")).and_then(|f| f.trim_start_matches("val").trim().parse::<f32>().ok())) {
            let ext = child(sp, "xfrm").and_then(|f| child(f, "ext"));
            let side = ext.map_or(0.0, |e| util::emu_to_pt(num(e, "cx").min(num(e, "cy")) as f64));
            if (adj - 10_000.0).abs() > 1.0 && side > 0.0 {
                x.radius = round2(side * adj.min(50_000.0) / 100_000.0);
            }
        }
        if let Some(ln) = child(sp, "ln").filter(|l| child(*l, "noFill").is_none()) {
            let color = descendant(ln, "srgbClr").and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_else(|| "#000000".into());
            let style = if attr(ln, "cmpd") == Some("dbl") {
                "double"
            } else {
                match child_val(ln, "prstDash") {
                    Some("dash" | "lgDash" | "sysDash" | "dashDot" | "lgDashDot") => "dashed",
                    Some("dot" | "sysDot") => "dotted",
                    _ => "solid",
                }
            };
            x.border = cellborders::line(util::emu_to_pt(attr(ln, "w").and_then(|w| w.parse().ok()).unwrap_or(9525.0)), style, &color);
        }
        x
    }

    /// The turn, the flips and the effects of a `spPr`.
    pub fn read_sp(&mut self, sp: Node) {
        if let Some(f) = child(sp, "xfrm") {
            self.rotate = round2(attr(f, "rot").and_then(|v| v.parse::<f32>().ok()).unwrap_or(0.0) / 60000.0);
            self.flip_h = attr(f, "flipH").is_some_and(|v| v == "1" || v == "true");
            self.flip_v = attr(f, "flipV").is_some_and(|v| v == "1" || v == "true");
        }
        let effect = |name: &str| child(sp, "effectLst").and_then(|e| child(e, name));
        if let Some(g) = effect("glow") {
            self.glow = descendant(g, "srgbClr").and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_else(|| "#4472c4".into());
            self.glow_size = round2(util::emu_to_pt(attr(g, "rad").and_then(|v| v.parse().ok()).unwrap_or(76200.0)));
        }
        if let Some(r) = effect("reflection") {
            self.reflection = round2(attr(r, "endPos").and_then(|v| v.parse::<f32>().ok()).unwrap_or(50_000.0) / 1000.0).clamp(1.0, 100.0);
        }
        if let Some(s) = effect("outerShdw") {
            self.shadow = descendant(s, "srgbClr").and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_else(|| "#808080".into());
            self.shadow_dist = round2(util::emu_to_pt(attr(s, "dist").and_then(|v| v.parse().ok()).unwrap_or(50800.0)) / std::f32::consts::SQRT_2).max(0.5);
        }
    }
}

// ───────────────────────── tables

/// What a table has beyond `Table`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TableX {
    /// The room in every cell: top, right, bottom, left (pt; empty: the usual).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub margins: Vec<f32>,
    /// The space between cells (pt).
    #[serde(skip_serializing_if = "zero")]
    pub spacing: f32,
    /// Rows are not broken over two pages.
    #[serde(skip_serializing_if = "no")]
    pub keep_rows: bool,
    /// How far in from the left edge (pt).
    #[serde(skip_serializing_if = "zero")]
    pub indent: f32,
    /// What it is for people who cannot see it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub alt: String,
    /// The parts of its style it shows: h (header row) t (total row) f / l (first / last column) b / c
    /// (every other row / column); "" as the style begins, "-" none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub look: String,
    /// While a file is read: the look of its own lines (tablestyle.rs).
    #[serde(skip)]
    pub line: String,
    /// Where its caption stands: "" above it, bottom, left, right.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub caption_side: String,
    /// The room between it and the table, its width beside a table (pt), as wide as the margins too,
    /// and where it stands beside the table ("" top, middle, bottom).
    #[serde(skip_serializing_if = "zero")]
    pub caption_gap: f32,
    #[serde(skip_serializing_if = "zero")]
    pub caption_width: f32,
    #[serde(skip_serializing_if = "no")]
    pub caption_full: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub caption_valign: String,
    /// The room around it: top, right, bottom, left (pt; empty: the usual).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub outer: Vec<f32>,
    /// It goes to the next page whole.
    #[serde(skip_serializing_if = "no")]
    pub whole: bool,
    /// Its heading cells are not shown again on the next pages.
    #[serde(skip_serializing_if = "no")]
    pub no_repeat: bool,
    /// Its repeated rows look like the others (HTML shows heading cells bold and centred).
    #[serde(skip_serializing_if = "no")]
    pub plain_heads: bool,
    /// Nobody moves or changes it; its size stays as it is.
    #[serde(skip_serializing_if = "no")]
    pub locked: bool,
    #[serde(skip_serializing_if = "no")]
    pub fixed: bool,
    #[serde(skip_serializing_if = "crate::tablefx::TablePlace::is_empty")]
    pub place: crate::tablefx::TablePlace,
    /// Areas of cells with a look of their own.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub zones: Vec<crate::tablefx::Zone>,
    /// Its rows count no space over the first and under the last line of a cell (src/editor/celltrim.js).
    #[serde(skip_serializing_if = "no")]
    pub tight: bool,
}

/// What a cell has beyond `Cell`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CellX {
    /// The room in it: top, right, bottom, left (pt; empty: the table's).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub margins: Vec<f32>,
    /// Lines from corner to corner: from the top left (down), from the bottom left (up).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub diagonal_down: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub diagonal_up: String,
    /// The direction of its text: "" (across), down (turned a quarter right), up (left), vertical (letters upright).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub direction: String,
    /// Its text stays on one line.
    #[serde(skip_serializing_if = "no")]
    pub no_wrap: bool,
    /// A pattern over its colour: horizontal, vertical, down, up, cross, diagonal, p10, p25, p50; and its colour.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pattern: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pattern_color: String,
    /// Finer kinds of its lines: top, right, bottom, left, the corner lines (tablefx.rs KINDS).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<String>,
    /// Lines through its middle: across and down; the corner lines go round it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub middle_h: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub middle_v: String,
    #[serde(skip_serializing_if = "no")]
    pub bent: bool,
    /// The letters move together until the text stands on one line.
    #[serde(skip_serializing_if = "no")]
    pub squeeze: bool,
    /// A fill that goes over from colour to colour, or a picture.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gradient: Option<crate::tablefx::Gradient>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<crate::tablefx::CellPicture>,
    /// Its name as a field, whether it is a heading, cannot be changed, or can in a locked form.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    #[serde(skip_serializing_if = "no")]
    pub heading: bool,
    #[serde(skip_serializing_if = "no")]
    pub protect: bool,
    #[serde(skip_serializing_if = "no")]
    pub in_form: bool,
}

/// The patterns: our name, the .docx one, and the drawing of one 8 × 8 tile.
pub const PATTERNS: [(&str, &str, &str); 9] = [
    ("horizontal", "horzStripe", "M0 4H8"),
    ("vertical", "vertStripe", "M4 0V8"),
    ("down", "reverseDiagStripe", "M-2 -2L10 10M-2 6L2 10M6 -2L10 2"),
    ("up", "diagStripe", "M-2 10L10 -2M-2 2L2 -2M6 10L10 6"),
    ("cross", "horzCross", "M0 4H8M4 0V8"),
    ("diagonal", "diagCross", "M-2 -2L10 10M-2 10L10 -2"),
    ("p10", "pct10", "M1 1h1v1h-1zM5 5h1v1h-1z"),
    ("p25", "pct25", "M0 1h2v2h-2zM4 1h2v2h-2zM2 5h2v2h-2zM6 5h2v2h-2z"),
    ("p50", "pct50", "M0 0h2v2h-2zM4 0h2v2h-2zM2 2h2v2h-2zM6 2h2v2h-2zM0 4h2v2h-2zM4 4h2v2h-2zM2 6h2v2h-2zM6 6h2v2h-2z"),
];

fn margins_css(m: &[f32]) -> String {
    if m.len() == 4 { m.iter().map(|v| format!("{}pt", round2(v.max(0.0)))).collect::<Vec<_>>().join(" ") } else { String::new() }
}

impl TableX {
    pub fn is_empty(&self) -> bool {
        *self == TableX::default()
    }
    /// The table's style and attributes.
    pub fn html(&self) -> (String, String) {
        if self.is_empty() {
            return Default::default();
        }
        let mut css = String::new();
        let m = margins_css(&self.margins);
        if !m.is_empty() {
            css.push_str(&format!("--cm:{m};"));
        }
        if self.spacing > 0.0 {
            css.push_str(&format!("border-collapse:separate;border-spacing:{}pt;", round2(self.spacing)));
        }
        if self.indent > 0.0 && self.place.is_empty() {
            css.push_str(&format!("margin-left:{}pt;", round2(self.indent)));
        }
        match self.caption_side.as_str() {
            "bottom" => css.push_str("caption-side:bottom;"),
            // (Beside the table: the style sheet places it by these.)
            "left" | "right" => css.push_str(&format!("--cw:{}pt;", round2(if self.caption_width > 0.0 { self.caption_width } else { crate::tablefx::CAPTION_WIDTH }))),
            _ => {}
        }
        if self.caption_gap > 0.0 {
            css.push_str(&format!("--cg:{}pt;", round2(self.caption_gap)));
        }
        let lines = &self.place.lines;
        let told = if lines.is_empty() { serde_json::to_string(self) } else { serde_json::to_string(&TableX { place: crate::tablefx::TablePlace { lines: String::new(), ..self.place.clone() }, ..self.clone() }) };
        let mut data = format!(" data-tx=\"{}\"", html_escape(&told.unwrap_or_default()));
        if !lines.is_empty() {
            data.push_str(&format!(" data-ln=\"{}\"", html_escape(lines)));
        }
        if !self.alt.is_empty() {
            data.push_str(&format!(" aria-label=\"{}\"", html_escape(&self.alt)));
        }
        if matches!(self.caption_side.as_str(), "left" | "right") {
            data.push_str(&format!(" data-caption=\"{}\"", if self.caption_valign.is_empty() { self.caption_side.clone() } else { format!("{} {}", self.caption_side, self.caption_valign) }));
        }
        if self.plain_heads {
            data.push_str(" data-heads=\"plain\"");
        }
        if !self.look.is_empty() {
            data.push_str(&format!(" data-look=\"{}\"", html_escape(&self.look)));
        }
        (css, data)
    }
    pub fn read(data: Option<&str>) -> TableX {
        data.and_then(|d| serde_json::from_str(d).ok()).unwrap_or_default()
    }

    /// `<w:tblCellSpacing>` and `<w:tblInd>`, then `<w:tblCellMar>` (other properties stand between them).
    pub fn tblpr(&self) -> (String, String) {
        let mut a = String::new();
        if self.spacing > 0.0 {
            a.push_str(&format!(r#"<w:tblCellSpacing w:w="{}" w:type="dxa"/>"#, util::pt_to_twips(self.spacing / 2.0)));
        }
        if self.indent > 0.0 {
            a.push_str(&format!(r#"<w:tblInd w:w="{}" w:type="dxa"/>"#, util::pt_to_twips(self.indent)));
        }
        (a, margins_xml("tblCellMar", &self.margins))
    }

    pub fn read_tblpr(&mut self, pr: Node) {
        let width = |name: &str| child(pr, name).and_then(|n| attr(n, "w")).and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt).unwrap_or(0.0);
        self.spacing = round2(width("tblCellSpacing") * 2.0);
        self.indent = round2(width("tblInd").max(0.0));
        self.margins = child(pr, "tblCellMar").map(margins_of).unwrap_or_default();
        self.alt = child_val(pr, "tblDescription").unwrap_or("").into();
        self.look = child(pr, "tblLook").map(crate::tablestyle::look_from_docx).unwrap_or_default();
    }
}

fn margins_xml(name: &str, m: &[f32]) -> String {
    if m.len() != 4 {
        return String::new();
    }
    let side = |n: &str, v: f32| format!(r#"<w:{n} w:w="{}" w:type="dxa"/>"#, util::pt_to_twips(v.max(0.0)));
    format!("<w:{name}>{}{}{}{}</w:{name}>", side("top", m[0]), side("left", m[3]), side("bottom", m[2]), side("right", m[1]))
}

fn margins_of(mar: Node) -> Vec<f32> {
    let side = |names: [&str; 2], usual: f32| names.iter().find_map(|n| child(mar, n)).and_then(|n| attr(n, "w")).and_then(|v| v.parse::<f32>().ok()).map_or(usual, |v| round2(util::twips_to_pt(v)));
    let m = vec![side(["top", "top"], 0.0), side(["right", "end"], 5.4), side(["bottom", "bottom"], 0.0), side(["left", "start"], 5.4)];
    if m == [0.0, 5.4, 0.0, 5.4] { Vec::new() } else { m }
}

impl CellX {
    /// The finer kinds of its lines (none where none has one).
    pub fn set_kinds(&mut self, kinds: [&str; 5]) {
        self.kinds = if kinds.iter().all(|k| k.is_empty()) { Vec::new() } else { kinds.map(String::from).to_vec() };
    }
    pub fn is_empty(&self) -> bool {
        *self == CellX::default()
    }

    pub fn html(&self) -> (String, String) {
        if self.is_empty() {
            return Default::default();
        }
        let mut css = String::new();
        let m = margins_css(&self.margins);
        if !m.is_empty() {
            css.push_str(&format!("padding:{m};"));
        }
        // The lines through it, then its fills.
        let mut images = Vec::new();
        let lines = crate::tablefx::cross_lines(self);
        if !lines.is_empty() {
            images.push((crate::tablefx::encoded(&format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>{}</svg>", lines.concat())), "100% 100%", "no-repeat", "0 0"));
        }
        images.extend(self.fill_images());
        if !images.is_empty() {
            let all = |f: for<'a> fn(&'a (String, &'static str, &'static str, &'static str)) -> &'a str| images.iter().map(f).collect::<Vec<_>>().join(",");
            css.push_str(&format!("background-image:{};background-size:{};background-repeat:{};", all(|i| i.0.as_str()), all(|i| i.1), all(|i| i.2)));
            if images.iter().any(|i| i.3 != "0 0") {
                css.push_str(&format!("background-position:{};", all(|i| i.3)));
            }
        }
        match self.direction.as_str() {
            "down" => css.push_str("writing-mode:vertical-rl;text-orientation:sideways;"),
            "up" => css.push_str("writing-mode:sideways-lr;"),
            "vertical" => css.push_str("writing-mode:vertical-rl;text-orientation:upright;"),
            _ => {}
        }
        if self.no_wrap {
            css.push_str("white-space:nowrap;");
        }
        (css, format!(" data-cx=\"{}\"", html_escape(&serde_json::to_string(self).unwrap_or_default())))
    }

    /// Its pattern, its gradient and its picture as CSS images (percent-encoded: they stand in a style
    /// attribute): image, size, repeat, position.
    pub fn fill_images(&self) -> Vec<(String, &'static str, &'static str, &'static str)> {
        let mut images = Vec::new();
        if let Some((name, _, path)) = PATTERNS.iter().find(|(n, ..)| *n == self.pattern) {
            let color = util::normalize_color(if self.pattern_color.is_empty() { "#808080" } else { &self.pattern_color }).replace('#', "%23");
            let paint = if name.starts_with('p') { format!("fill='{color}'") } else { format!("fill='none' stroke='{color}' stroke-width='1'") };
            images.push((crate::tablefx::encoded(&format!("<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><path d='{path}' {paint}/></svg>")), "8px 8px", "repeat", "0 0"));
        }
        if let Some(g) = self.gradient.as_ref().filter(|g| !g.colors.is_empty()) {
            images.push((g.css(), "100% 100%", "no-repeat", "0 0"));
        }
        if let Some(p) = self.picture.as_ref().filter(|p| p.src.starts_with("data:image/")) {
            let (repeat, place, size) = p.lies();
            images.push((format!("url(&quot;{}&quot;)", html_escape(&p.src)), size, repeat, place));
        }
        images
    }

    pub fn read(data: Option<&str>) -> CellX {
        data.and_then(|d| serde_json::from_str(d).ok()).unwrap_or_default()
    }

    /// The colour a pattern makes over `under` (none: white), for what has no patterns.
    pub fn seen_from_afar(&self, under: Option<(u8, u8, u8)>) -> (u8, u8, u8) {
        let ink = util::rgb(if self.pattern_color.is_empty() { "#808080" } else { &self.pattern_color }).unwrap_or((0, 0, 0));
        let part = match self.pattern.as_str() {
            "cross" | "diagonal" | "p25" => 0.25,
            "p50" => 0.5,
            "p10" => 0.1,
            _ => 0.125,
        };
        let mix = |a: u8, b: u8| (f32::from(a) * (1.0 - part) + f32::from(b) * part).round() as u8;
        let under = under.unwrap_or((255, 255, 255));
        (mix(under.0, ink.0), mix(under.1, ink.1), mix(under.2, ink.2))
    }

    /// The diagonal lines, for inside `<w:tcBorders>` (after the sides).
    pub fn diagonals(&self) -> String {
        [("tl2br", &self.diagonal_down), ("tr2bl", &self.diagonal_up)].iter().filter(|(_, b)| cellborders::parts(b).is_some()).map(|(n, b)| border_xml(n, b, 0)).collect()
    }

    /// `<w:noWrap>`, `<w:tcMar>`, `<w:textDirection>` and `<w:tcFitText>` (after the shading, before the alignment).
    pub fn tcpr(&self) -> String {
        let direction = match self.direction.as_str() {
            "down" => r#"<w:textDirection w:val="tbRl"/>"#,
            "up" => r#"<w:textDirection w:val="btLr"/>"#,
            "vertical" => r#"<w:textDirection w:val="tbRlV"/>"#,
            _ => "",
        };
        format!("{}{}{direction}{}", if self.no_wrap { "<w:noWrap/>" } else { "" }, margins_xml("tcMar", &self.margins), if self.squeeze { "<w:tcFitText/>" } else { "" })
    }

    /// The pattern of a `<w:shd>` (its fill is the cell's colour).
    fn read_shd(shd: Option<Node>) -> CellX {
        let mut x = CellX::default();
        let Some(shd) = shd else { return x };
        // The nearest of ours: thin lines and the other percents too.
        let val = attr(shd, "val").unwrap_or("");
        let val = match val.strip_prefix("pct").and_then(|n| n.parse::<u32>().ok()) {
            Some(0..=17) => "pct10".to_string(),
            Some(18..=39) => "pct25".into(),
            Some(_) => "pct50".into(),
            None => val.strip_prefix("thin").map_or(val.to_string(), |v| v[..1].to_ascii_lowercase() + &v[1..]),
        };
        if let Some((name, ..)) = PATTERNS.iter().find(|(_, n, _)| *n == val) {
            x.pattern = (*name).into();
            x.pattern_color = attr(shd, "color").filter(|c| *c != "auto").map(util::normalize_color).unwrap_or_else(|| "#000000".into());
        }
        x
    }

    /// `<w:shd>` of a cell with this colour under its pattern ("": none at all).
    pub fn shd(&self, shading: &str) -> String {
        let pattern = PATTERNS.iter().find(|(n, ..)| *n == self.pattern);
        if shading.is_empty() && pattern.is_none() {
            return String::new();
        }
        let color = if pattern.is_some() { util::ooxml_color(&util::normalize_color(if self.pattern_color.is_empty() { "#808080" } else { &self.pattern_color })) } else { "auto".into() };
        let fill = if shading.is_empty() { "auto".into() } else { util::ooxml_color(shading) };
        format!(r#"<w:shd w:val="{}" w:color="{color}" w:fill="{fill}"/>"#, pattern.map_or("clear", |p| p.1))
    }

    pub fn read_tcpr(pr: Node) -> CellX {
        let line = |name: &str| child(pr, "tcBorders").and_then(|b| child(b, name)).map(border_of).unwrap_or_default();
        CellX {
            margins: child(pr, "tcMar").map(margins_of).unwrap_or_default(),
            diagonal_down: line("tl2br"),
            diagonal_up: line("tr2bl"),
            squeeze: child(pr, "tcFitText").is_some_and(|n| !matches!(attr(n, "val"), Some("0" | "false"))),
            direction: match child_val(pr, "textDirection") {
                Some("tbRl" | "rl") => "down",
                Some("btLr" | "lr") => "up",
                Some("tbRlV" | "rlV") => "vertical",
                _ => "",
            }
            .into(),
            no_wrap: on_off(pr, "noWrap") == Some(true),
            ..CellX::read_shd(child(pr, "shd"))
        }
    }
}
