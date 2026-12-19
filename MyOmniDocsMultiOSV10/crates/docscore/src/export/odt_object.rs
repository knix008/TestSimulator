//! Drawn shapes and groups of an OpenDocument text: each with its own outline, fill, line, arrow heads
//! and text, a group as a group of them. What the format has no words for goes along as our own data.

use super::{esc, Writer};
use crate::drawx::{self, FillX, LineX};
use crate::model::*;
use crate::objx::ImageX;
use crate::{odfx, util};

fn r(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
fn color(c: &str) -> String {
    util::normalize_color(c)
}

/// An outline of a w × h shape as an enhanced path on a grid of hundredths of a point.
fn geometry(d: &str, (w, h): (f64, f64)) -> String {
    let path: Vec<String> = d.split_whitespace().map(|t| t.parse::<f64>().map_or_else(|_| t.to_string(), |v| ((v * 100.0).round() as i64).to_string())).collect();
    let open = if d.contains('Z') { "" } else { " F" };
    format!(
        r#"<draw:enhanced-geometry svg:viewBox="0 0 {} {}" draw:type="non-primitive" draw:text-areas="0 0 {0} {1}" draw:enhanced-path="{}{open} N"/>"#,
        ((w * 100.0).round() as i64).max(1),
        ((h * 100.0).round() as i64).max(1),
        path.join(" ")
    )
}

impl Writer {
    /// A named definition of the styles file (a gradient, dashes, an arrow head); → its name.
    fn define(&mut self, kind: &str, rest: &str) -> String {
        if let Some(at) = self.definitions.iter().position(|(k, r)| k == kind && r == rest) {
            return format!("def{}", at + 1);
        }
        self.definitions.push((kind.to_string(), rest.to_string()));
        format!("def{}", self.definitions.len())
    }
    pub(super) fn definitions_xml(&self) -> String {
        self.definitions.iter().enumerate().map(|(i, (kind, rest))| format!(r#"<draw:{kind} draw:name="def{}" {rest}/>"#, i + 1)).collect()
    }

    fn fill_props(&mut self, fill: &FillX, plain: &str) -> String {
        let see = if fill.alpha > 0.0 { format!(r#" draw:opacity="{}%""#, r(100.0 - fill.alpha)) } else { String::new() };
        if fill.colors.len() >= 2 {
            let (style, from, to) = match fill.kind.as_str() {
                "radial" => ("radial", 1, 0),
                "conical" => ("radial", 1, 0),
                "square" => ("square", 1, 0),
                _ => ("linear", 0, 1),
            };
            // (Theirs goes from the outside in, and down at 0°; ours up.)
            let ends = [color(&fill.colors[0]), color(&fill.colors[fill.colors.len() - 1])];
            let angle = (180.0 - fill.angle).rem_euclid(360.0);
            let name = self.define(
                "gradient",
                &format!(r#"draw:style="{style}" draw:cx="{}%" draw:cy="{}%" draw:start-color="{}" draw:end-color="{}" draw:start-intensity="100%" draw:end-intensity="100%" draw:angle="{}deg" draw:border="0%""#, r(fill.cx), r(fill.cy), ends[from], ends[to], r(angle)),
            );
            return format!(r#" draw:fill="gradient" draw:fill-gradient-name="{name}"{see}"#);
        }
        if let Some(file) = self.picture(&fill.src) {
            let name = self.define("fill-image", &format!(r#"xlink:href="Pictures/{file}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad""#));
            let lies = if fill.mode.starts_with("tile") { "repeat" } else if fill.mode == "center" { "no-repeat" } else { "stretch" };
            return format!(r#" draw:fill="bitmap" draw:fill-image-name="{name}" style:repeat="{lies}"{see}"#);
        }
        if !fill.pattern.is_empty() && !fill.pattern.starts_with('p') {
            let ink = color(if fill.ink.is_empty() { "#808080" } else { &fill.ink });
            let (style, turn) = match fill.pattern.as_str() {
                "vertical" => ("single", 900),
                "up" => ("single", 450),
                "down" => ("single", 1350),
                "cross" => ("double", 0),
                "diagonal" => ("double", 450),
                _ => ("single", 0),
            };
            let name = self.define("hatch", &format!(r#"draw:style="{style}" draw:color="{ink}" draw:distance="6pt" draw:rotation="{turn}""#));
            let under = if plain.is_empty() { r#" draw:fill-hatch-solid="false""#.to_string() } else { format!(r#" draw:fill-hatch-solid="true" draw:fill-color="{}""#, color(plain)) };
            return format!(r#" draw:fill="hatch" draw:fill-hatch-name="{name}"{under}{see}"#);
        }
        if plain.is_empty() { r#" draw:fill="none""#.into() } else { format!(r#" draw:fill="solid" draw:fill-color="{}"{see}"#, color(plain)) }
    }

    fn line_props(&mut self, line: &LineX, ink: &str, width: f64) -> String {
        if width <= 0.0 || ink.is_empty() || line.kind == "none" {
            return r#" draw:stroke="none""#.into();
        }
        let dash = |dots: &str| Some(dots.to_string());
        let dash = match line.kind.as_str() {
            "dash" => dash(r#"draw:style="rect" draw:dots1="1" draw:dots1-length="600%" draw:distance="300%""#),
            "dot" => dash(r#"draw:style="rect" draw:dots1="1" draw:dots1-length="150%" draw:distance="200%""#),
            "circle" => dash(r#"draw:style="round" draw:dots1="1" draw:dots1-length="100%" draw:distance="200%""#),
            "dashDot" => dash(r#"draw:style="rect" draw:dots1="1" draw:dots1-length="800%" draw:dots2="1" draw:dots2-length="150%" draw:distance="300%""#),
            "dashDotDot" => dash(r#"draw:style="rect" draw:dots1="1" draw:dots1-length="800%" draw:dots2="2" draw:dots2-length="150%" draw:distance="300%""#),
            "longDash" => dash(r#"draw:style="rect" draw:dots1="1" draw:dots1-length="1200%" draw:distance="400%""#),
            _ => None,
        };
        let mut out = match dash {
            Some(d) => format!(r#" draw:stroke="dash" draw:stroke-dash="{}""#, self.define("stroke-dash", &d)),
            None => r#" draw:stroke="solid""#.into(),
        };
        out.push_str(&format!(r#" svg:stroke-width="{}pt" svg:stroke-color="{}""#, r(width), color(ink)));
        if line.alpha > 0.0 {
            out.push_str(&format!(r#" svg:stroke-opacity="{}%""#, r(100.0 - line.alpha)));
        }
        for (end, name, size) in [("start", &line.head, line.head_size), ("end", &line.tail, line.tail_size)] {
            let (view, d) = match name.trim_start_matches('-') {
                "" => continue,
                "diamond" | "box" => ("0 0 20 20", "M10 0L20 10 10 20 0 10Z"),
                "circle" => ("0 0 20 20", "M10 0C15.5 0 20 4.5 20 10C20 15.5 15.5 20 10 20C4.5 20 0 15.5 0 10C0 4.5 4.5 0 10 0Z"),
                "spear" => ("0 0 20 20", "M10 0L20 18 17 20 10 6 3 20 0 18Z"),
                "concave" => ("0 0 20 20", "M10 0L20 20 10 15 0 20Z"),
                _ => ("0 0 20 20", "M10 0L20 20 0 20Z"),
            };
            let marker = self.define("marker", &format!(r#"svg:viewBox="{view}" svg:d="{d}""#));
            out.push_str(&format!(r#" draw:marker-{end}="{marker}" draw:marker-{end}-width="{}pt""#, r(width.max(2.88) * f64::from(2 + 2 * (size % 3)))));
        }
        out
    }

    /// The attributes our own reader takes: what it is, its colour, where in its group, and its data.
    fn own_attrs(&self, kind: &str, fill: &str, fx: &ImageX, at: Option<(f32, f32)>, size: (f32, f32)) -> String {
        let at = at.map(|(x, y)| format!(r#" omd:at="{} {}""#, util::round2(x), util::round2(y))).unwrap_or_default();
        format!(r#" omd:kind="{}" omd:fill="{}" omd:size="{} {}"{at}{}"#, esc(kind), esc(fill), util::round2(size.0), util::round2(size.1), odfx::rider(fx))
    }

    /// Where a shape of a group stands: turned ones by a transformation.
    fn spot(fx: &ImageX, (x, y): (f64, f64), (w, h): (f64, f64)) -> String {
        if fx.rotate == 0.0 {
            return format!(r#" svg:x="{}pt" svg:y="{}pt""#, r(x), r(y));
        }
        let a = f64::from(fx.rotate).to_radians();
        let (sin, cos) = a.sin_cos();
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        format!(r#" draw:transform="rotate ({}) translate ({}pt {}pt)""#, -a, r(cx - w / 2.0 * cos + h / 2.0 * sin), r(cy - w / 2.0 * sin - h / 2.0 * cos))
    }

    /// One shape. `at`: where in its group, and the group's own place; None: placed by itself.
    fn drawn_shape(&mut self, doc: &Document, shape: &Shape, at: Option<((f32, f32), (f64, f64))>) -> String {
        self.frames += 1;
        let z = self.frames;
        let obj = shape.fx.obj.as_deref().cloned().unwrap_or_default();
        let (w, h) = (f64::from(shape.width.max(0.1)), f64::from(shape.height.max(0.1)));
        let d = drawx::outline(&shape.kind, obj.geo.as_ref(), w, h);
        let open = !d.ends_with('Z');
        let mut props = if open && obj.fill.is_none() { r#" draw:fill="none""#.to_string() } else { self.fill_props(&obj.fill.clone().unwrap_or_default(), &shape.fill) };
        props.push_str(&self.line_props(&obj.line.clone().unwrap_or_default(), &shape.stroke, f64::from(shape.stroke_width)));
        let pad = |i: usize| r(obj.pad.get(i).copied().unwrap_or(0.0));
        let valign = match obj.valign.as_str() {
            "middle" => "middle",
            "bottom" => "bottom",
            _ if shape.blocks.is_empty() => "middle",
            _ => "top",
        };
        props.push_str(&format!(
            r#" draw:textarea-vertical-align="{valign}" draw:auto-grow-height="false" draw:auto-grow-width="false" fo:wrap-option="wrap" fo:padding-top="{}pt" fo:padding-right="{}pt" fo:padding-bottom="{}pt" fo:padding-left="{}pt""#,
            pad(0),
            pad(1),
            pad(2),
            pad(3)
        ));
        if let Some(c) = &obj.cast {
            props.push_str(&format!(r#" draw:shadow="visible" draw:shadow-offset-x="{}pt" draw:shadow-offset-y="{}pt" draw:shadow-color="{}""#, r(c.dx), r(c.dy), color(if c.color.is_empty() { "#b2b2b2" } else { &c.color })));
        }
        // Its text: paragraphs in the shape; with a table or an object among them a text frame (a drawn
        // shape holds only words).
        let blocks: Vec<Block> = if shape.blocks.is_empty() { shape.text.lines().map(|l| Block::Paragraph(Paragraph { align: "center".into(), ..Paragraph::text("p", l) })).collect() } else { shape.blocks.clone() };
        let held = blocks.iter().any(|b| matches!(b, Block::Table(_)) || matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Image(_) | Inline::Shape(_) | Inline::Equation { .. }))));
        let mut text = String::new();
        let pending = std::mem::take(&mut self.pending);
        if !blocks.is_empty() {
            self.blocks(doc, &mut text, &blocks);
        }
        self.pending = pending;
        // (A linked box: its text goes on in another.)
        let boxed = (held || !shape.name.is_empty()) && obj.geo.as_ref().is_none_or(|g| g.d.is_empty());
        if boxed {
            let border = if shape.stroke.is_empty() || shape.stroke_width <= 0.0 { r#" fo:border="none""#.to_string() } else { format!(r#" fo:border="{}pt solid {}""#, r(shape.stroke_width.into()), color(&shape.stroke)) };
            props.push_str(&border);
        } else if held {
            text = drawx::plain(&blocks).lines().map(|l| format!("<text:p>{}</text:p>", super::spaces(&esc(l)))).collect();
        }
        let own = self.own_attrs(&shape.kind, &shape.fill, &shape.fx, at.map(|a| a.0), (shape.width, shape.height));
        let placed = match at {
            None => {
                self.by_page = odfx::by_page(&shape.fx, &shape.place);
                let turn = if shape.fx.rotate != 0.0 { format!(r#" draw:transform="rotate ({})""#, -shape.fx.rotate.to_radians()) } else { String::new() };
                self.placed(&shape.place, &props, if boxed { "Frame" } else { "" }) + &turn
            }
            Some(((x, y), base)) => {
                let at = self.placed(&Place::default(), &props, if boxed { "Frame" } else { "" });
                let style = at.split(" text:anchor-type").next().unwrap_or("").to_string();
                style + &Self::spot(&shape.fx, (base.0 + f64::from(x), base.1 + f64::from(y)), (w, h))
            }
        };
        let size = format!(r#" svg:width="{}pt" svg:height="{}pt" draw:z-index="{z}""#, r(w), r(h));
        if boxed {
            let name = if shape.name.is_empty() { format!("Shape {z}") } else { esc(&shape.name) };
            let next = if shape.next.is_empty() { String::new() } else { format!(r#" draw:chain-next-name="{}""#, esc(&shape.next)) };
            return format!(r#"<draw:frame draw:name="{name}"{placed}{size}{own}><draw:text-box{next}>{text}</draw:text-box></draw:frame>"#);
        }
        let mirror = match (shape.fx.flip_h, shape.fx.flip_v) {
            (false, false) => String::new(),
            (h, v) => format!("{}{}", if h { r#" draw:mirror-horizontal="true""# } else { "" }, if v { r#" draw:mirror-vertical="true""# } else { "" }),
        };
        let form = geometry(&d, (w, h)).replacen(" draw:type=", &format!("{mirror} draw:type="), 1);
        format!(r#"<draw:custom-shape draw:name="Shape {z}"{placed}{size}{own}>{text}{form}</draw:custom-shape>"#)
    }

    fn group(&mut self, doc: &Document, g: &Shape, at: Option<(f32, f32)>, base: (f64, f64)) -> String {
        self.frames += 1;
        let z = self.frames;
        let own = self.own_attrs("group", "", &g.fx, at, (g.width, g.height));
        let placed = if at.is_some() {
            String::new()
        } else {
            self.by_page = None;
            let all = self.placed(&g.place, "", "");
            all.split(" svg:").next().unwrap_or("").to_string()
        };
        let mut inside = String::new();
        for one in &g.parts {
            match one {
                Inline::Image(i) => {
                    let Some(name) = self.picture(&i.src) else { continue };
                    self.frames += 1;
                    let n = self.frames;
                    let natural = util::parse_data_url(&i.src).and_then(|(_, b)| util::image_size(&b));
                    let style = self.placed(&Place::default(), &odfx::image_props(&i.fx, natural), "Graphics");
                    let style = style.split(" text:anchor-type").next().unwrap_or("").to_string();
                    let size = (f64::from(i.width), f64::from(i.height));
                    let spot = Self::spot(&i.fx, (base.0 + f64::from(i.x), base.1 + f64::from(i.y)), size);
                    let own = self.own_attrs("image", "", &i.fx, Some((i.x, i.y)), (i.width, i.height));
                    inside.push_str(&format!(
                        r#"<draw:frame draw:name="Image {n}"{style}{spot} svg:width="{}pt" svg:height="{}pt" draw:z-index="{n}"{own}><draw:image xlink:href="Pictures/{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:desc>{}</svg:desc></draw:frame>"#,
                        r(size.0),
                        r(size.1),
                        esc(&i.alt)
                    ));
                }
                Inline::Shape(s) => {
                    let spot = (s.place.x, s.place.y);
                    let part = if s.kind == "group" { self.group(doc, s, Some(spot), (base.0 + f64::from(spot.0), base.1 + f64::from(spot.1))) } else { self.drawn_shape(doc, s, Some((spot, base))) };
                    inside.push_str(&part);
                }
                _ => {}
            }
        }
        format!(r#"<draw:g draw:name="Group {z}"{placed} draw:z-index="{z}"{own}>{inside}</draw:g>"#)
    }

    /// A drawn shape or group, placed as it is.
    pub(super) fn drawn(&mut self, doc: &Document, shape: &Shape) -> String {
        if shape.kind != "group" {
            return self.drawn_shape(doc, shape, None);
        }
        let base = match (odfx::by_page(&shape.fx, &shape.place), shape.place.wrap.as_str()) {
            (_, "behind" | "front") => (f64::from(shape.place.x), f64::from(shape.place.y)),
            _ => (0.0, 0.0),
        };
        self.group(doc, shape, None, base)
    }
}
