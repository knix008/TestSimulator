//! The elements of pictures, shapes, groups, embedded objects, charts, equations and form fields in
//! the package format (import/hwpx_drawing.rs reads them).

use super::super::hwp::drawing::split;
use super::super::{hwp_object, hwp_table};
use super::{esc, Writer};
use crate::drawx::{FillX, FormX};
use crate::import::hwp_object::{Kind, Part, RawLine, RawObject, GRADIENTS, LINES};
use crate::import::hwpx::{LINE_NAMES, LINKS, SHADOWS, SIZES};
use crate::model::*;
use serde_json::Value;
use std::fmt::Write as _;

const HEADS: [&str; 7] = ["NORMAL", "ARROW", "SPEAR", "CONCAVE_ARROW", "DIAMOND", "CIRCLE", "BOX"];
/// The name a chart's element needs its reader to know.
const CHART_NS: &str = "http://www.hancom.co.kr/hwpml/2016/ooxmlchart";

fn hex(color: &str, usual: &str) -> String {
    if color.is_empty() { usual.into() } else { color.to_uppercase() }
}
fn n(v: f64) -> i64 {
    v.round().clamp(-2e9, 2e9) as i64
}
fn on(v: bool) -> u8 {
    u8::from(v)
}
fn share(percent: f64) -> i64 {
    (percent * 2.55).round() as i64
}

fn line(l: Option<&RawLine>) -> String {
    let none = RawLine { color: "#000000".into(), width: 0.0, look: crate::drawx::LineX { kind: "none".into(), ..Default::default() } };
    let l = l.unwrap_or(&none);
    let look = &l.look;
    let head = |name: &str| {
        let (k, full) = super::super::hwp::drawing::head_number(name);
        let bare = HEADS[k as usize];
        (if k >= 4 { format!("{}{bare}", if full { "FILLED_" } else { "EMPTY_" }) } else { bare.into() }, on(full))
    };
    let ((first, first_full), (last, last_full)) = (head(&look.head), head(&look.tail));
    format!(
        r#"<hp:lineShape color="{}" width="{}" style="{}" endCap="{}" headStyle="{first}" tailStyle="{last}" headfill="{first_full}" tailfill="{last_full}" headSz="{}" tailSz="{}" outlineStyle="{}" alpha="{}"/>"#,
        hex(&l.color, "#000000"),
        n(l.width),
        LINE_NAMES[LINES.iter().position(|k| *k == look.kind).unwrap_or(1)],
        match look.cap.as_str() {
            "flat" => "FLAT",
            "square" => "SQUARE",
            _ => "ROUND",
        },
        SIZES[look.head_size.min(8) as usize],
        SIZES[look.tail_size.min(8) as usize],
        match look.edge.as_str() {
            "outer" => "OUTER",
            "inner" => "INNER",
            _ => "NORMAL",
        },
        share(look.alpha)
    )
}

fn tone(name: &str) -> &'static str {
    match name {
        "gray" | "sepia" => "GRAY_SCALE",
        "black" => "BLACK_WHITE",
        _ => "REAL_PIC",
    }
}

fn fill(color: &str, f: &FillX, item: &str) -> String {
    let mut out = String::new();
    let gradient = f.colors.len() >= 2 && GRADIENTS.contains(&f.kind.as_str()) && !f.kind.is_empty();
    let hatch = if f.kind == "pattern" { super::super::hwpplan::HATCHES.iter().position(|h| *h == f.pattern) } else { None };
    let alpha = share(f.alpha);
    if !color.is_empty() || hatch.is_some() {
        let style = hatch.map(|k| format!(r#" hatchStyle="{}""#, super::super::hwpplan::HATCH_STYLES[k])).unwrap_or_default();
        let _ = write!(out, r#"<hc:winBrush faceColor="{}" hatchColor="{}"{style} alpha="{alpha}"/>"#, hex(color, "none"), hex(&f.ink, "#000000"));
    }
    if gradient {
        let (colors, _) = hwp_object::colors_of(f);
        let kind = ["LINEAR", "LINEAR", "RADIAL", "CONICAL", "SQUARE"][GRADIENTS.iter().position(|g| *g == f.kind).unwrap_or(1)];
        let _ = write!(out, r#"<hc:gradation type="{kind}" angle="{}" centerX="{}" centerY="{}" step="{}" colorNum="{}" stepCenter="{}" alpha="{alpha}">"#, n(f.angle), n(f.cx), n(f.cy), if f.steps == 0 { 255 } else { f.steps }, colors.len(), if f.middle == 0 { 50 } else { f.middle });
        for c in &colors {
            let _ = write!(out, r#"<hc:color value="{}"/>"#, hex(c, "#FFFFFF"));
        }
        out.push_str("</hc:gradation>");
    }
    if !item.is_empty() {
        let mode = match f.mode.as_str() {
            "tile" => "TILE",
            "tileTop" => "TILE_HORZ_TOP",
            "tileBottom" => "TILE_HORZ_BOTTOM",
            "tileLeft" => "TILE_VERT_LEFT",
            "tileRight" => "TILE_VERT_RIGHT",
            "zoom" => "ZOOM",
            "center" => "CENTER",
            "top" => "CENTER_TOP",
            "bottom" => "CENTER_BOTTOM",
            "left" => "LEFT_CENTER",
            "topLeft" => "LEFT_TOP",
            "bottomLeft" => "LEFT_BOTTOM",
            "right" => "RIGHT_CENTER",
            "topRight" => "RIGHT_TOP",
            "bottomRight" => "RIGHT_BOTTOM",
            _ => "TOTAL",
        };
        let _ = write!(out, r#"<hc:imgBrush mode="{mode}"><hc:img binaryItemIDRef="image{item}" bright="{}" contrast="{}" effect="{}" alpha="{alpha}"/></hc:imgBrush>"#, n(f.contrast), n(f.brightness), tone(&f.tone));
    }
    if out.is_empty() { out } else { format!("<hc:fillBrush>{out}</hc:fillBrush>") }
}

fn matrix(name: &str, m: [f64; 6]) -> String {
    let v = m.map(|v| (v * 1e6).round() / 1e6);
    format!(r#"<hc:{name} e1="{}" e2="{}" e3="{}" e4="{}" e5="{}" e6="{}"/>"#, v[0], v[1], v[2], v[3], v[4], v[5])
}

/// What every object has: its sizes, mirroring, turning and how it is laid.
fn common(p: &Part, at: (f64, f64)) -> String {
    let [t, s, r] = split(p.matrix);
    format!(
        r#"<hp:offset x="{}" y="{}"/><hp:orgSz width="{}" height="{}"/><hp:curSz width="{}" height="{}"/><hp:flip horizontal="{}" vertical="{}"/><hp:rotationInfo angle="{}" centerX="{}" centerY="{}" rotateimage="1"/><hp:renderingInfo>{}{}{}</hp:renderingInfo>"#,
        n(at.0) as u32,
        n(at.1) as u32,
        n(p.own.0),
        n(p.own.1),
        n(p.cur.0),
        n(p.cur.1),
        on(p.flip.0),
        on(p.flip.1),
        n(p.angle),
        n(p.cur.0 / 2.0),
        n(p.cur.1 / 2.0),
        matrix("transMatrix", t),
        matrix("scaMatrix", s),
        matrix("rotMatrix", r)
    )
}

fn point(name: &str, p: [f64; 2]) -> String {
    format!(r#"<hc:{name} x="{}" y="{}"/>"#, n(p[0]), n(p[1]))
}

fn effects(p: &Part) -> String {
    let look = &p.look;
    let color = |c: &str| {
        let (r, g, b) = crate::util::rgb(c).unwrap_or((128, 128, 128));
        format!(r#"<hp:effectsColor type="RGB" schemeIdx="-1" systemIdx="-1" presetIdx="-1"><hp:rgb r="{r}" g="{g}" b="{b}"/></hp:effectsColor>"#)
    };
    let mut out = String::new();
    if !look.shadow.is_empty() {
        let _ = write!(out, r#"<hp:shadow style="OUTSIDE" alpha="0.5" radius="400" direction="45" distance="{}" alignStyle="TOP_LEFT" rotationStyle="0"><hp:skew x="0" y="0"/><hp:scale x="1" y="1"/>{}</hp:shadow>"#, n(f64::from(look.shadow_dist) * 100.0), color(&look.shadow));
    }
    if !look.glow.is_empty() {
        let _ = write!(out, r#"<hp:glow alpha="0.5" radius="{}">{}</hp:glow>"#, n(f64::from(look.glow_size) * 100.0), color(&look.glow));
    }
    if p.soft > 0.0 {
        let _ = write!(out, r#"<hp:softEdge radius="{}"/>"#, n(p.soft));
    }
    if look.reflection > 0.0 {
        let _ = write!(out, r#"<hp:reflection alignStyle="BOTTOM_LEFT" radius="50" direction="90" distance="0" rotationStyle="0" fadeDirection="90"><hp:skew x="0" y="0"/><hp:scale x="1" y="-1"/><hp:alpha start="0.5" end="{0}"/><hp:pos start="0" end="{0}"/></hp:reflection>"#, f64::from(look.reflection) / 100.0);
    }
    if out.is_empty() { "<hp:effects/>".into() } else { format!("<hp:effects>{out}</hp:effects>") }
}

/// The attributes of a field by the package's names, and its text or list.
fn form(f: &FormX) -> (&'static str, String, String) {
    let has = f.more.get("CommonSet").is_none() && f.more.is_object();
    let find = |set: &str, k: &str| f.more.get(set).and_then(|s| s.get(k)).map(|v| match v {
        Value::Bool(b) => on(*b).to_string(),
        Value::String(s) => s.clone(),
        v => v.to_string(),
    });
    let own = |k: &str, set: &str, theirs: &str, usual: &str| -> String {
        let v = if has { f.more.get(k).and_then(Value::as_str).map(String::from) } else { find(set, theirs) };
        esc(&v.unwrap_or_else(|| usual.into())).to_string()
    };
    let mut a = String::new();
    let mut put = |k: &str, v: String| {
        let _ = write!(a, r#" {k}="{v}""#);
    };
    let name = match f.kind.as_str() {
        "button" => "btn",
        "check" => "checkBtn",
        "radio" => "radioBtn",
        "combo" => "comboBox",
        _ => "edit",
    };
    match f.kind.as_str() {
        "button" | "check" | "radio" => {
            put("caption", esc(&f.label).to_string());
            put("value", if f.on { "CHECKED" } else { "UNCHECKED" }.into());
            put("radioGroupName", own("radioGroupName", "ButtonSet", "RadioGroupName", ""));
            put("triState", own("triState", "ButtonSet", "TriState", "0"));
            put("backStyle", if has { own("backStyle", "", "", "OPAQUE") } else { "OPAQUE".into() });
        }
        "combo" => {
            put("listBoxRows", own("listBoxRows", "ComboBoxSet", "ListBoxRows", "4"));
            put("listBoxWidth", own("listBoxWidth", "ComboBoxSet", "ListBoxWidth", "0"));
            put("editEnable", own("editEnable", "ComboBoxSet", "EditEnable", "1"));
            put("selectedValue", esc(&f.text).to_string());
        }
        _ => {
            put("multiLine", own("multiLine", "EditSet", "MultiLine", "0"));
            put("passwordChar", own("passwordChar", "EditSet", "PasswordChar", ""));
            put("maxLength", own("maxLength", "EditSet", "MaxLength", "2147483647"));
            put("scrollBars", if has { own("scrollBars", "", "", "NONE") } else { "NONE".into() });
            put("tabKeyBehavior", if has { own("tabKeyBehavior", "", "", "NEXT_OBJECT") } else { "NEXT_OBJECT".into() });
            put("numOnly", own("numOnly", "EditSet", "Number", "0"));
            put("readOnly", own("readOnly", "EditSet", "ReadOnly", "0"));
            put("alignText", if has { own("alignText", "", "", "LEFT") } else { "LEFT".into() });
        }
    }
    put("name", esc(&f.name).to_string());
    put("foreColor", hex(&f.ink, "#000000"));
    put("backColor", hex(&f.paper, "#F0F0F0"));
    put("groupName", own("groupName", "CommonSet", "GroupName", ""));
    put("tabStop", own("tabStop", "CommonSet", "TabStop", "1"));
    put("editable", own("editable", "CommonSet", "Editable", "1"));
    put("tabOrder", own("tabOrder", "CommonSet", "TabOrder", "0"));
    put("enabled", on(!f.off).to_string());
    put("borderTypeIDRef", own("borderTypeIDRef", "CommonSet", "BorderType", "4"));
    put("drawFrame", own("drawFrame", "CommonSet", "DrawFrame", "1"));
    put("printable", own("printable", "CommonSet", "Printable", "1"));
    put("command", own("command", "CommonSet", "Command", ""));
    let letters = |k: &str, theirs: &str| if has { f.more.get("formCharPr").and_then(|c| c.get(k)).and_then(Value::as_str).unwrap_or("0").to_string() } else { find("CharShapeSet", theirs).unwrap_or_else(|| "0".into()) };
    let mut inner = format!(r#"<hp:formCharPr charPrIDRef="{}" followContext="{}" autoSz="{}" wordWrap="{}"/>"#, letters("charPrIDRef", "CharShapeID"), letters("followContext", "FollowContext"), letters("autoSz", "AutoSize"), letters("wordWrap", "WordWrap"));
    if f.kind == "combo" {
        for i in &f.items {
            let _ = write!(inner, r#"<hp:listItem displayText="{0}" value="{0}"/>"#, esc(i));
        }
    } else if f.kind == "edit" {
        let _ = write!(inner, "<hp:text>{}</hp:text>", esc(&f.text));
    }
    (name, a, inner)
}

impl Writer<'_> {
    /// An object of a paragraph as the element its run holds.
    pub(super) fn drawn(&mut self, inline: &Inline) -> Option<String> {
        let mut count = self.next_id;
        let raw = self.plan.object(inline, &mut || {
            count += 1;
            0x3000_0000 + count as u32
        });
        self.next_id = count;
        let raw = raw?;
        let tail = self.tail(&raw);
        if raw.part.kind == Kind::Ole && !raw.part.chart.is_empty() {
            // A chart, and the object for programs that do not know it.
            let i = self.charts.iter().position(|c| *c == raw.part.chart).unwrap_or_else(|| {
                self.charts.push(raw.part.chart.clone());
                self.charts.len() - 1
            });
            let head = self.attributes(&raw);
            let chart = format!(r#"<hp:chart{head} chartIDRef="Chart/chart{}.xml">{tail}</hp:chart>"#, i + 1);
            let other = self.element(&raw.part, &raw, 0, (0.0, 0.0), &tail);
            return Some(format!(r#"<hp:switch><hp:case hp:required-namespace="{CHART_NS}">{chart}</hp:case><hp:default>{other}</hp:default></hp:switch>"#));
        }
        Some(self.element(&raw.part, &raw, 0, (0.0, 0.0), &tail))
    }

    fn attributes(&mut self, raw: &RawObject) -> String {
        let p = &raw.place;
        let name = |list: &[&'static str], k: u8| list.get(usize::from(k)).copied().unwrap_or(list[0]);
        format!(
            r#" id="{}" zOrder="{}" numberingType="{}" textWrap="{}" textFlow="{}" lock="{}" dropcapstyle="None""#,
            self.id() % 2_147_483_647,
            p.z,
            name(&["NONE", "PICTURE", "TABLE", "EQUATION"], raw.number),
            name(&["SQUARE", "TOP_AND_BOTTOM", "BEHIND_TEXT", "IN_FRONT_OF_TEXT", "TIGHT", "THROUGH"], p.wrap),
            name(&["BOTH_SIDES", "LEFT_ONLY", "RIGHT_ONLY", "LARGEST_ONLY"], p.side),
            on(raw.locked)
        )
    }

    /// Its size, place, margins, caption and description, which stand at the end.
    fn tail(&mut self, raw: &RawObject) -> String {
        let p = &raw.place;
        let name = |list: &[&'static str], k: u8| list.get(usize::from(k)).copied().unwrap_or(list[0]);
        let [l, r, t, b] = p.outer;
        let mut out = format!(
            r#"<hp:sz width="{}" widthRelTo="ABSOLUTE" height="{}" heightRelTo="ABSOLUTE" protect="{}"/><hp:pos treatAsChar="{}" affectLSpacing="{}" flowWithText="{}" allowOverlap="{}" holdAnchorAndSO="0" vertRelTo="{}" horzRelTo="{}" vertAlign="{}" horzAlign="{}" vertOffset="{}" horzOffset="{}"/><hp:outMargin left="{l}" right="{r}" top="{t}" bottom="{b}"/>"#,
            p.width,
            p.height,
            on(raw.keep_size),
            on(p.as_char),
            on(raw.line_spacing),
            on(p.in_text),
            on(p.overlap),
            name(&["PAPER", "PAGE", "PARA"], p.rel_v),
            name(&["PAPER", "PAGE", "COLUMN", "PARA"], p.rel_h),
            name(&["TOP", "CENTER", "BOTTOM", "INSIDE", "OUTSIDE"], p.align_v),
            name(&["LEFT", "CENTER", "RIGHT", "INSIDE", "OUTSIDE"], p.align_h),
            p.y,
            p.x
        );
        if let Some(c) = &raw.caption {
            let list = self.sub_list(&c.blocks, hwp_table::valign_xml(c.valign));
            out.push_str(&hwp_table::caption_xml(c, p.width, &list));
        }
        if !p.alt.is_empty() {
            let _ = write!(out, "<hp:shapeComment>{}</hp:shapeComment>", esc(&p.alt));
        }
        out
    }

    fn element(&mut self, p: &Part, raw: &RawObject, deep: usize, origin: (f64, f64), tail: &str) -> String {
        let head = if deep == 0 { self.attributes(raw) } else { format!(r#" id="{}" zOrder="{}" numberingType="{}" textWrap="{}" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None""#, self.id() % 2_147_483_647, raw.place.z, if p.kind == Kind::Picture { "PICTURE" } else { "NONE" }, "IN_FRONT_OF_TEXT") };
        if p.kind == Kind::Equation {
            let eq = &p.eq;
            return format!(
                r#"<hp:equation{head} version="{}" baseLine="{}" textColor="{}" baseUnit="{}" lineMode="{}" font="{}">{tail}<hp:script>{}</hp:script></hp:equation>"#,
                esc(if eq.version.is_empty() { "Equation Version 60" } else { &eq.version }),
                n(eq.base),
                hex(&eq.color, "#000000"),
                n(eq.size * 100.0),
                if eq.line { "LINE" } else { "CHAR" },
                esc(if eq.font.is_empty() { "HYhwpEQ" } else { &eq.font }),
                esc(&eq.script)
            );
        }
        if p.kind == Kind::Form {
            let (name, more, inner) = form(&p.form);
            return format!("<hp:{name}{head}{more}>{inner}{tail}</hp:{name}>");
        }
        let corner = super::super::hwp::drawing::outer_corner(p);
        let at = if deep == 0 { (0.0, 0.0) } else { (corner.0 - origin.0, corner.1 - origin.1) };
        let base = common(p, at);
        let head = format!(r#"{head} href="{}" groupLevel="{deep}" instid="{}""#, esc(&super::super::hwp::drawing::said(&p.href).replace("\\:", ":")), p.id % 2_147_483_647);
        let pts = &p.geo.pts;
        let corner_at = |i: usize| pts.get(i).copied().unwrap_or_default();
        match p.kind {
            Kind::Picture => {
                let (w, h) = p.own;
                let rect: String = [[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]].iter().enumerate().map(|(i, q)| point(&format!("pt{i}"), *q)).collect();
                let border = p.line.as_ref().map(|l| line(Some(l))).unwrap_or_default();
                let [l, t, r, b] = p.part;
                let [pl, pr, pt, pb] = p.pad;
                let look = &p.look;
                return format!(
                    r#"<hp:pic{head} reverse="0">{base}{border}<hp:imgRect>{rect}</hp:imgRect><hp:imgClip left="{l}" right="{r}" top="{t}" bottom="{b}"/><hp:inMargin left="{pl}" right="{pr}" top="{pt}" bottom="{pb}"/><hp:imgDim dimwidth="{}" dimheight="{}"/><hc:img binaryItemIDRef="{}" bright="{}" contrast="{}" effect="{}" alpha="{}"/>{}{tail}</hp:pic>"#,
                    p.whole.0,
                    p.whole.1,
                    if p.file == "0" { String::new() } else { format!("image{}", p.file) },
                    look.brightness.round(),
                    look.contrast.round(),
                    tone(&look.tone),
                    share(f64::from(look.transparency)),
                    effects(p)
                );
            }
            Kind::Ole => {
                return format!(
                    r#"<hp:ole{head} objectType="UNKNOWN" binaryItemIDRef="image{}" hasMoniker="0" drawAspect="CONTENT" eqBaseLine="0">{base}<hc:extent x="{}" y="{}"/>{}{tail}</hp:ole>"#,
                    p.file,
                    n(p.own.0),
                    n(p.own.1),
                    line(p.line.as_ref())
                );
            }
            Kind::Group => {
                let whole = if deep == 0 { (0.0, 0.0) } else { corner };
                let inner: String = p.parts.iter().map(|one| self.element(one, raw, deep + 1, whole, "")).collect();
                return format!("<hp:container{head}>{base}{inner}{tail}</hp:container>");
            }
            _ => {}
        }
        let mut look = line(p.line.as_ref());
        look.push_str(&fill(&p.color, &p.fill, &p.fill_picture));
        let _ = match &p.cast {
            Some(c) => write!(look, r#"<hp:shadow type="{}" color="{}" offsetX="{}" offsetY="{}" alpha="{}"/>"#, SHADOWS[c.kind.min(14) as usize], hex(&c.color, "#B2B2B2"), n(c.dx * 100.0), n(c.dy * 100.0), share(c.alpha)),
            None => write!(look, r##"<hp:shadow type="NONE" color="#B2B2B2" offsetX="0" offsetY="0" alpha="0"/>"##),
        };
        if let Some(t) = &p.text {
            let direction = match t.direction {
                "down" => "VERTICAL",
                "vertical" => "VERTICALALL",
                _ => "HORIZONTAL",
            };
            let list = self.sub_list(&t.blocks, hwp_table::valign_xml(t.valign)).replacen(r#"textDirection="HORIZONTAL""#, &format!(r#"textDirection="{direction}""#), 1);
            let [l, r, top, b] = t.pad;
            let _ = write!(look, r#"<hp:drawText lastWidth="{}" name="" editable="0">{list}<hp:textMargin left="{l}" right="{r}" top="{top}" bottom="{b}"/></hp:drawText>"#, n(p.own.0));
        }
        let arc = match p.geo.arc.as_str() {
            "pie" => "PIE",
            "chord" => "CHORD",
            _ => "NORMAL",
        };
        match p.kind {
            Kind::Line => format!(r#"<hp:line{head} isReverseHV="{}">{base}{look}{}{}{tail}</hp:line>"#, p.geo.attr & 1, point("startPt", corner_at(0)), point("endPt", corner_at(1))),
            Kind::Link => {
                let end = |i: usize| p.geo.ends.get(i).copied().unwrap_or(0);
                let last = corner_at(pts.len() - 1);
                let first = corner_at(0);
                let turns = if pts.len() > 2 {
                    let one = |q: &[f64; 2], k: u8| format!(r#"<hp:point x="{}" y="{}" type="{k}"/>"#, n(q[0]), n(q[1]));
                    format!("<hp:controlPoints>{}{}{}</hp:controlPoints>", one(&first, 3), pts[1..pts.len() - 1].iter().map(|q| one(q, 2)).collect::<String>(), one(&last, 26))
                } else {
                    String::new()
                };
                format!(
                    r#"<hp:connectLine{head} type="{}">{base}{look}<hp:startPt x="{}" y="{}" subjectIDRef="{}" subjectIdx="{}"/><hp:endPt x="{}" y="{}" subjectIDRef="{}" subjectIdx="{}"/>{turns}{tail}</hp:connectLine>"#,
                    LINKS[(p.geo.attr as usize).min(8)],
                    n(first[0]),
                    n(first[1]),
                    end(0),
                    end(1),
                    n(last[0]),
                    n(last[1]),
                    end(2),
                    end(3)
                )
            }
            Kind::Ellipse => {
                let names = ["center", "ax1", "ax2", "start1", "end1", "start2", "end2"];
                let spots: String = names.iter().enumerate().map(|(i, name)| point(name, corner_at(if i >= 5 && pts.len() <= 5 { i - 2 } else { i }))).collect();
                format!(r#"<hp:ellipse{head} intervalDirty="0" hasArcPr="{}" arcType="{arc}">{base}{look}{spots}{tail}</hp:ellipse>"#, on(p.geo.attr & 2 != 0))
            }
            Kind::Arc => format!(r#"<hp:arc{head} type="{arc}">{base}{look}{}{}{}{tail}</hp:arc>"#, point("center", corner_at(0)), point("ax1", corner_at(1)), point("ax2", corner_at(2))),
            Kind::Poly => format!(r#"<hp:polygon{head}>{base}{look}{}{tail}</hp:polygon>"#, pts.iter().map(|q| point("pt", *q)).collect::<String>()),
            Kind::Curve => {
                let runs: String = pts
                    .windows(2)
                    .enumerate()
                    .map(|(i, w)| format!(r#"<hp:seg type="{}" x1="{}" y1="{}" x2="{}" y2="{}"/>"#, if p.geo.seg.get(i).copied().unwrap_or(0) != 0 { "CURVE" } else { "LINE" }, n(w[0][0]), n(w[0][1]), n(w[1][0]), n(w[1][1])))
                    .collect();
                format!(r#"<hp:curve{head}>{base}{look}{runs}{tail}</hp:curve>"#)
            }
            Kind::Art => {
                let (w, h) = p.own;
                let a = &p.art;
                let spots: String = [[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]].iter().enumerate().map(|(i, q)| point(&format!("pt{i}"), *q)).collect();
                let style = match (a.bold, a.italic) {
                    (true, true) => "Bold Italic",
                    (true, false) => "Bold",
                    (false, true) => "Italic",
                    _ => "Regular",
                };
                let or = |v: &str, usual: &str| if v.is_empty() || v.parse::<u32>().is_ok() { usual.to_string() } else { esc(v).to_string() };
                format!(
                    r##"<hp:textart{head} text="{}">{base}{look}{spots}<hp:textartPr fontName="{}" fontStyle="{style}" fontType="TTF" textShape="{}" lineSpacing="{}" charSpacing="{}" align="{}"><hp:shadow type="NONE" color="#000000" offsetX="0" offsetY="0" alpha="0"/></hp:textartPr>{tail}</hp:textart>"##,
                    esc(&a.text),
                    esc(&a.font),
                    or(&a.shape, "PARALLELOGRAM"),
                    if a.line > 0.0 { n(a.line) } else { 120 },
                    if a.spacing > 0.0 { n(a.spacing) } else { 100 },
                    or(&a.align, "LEFT")
                )
            }
            _ => {
                let spots: String = (0..4).map(|i| point(&format!("pt{i}"), corner_at(i))).collect();
                format!(r#"<hp:rect{head} ratio="{}">{base}{look}{spots}{tail}</hp:rect>"#, p.geo.round)
            }
        }
    }
}
